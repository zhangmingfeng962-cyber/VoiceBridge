import {CameraView} from './camera-view.js';
import {ScreenShare} from './screen.js';
import {VideoZoom} from './video-zoom.js';
import {setToggle} from './uiverse-controls.js';
const byId=id=>document.getElementById(id);
const names={window:'软件窗口',monitor:'桌面／显示器',browser:'浏览器标签页'};

export class ScreenView{
  constructor({send,sound,setSound,setVolume,setSource,setListening,audioPressure,memberSlots}){
    Object.assign(this,{send,sound,setSound,setVolume,setSource,setListening,audioPressure});this.engine=null;this.joined=false;this.state={owner:null};
    this.zoom=new VideoZoom();
    this.cameras=new CameraView({send,displaySession:()=>this.engine?.session,displaySelecting:()=>!!this.engine?.selecting,audioPressure,memberSlots,zoom:this.zoom,onActivity:()=>this.render()});
    byId('screenStart').onclick=()=>{
      if(this.engine?.stream||this.engine?.selecting)this.engine.stop();
      else if(!this.cameras.selecting)void this.engine?.select();
    };
    byId('screenChange').onclick=()=>{if(!this.cameras.selecting)void this.engine?.select(true);};
    byId('screenPause').onclick=()=>void this.engine?.pause();
    byId('screenWatch').onclick=()=>this.engine?.setWatching(!this.engine.watching);
    byId('screenRetry').onclick=()=>this.engine?.setWatching(true);
    byId('screenQuality').onchange=()=>void this.engine?.quality(byId('screenQuality').value,byId('screenAuto').checked);
    byId('screenAuto').onchange=()=>void this.engine?.quality(byId('screenQuality').value,byId('screenAuto').checked);
    byId('screenSound').onclick=async()=>{try{await this.setSound(!this.sound().sharing);}catch(error){this.status(error.message);}this.syncSound();};
    byId('screenSoundGain').oninput=()=>{this.setVolume(Number(byId('screenSoundGain').value));this.syncSound();};
    byId('screenSource').onchange=()=>this.setSource(byId('screenSource').value);
    byId('screenListenGain').oninput=()=>{if(this.state.owner)this.setListening(this.state.owner,Number(byId('screenListenGain').value));this.syncSound();};
    byId('videoActivate').onclick=()=>this.send({type:'screen:activate'});
    byId('videoSettings').onclick=()=>byId('videoSettingsDialog').showModal();
    byId('closeVideoSettings').onclick=()=>byId('videoSettingsDialog').close();
    const stage=byId('screenStage'),zoomButton=byId('screenZoom');
    const expand=()=>{
      if(!document.fullscreenElement)
        this.zoom.show(zoomButton,byId('screenVideo'),this.state.self?'我的屏幕共享':this.state.name+' 的屏幕共享');
    };
    const fullscreen=async()=>{
      if(!byId('screenFullscreen').disabled&&!await this.zoom.toggleFullscreen(stage))this.status('当前浏览器无法全屏。可点击画面放大。');
    };
    zoomButton.onclick=expand;
    zoomButton.onkeydown=event=>{
      if(event.key.toLowerCase()==='f'){event.preventDefault();fullscreen();}
    };
    byId('screenCollapse').onclick=()=>{this.collapsed=!this.collapsed;this.render();};
    byId('screenFullscreen').onclick=()=>void fullscreen();
    document.addEventListener('fullscreenchange',()=>{const active=document.fullscreenElement===stage;byId('screenFullscreen').setAttribute('aria-pressed',String(active));byId('screenFullscreen').setAttribute('aria-label',active?'退出全屏':'全屏观看');byId('screenFullscreen').title=active?'退出全屏（Esc）':'全屏观看（F）';});
    byId('screenFit').onclick=()=>{const cover=byId('screenVideo').style.objectFit==='cover';byId('screenVideo').style.objectFit=cover?'contain':'cover';byId('screenFit').textContent=cover?'填满画面':'适应窗口';};
    this.render();
  }
  join(selfId){
    this.leave();this.memberId=selfId;this.joined=true;this.cameras.join(selfId);
    this.engine=new ScreenShare({selfId,send:this.send,otherSession:()=>this.cameras.session,onState:state=>{this.state=state;this.render();},onVideo:(stream,local)=>{
      const video=byId('screenVideo');video.srcObject=stream;video.muted=true;this.hasVideo=!!stream;this.localPreview=local;
      if(stream)void video.play().catch(()=>this.status('画面已收到，可点击“重连画面”重新播放'));this.render();
    },onStatus:message=>this.status(message),onMetrics:metric=>this.metrics(metric)});
    this.engine.audioPressure=this.audioPressure;this.render();
  }
  receive(message){
    if(message.type==='screen:standby'){
      const id=this.memberId;
      this.leave();this.memberId=id;this.standby=true;this.render();return;
    }
    if(message.type==='screen:hello'&&this.standby&&this.memberId)this.join(this.memberId);
    if(message.type==='screen:hello'||message.type==='screen:cameras'||message.cameraOwner)
      this.cameras.receive(message);
    if(message.type!=='screen:cameras'&&!message.cameraOwner)return this.engine?.receive(message);
  }
  resume(){this.engine?.resume();this.cameras.resume();}
  status(message){this.message=message;byId('screenStatus').textContent=message;}
  metrics(metric){
    if(!this.state.owner)return;
    const resolution=metric.width?` · ${metric.width} × ${metric.height} / ${metric.fps} 帧`:'';
    const limited=metric.limited==='cpu'?' · 设备编码负载偏高':metric.limited==='bandwidth'||metric.targetFps&&metric.targetFps<60?' · 当前帧率受网络或档位限制':'';
    byId('screenNetwork').textContent=(metric.owner?'发送':'接收')+' · '+(metric.relay?'服务器中继':'直连')+(metric.rttMs?' · 往返 '+metric.rttMs+' ms':'')+resolution+(metric.owner&&metric.bitrate?' · '+Math.round(metric.bitrate/1000)+' kbps':'')+limited;
  }
  syncSound(){
    const value=this.sound(),own=this.state.owner&&this.state.self;
    byId('screenOwnSound').hidden=!!this.state.owner&&!own;
    byId('screenViewerSound').hidden=!this.state.owner||own;
    setToggle(byId('screenSound'),value.sharing?'共享声音：开':'共享声音：关',!!value.sharing);
    byId('screenSound').disabled=!value.ready;
    if(document.activeElement!==byId('screenSoundGain'))byId('screenSoundGain').value=value.volume;
    byId('screenSoundGainValue').textContent=value.volume+'%';byId('screenSoundGain').disabled=!this.joined||!value.ready;
    const copy=byId('screenSource');
    byId('screenSourceWrap').hidden=!value.program;
    if(value.program){
      const source=byId('sourceSelect'),signature=JSON.stringify([...source.options].map(o=>[o.value,o.textContent]));
      if(copy.dataset.items!==signature){copy.replaceChildren(...[...source.options].map(o=>o.cloneNode(true)));copy.dataset.items=signature;}
      copy.value=value.sourceId;
    }
    copy.disabled=!value.program||!value.ready||byId('sourceSelect').disabled;
    byId('screenSoundHint').textContent=value.program?'选择一个程序作为共享声音。它与音乐共享使用同一通道。':'选择软件窗口并开启「共享应用音频」。也可在「我的音乐」分享标签页。';
    const listen=value.listening?.[this.state.owner]??100;
    if(document.activeElement!==byId('screenListenGain'))byId('screenListenGain').value=listen;
    byId('screenListenGainValue').textContent=listen+'%';
  }
  render(){
    const s=this.state,own=!!s.owner&&s.self,other=!!s.owner&&!own,ready=this.joined&&s.supported;
    byId('videoActivate').hidden=byId('videoStandby').hidden=!this.standby;
    byId('screenPanel').hidden=!s.owner;this.cameras.setDisplayVisible(!!s.owner&&(s.self||s.watching!==false));
    byId('screenStage').hidden=!s.owner||!!this.collapsed;byId('screenCollapse').hidden=!s.owner;byId('screenCollapse').textContent=this.collapsed?'展开预览':'收起预览';
    if(!s.owner)this.collapsed=false;
    const statusKey=!this.joined?'offline':!s.supported?'unsupported':s.session||'idle';if(this.statusKey!==statusKey){this.statusKey=statusKey;this.message='';}
    const compatible=typeof globalThis.RTCPeerConnection==='function',capture=!!navigator.mediaDevices?.getDisplayMedia;
    byId('screenStart').disabled=!ready||other||!compatible||!capture||this.cameras.selecting;
    setToggle(byId('screenStart'),s.selecting?'正在选择（可取消）':own?'屏幕共享：开':other?'屏幕共享：占用':'屏幕共享：关',own);
    byId('screenChange').hidden=byId('screenPause').hidden=!own;
    byId('screenChange').disabled=byId('screenPause').disabled=!own||s.selecting;
    setToggle(byId('screenPause'),s.paused?'恢复画面':'暂停画面',!!s.paused);
    byId('screenWatch').hidden=!other;byId('screenWatch').textContent=s.watching?'停止观看':'观看画面';
    byId('screenRetry').hidden=!other||s.paused;
    byId('screenQuality').disabled=!ready||other;byId('screenAuto').disabled=!ready||other;
    byId('screenQuality').value=s.mode||'clear';byId('screenAuto').checked=s.auto!==false;
    byId('screenOwner').textContent=s.owner?(own?'你正在共享':s.name+' 正在共享')+(s.surface?' · '+(names[s.surface]||'画面'):''):'';
    byId('screenLive').textContent=s.owner?(s.paused?'已暂停':'共享中'):'未共享';byId('screenLive').classList.toggle('paused',!!s.paused);
    byId('screenViewers').textContent=s.owner?(s.viewers?.length||0)+' 人观看':'';
    const placeholder=!s.owner||s.paused||!this.hasVideo||other&&!s.watching;
    byId('screenZoom').disabled=placeholder;
    this.zoom.sync(byId('screenZoom'),placeholder?null:byId('screenVideo'));
    byId('screenOverlay').hidden=!placeholder;
    byId('screenOverlayTitle').textContent=!s.owner?'把画面分享给房间里的朋友':s.paused?'共享已暂停':other&&!s.watching?'你已停止观看':'正在连接画面…';
    byId('screenOverlayDetail').textContent=!s.owner?'选择软件窗口或显示器，朋友无需重新加入房间。':s.paused?'恢复共享后继续观看，声音由独立开关控制。':other&&!s.watching?'语音和音乐仍可继续，随时点击“观看画面”。':'网络连通后自动显示；你可以继续讲话和听音乐。';
    byId('screenFullscreen').disabled=!s.owner||!document.fullscreenEnabled;
    byId('screenFit').disabled=!s.owner;
    const baseline=!this.joined?'':!s.supported?'正在连接房间画面…':!compatible?'此浏览器不支持实时视频。':'';
    byId('screenStatus').textContent=this.message||baseline;
    byId('screenRelay').textContent=ready?(s.relayAvailable?'支持跨网直连和服务器中继':'当前仅可尝试直连；公共屏幕中继尚未启用'):'';
    if(!s.owner)byId('screenNetwork').textContent='自动画质优先保障人声与音乐；网络往返时间不等于画面总延迟。';
    this.syncSound();
  }
  leave(){this.engine?.close();this.engine=null;this.cameras.leave();this.joined=false;this.standby=false;this.memberId=null;this.state={owner:null};this.hasVideo=false;byId('screenVideo').srcObject=null;this.render();}
}
