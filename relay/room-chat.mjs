const historySize = 100;
const batchSize = 4;

function base64(value, maximum) {
  if (typeof value !== 'string' || value.length > Math.ceil(maximum / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return 0;
  const bytes = Buffer.from(value, 'base64');
  return bytes.length <= maximum && bytes.toString('base64') === value ? bytes.length : 0;
}

export class RoomChat {
  constructor(now, attachments) {
    this.now = now;
    this.sequence = 0;
    this.history = [];
    this.attachments = attachments;
  }

  sync(after, reply, version) {
    const cursor = Number.isSafeInteger(after) && after >= 0 ? after : 0;
    const missed = this.history.filter(entry => entry.message.sequence > cursor && (version===2 || !entry.message.attachmentId));
    for (let i = 0; i < missed.length; i += batchSize) {
      reply({type:'chat:history', messages:missed.slice(i, i + batchSize).map(entry => entry.message)});
    }
  }

  submit(peer, input, reply, broadcast, version) {
    const {id, iv, data} = input;
    if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id) || base64(iv, 12) !== 12 || base64(data, 2016) < 17) {
      reply({type:'chat:error', id:typeof id === 'string' && /^[a-f0-9]{32}$/.test(id) ? id : null, error:'消息格式无效'});
      return;
    }
    const author = peer.userId || peer.id;
    const duplicate = this.history.find(entry => entry.author === author && entry.message.id === id);
    if (duplicate) {
      reply({type:'chat:message', ...duplicate.message});
      return;
    }
    const time = this.now();
    peer.chatRate = (peer.chatRate || []).filter(at => time - at < 10000);
    if (peer.chatRate.length >= 6) {
      reply({type:'chat:error', id, error:'消息发送过快，请稍后重试'});
      return;
    }
    const attachmentId=input.attachmentId;
    if(attachmentId!==undefined && (version!==2 || typeof attachmentId!=='string' || !/^[a-f0-9]{32}$/.test(attachmentId) || !this.attachments?.claim(peer.room,attachmentId,peer))){
      reply({type:'chat:error',id,error:'附件尚未上传完成或已经失效'});
      return;
    }
    peer.chatRate.push(time);
    const message = {id, iv, data, sequence:++this.sequence, memberId:peer.id, name:peer.name, at:time,...(attachmentId?{attachmentId}:{})};
    this.history.push({author, message});
    if (this.history.length > historySize) {
      const oldest=this.history.shift().message;
      if(oldest.attachmentId)this.attachments.remove(peer.room,oldest.attachmentId);
    }
    broadcast({type:'chat:message', ...message});
  }
}
