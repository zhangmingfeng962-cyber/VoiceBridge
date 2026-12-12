import {hex} from './crypto.js';

export class RoomChatPanel {
  constructor(form, list, state) {
    this.form = form;
    this.list = list;
    this.state = state;
    this.input = form.querySelector('textarea');
    this.submit = form.querySelector('button');
    this.messages = new Map();
    this.incoming = Promise.resolve();
    this.revision = 0;
    form.onsubmit = event => { event.preventDefault(); void this.send(); };
    this.input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        if (!this.submit.disabled) form.requestSubmit();
      }
    });
  }

  connected(cipher, memberId, socket, supported) {
    this.cipher = cipher;
    this.memberId = memberId;
    this.socket = socket;
    this.supported = supported;
    this.state.textContent = supported ? '' : '当前服务未启用房间消息';
    this.controls();
    if (supported) this.sync();
  }

  connectionLost(message) {
    this.socket = null;
    if (message) this.state.textContent = message;
    this.controls();
  }

  reset() {
    this.revision++;
    clearTimeout(this.pending?.timer);
    this.pending = null;
    this.supported = false;
    this.messages.clear();
    this.list.replaceChildren();
    this.input.value = '';
    this.connectionLost('进入房间后可以发消息');
  }

  controls() {
    this.input.disabled = !this.supported;
    this.submit.disabled = !this.socket || !this.supported || !!this.pending?.sending;
    this.submit.textContent = this.pending?.sending ? '发送中…' : '发送';
  }

  sync() {
    this.socket?.send(JSON.stringify({type:'chat:sync',after:Math.max(0,...this.messages.keys())}));
    if (this.pending && !this.pending.failed) void this.deliver(this.pending);
  }

  async send() {
    if (this.submit.disabled) return;
    const text = this.input.value.trim();
    if (!text) return;
    if ([...text].length > 500) { this.state.textContent = '消息最多 500 字'; return; }
    const pending = this.pending?.text === text ? this.pending : {id:hex(crypto.getRandomValues(new Uint8Array(16))),text};
    this.pending = pending;
    await this.deliver(pending);
  }

  async deliver(pending) {
    const socket = this.socket;
    if (!socket || !this.supported) return;
    pending.sending = true;
    pending.failed = false;
    clearTimeout(pending.timer);
    this.controls();
    try {
      const packet = await this.cipher.sealChat(this.memberId,pending.id,pending.text);
      if (this.socket !== socket || this.pending !== pending) return;
      socket.send(JSON.stringify(packet));
      pending.timer = setTimeout(() => this.fail(pending.id,'消息尚未确认，可以重试'),8000);
    } catch { this.fail(pending.id,'消息发送失败，可以重试'); }
  }

  fail(id, message) {
    if (!this.pending||id !== this.pending.id) return;
    clearTimeout(this.pending.timer);
    this.pending.sending = false;
    this.pending.failed = true;
    this.state.textContent = message;
    this.controls();
  }

  receive(message) {
    if (message.type === 'chat:resync') this.sync();
    if (message.type === 'chat:error') this.fail(message.id,message.error);
    const entries = message.type === 'chat:history' ? message.messages : message.type === 'chat:message' ? [message] : null;
    if (!Array.isArray(entries)) return;
    const revision = this.revision;
    this.incoming = this.incoming.then(async () => {
      let changed=false;
      for (const entry of entries) {
        if(revision!==this.revision)return;
        if (!Number.isSafeInteger(entry.sequence)||entry.sequence<1) continue;
        try {
          const text = this.messages.get(entry.sequence)?.text ?? await this.cipher.openChat(entry);
          if(revision!==this.revision)return;
          if (!text.trim()||[...text].length>500) continue;
          if (!this.messages.has(entry.sequence)){this.messages.set(entry.sequence,{...entry,text});changed=true;}
          if (entry.id === this.pending?.id && text === this.pending.text) {
            clearTimeout(this.pending.timer);
            if (this.input.value.trim() === text) this.input.value='';
            this.pending=null;
            this.state.textContent='';
            this.controls();
          }
        }catch{}
      }
      if(changed)this.render();
    }).catch(()=>{});
  }

  render() {
    const sorted=[...this.messages.keys()].sort((a,b)=>a-b);
    for(const key of sorted.slice(0,-100))this.messages.delete(key);
    const keepBottom=this.list.scrollHeight-this.list.scrollTop-this.list.clientHeight<48;
    const rendered=new Set([...this.list.children].map(row=>Number(row.dataset.sequence)));
    for (const sequence of sorted.slice(-100)) {
      if(rendered.has(sequence))continue;
      const entry=this.messages.get(sequence),row=document.createElement('li'),head=document.createElement('div');
      const name=document.createElement('strong'),time=document.createElement('time'),message=document.createElement('p');
      row.dataset.sequence=sequence;
      name.textContent=entry.memberId===this.memberId?'你':entry.name;
      const date=new Date(entry.at);
      if(Number.isFinite(date.valueOf())){time.dateTime=date.toISOString();time.textContent=date.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});}
      message.textContent=entry.text;
      head.append(name,time);row.append(head,message);
      const following=[...this.list.children].find(item=>Number(item.dataset.sequence)>sequence);
      this.list.insertBefore(row,following||null);
    }
    while(this.list.children.length>100)this.list.firstElementChild.remove();
    if(keepBottom)this.list.scrollTop=this.list.scrollHeight;
  }
}
