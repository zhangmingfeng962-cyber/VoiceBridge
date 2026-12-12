import {createReadStream} from 'node:fs';
import {mkdtemp, open, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {once} from 'node:events';

export const maxAttachmentBytes = 25 * 1024 * 1024;
const encryptionOverhead = 28;
const roomLimit = 100 * 1024 * 1024;
const totalLimit = 512 * 1024 * 1024;
const pendingLifetime = 120000;
const fail = (status, message) => Object.assign(new Error(message), {status});

export class RoomAttachments {
  constructor(budget, now) {
    this.budget = budget;
    this.now = now;
    this.records = new Map();
    this.uploads = new Set();
    this.cleanup = new Set();
    this.directory = null;
  }

  key(room, id) { return `${room}.${id}`; }

  claim(room, id, peer) {
    const entry = this.records.get(this.key(room, id));
    if (!entry || entry.author !== peer.userId || entry.phase !== 'ready' || entry.expires <= this.now()) return false;
    entry.phase = 'published';
    return true;
  }

  remove(room, id) {
    const key = this.key(room, id), entry = this.records.get(key);
    if (!entry) return;
    this.records.delete(key);
    entry.abort.abort();
    if (entry.operation) this.cleanAfter(entry);
    else if (entry.file) this.cleanFile(entry.file);
  }

  cleanFile(file) {
    const cleanup = rm(file, {force:true, maxRetries:2}).catch(() => {});
    this.cleanup.add(cleanup);
    void cleanup.then(() => this.cleanup.delete(cleanup));
  }

  cleanAfter(entry) {
    const cleanup = entry.operation.catch(() => {}).then(() => entry.file && rm(entry.file, {force:true})).catch(() => {});
    this.cleanup.add(cleanup);
    void cleanup.then(() => this.cleanup.delete(cleanup));
  }

  leaveRoom(room) {
    for (const entry of this.records.values()) if (entry.room === room) this.remove(room, entry.id);
  }

  expire() {
    for (const entry of this.records.values()) if (entry.phase === 'ready' && entry.expires <= this.now()) this.remove(entry.room, entry.id);
  }

  async put(req, res, room, id, author, allowed) {
    const declared = req.headers['content-length'];
    const size = typeof declared === 'string' && /^\d{1,9}$/.test(declared) ? Number(declared) : 0;
    if (size <= encryptionOverhead) throw fail(400, '附件大小无效');
    if (size > maxAttachmentBytes + encryptionOverhead) throw fail(413, '单个附件最多 25 MiB');
    if (req.headers['content-type'] !== 'application/octet-stream') throw fail(415, '附件格式无效');
    const key = this.key(room, id), existing = this.records.get(key);
    if (existing?.author === author && existing.size === size && existing.phase !== 'uploading') return;
    if (existing) throw fail(409, '该附件正在处理，请稍后重试');
    if (this.uploads.has(author)) throw fail(429, '请等待当前附件上传完成');
    const entries = [...this.records.values()];
    const roomEntries=entries.filter(e=>e.room===room);
    if (roomEntries.length>=128||entries.length>=1024||roomEntries.reduce((sum,e) => sum + e.size,0) + size > roomLimit ||
        entries.reduce((sum,e) => sum + e.size,0) + size > totalLimit) throw fail(507, '附件缓存已满，请稍后再试');

    const entry = {room, id, author, size, phase:'uploading', abort:new AbortController()};
    this.records.set(key, entry);
    this.uploads.add(author);
    const interrupt = () => { if (!res.writableEnded) entry.abort.abort(); };
    res.once('close', interrupt);
    entry.operation = this.store(req, key, entry, allowed);
    try {
      await entry.operation;
    } catch (error) {
      if (this.records.get(key) === entry) this.remove(room, id);
      if (error.name === 'AbortError') throw fail(409, '上传已取消，请重试');
      throw error;
    } finally {
      entry.operation = null;
      this.uploads.delete(author);
      res.off('close', interrupt);
    }
  }

  async store(req, key, entry, allowed) {
    this.directory ??= mkdtemp(path.join(tmpdir(), 'voicebridge-attachments-'));
    entry.file = path.join(await this.directory, key);
    const file = await open(entry.file,'wx',0o600);
    const signal = entry.abort.signal;
    let received = 0;
    try {
      // Keep an aborted or idle upload from occupying a member's upload slot.
      signal.addEventListener('abort', () => { if (!req.complete) req.destroy(); }, {once:true});
      signal.throwIfAborted();
      for await (const chunk of req) {
        if (received + chunk.length > entry.size) throw fail(413, '附件超过声明大小');
        for (let offset=0; offset<chunk.length;) {
          if (!allowed()) throw fail(403, '仅当前房间成员可上传');
          const bytes = await this.budget.wait(Math.min(32768,chunk.length-offset),signal);
          const {bytesWritten} = await file.write(chunk,offset,bytes);
          if (!bytesWritten) throw Error('Attachment storage stopped');
          offset += bytesWritten;
          received += bytesWritten;
        }
      }
      signal.throwIfAborted();
      if (received !== entry.size || this.records.get(key) !== entry || !allowed()) throw fail(403, '附件上传已中断');
      entry.phase='ready';
      entry.expires=this.now()+pendingLifetime;
    } finally { await file.close(); }
  }

  cancel(room, id, author) {
    const entry = this.records.get(this.key(room,id));
    if (entry && entry.author === author && entry.phase !== 'published') this.remove(room,id);
  }

  async download(res, room, id, allowed, headers) {
    const key = this.key(room,id), entry = this.records.get(key);
    if (entry?.phase !== 'published') throw fail(404, '附件已失效或尚未发送');
    const signal = AbortSignal.any([entry.abort.signal, AbortSignal.timeout(20 * 60 * 1000)]);
    const stream = createReadStream(entry.file,{highWaterMark:32768,signal});
    const disconnect = () => stream.destroy();
    res.once('close',disconnect);
    res.writeHead(200,{...headers,'Content-Type':'application/octet-stream','Content-Disposition':'attachment','Content-Length':entry.size});
    try {
      for await (const chunk of stream) {
        for (let offset=0;offset<chunk.length;) {
          const count = await this.budget.wait(chunk.length-offset,signal);
          if (!allowed() || this.records.get(key)!==entry) throw fail(403,'仅当前房间成员可下载');
          if (!res.write(chunk.subarray(offset,offset+count))) await once(res,'drain',{signal});
          offset += count;
        }
      }
      res.end();
    } catch { res.destroy(); }
    finally {res.off('close',disconnect);stream.destroy();}
  }

  async close() {
    for (const entry of this.records.values()) this.remove(entry.room,entry.id);
    await Promise.allSettled(this.cleanup);
    const directory = await this.directory?.catch(() => null);
    if (directory) await rm(directory,{recursive:true,force:true,maxRetries:2});
  }
}
