import {hex} from './crypto.js';
import {attachmentLimit,attachmentUrl,displayName,fetchAttachment,previewType,readAttachmentMetadata,uploadAttachment} from './chat-attachments.js';

const emojis=['😀','😂','🥹','😍','👍','👏','🎉','❤️','👌','😎','🎮','🎵','👀','🔥','🫡','💤','🤣','😭','🤔','😅','🙌','🙏','✨','⭐','🎧','🎤','💯','🍿','☕','🎬','🫶','🚀'];

export class RoomChatPanel {
  constructor(form, list, state) {
    this.form = form;
    this.list = list;
    this.state = state;
    this.input = form.querySelector('textarea');
    this.submit = form.querySelector('button[type=submit]');
    this.fileInput = form.querySelector('[type=file]');
    this.fileButton = form.querySelector('[data-chat-file]');
    this.cancelFile = form.querySelector('[data-chat-cancel]');
    this.emojiMenu = form.querySelector('[data-chat-emoji]');
    this.emojiButton = form.querySelector('[data-emoji-button]');
    this.previews = new Map();
    this.activePreviews = 0;
    this.previewObserver = new IntersectionObserver(changes=>{
      for(const change of changes){
        const preview=this.previews.get(Number(change.target.dataset.previewSequence));
        if(preview?.container===change.target)preview.nearby=change.isIntersecting;
      }
      this.loadNearbyPreviews();
    },{root:list,rootMargin:'96px 0px'});
    this.context = new AbortController();
    this.messages = new Map();
    this.incoming = Promise.resolve();
    this.revision = 0;
    form.onsubmit = event => { event.preventDefault(); void this.send(); };
    if(this.fileInput){
      this.fileButton.onclick=()=>this.fileInput.click();
      this.fileInput.onchange=()=>{const file=this.fileInput.files[0];this.fileInput.value='';if(file)this.selectFile(file);};
      this.cancelFile.onclick=()=>this.cancelAttachment();
      this.input.addEventListener('paste',event=>{
        const file=event.clipboardData?.files?.[0];
        if(file&&!this.fileButton.disabled){event.preventDefault();this.selectFile(file);}
      });
      this.emojiButton.onclick=()=>{
        this.emojiMenu.hidden=!this.emojiMenu.hidden;
        this.emojiButton.setAttribute('aria-expanded',String(!this.emojiMenu.hidden));
        if(!this.emojiMenu.hidden)this.emojiMenu.querySelector('button')?.focus();
      };
      for(const emoji of emojis){
        const button=document.createElement('button');button.type='button';button.textContent=emoji;
        button.onclick=()=>{this.input.setRangeText(emoji,this.input.selectionStart,this.input.selectionEnd,'end');this.closeEmoji();this.input.focus();};
        this.emojiMenu.append(button);
      }
      this.emojiMenu.onkeydown=event=>{if(event.key==='Escape'){this.closeEmoji();this.emojiButton.focus();}};
    }
    this.input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        if (!this.submit.disabled) form.requestSubmit();
      }
    });
  }

  connected(cipher, memberId, socket, version) {
    this.cipher = cipher;
    this.memberId = memberId;
    this.socket = socket;
    this.supported = version === 1 || version === 2;
    this.attachments = version === 2;
    this.state.textContent = this.supported ? '' : '当前服务未启用房间消息';
    this.controls();
    if (this.supported) this.sync();
    for(const preview of this.previews.values())if(!preview.retry.hidden)this.observePreview(preview);
    this.loadNearbyPreviews();
  }

  connectionLost(message) {
    this.socket = null;
    if (message) this.state.textContent = message;
    this.controls();
  }

  reset() {
    this.revision++;
    this.context.abort();
    this.context=new AbortController();
    this.transfer?.abort();
    this.selectedFile=null;
    this.transfer=null;
    for(const key of this.previews.keys())this.removePreview(key);
    clearTimeout(this.pending?.timer);
    this.pending = null;
    this.supported = false;
    this.attachments = false;
    this.messages.clear();
    this.list.replaceChildren();
    this.input.value = '';
    this.connectionLost('进入房间后可以发消息');
  }

  controls() {
    this.input.disabled = !this.supported;
    this.submit.disabled = !this.socket || !this.supported || !!this.pending?.sending || !!this.transfer;
    this.submit.textContent = this.transfer?'上传中…':this.pending?.sending?'发送中…':this.selectedFile?'发送附件':'发送';
    if(this.fileButton){
      this.fileButton.disabled=!this.socket||!this.attachments||!!this.transfer||!!this.pending?.sending;
      this.cancelFile.hidden=!this.selectedFile;
      this.emojiButton.disabled=!this.supported;
      if(!this.supported)this.closeEmoji();
    }
  }

  closeEmoji(){
    if(this.emojiMenu)this.emojiMenu.hidden=true;
    this.emojiButton?.setAttribute('aria-expanded','false');
  }

  selectFile(file){
    if(!file.size||file.size>attachmentLimit){this.state.textContent='请选择不超过 25 MiB 的非空文件';return;}
    this.cancelAttachment();
    this.selectedFile={file,id:hex(crypto.getRandomValues(new Uint8Array(16)))};
    this.state.textContent=displayName(file.name)+' · '+formatBytes(file.size);
    this.controls();
  }

  cancelAttachment(){
    const selected=this.selectedFile;
    if(!selected)return;
    this.transfer?.abort();
    if(this.pending?.attachmentId===selected.id){clearTimeout(this.pending.timer);this.pending=null;}
    if(this.cipher&&selected.uploaded)void fetch(attachmentUrl(this.cipher.room,selected.id),{method:'DELETE'}).catch(()=>{});
    this.selectedFile=null;
    this.state.textContent='附件已取消';
    this.controls();
  }

  async prepareAttachment(selected){
    const controller=new AbortController();
    this.transfer=controller;
    this.controls();
    try{
      const {file,id}=selected;
      if(!selected.uploaded){
        this.state.textContent='正在加密 '+displayName(file.name);
        const plain=await file.arrayBuffer();
        const type=previewType(plain);
        const sealed=await this.cipher.encryptAttachment(id,plain);
        if(this.selectedFile!==selected||controller.signal.aborted)return;
        await uploadAttachment(this.cipher.room,id,sealed,controller.signal,percent=>{
          if(this.selectedFile===selected)this.state.textContent=percent===100?'服务器正在接收附件…':'上传 '+percent+'%';
        });
        if(this.selectedFile!==selected)return;
        selected.metadata=JSON.stringify({name:displayName(file.name),size:file.size,image:!!type});
        if(type)selected.imageSource=file.slice(0,file.size,type);
        selected.uploaded=true;
      }
      if(this.pending?.attachmentId!==id)this.pending={id,text:selected.metadata,attachmentId:id};
      this.state.textContent=this.socket?'正在发送附件消息…':'正在等待连接恢复…';
      await this.deliver(this.pending);
    }catch(error){
      if(this.selectedFile===selected&&error.name!=='AbortError')this.state.textContent=error.message||'附件发送失败，可以重试';
    }finally{
      if(this.transfer===controller)this.transfer=null;
      this.controls();
    }
  }

  sync() {
    this.socket?.send(JSON.stringify({type:'chat:sync',after:Math.max(0,...this.messages.keys())}));
    if (this.pending && !this.pending.failed) void this.deliver(this.pending);
  }

  async send() {
    if (this.submit.disabled) return;
    if(this.selectedFile){await this.prepareAttachment(this.selectedFile);return;}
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
      const packet = await this.cipher.sealChat(this.memberId,pending.id,pending.text,pending.attachmentId);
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
          const attachment=entry.attachmentId?readAttachmentMetadata(text):null;
          if (!attachment&&(!text.trim()||[...text].length>500)) continue;
          if (!this.messages.has(entry.sequence)){
            const imageSource=attachment?.image&&entry.memberId===this.memberId&&this.selectedFile?.id===entry.attachmentId
              ?this.selectedFile.imageSource:null;
            this.messages.set(entry.sequence,{...entry,text,attachment,imageSource});
            changed=true;
          }
          if (entry.id === this.pending?.id && text === this.pending.text) {
            clearTimeout(this.pending.timer);
            if(this.pending.attachmentId){if(this.selectedFile?.id===this.pending.attachmentId)this.selectedFile=null;}
            else if (this.input.value.trim() === text) this.input.value='';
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
    for(const key of sorted.slice(0,-100)){
      this.messages.delete(key);
      this.removePreview(key);
    }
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
      if(entry.attachment)this.renderAttachment(message,entry);
      else message.textContent=entry.text;
      head.append(name,time);row.append(head,message);
      const following=[...this.list.children].find(item=>Number(item.dataset.sequence)>sequence);
      this.list.insertBefore(row,following||null);
    }
    while(this.list.children.length>100)this.list.firstElementChild.remove();
    if(keepBottom)this.list.scrollTop=this.list.scrollHeight;
  }

  renderAttachment(container,entry){
    const label=document.createElement('span'),actions=document.createElement('span'),notice=document.createElement('small');
    const download=document.createElement('button');
    label.textContent=entry.attachment.name+' · '+formatBytes(entry.attachment.size);
    actions.className='chatFileActions';
    download.type='button';download.textContent='下载';
    actions.append(download);
    if(entry.attachment.image){
      const image=document.createElement('img'),status=document.createElement('small'),retry=document.createElement('button');
      image.className='chatImage';image.alt=entry.attachment.name;image.decoding='async';image.hidden=true;
      status.className='chatPreviewStatus small';status.textContent='正在加载图片…';
      retry.type='button';retry.textContent='重新加载图片';retry.hidden=true;
      retry.onclick=()=>this.observePreview(preview);
      container.dataset.previewSequence=String(entry.sequence);
      const preview={entry,container,image,status,retry,download};
      this.previews.set(entry.sequence,preview);
      actions.prepend(retry);
      container.append(image,status);
      this.observePreview(preview);
    }
    container.append(label,actions,notice);
    download.onclick=async()=>{
      download.disabled=true;
      notice.textContent='正在取回附件…';
      const signal=this.context.signal;
      try{
        let url=this.previews.get(entry.sequence)?.url;
        if(!url){
          const data=await fetchAttachment(this.cipher,entry.attachmentId,entry.attachment.size,signal);
          if(signal.aborted||!container.isConnected)return;
          url=URL.createObjectURL(new Blob([data],{type:'application/octet-stream'}));
          setTimeout(()=>URL.revokeObjectURL(url),30000);
        }
        const link=document.createElement('a');link.href=url;link.download=entry.attachment.name;link.click();
        notice.textContent='';
      }catch(error){if(!signal.aborted)notice.textContent=error.message;}
      finally{download.disabled=false;this.loadNearbyPreviews();}
    };
  }

  observePreview(preview){
    preview.started=false;
    preview.nearby=false;
    preview.retry.hidden=true;
    preview.status.textContent='正在加载图片…';
    this.previewObserver.observe(preview.container);
  }

  loadNearbyPreviews(){
    if(!this.socket)return;
    for(const preview of this.previews.values()){
      if(this.activePreviews>=2)break;
      if(!preview.nearby||preview.started||preview.download.disabled||!preview.container.isConnected)continue;
      preview.started=true;
      this.previewObserver.unobserve(preview.container);
      this.activePreviews++;
      void this.loadPreview(preview).finally(()=>{this.activePreviews--;this.loadNearbyPreviews();});
    }
  }

  async loadPreview(preview){
    const {entry,image,container,status,retry,download}=preview;
    const controller=new AbortController();
    preview.controller=controller;
    const {signal}=controller;
    download.disabled=true;
    try{
      let source=entry.imageSource;
      if(!source){
        const data=await fetchAttachment(this.cipher,entry.attachmentId,entry.attachment.size,signal);
        const type=previewType(data);
        if(!type)throw Error('图片格式无法显示');
        source=new Blob([data],{type});
      }
      if(signal.aborted||!container.isConnected)return;
      preview.url=URL.createObjectURL(source);
      image.src=preview.url;
      await image.decode();
      if(signal.aborted||!container.isConnected)return;
      const keepBottom=this.list.scrollHeight-this.list.scrollTop-this.list.clientHeight<48;
      image.hidden=false;
      status.hidden=true;
      if(keepBottom)this.list.scrollTop=this.list.scrollHeight;
    }catch{
      if(preview.url){URL.revokeObjectURL(preview.url);preview.url=null;image.removeAttribute('src');}
      if(!signal.aborted&&container.isConnected){
        entry.imageSource=null;
        status.textContent='图片加载失败，可以下载原文件';
        retry.hidden=false;
      }
    }finally{preview.controller=null;download.disabled=false;}
  }

  removePreview(sequence){
    const preview=this.previews.get(sequence);
    if(!preview)return;
    this.previews.delete(sequence);
    this.previewObserver.unobserve(preview.container);
    preview.controller?.abort();
    preview.image.removeAttribute('src');
    if(preview.url){URL.revokeObjectURL(preview.url);preview.url=null;}
  }
}

function formatBytes(size){return size<1024*1024?Math.ceil(size/1024)+' KiB':(size/(1024*1024)).toFixed(1)+' MiB';}
