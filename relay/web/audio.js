export class BrowserAudio{
  musicSource=null;
  constructor(send,stats,status,runtime){this.runtime=runtime;if(runtime)runtime.oncodecerror=(kind,message)=>{this.stopCapture(kind);this.status(message);};this.send=send;this.onStats=stats;this.status=status;this.decoders=new Map();this.gains=new Map();this.capture=[null,null];this.captureRequests=[0,0];this.micEpoch=0;this.shareEpoch=0;this.pressed=false;this.networkConnected=true;this.options={microphone:false,noiseSuppression:true,microphoneGain:100,speakerGain:100,talkMode:'free',talkKey:86,autoBuffer:true,memberVoice:{},memberMusic:{}};}
  prepare(){
    if(this.context)return;
    if(!window.AudioContext)throw Error('当前浏览器不支持房间音频，请使用新版 Edge 或 Chrome');
    this.context=new AudioContext({sampleRate:48000,latencyHint:'interactive'});
    this.context.onstatechange=()=>this.onPlaybackBlocked?.(this.context?.state!=='running');
    void this.context.resume().catch(()=>{});
  }
  async start(){
    this.prepare();
    if(!window.AudioDecoder||!window.AudioEncoder)throw new Error('当前浏览器缺少实时音频编码，请使用新版 Edge / Chrome 或 Windows 客户端');
    for(const channels of [1,2])if(!(await AudioDecoder.isConfigSupported({codec:'opus',sampleRate:48000,numberOfChannels:channels})).supported)throw new Error('浏览器不支持 Opus 解码，请使用 Windows 客户端');
    await this.context.audioWorklet.addModule('/room-worklet.js');
    this.onPlaybackBlocked?.(this.context.state!=='running');
    this.mixer=new AudioWorkletNode(this.context,'voicebridge-room-mixer',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2]});this.mixer.connect(this.context.destination);if(this.runtime){const channel=new MessageChannel();this.mixer.port.postMessage({type:'runtimePort',port:channel.port1},[channel.port1]);this.runtime.attachMixer(channel.port2);}this.noticeGain=this.context.createGain();this.noticeGain.connect(this.context.destination);this.mixer.port.onmessage=({data})=>this.onStats(data);this.configure(this.options);
  }
  resumePlayback(){if(this.context)void this.context.resume().catch(()=>this.onPlaybackBlocked?.(true));}
  configure(options){this.options={...this.options,...options};if(this.noticeGain)this.noticeGain.gain.value=this.options.speakerGain/100;this.mixer?.port.postMessage({type:'master',value:this.options.speakerGain/100});this.mixer?.port.postMessage({type:'auto',value:this.options.autoBuffer});
    for(const [id,value] of Object.entries(this.options.memberVoice||{}))this.setGain(id,0,value);for(const [id,value] of Object.entries(this.options.memberMusic||{}))this.setGain(id,1,value);this.updateGate();this.capture[1]?.node.port.postMessage({enabled:this.networkConnected,gain:(this.options.musicGain??100)/100,epoch:this.shareEpoch});}
  setNetworkConnected(value){this.networkConnected=value;this.keyUp();this.micEpoch++;this.shareEpoch++;this.configure(this.options);}
  async noiseSuppression(value){
    this.options.noiseSuppression=!!value;const track=this.capture[0]?.stream.getAudioTracks()[0];
    if(!track)return {requested:!!value,actual:null};
    try{await track.applyConstraints({noiseSuppression:!!value,autoGainControl:false});}catch{}
    const actual=track.getSettings().noiseSuppression;
    return {requested:!!value,actual:typeof actual==='boolean'?actual:null};
  }
  notify(joined){
    if(!this.context||!this.noticeGain)return;const start=this.context.currentTime;
    for(const [n,frequency] of [660,joined?880:440].entries()){const oscillator=this.context.createOscillator(),gain=this.context.createGain(),at=start+n*.09;oscillator.frequency.value=frequency;gain.gain.setValueAtTime(0,at);gain.gain.linearRampToValueAtTime(.055,at+.01);gain.gain.linearRampToValueAtTime(0,at+.09);oscillator.connect(gain).connect(this.noticeGain);oscillator.start(at);oscillator.stop(at+.09);oscillator.onended=()=>{oscillator.disconnect();gain.disconnect();};}
  }
  setGain(id,kind,percent){this.runtime?.setGain(id,kind,percent);const key=id+':'+kind,value=percent/100;this.gains.set(key,value);this.mixer?.port.postMessage({type:'gain',key,value});}
  receive(frame){
    const key=frame.id+':'+frame.kind;let item=this.decoders.get(key);if(!item){
      item={last:-1,decoder:null};const channels=frame.kind===1?2:1;
      const decoder=new AudioDecoder({output:audio=>{try{if(!this.mixer)return;const planes=[];for(let c=0;c<audio.numberOfChannels;c++){const plane=new Float32Array(audio.numberOfFrames);audio.copyTo(plane,{planeIndex:c,format:'f32-planar'});planes.push(plane);}const samples=new Float32Array(audio.numberOfFrames*2);let peak=0;for(let n=0;n<audio.numberOfFrames;n++){samples[n*2]=planes[0][n];samples[n*2+1]=planes[Math.min(1,planes.length-1)][n];peak=Math.max(peak,Math.abs(samples[n*2]),Math.abs(samples[n*2+1]));}this.mixer.port.postMessage({type:'packet',key,samples:samples.buffer,arrival:performance.now(),gain:this.gains.get(key)??1,peak},[samples.buffer]);}finally{audio.close();}},error:()=>{if(this.decoders.get(key)?.decoder===decoder)this.decoders.delete(key);this.status('有一路音频已重置，正在等待下一帧');}});
      decoder.configure({codec:'opus',sampleRate:48000,numberOfChannels:channels});item.decoder=decoder;this.decoders.set(key,item);
    }
    if(frame.sequence<=item.last||item.decoder.decodeQueueSize>8)return;item.last=frame.sequence;item.decoder.decode(new EncodedAudioChunk({type:'key',timestamp:frame.sequence*20000,duration:20000,data:frame.opus}));
  }
  remove(id){this.runtime?.remove(id);this.mixer?.port.postMessage({type:'remove',id});for(const [key,item] of this.decoders)if(key.startsWith(id+':')){if(item.decoder.state!=='closed')item.decoder.close();this.decoders.delete(key);}}
  async inputs(){return (await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audioinput'&&d.deviceId!=='communications');}
  async microphone(enabled,deviceId=''){
    this.stopCapture(0);if(!enabled){this.options.microphone=false;return;}
    if(!navigator.mediaDevices?.getUserMedia)throw Error('此浏览器无法访问麦克风');
    const request=this.captureRequests[0];const stream=await navigator.mediaDevices.getUserMedia({audio:{...(deviceId?{deviceId:{exact:deviceId}}:{}),echoCancellation:true,noiseSuppression:this.options.noiseSuppression!==false,autoGainControl:false,channelCount:1},video:false});
    if(request!==this.captureRequests[0]||!this.context){stream.getTracks().forEach(t=>t.stop());return;}
    if(stream.getAudioTracks().some(t=>/cable|voicemeeter|stereo mix|立体声混音/i.test(t.label))){stream.getTracks().forEach(t=>t.stop());throw new Error('选到了虚拟输入，请选择真实麦克风');}
    await this.addCapture(0,stream,request);
    if(request===this.captureRequests[0]&&this.capture[0]){this.options.microphone=true;this.updateGate();}
  }
  async shareSource(surface){
    if(!navigator.mediaDevices?.getDisplayMedia)throw Error('此浏览器无法共享声音，请用 Windows 软件选程序');
    const previous=this.captureRequests[1],application=surface==='window';
    const stream=await navigator.mediaDevices.getDisplayMedia({
      video:{displaySurface:surface},
      audio:{suppressLocalAudioPlayback:false,...(application?{restrictOwnAudio:true}:{})},
      windowAudio:application?'window':'exclude',systemAudio:'exclude',monitorTypeSurfaces:'exclude',
      selfBrowserSurface:'exclude',surfaceSwitching:'exclude',preferCurrentTab:false
    });
    const stop=()=>stream.getTracks().forEach(track=>track.stop());
    if(previous!==this.captureRequests[1]||!this.context){stop();return;}
    const videos=stream.getVideoTracks(),sounds=stream.getAudioTracks(),video=videos[0],audio=sounds[0];
    const handle=video?.getCaptureHandle?.();
    // Chromium labels window-specific capture differently from the system-audio fallback.
    const isolated=application?audio?.label==='Application Audio':
      !/voicebridge/i.test(video?.label||'')&&!(handle?.origin===location.origin&&handle.handle==='voicebridge-room');
    if(videos.length!==1||sounds.length!==1||video.readyState!=='live'||audio.readyState!=='live'||
       video.getSettings().displaySurface!==surface||!isolated){
      stop();
      throw Error(application?'请选择「窗口」并开启「共享应用音频」。如果浏览器只有系统音频，请用 Windows 软件选程序。':'请选择其他浏览器标签页，并开启「共享标签页音频」。');
    }
    this.stopCapture(1);
    await this.addCapture(1,stream,this.captureRequests[1]);
    if(this.capture[1]?.stream!==stream)return;
    this.musicSource=surface;
    const ended=()=>{
      if(this.capture[1]?.stream!==stream)return;
      this.stopCapture(1);
      this.status(application?'软件声音共享已停止':'标签页声音共享已停止');
    };
    for(const track of stream.getTracks())track.onended=ended;
  }
  async addCapture(kind,stream,request){
    const channels=kind?2:1,config={codec:'opus',sampleRate:48000,numberOfChannels:channels,bitrate:kind?256000:48000,opus:{format:'opus',frameDuration:20000}};
    const valid=()=>request===this.captureRequests[kind]&&!!this.context;
    const cancel=()=>stream.getTracks().forEach(t=>t.stop());
    try{
    if(!(await AudioEncoder.isConfigSupported(config)).supported)throw new Error('浏览器不支持实时编码，请使用 Windows 客户端');
    if(!valid()){cancel();return;}
    const epoch=kind?this.shareEpoch:this.micEpoch,source=this.context.createMediaStreamSource(stream),node=new AudioWorkletNode(this.context,'voicebridge-room-capture',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[channels],channelCount:channels,channelCountMode:'explicit',processorOptions:{channels}});
    this.capture[kind]={stream,source,node};
    if(this.runtime){const channel=new MessageChannel();node.port.postMessage({type:'runtimePort',port:channel.port1},[channel.port1]);this.runtime.attachCapture(kind,channel.port2);}else throw Error('实时音频线程尚未就绪');
    source.connect(node).connect(this.context.destination);this.updateGate();node.port.postMessage({enabled:this.networkConnected&&(kind===1||this.gate()),gain:kind?(this.options.musicGain??100)/100:this.options.microphoneGain/100,epoch});
    for(const track of stream.getAudioTracks())track.onended=()=>{this.stopCapture(kind);this.status(kind?'共享已停止':'麦克风已断开');};
    }catch(error){cancel();if(valid())this.stopCapture(kind);throw error;}
  }
  gate(){return this.networkConnected&&this.options.microphone&&(this.options.talkMode==='free'||this.pressed);}
  keyDown(code){if(code===this.options.talkKey&&!this.pressed){this.pressed=true;this.micEpoch++;this.updateGate();}}
  keyUp(){if(this.pressed){this.pressed=false;this.micEpoch++;this.updateGate();}}
  updateGate(){this.runtime?.configure({microphone:this.options.microphone,sharing:!!this.options.sharing,talkMode:this.options.talkMode,pressed:this.pressed,micEpoch:this.micEpoch,shareEpoch:this.shareEpoch});const capture=this.capture[0];if(capture)capture.node.port.postMessage({enabled:this.gate(),gain:this.options.microphoneGain/100,epoch:this.micEpoch});}
  stopCapture(kind){this.captureRequests[kind]++;this.runtime?.stopCapture(kind);if(kind===0){this.micEpoch++;this.options.microphone=false;this.pressed=false;}else{this.shareEpoch++;this.musicSource=null;}const capture=this.capture[kind];this.capture[kind]=null;if(!capture)return;capture.source.disconnect();capture.node.disconnect();if(capture.encoder&&capture.encoder.state!=='closed')capture.encoder.close();for(const track of capture.stream.getTracks()){track.onended=null;track.stop();}}
  async stop(){this.stopCapture(0);this.stopCapture(1);for(const item of this.decoders.values())if(item.decoder.state!=='closed')item.decoder.close();this.decoders.clear();this.mixer?.disconnect();this.mixer=null;const old=this.context;if(old?.state==='running')this.notify(false);this.context=null;if(old){if(old.state==='running')await new Promise(resolve=>setTimeout(resolve,200));await old.close().catch(()=>{});}}
}
