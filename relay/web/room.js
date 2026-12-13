import {DesktopLaunch} from './desktop-launch.js';
import {desktopScheme} from './release-channel.js';
import {installControlEffects,refreshVolumeEffects,refreshSelectEffects} from './controls-effects.js';
import {decorateRoomEntry,setRoomEntryBusy,setToggle} from './uiverse-controls.js';
import {currentUser,loginRedirect,accountApi} from './auth-client.js';
import {RoomRuntime,RuntimeSocket} from './room-runtime.js';
import {hex,RoomCrypto} from './crypto.js';
import {BrowserAudio} from './audio.js';
import {membershipCues} from './room-events.js';
import {ScreenView} from './screen-view.js';
import {readPreferences,savePreferences,cleanNickname} from './preferences.js';
import {getRooms,renderRooms,publicAdmission,publicLink} from './lobby.js';
import {openRoom,takeRoomEntry} from './open-room.js';
import {readRecovery,saveRecovery} from './room-recovery.js';
import {RoomChatPanel} from './room-chat.js';
import {coverPicker,coverUrl} from './room-presets.js';
import {mountIcons,iconMarkup} from './room-icons.js';
const el=id=>document.getElementById(id),room=location.pathname.match(/^\/rooms?\/([a-f0-9]{32})$/)?.[1],parts=location.hash.slice(1).split('.');
let token=parts[0],key=parts[1],cipher=room&&/^[a-f0-9]{64}$/.test(parts[1]||'')?new RoomCrypto(room,parts[1]):null;
let paired=parts[2]==='desktop',nativeId=parts[3],controlToken=parts[4];
let entryKind=null,joinNonce=null;
const publicEntry=location.pathname.startsWith('/rooms/'),embedded=parts.includes('embedded'),media=embedded&&parts.includes('media');
if(media)document.documentElement.classList.add('embeddedMedia');
if(parts.includes('embedded'))document.documentElement.classList.add('embedded');
let roomInfo=null,currentServerRevision=0,lobbyRooms=[],programCapture=true;
const preferences=readPreferences();
const defaults=()=>({microphone:false,noiseSuppression:preferences.noiseSuppression,microphoneId:'',outputId:'',microphoneGain:100,speakerGain:parts.includes('silent')?0:100,talkMode:'free',talkKey:86,sharing:false,sourceId:'',musicGain:100,autoBuffer:true,memberVoice:{},memberMusic:{}});
let options=defaults(),socket,audio,selfId,connectionId,joined=false,epoch=0,revision=0,pendingRevision=0,controlSequence=0,stateSequence=-1,sendSequence=[0,0],sending=Promise.resolve(),receiving=Promise.resolve(),controlSending=Promise.resolve(),pendingFrames=0,bind=false,roster=[],seenMembers=false,micRequest=0,nativeReady=false,musicPending=null;
const cards=new Map(),lastReceived=new Map();
const runtime=new RoomRuntime();runtime.onnotice=message=>text(message);
const chat=new RoomChatPanel(el('chatForm'),el('chatMessages'),el('chatStatus'));
let restoredMicrophone=true,accountId=null,lastSpeakerGain=100;const accountChannel=window.BroadcastChannel?new BroadcastChannel('voicebridge.account'):null;if(accountChannel)accountChannel.onmessage=event=>{if(!paired&&accountId&&event.data?.userId!==accountId)void leave('登录账号已变化，请重新进入房间',true);};
const resumeStorage='voicebridge.resume:'+room;
function saveResume(){if(!paired&&memberResume)try{saveRecovery(sessionStorage,resumeStorage,accountId,memberResume,options,{token,key});}catch{}}
const text=message=>{el('status').textContent=message;};
const keyName=code=>code>=65&&code<=90?String.fromCharCode(code):code>=48&&code<=57?String.fromCharCode(code):code>=112&&code<=135?'F'+(code-111):({32:'空格',16:'Shift',17:'Ctrl',18:'Alt',9:'Tab'})[code]||'键 '+code;
const desktopColdLink=()=>publicEntry||roomInfo?.public?desktopScheme+'://join/'+room:desktopScheme+'://invite/'+encodeURIComponent(simpleInvite());
const simpleInvite=()=>(roomInfo?roomInfo.public:publicEntry)?publicLink(room):location.origin+'/room/'+room+'#'+token+'.'+key;
const controlIds=['microphone','noiseSuppression','talkMode','bindKey','micDevice','outputDevice','micGain','micDown','micUp','speakerToggle','speakerGain','speakerDown','speakerUp','sourceSelect','share','musicGain','autoBuffer'];
const musicModes=[
  {id:'window',name:'软件窗口'},
  {id:'browser',name:'浏览器标签页'},
  {id:'program',name:'Windows 程序列表'}
];
let musicMode='window',musicNotice='';
let memberResume=null,reconnectTimer,heartbeat,wireEpoch=0,recoveryStarted=0,retryCount=0,restoreController=false,skipMembershipCue=false;
const connectionState=(message,warn=false)=>{const badge=el('connectionBadge');badge.textContent=message;badge.classList.toggle('warn',warn);badge.dataset.phase=message==='已连接'?'connected':warn?'recovering':'idle';};
let lastUnderruns=0,audioPressureUntil=0;
const screenView=new ScreenView({
  memberSlots:id=>{
    const card=cards.get(id);
    return card&&{view:card.querySelector('.memberCamera'),details:card.querySelector('.memberCameraDetails')};
  },
  send:message=>{if(joined&&socket?.readyState===WebSocket.OPEN&&socket.bufferedAmount<32768)socket.send(JSON.stringify(message));},
  sound:()=>({sharing:options.sharing,sourceId:options.sourceId,volume:options.musicGain,program:paired,ready:paired?nativeReady&&programCapture:!!audio&&!musicPending&&!!navigator.mediaDevices?.getDisplayMedia,listening:options.memberMusic}),
  setSound:async value=>{
    if(!joined)return;
    if(paired){
      if(value&&!options.sourceId)throw Error('请先选择一个本机程序音源');
      options.sharing=value;changed();
    }else{
      if(value)musicMode='window';
      await toggleBrowserMusic(value?'window':audio?.musicSource);
    }
  },
  setVolume:value=>{options.musicGain=value;changed(false,{musicGain:value});},
  setSource:selectProgram,
  setListening:(id,value)=>{options.memberMusic[id]=value;changed(false,{memberMusic:{[id]:value}});},
  audioPressure:()=>performance.now()<audioPressureUntil||pendingFrames>4||(socket?.bufferedAmount||0)>16384
});
const desktopLaunch=new DesktopLaunch({
  room,status:text,links:[el('desktopJoin'),el('programLaunch')],
  goodbye:()=>leave('软件已接管，正在同步程序音源'),
  attach:result=>{
    paired=true;nativeId=result.memberId;controlToken=result.controlToken;
    el('desktopJoin').href=desktopColdLink();el('desktopJoin').removeAttribute('aria-disabled');
    void join();
  }
});
function enabled(value){for(const id of controlIds)el(id).disabled=!value;el('saveNickname').disabled=false;setRoomEntryBusy(el('join'),false);el('join').disabled=value;el('join').hidden=value;el('leave').disabled=!value;}
function refreshMusicControls(){
  const select=el('sourceSelect'),share=el('share'),capture=!!navigator.mediaDevices?.getDisplayMedia;
  const nativePicker=!paired&&musicMode==='program',playing=paired?options.sharing:!!audio?.musicSource;
  el('programLaunch').hidden=!nativePicker;el('clientHelp').hidden=!nativePicker;
  share.hidden=nativePicker;
  setToggle(share,musicPending?'正在选择音源…':playing?'音乐共享：开':'音乐共享：关',playing);
  if(paired){
    select.disabled=!joined||!nativeReady||!programCapture;
    share.disabled=select.disabled||(!options.sourceId&&!playing);
    if(!nativeReady)el('sourceHint').textContent='正在同步 Windows 软件的程序音源。';
    else if(!programCapture)el('sourceHint').textContent='此 Windows 版本不支持单独捕获程序声音。';
    return;
  }
  choices('sourceSelect',musicModes,musicMode);
  select.disabled=!joined||!!musicPending;share.disabled=!joined||!!musicPending||!capture;
  el('sourceHint').textContent=nativePicker?(joined?'连接同一账号的 Windows 软件后，可在这里选择发声程序。':'进入房间后可连接 Windows 软件。')
    :!capture?'此浏览器无法共享声音。请选择「Windows 程序列表」。':musicMode==='window'?'选择目标软件的窗口，勾选「共享应用音频」。':'选择正在播放音乐的标签页，开启标签页音频。';
  el('sourceStatus').textContent=musicNotice||(audio?.musicSource==='window'?'正在共享所选软件的声音':audio?.musicSource==='browser'?'正在共享所选标签页的声音':'');
}
function refreshControls(){
  setToggle(el('speakerToggle'),options.speakerGain>0?'收听：开':'收听：关',options.speakerGain>0,'speaker');
  setToggle(el('microphone'),micPending?'正在开启（点击取消）':options.microphone?'麦克风：开':'麦克风：关',options.microphone);
  setToggle(el('noiseSuppression'),options.noiseSuppression?'麦克风降噪：开':'麦克风降噪：关',options.noiseSuppression);
  for(const [id,name] of [['micGain','microphoneGain'],['speakerGain','speakerGain'],['musicGain','musicGain']]){if(document.activeElement!==el(id))el(id).value=options[name];el(id+'Value').textContent=Math.round(options[name])+'%';}
  el('talkMode').value=options.talkMode;el('bindKey').textContent=bind?'按下要设置的按键…':'说话键：'+keyName(options.talkKey);el('autoBuffer').checked=options.autoBuffer;
  el('pttHint').textContent=options.talkMode==='ptt'?(paired?'客户端运行时，游戏后台也可按住 '+keyName(options.talkKey)+' 说话。':'网页模式需保持页面焦点，按住 '+keyName(options.talkKey)+' 说话；切走页面会停止发送。'):'自由发言：麦克风开启后持续传送人声，讲话不会压低音乐。';
  el('outputWrap').hidden=!paired;refreshMusicControls();
  screenView.syncSound();
  refreshVolumeEffects();refreshSelectEffects();
}
function choices(id,items,selected,empty){const select=el(id),signature=JSON.stringify(items);if(select.dataset.signature!==signature){select.replaceChildren();if(empty){const option=document.createElement('option');option.value='';option.textContent=empty;select.append(option);}for(const item of items){const option=document.createElement('option');option.value=item.id;option.textContent=item.name+(item.active?' · 正在发声':'');select.append(option);}select.dataset.signature=signature;}select.value=selected;if(select.selectedIndex<0)select.selectedIndex=0;}
function applyGains(){
  audio?.configure(options);
  for(const member of roster){
    if(member.id===selfId)continue;
    const card=cards.get(member.id);
    if(!card)continue;
    const listening=(options.memberVoice[member.id]??100)>0;
    setToggle(card.querySelector('.memberListen'),listening?'人声收听：开':'人声收听：关',listening,'speaker');
    for(const [kind,field] of [[0,'memberVoice'],[1,'memberMusic']]){
      const value=options[field]?.[member.id]??100;
      const input=card.querySelector(`[data-kind="${kind}"]`),out=card.querySelector(`[data-value="${kind}"]`);
      if(document.activeElement!==input)input.value=value;
      out.textContent=Math.round(value)+'%';
    }
  }
  refreshVolumeEffects(el('members'));
}
function memberCard(id){
  const card=document.createElement('section');
  card.className='member';
  card.innerHTML=`
    <div class="memberVisual">
      <div class="memberCamera"></div>
      <div class="memberIdentity"><img class="memberAvatar" alt="" hidden><span class="memberInitial" aria-hidden="true"></span></div>
      <button class="memberMenuButton iconControl" type="button" aria-label="成员设置" title="成员设置" aria-expanded="false"><span data-icon="dots"></span></button>
    </div>
    <div class="memberInfo">
      <h3 class="memberName"></h3>
      <p class="memberStatus"></p>
      <div class="memberCameraDetails"></div>
      <progress class="memberLevel" max="1" value="0" aria-label="发言电平"></progress>
    </div>
    <div class="memberMenu" popover="auto">
      <div class="memberActions">
        <button type="button" class="mini memberListen">人声收听：开</button>
        <button type="button" class="mini kick">移出</button>
      </div>
      <div class="memberVolumes"></div>
      <a class="memberProfile" href="/account" target="_blank" rel="noopener" hidden>编辑我的资料</a>
    </div>`;
  mountIcons(card);
  const trigger=card.querySelector('.memberMenuButton'),menu=card.querySelector('.memberMenu');
  if(menu.showPopover){
    menu.addEventListener('toggle',event=>trigger.setAttribute('aria-expanded',String(event.newState==='open')));
    trigger.onclick=()=>{
      if(menu.matches(':popover-open')){menu.hidePopover();return;}
      const rect=trigger.getBoundingClientRect();
      menu.showPopover();
      menu.style.left=Math.max(8,Math.min(rect.right-menu.offsetWidth,innerWidth-menu.offsetWidth-8))+'px';
      menu.style.top=Math.max(8,Math.min(rect.bottom+6,innerHeight-menu.offsetHeight-8))+'px';
    };
  }else{
    menu.hidden=true;
    trigger.onclick=()=>{menu.hidden=!menu.hidden;trigger.setAttribute('aria-expanded',String(!menu.hidden));};
  }
  if(media)card.querySelector('.memberProfile').onclick=event=>{event.preventDefault();window.chrome?.webview?.postMessage({type:'openProfile'});};
  const level=card.querySelector('.memberLevel');level.hidden=!media;
  card.querySelector('.memberListen').onclick=()=>{
    const value=(options.memberVoice[id]??100)>0?0:100;
    options.memberVoice[id]=value;changed(false,{memberVoice:{[id]:value}});
  };
  card.querySelector('.kick').onclick=()=>{
    const member=roster.find(item=>item.id===id);
    if(!member||roomInfo?.ownerId!==selfId||!confirm('将 '+member.name+' 移出房间？'))return;
    if(media)window.chrome?.webview?.postMessage({type:'kickMember',id});
    else socket?.send(JSON.stringify({type:'member:kick',memberId:id}));
  };
  const volumes=card.querySelector('.memberVolumes');
  for(const [kind,title,field] of [[0,'此人人声','memberVoice'],[1,'此人音乐','memberMusic']]){
    const label=document.createElement('label'),output=document.createElement('output'),input=document.createElement('input');
    label.textContent=title;output.dataset.value=kind;label.append(output);
    input.type='range';input.min=0;input.max=kind===0?200:100;input.value=100;input.dataset.kind=kind;input.setAttribute('aria-label',title+'音量');
    input.oninput=()=>{
      const value=Number(input.value);options[field][id]=value;
      changed(false,{[field]:{[id]:value}});
    };
    volumes.append(label,input);
  }
  el('members').append(card);
  return card;
}
function members(){
  el('memberEmpty').hidden=roster.length>0;
  const mine=roster.find(m=>m.id===selfId);
  if(mine){if(document.activeElement!==el('nickname'))el('nickname').value=mine.name;savePreferences({nickname:mine.name});}
  const present=new Set(roster.map(m=>m.id));
  for(const [id,card] of cards)if(!present.has(id)){card.remove();cards.delete(id);audio?.remove(id);}
  for(const member of roster){
    const card=cards.get(member.id)||memberCard(member.id),self=member.id===selfId;
    cards.set(member.id,card);
    const avatar=card.querySelector('.memberAvatar'),initial=card.querySelector('.memberInitial'),name=card.querySelector('.memberName');
    if(member.avatarUrl&&avatar.getAttribute('src')!==member.avatarUrl)avatar.src=member.avatarUrl;
    avatar.hidden=!member.avatarUrl;initial.hidden=!!member.avatarUrl;initial.textContent=Array.from(member.name)[0]||'友';
    name.title=member.shortId?'账号 '+member.shortId:'';
    name.textContent=member.name+(self?'（你）':'');
    card.querySelector('.memberStatus').textContent=member.connected===false?'网络波动 · 正在重连':(member.microphone?'麦克风开启':'麦克风关闭')+(member.music?' · 正在共享 '+(member.source||'音乐'):'');
    card.querySelector('.memberActions').hidden=self;
    card.querySelector('.memberVolumes').hidden=self;
    card.querySelector('.memberProfile').hidden=!self;
    card.querySelector('.memberMenuButton').setAttribute('aria-label',member.name+'的设置');
    card.querySelector('.kick').hidden=self||roomInfo?.ownerId!==selfId;
    card.classList.toggle('off',!member.microphone&&!member.music);
  }
  el('onlineCount').textContent=roster.length+' / 8 人';
  screenView.cameras.mountTiles();
  applyGains();
}
function network(streams,decoded){const music=streams.filter(s=>s.id.endsWith(':1')),target=Math.max(0,...(music.length?music:streams).map(s=>s.targetMs));const under=streams.reduce((n,s)=>n+s.underruns,0);if(under>lastUnderruns)audioPressureUntil=performance.now()+8000;lastUnderruns=under;el('network').textContent=streams.length?(options.autoBuffer?'自动缓冲':'当前缓冲')+' · '+Math.round(target)+' ms'+(under?' · 曾等待补充缓冲 '+under+' 次':' · 连续接收中'):'等待其他成员发声或共享音乐';el('metrics').textContent='48 kHz · 立体声音乐 · Opus 20 ms 小帧'+(decoded!==undefined?' · 已解码 '+decoded+' 帧':' · 客户端独立播放');}
let gainPatches=false,queuedGains={},queuedConfig=false,settingsTimer,persistenceTimer;
function persistSoon(){
  clearTimeout(persistenceTimer);
  persistenceTimer=setTimeout(saveResume,150);
}
function sendController(message){
  const current=epoch,wire=wireEpoch,connection=connectionId;
  controlSending=controlSending.then(async()=>{
    if(current!==epoch||wire!==wireEpoch||socket?.readyState!==WebSocket.OPEN)return;
    const sealed=await cipher.sealControl(selfId,connection,controlSequence++,message);
    if(current===epoch&&wire===wireEpoch&&socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify(sealed));
  }).catch(()=>text('控制发送失败，请重新打开客户端的控制页'));
}
function flushOptions(){
  clearTimeout(settingsTimer);
  settingsTimer=null;
  if(!joined||!paired||!queuedConfig&&!Object.keys(queuedGains).length)return;
  const message=queuedConfig||!gainPatches
    ?{action:'configure',revision:pendingRevision,options:structuredClone(options),baseRevision:currentServerRevision}
    :{action:'gains',revision:pendingRevision,gains:queuedGains};
  queuedConfig=false;queuedGains={};
  sendController(message);
}
function changed(immediate=false,delta=null){
  persistSoon();refreshControls();applyGains();
  if(!joined)return;
  if(media){
    if(delta)window.chrome?.webview?.postMessage({type:'memberGains',gains:delta});
    return;
  }
  if(!paired){sendFlags();return;}
  if(immediate&&gainPatches&&!options.microphone){
    pendingRevision=++revision;
    sendController({action:'mute',revision:pendingRevision});
    return;
  }
  pendingRevision=++revision;
  if(delta&&gainPatches){
    for(const [key,value] of Object.entries(delta))queuedGains[key]=typeof value==='object'?{...queuedGains[key],...value}:value;
  }else queuedConfig=true;
  if(immediate)flushOptions();
  else if(!settingsTimer)settingsTimer=setTimeout(flushOptions,70);
}
function sendFlags(){
  if(socket?.readyState!==WebSocket.OPEN||paired)return;
  const source=options.sharing?(audio?.musicSource==='window'?'软件声音':'浏览器标签页'):'';
  const flags=JSON.stringify({type:'flags',microphone:options.microphone,music:options.sharing,source});
  if(flags!==lastFlags){lastFlags=flags;socket.send(flags);}
}
function sendAudio(kind,opus,captureEpoch){
  if(!joined||paired||pendingFrames>=8||socket?.readyState!==WebSocket.OPEN||socket.bufferedAmount>16384)return;const current=epoch,wire=wireEpoch,created=performance.now();pendingFrames++;
  sending=sending.then(async()=>{if(current!==epoch||wire!==wireEpoch||performance.now()-created>120||!audio)return;if(kind===0&&(!options.microphone||captureEpoch!==audio.micEpoch)||kind===1&&(!options.sharing||captureEpoch!==audio.shareEpoch))return;const packet=await cipher.sealAudio(kind,selfId,sendSequence[kind]++,opus);if(current===epoch&&wire===wireEpoch&&socket?.readyState===WebSocket.OPEN&&(kind===1?captureEpoch===audio?.shareEpoch:captureEpoch===audio?.micEpoch))socket.send(packet);}).catch(()=>text('音频发送遇到网络波动，正在等待恢复')).finally(()=>pendingFrames--);
}
async function handleState(message,current,connection=connectionId){if(connection!==connectionId||message.sequence<=stateSequence)return;const state=await cipher.openState(selfId,connection,message);if(!state||current!==epoch||connection!==connectionId)return;stateSequence=message.sequence;currentServerRevision=state.configurationRevision||0;gainPatches=state.gainPatches===true;programCapture=state.programCapture!==false;if(!nativeReady){nativeReady=true;for(const id of controlIds)el(id).disabled=false;}
  if(restoreController){restoreController=false;if(!state.nativeControls)changed();}
  if(state.controlNotice)text(state.controlNotice);
  if((state.appliedRevision??0)>=pendingRevision){options={...defaults(),...state.options,memberVoice:state.options.memberVoice||{},memberMusic:state.options.memberMusic||{}};refreshControls();applyGains();}
  el('noiseSuppression').disabled=state.noiseSuppressionAvailable!==true;el('noiseHint').textContent=state.noiseSuppressionAvailable===true?'降噪只处理你的麦克风，音乐保持独立传送。':'当前客户端未提供降噪，请更新到 0.11.0；原有语音与音乐仍可使用。';
  choices('micDevice',state.microphones,options.microphoneId,'系统默认麦克风');choices('outputDevice',state.outputs,options.outputId,'默认听音设备');choices('sourceSelect',state.sources,options.sourceId,'选择一个发声程序');el('micLevel').style.width=Math.min(100,state.microphonePeak*100)+'%';el('overload').hidden=state.speakerPeak<=1&&state.microphonePeak<=1;el('sourceStatus').textContent=state.status;network(state.streams||[]);el('sourceHint').textContent='本机检测到 '+state.sources.length+' 个音源，列表每两秒更新。只共享你选择的程序。';
  refreshMusicControls();screenView.syncSound();refreshSelectEffects();
}
let pendingNickname=null,joining=false,micPending=false,lastFlags=null;
export async function join(fromGesture=false){
  if(joined||socket||joining)return;joining=true;el('join').disabled=true;setRoomEntryBusy(el('join'),true);
  let startingAudio=null;
  try{
  if(!paired){
    startingAudio=new BrowserAudio(sendAudio,data=>network(data.streams,data.decoded),message=>{
      text(message);options.microphone=!!audio?.capture[0]&&audio.options.microphone;if(!audio?.capture[1])options.sharing=false;
      refreshControls();sendFlags();
    },runtime);
    if(fromGesture)startingAudio.prepare();
  }
  if(!paired||!embedded){try{const user=await currentUser();accountId=user.id;el('nickname').value=user.nickname;}catch(error){if(error.status===401){loginRedirect();return;}text(error.message);return;}}
  let recovery=null;try{if(!paired)recovery=readRecovery(sessionStorage,resumeStorage,accountId);}catch{}
  if(recovery){options={...options,...recovery.options,microphone:false,sharing:false};if(!cipher&&recovery.admission){token=recovery.admission.token;key=recovery.admission.key;cipher=new RoomCrypto(room,key);}refreshControls();}
   if(publicEntry&&!recovery){try{const admission=await publicAdmission(room);token=admission.token;key=admission.key;cipher=new RoomCrypto(room,key);}catch(error){if(error.status===401){loginRedirect();return;}text(error.message);return;}}
  if(!room||!cipher||!/^[a-f0-9]{64}$/.test(token||'')){text('请打开完整的房间邀请');return;}
  const current=++epoch;seenMembers=false;recoveryStarted=0;retryCount=0;memberResume=recovery?.value||null;restoredMicrophone=recovery?recovery.microphone:true;el('join').disabled=true;connectionState('正在连接');text(recovery?'正在恢复房间与声音设置…':'正在进入音乐房间，入房后自动开启麦克风…');
  try{
    if(startingAudio){
      audio=startingAudio;
      audio.onPlaybackBlocked=blocked=>{el('resumeAudio').hidden=!blocked;};
      audio.options={...audio.options,...options};await audio.start();
    }
    if(current!==epoch)return;openSocket(current);
  }catch(error){if(current===epoch)await leave(error.message||'无法开启房间音频');}
  }catch(error){text(error.message||'无法开启房间音频');}
  finally{
    if(startingAudio&&startingAudio!==audio&&startingAudio.context)await startingAudio.stop();
    joining=false;
     if(!joined&&!socket){el('join').disabled=false;setRoomEntryBusy(el('join'),false);if(entryKind==='create')decorateRoomEntry(el('join'),'重试入房');}
  }
}
function networkLost(ws,code=1006){
  if(socket!==ws)return;ws.cleanup?.();socket=null;wireEpoch++;ws.onclose=null;ws.onmessage=null;try{ws.close(4008,'Reconnecting');}catch{}
  if(code===4014&&!paired){audio?.setNetworkConnected(false);desktopLaunch.transferred();return;}
  if(code===4010&&!paired){memberResume=null;selfId=null;lastReceived.clear();audio?.keyUp();}
  const reason={4001:'此连接已由新的控制页或连接接管',4003:'登录或房间权限已失效，请重新登录后进入',4004:'房间已关闭或邀请已过期',4009:'房间已满，最多 8 人',4011:'你已被移出房间',4012:'此账号已在另一窗口或设备加入该房间，原连接仍可使用',4015:'服务器的房间额度已满，请等其他房间空闲后重试',4016:'邀请已过期或无效，请让朋友重新发送'}[code];
  if(reason){void leave(reason);return;}
  if(!joined){void leave(entryKind==='create'?'房间已创建，入房连接超时。请使用「重试入房」。':'入房连接超时，请检查网络后重试');return;}
  audio?.setNetworkConnected(false);recoveryStarted ||= Date.now();restoreController=paired;
  connectionState('正在重连',true);text('网络波动，正在自动重连。关麦和音量选择会保留；退出可停止重试。');
  const wait=Math.min(5000,500*2**Math.min(retryCount++,4))*(.8+Math.random()*.2),current=epoch;
  clearTimeout(reconnectTimer);reconnectTimer=setTimeout(async()=>{reconnectTimer=null;if(current!==epoch||!joined)return;try{if(!paired&&!memberResume&&roomInfo?.public){const admission=await publicAdmission(room);if(current!==epoch||!joined)return;token=admission.token;key=admission.key;cipher=new RoomCrypto(room,key);}openSocket(current);}catch(error){if(current===epoch&&joined)await leave(error.message||'入房权限已失效');}},wait);
}
function openSocket(current){
  if(current!==epoch)return;
  let hostToken;
  try{hostToken=sessionStorage.getItem('voicebridge-owner:'+room);}catch{}
  if(!paired)joinNonce??=hex(crypto.getRandomValues(new Uint8Array(16)));
  const request=paired?{type:'join',version:4,videoVersion:2,videoHandoff:true,chatVersion:media?undefined:2,role:media?'media':'controller',memberId:nativeId,controlToken,controlOnly:parts.includes('controls')}:{type:'join',version:4,videoVersion:2,chatVersion:2,role:'browser',knownPublicRoom:publicEntry,token,name:cleanNickname(el('nickname').value)||'朋友',hostToken,canResume:true,joinNonce,...(memberResume?{resume:memberResume}:{})};
  const ws=new RuntimeSocket((location.protocol==='https:'?'wss:':'ws:')+'//'+location.host+'/api/rooms/'+room+'/voice',runtime,room,key,media?'media':paired?'controller':'browser',embedded,request);socket=ws;ws.binaryType='arraybuffer';let pending=0,lastSeen=Date.now();
  const timeout=setTimeout(()=>networkLost(ws),22000);
  ws.cleanup=()=>{clearTimeout(timeout);};
  ws.onreconnecting=()=>{
    if(current!==epoch)return;
    audio?.setNetworkConnected(false);
    chat.connectionLost('正在重连，恢复后可以继续发消息');
    if(!paired)desktopLaunch.cancel();
    connectionState('正在重连',true);text('网络波动，后台正在恢复连接。关麦与音量选择会保留。');
    if(paired&&window.chrome?.webview)window.chrome.webview.postMessage({type:'refreshAttachment'});
  };
  ws.onresume=value=>{memberResume=value;saveResume();};
  ws.onopen=()=>{if(current!==epoch||socket!==ws)ws.close();};
  ws.onmessage=event=>{
    if(current!==epoch||socket!==ws)return;lastSeen=Date.now();
    if(event.data instanceof ArrayBuffer){if(paired||pending>=24)return;pending++;const wire=wireEpoch;receiving=receiving.then(async()=>{const frame=await cipher.openAudio(event.data);if(current!==epoch||wire!==wireEpoch||frame.id===selfId||!roster.some(m=>m.id===frame.id))return;const identity=frame.id+':'+frame.kind;if(frame.sequence<=(lastReceived.get(identity)??-1))return;lastReceived.set(identity,frame.sequence);audio?.receive(frame);}).catch(()=>text('有一路音频未能解密，请确认完整邀请来自同一房间')).finally(()=>pending--);return;}
    let message;try{message=JSON.parse(event.data);}catch{return;}
    if(message.type==='welcome'){
      clearTimeout(timeout);try{sessionStorage.removeItem('voicebridge-owner:'+room);}catch{}entryKind=null;const wasJoined=joined,sameMember=joined&&selfId===message.id;skipMembershipCue=message.resumed===true;joined=true;selfId=message.id;
      if(message.resumeToken)memberResume={memberId:selfId,token:message.resumeToken};
      if(paired){connectionId=message.connectionId;stateSequence=-1;controlSequence=0;revision=pendingRevision=0;nativeReady=false;gainPatches=false;clearTimeout(settingsTimer);settingsTimer=null;queuedGains={};queuedConfig=false;}
      retryCount=0;recoveryStarted=0;enabled(true);audio?.setNetworkConnected(true);refreshControls();
      if(!sameMember)screenView.join(selfId);else screenView.resume();lastFlags=null;
      if(media)window.chrome?.webview?.postMessage({type:"mediaReady"});
      if(!media)chat.connected(cipher,selfId,ws,message.chatVersion);
      connectionState('已连接');text(paired?'客户端已连接 · 本页控制房间，不重复播放声音':wasJoined?'连接已恢复，保留原有声音与音量设置':'已进入房间 · 正在开启麦克风');
      if(pendingNickname){ws.send(JSON.stringify({type:'rename',name:pendingNickname}));pendingNickname=null;}
      el('nickname').disabled=false;
      if(paired){for(const id of controlIds)el(id).disabled=true;setToggle(el('microphone'),'正在同步麦克风…',options.microphone);el('roomHint').textContent='本机专属控制页。昵称会记住，邀请朋友请使用“邀请朋友”。';}
      else{
        joinNonce=null;
        if(message.chatVersion)ws.send(JSON.stringify({type:'welcome:ack'}));
        if(memberResume)void desktopLaunch.ready({id:selfId,resumeToken:memberResume.token,token,key});
        if(!wasJoined){void setBrowserMicrophone(restoredMicrophone);void refreshMicrophones();}else sendFlags();
      }
    }
    if(!media&&message.type?.startsWith('chat:'))chat.receive(message);
    if(message.type==='room'){roomInfo=message;el('roomName').textContent=message.name;el('manageRoom').hidden=message.ownerId!==selfId;showCurrentCover(message);if(!joined||paired){el('desktopJoin').href=desktopColdLink();el('desktopJoin').removeAttribute('aria-disabled');}members();}
    if(message.type==='room:error')text(message.error);if(message.type==='invitation')token=message.token;
    if(message.type==='desktopConnection'){connectionState(message.connected?'已连接':'客户端正在重连',!message.connected);if(!message.connected)text('Windows 客户端正在重连，音量与开关仍可调整；恢复后同步最新选择。');}
    if(typeof message.type==='string'&&message.type.startsWith('screen:'))void screenView.receive(message);
    if(message.type==='members'){if(!paired&&!skipMembershipCue)for(const cue of membershipCues(roster,message.members,seenMembers))audio?.notify(cue);skipMembershipCue=false;seenMembers=true;roster=message.members;members();}
    if(message.type==='state'&&paired){const connection=connectionId;receiving=receiving.then(()=>handleState(message,current,connection)).catch(()=>text('本机控制状态解密失败，请从客户端重新打开控制页'));}
  };
  ws.onclose=event=>{ws.cleanup();if(current===epoch)networkLost(ws,event.code);};
  ws.onerror=()=>{if(current===epoch&&socket===ws)text('正在等待网络恢复…');};
}
async function leave(message='已退出房间',explicit=false){
  clearTimeout(reconnectTimer);reconnectTimer=null;clearInterval(heartbeat);recoveryStarted=0;memberResume=null;try{sessionStorage.removeItem(resumeStorage);}catch{}
  desktopLaunch.cancel();if(media)window.chrome?.webview?.postMessage({type:"mediaUnavailable"});
  if(explicit)joinNonce=null;
  if(explicit&&paired&&!media&&joined&&socket?.readyState===WebSocket.OPEN){try{socket.send(JSON.stringify(await cipher.sealControl(selfId,connectionId,controlSequence++,{action:'leave'})));}catch{}}
  screenView.leave();epoch++;wireEpoch++;micRequest++;micPending=false;musicPending=null;musicNotice='';lastFlags=null;nativeReady=false;restoreController=false;joined=false;seenMembers=false;lastUnderruns=0;audioPressureUntil=0;clearTimeout(settingsTimer);settingsTimer=null;clearTimeout(persistenceTimer);queuedGains={};queuedConfig=false;
  const old=socket;socket=null;if(old){old.cleanup?.();old.onclose=null;if(!paired&&old.readyState===WebSocket.OPEN)old.send(JSON.stringify({type:'leave'}));old.close();}
  const oldAudio=audio;audio=null;if(oldAudio)await oldAudio.stop();el('resumeAudio').hidden=true;options={...options,microphone:false,sharing:false};roster=[];members();selfId=null;lastReceived.clear();chat.reset();enabled(false);if(entryKind==='create'&&!explicit)decorateRoomEntry(el('join'),'重试入房');el('nickname').disabled=false;refreshControls();if(!paired)desktopLaunch.cold(desktopColdLink());connectionState('尚未连接');text(message);
}
async function refreshMicrophones(){if(paired||!audio)return;try{const devices=await audio.inputs();choices('micDevice',devices.map(d=>({id:d.deviceId,name:d.label||'麦克风（开启权限后显示名称）'})),options.microphoneId,'系统默认麦克风');}catch{}}
el('join').addEventListener('click',()=>void join(true));el('leave').addEventListener('click',()=>void leave('已退出房间',true));el('invite').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(simpleInvite());text('入房邀请已复制，不包含你的本机控制权限');}catch{text('请使用 Windows 客户端的“邀请朋友”按钮复制');}});
async function setBrowserMicrophone(enabled){
  if(!joined||!audio)return;
  const request=++micRequest,current=epoch,engine=audio;
  micPending=enabled;options.microphone=false;refreshControls();sendFlags();
  if(enabled)text('正在开启麦克风，请允许浏览器使用设备');
  try{
    await engine.microphone(enabled,options.microphoneId);
    if(request!==micRequest||current!==epoch)return;
    micPending=false;options.microphone=engine.options.microphone;changed();
    void refreshMicrophones();
    text(options.microphone?'麦克风已开启':enabled?'麦克风尚未开启，请重试':'麦克风已关闭');
  }catch(error){
    if(request!==micRequest||current!==epoch)return;
    micPending=false;options.microphone=false;changed();
    text(error.name==='NotAllowedError'?'麦克风权限未开启。请在地址栏允许麦克风后重试。':error.name==='NotFoundError'?'未找到麦克风，连接设备后可重试。':'麦克风未开启：'+error.message+'。可继续收听。');
  }
}
el('microphone').addEventListener('click',()=>{if(!joined)return;if(paired){options.microphone=!options.microphone;changed(true);}else{audio?.resumePlayback();void setBrowserMicrophone(!micPending&&!options.microphone);}});
el('saveNickname').addEventListener('click',()=>{const name=cleanNickname(el('nickname').value);if(!name){text('请输入昵称后保存');return;}el('nickname').value=name;const saved=savePreferences({nickname:name});if(joined){if(socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'rename',name}));else pendingNickname=name;}el('nickname').blur();text(saved?'昵称已保存，下次自动填写':'昵称已更新；当前浏览器无法保存到本机');});
el('noiseSuppression').addEventListener('click',async()=>{options.noiseSuppression=!options.noiseSuppression;savePreferences({noiseSuppression:options.noiseSuppression});changed();if(!paired&&audio){const result=await audio.noiseSuppression(options.noiseSuppression);el('noiseHint').textContent=result.actual===result.requested?'麦克风降噪已'+(result.actual?'开启':'关闭')+'；音乐不受影响。':result.actual===null?'降噪选择已保存；浏览器未报告实际状态，支持情况取决于设备。':'浏览器未接受全部降噪设置，可使用 Windows 客户端。';}});
el('nickname').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();if(joined)el('saveNickname').click();}});
for(const [id,name] of [['micGain','microphoneGain'],['speakerGain','speakerGain'],['musicGain','musicGain']])el(id).addEventListener('input',()=>{options[name]=Number(el(id).value);changed(false,{[name]:options[name]});});
for(const [button,input,delta] of [['micDown','micGain',-10],['micUp','micGain',10],['speakerDown','speakerGain',-10],['speakerUp','speakerGain',10]])el(button).addEventListener('click',()=>{const range=el(input);range.value=Math.min(Number(range.max),Math.max(0,Number(range.value)+delta));range.dispatchEvent(new Event('input'));});
el('talkMode').addEventListener('change',()=>{options.talkMode=el('talkMode').value;el('talkMode').blur();audio?.keyUp();changed();});el('bindKey').addEventListener('click',()=>{bind=true;refreshControls();});
document.addEventListener('keydown',event=>{if(bind){event.preventDefault();const key=event.keyCode;if(key>=8&&key<=254){options.talkKey=key;bind=false;changed();}return;}const editing=event.target.tagName==='TEXTAREA'||event.target.tagName==='SELECT'||event.target.tagName==='INPUT'&&!['range','checkbox','button'].includes(event.target.type);if(!paired&&joined&&!editing){if(options.talkMode==='ptt'&&event.keyCode===options.talkKey)event.preventDefault();audio?.keyDown(event.keyCode);}});document.addEventListener('keyup',event=>{if(event.keyCode===options.talkKey){if(options.talkMode==='ptt')event.preventDefault();audio?.keyUp();}});window.addEventListener('blur',()=>audio?.keyUp());
el('micDevice').addEventListener('change',async()=>{options.microphoneId=el('micDevice').value;if(!paired&&options.microphone){await audio.microphone(false);options.microphone=false;text('已切换输入设备，请主动重新开启麦克风');}changed();});el('outputDevice').addEventListener('change',()=>{options.outputId=el('outputDevice').value;changed();});
function selectProgram(value){
  if(options.sourceId===value)return;
  options.sourceId=value;options.sharing=false;changed();
}
el('sourceSelect').addEventListener('change',()=>{
  const value=el('sourceSelect').value;
  if(paired){selectProgram(value);return;}
  if(!musicModes.some(mode=>mode.id===value))return;
  musicMode=value;musicNotice='';
  if(audio?.musicSource){audio.stopCapture(1);options.sharing=false;}
  changed();
});
el('share').addEventListener('click',()=>{
  if(paired){options.sharing=!options.sharing;changed();return;}
  if(musicMode==='program')return;
  const engine=audio;
  void toggleBrowserMusic(engine?.musicSource||musicMode).catch(error=>{
    if(audio!==engine)return;
    musicNotice=error.name==='NotAllowedError'?'尚未选择要共享的音源。':error.message;
    refreshMusicControls();
  });
});
async function toggleBrowserMusic(source){
  if(!source||!joined||!audio||musicPending)return;
  const current=audio;
  musicPending=source;musicNotice='';refreshControls();
  try{
    if(current.musicSource===source)current.stopCapture(1);
    else await current.shareSource(source);
  }finally{
    if(audio===current){
      musicPending=null;
      options.sharing=!!current.musicSource;
      changed();
    }
  }
}
if(media&&window.chrome?.webview)window.chrome.webview.addEventListener('message',({data})=>{
  if(data?.type==='showScreen'){
    const button=data.panel==='camera'?el('openCamera'):el('openScreen');
    button.click();
    return;
  }
  if(data?.type!=='nativeMembers')return;
  options.memberVoice=data.voice||{};options.memberMusic=data.music||{};applyGains();
  for(const [id,card] of cards){const peak=Number(data.levels?.[id]||0);card.querySelector('.memberLevel').value=Math.max(0,Math.min(1,peak));}
});
el('speakerToggle').onclick=()=>{if(options.speakerGain>0){lastSpeakerGain=options.speakerGain;options.speakerGain=0;}else options.speakerGain=lastSpeakerGain||100;changed(false,{speakerGain:options.speakerGain});};
el('autoBuffer').addEventListener('change',()=>{options.autoBuffer=el('autoBuffer').checked;changed();});
try{navigator.mediaDevices?.setCaptureHandleConfig?.({handle:'voicebridge-room',exposeOrigin:true,permittedOrigins:[location.origin]});}catch{}
window.addEventListener('pagehide',()=>{saveResume();audio?.keyUp();screenView.leave();socket?.close(1001,'Page hidden');void audio?.stop();});window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});el('nickname').value=preferences.nickname;enabled(false);refreshControls();if(paired){el('nickname').value='本机客户端';decorateRoomEntry(el('join'),'连接本机控制');}
el('invite').disabled=!room||!publicEntry&&(!cipher||!/^[a-f0-9]{64}$/.test(token||''));
if(paired)void join();
else void currentUser().then(user=>{accountId=user.id;el('nickname').value=user.nickname;savePreferences({nickname:user.nickname});entryKind=takeRoomEntry(room);try{if(entryKind||readRecovery(sessionStorage,resumeStorage,accountId))void join();}catch{if(entryKind)void join();}}).catch(error=>{if(error.status===401)loginRedirect();else text(error.message);});

el('resumeAudio').onclick=()=>audio?.resumePlayback();

desktopLaunch.cold(desktopColdLink());
el('audioSettings').onclick=()=>el('settingsDialog').showModal();el('closeSettings').onclick=()=>el('settingsDialog').close();
const managedCover=coverPicker(el('managedCover'));
el('manageRoom').onclick=()=>{if(!roomInfo||roomInfo.ownerId!==selfId)return;el('managedName').value=roomInfo.name;el('managedPublic').checked=roomInfo.public;managedCover.select(roomInfo.coverId);el('manageDialog').showModal();};
el('closeManage').onclick=()=>el('manageDialog').close();
el('saveRoom').onclick=()=>{if(socket?.readyState!==WebSocket.OPEN)return;socket.send(JSON.stringify({type:'room:update',name:el('managedName').value,coverId:managedCover.value,public:el('managedPublic').checked,publicKey:el('managedPublic').checked?key:undefined}));el('manageDialog').close();};
let switchingRoom=false;
async function refreshRoomLobby(){try{lobbyRooms=await getRooms();if(!switchingRoom){filterRoomLobby();renderRoomRail();el('roomLobbyStatus').textContent=lobbyRooms.length+' 个公开房间';}}catch(error){if(!switchingRoom)el('roomLobbyStatus').textContent=error.message+'，当前连麦继续。';}}
function showCurrentCover(entry){
  const url=coverUrl(entry.coverId),button=el('navCurrent');
  button.title=entry.name;button.setAttribute('aria-label','当前房间 · '+entry.name);
  if(!url)return;
  let image=button.querySelector('img');
  if(!image){image=document.createElement('img');image.alt='';button.replaceChildren(image);}
  if(image.getAttribute('src')!==url)image.src=url;
}
function renderRoomRail(){
  el('roomRailRooms').replaceChildren(...lobbyRooms.filter(entry=>entry.id!==room).map(entry=>{
    const button=document.createElement('button'),url=coverUrl(entry.coverId);
    button.type='button';button.className='iconControl';button.title=entry.name;button.setAttribute('aria-label',entry.name);
    button.disabled=entry.canJoin===false||entry.count>=entry.capacity;
    if(url){const image=document.createElement('img');image.src=url;image.alt='';button.append(image);}
    else button.innerHTML=iconMarkup('room');
    button.onclick=()=>void switchRoom(entry.id,button);
    return button;
  }));
}
function filterRoomLobby(){
  if(switchingRoom)return;
  const query=el('roomSearch').value.trim().toLocaleLowerCase();
  renderRooms(el('lobbyRooms'),lobbyRooms.filter(r=>(r.name+' '+r.ownerName).toLocaleLowerCase().includes(query)),switchRoom);
}
async function switchRoom(id,button){
  if(switchingRoom)return;
  if(joined&&id===room){el('hideLobby').click();return;}
  if(joined&&!confirm('进入其他房间将离开当前房间，是否切换？'))return;
  switchingRoom=true;button.disabled=true;if(button.classList.contains('vb-enter'))setRoomEntryBusy(button,true);el('roomLobbyStatus').textContent='';
  try{await leave('正在切换房间',true);await openRoom(publicLink(id));}
  catch(error){switchingRoom=false;button.disabled=false;if(button.classList.contains('vb-enter'))setRoomEntryBusy(button,false);el('roomLobbyStatus').textContent=error.message;}
}
el('showLobby').onclick=event=>{event.preventDefault();el('roomWorkspace').hidden=true;el('roomLobby').hidden=false;void refreshRoomLobby();};el('hideLobby').onclick=()=>{el('roomWorkspace').hidden=false;el('roomLobby').hidden=true;};el('roomSearch').oninput=filterRoomLobby;
el('navLobby').onclick=()=>el('showLobby').click();el('navCurrent').onclick=()=>el('hideLobby').click();
const mobileTabs=[...document.querySelectorAll('[data-mobile-room]')];
for(const tab of mobileTabs)tab.onclick=()=>{
  const panel=tab.dataset.mobileRoom;el('roomWorkspace').dataset.narrowPanel=panel;
  for(const choice of mobileTabs)choice.setAttribute('aria-pressed',String(choice===tab));
};
for(const button of document.querySelectorAll('[data-open-panel]')){
  const panel=el(button.dataset.openPanel),original=el(button.dataset.stateSource),label=button.getAttribute('aria-label');
  const update=()=>{
    const on=(original.getAttribute('aria-checked')||original.getAttribute('aria-pressed'))==='true';
    button.dataset.active=String(on);
    button.title=label+' · '+(on?'开启':'关闭');
    button.setAttribute('aria-label',button.title);
    if(media&&(original.id==='cameraStart'||original.id==='screenStart'))
      window.chrome?.webview?.postMessage({type:'mediaState',screen:el('screenStart').getAttribute('aria-checked')==='true',camera:el('cameraStart').getAttribute('aria-checked')==='true'});
  };
  new MutationObserver(update).observe(original,{attributes:true,attributeFilter:['aria-checked','aria-pressed']});
  button.onclick=()=>{if(!panel.open)panel.showModal();};
  update();
}
for(const button of document.querySelectorAll('[data-close-panel]'))button.onclick=()=>button.closest('dialog').close();
mountIcons();
if(!embedded)void refreshRoomLobby();

document.addEventListener('change',event=>{
  if(event.target.matches?.('input[type=range]')&&settingsTimer)flushOptions();
});
installControlEffects();
