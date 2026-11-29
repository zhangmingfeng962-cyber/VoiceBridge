import {accountApi} from './auth-client.js';
import {desktopScheme} from './release-channel.js';

export class DesktopLaunch {
  constructor({room,goodbye,attach,status,links}) {
    Object.assign(this,{room,goodbye,attach,status,links});
    this.generation=0;
    for(const link of links)link.addEventListener('click',event=>{
      if(link.getAttribute('aria-disabled')==='true'){event.preventDefault();return;}
      if(this.grant&&link.getAttribute('href')===this.grant.url)this.watch();
    });
  }

  cold(url){
    this.cancel();
    this.links[0].href=url;
    this.links[0].removeAttribute('aria-disabled');
  }

  async ready({id,resumeToken,token,key}){
    if(this.grant&&Date.now()<this.grant.until-25000||this.issuing||this.watching)return;
    const current=++this.generation;
    this.issuing=true;
    for(const link of this.links){link.removeAttribute('href');link.setAttribute('aria-disabled','true');}
    this.credentials={id,resumeToken,token,key};
    try{
      const result=await accountApi('/api/rooms/'+this.room+'/desktop-transfer',{memberId:id,resumeToken});
      if(current!==this.generation)return;
      if(!/^[a-f0-9]{64}$/.test(result.ticket))throw Error('客户端接管凭据无效');
      const url=desktopScheme+'://handoff/'+this.room+'/'+result.ticket+'#'+token+'.'+key;
      this.grant={url,ticket:result.ticket,until:Date.now()+result.expiresIn*1000};
      for(const link of this.links){link.href=url;link.removeAttribute('aria-disabled');}
      this.reissue=setTimeout(()=>void this.ready(this.credentials),Math.max(1000,result.expiresIn*1000-20000));
    }catch(error){
      if(current===this.generation){this.status(error.message);this.reissue=setTimeout(()=>void this.ready(this.credentials),6000);}
    }finally{if(current===this.generation)this.issuing=false;}
  }

  watch(){
    if(this.watching||!this.grant)return;
    this.watching=true;
    this.status('等待 Windows 软件连接。网页仍可连麦。');
    void this.poll(this.generation,Date.now());
  }

  transferred(){
    if(!this.watching&&this.grant)this.watch();
  }

  async poll(generation,started){
    if(generation!==this.generation||!this.grant)return;
    try{
      const result=await accountApi('/api/rooms/'+this.room+'/desktop-transfer/status',{ticket:this.grant.ticket});
      if(generation!==this.generation)return;
      if(result.ready){
        this.cancel();
        await this.goodbye();
        this.attach(result);
        return;
      }
      if(Date.now()-started>15000)this.status('软件尚未连接。可以继续网页连麦，登录软件后会自动接管。');
    }catch(error){
      if(generation!==this.generation)return;
      if(error.status===410||error.status===409||error.status===404){
        this.status(error.message);
        const credentials=this.credentials;this.cancel();
        if(credentials)void this.ready(credentials);
        return;
      }
    }
    if(generation===this.generation)this.pollTimer=setTimeout(()=>void this.poll(generation,started),2200);
  }

  cancel(){
    ++this.generation;
    this.issuing=false;this.watching=false;this.grant=null;this.credentials=null;
    clearTimeout(this.reissue);clearTimeout(this.pollTimer);
    for(const link of this.links){link.removeAttribute('href');link.setAttribute('aria-disabled','true');}
  }
}
