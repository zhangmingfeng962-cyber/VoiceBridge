const byId=id=>document.getElementById(id);

export class VideoZoom {
  constructor(){
    this.dialog=byId('mediaZoom');
    this.stage=byId('mediaZoomStage');
    this.video=byId('mediaZoomVideo');
    this.fullscreen=byId('mediaZoomFullscreen');
    byId('mediaZoomToggle').onclick=()=>this.dialog.close();
    this.fullscreen.onclick=async()=>{
      if(!await this.toggleFullscreen(this.stage))byId('mediaZoomToggle').focus({preventScroll:true});
    };
    this.fullscreen.hidden=!document.fullscreenEnabled;
    this.dialog.onclick=event=>{if(event.target===this.dialog)this.dialog.close();};
    this.dialog.onclose=()=>{
      this.video.srcObject=null;
      this.anchor?.setAttribute('aria-expanded','false');
      if(this.anchor?.isConnected&&!this.anchor.hidden)this.anchor.focus({preventScroll:true});
      this.anchor=null;
    };
    document.addEventListener('fullscreenchange',()=>{
      const active=document.fullscreenElement===this.stage;
      this.fullscreen.setAttribute('aria-pressed',String(active));
      this.fullscreen.setAttribute('aria-label',active?'退出全屏':'全屏观看放大画面');
    });
  }
  show(anchor,source,title){
    if(this.dialog.open||!source.srcObject)return;
    this.anchor=anchor;
    byId('mediaZoomTitle').textContent=title;
    this.video.classList.toggle('mirrored',source.id==='cameraPreview');
    anchor.setAttribute('aria-expanded','true');
    this.dialog.showModal();
    this.sync(anchor,source);
  }
  sync(anchor,source){
    if(!this.dialog.open||this.anchor!==anchor)return;
    if(!source?.srcObject){this.dialog.close();return;}
    if(this.video.srcObject===source.srcObject)return;
    this.video.srcObject=source.srcObject;
    void this.video.play().catch(()=>{});
  }
  async toggleFullscreen(target){
    try{
      if(document.fullscreenElement===target)await document.exitFullscreen();
      else await target.requestFullscreen();
      return true;
    }catch{return false;}
  }
}
