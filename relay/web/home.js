import {currentUser,requireLogin} from './auth-client.js';
import {getRooms,renderRooms,publicLink,roomError,roomRequest} from './lobby.js';
import {readPreferences,savePreferences,cleanNickname} from './preferences.js';
import {markRoomEntry,openRoom} from './open-room.js';
import {setRoomEntryBusy,showProfileLink} from './uiverse-controls.js';
import {hex} from './crypto.js';
import {coverPicker} from './room-presets.js';
export function invitationTarget(value,origin){
  const input=String(value).trim();let url;try{url=new URL(input);}catch{throw Error('请粘贴完整房间邀请');}
  if(url.origin!==origin||url.username||url.password||url.search)throw Error('请使用本网站的完整房间邀请');
  if(/^\/rooms\/[a-f0-9]{32}$/.test(url.pathname)&&!url.hash)return url.pathname;
  if(!/^\/room\/[a-f0-9]{32}$/.test(url.pathname)||!/^#[a-f0-9]{64}\.[a-f0-9]{64}$/.test(url.hash))throw Error('邀请格式不正确，请朋友使用“邀请朋友”重新复制。');
  return url.pathname+url.hash;
}
if(typeof document!=='undefined'){
 const el=id=>document.getElementById(id);let rooms=[],leaving=false,pendingEntry=null,creation=null;
 const roomCover=coverPicker(el('createCover'));
 function filter(){if(leaving)return;const query=el('search').value.trim().toLocaleLowerCase();renderRooms(el('rooms'),rooms.filter(r=>(r.name+' '+r.ownerName).toLocaleLowerCase().includes(query)),joinPublic);}
 async function refresh(){if(leaving)return;try{rooms=await getRooms();filter();el('lobbyStatus').textContent=rooms.length+' 个公开房间';}catch(error){if(!leaving)el('lobbyStatus').textContent=error.message+'，可以使用邀请加入。';}}
 function releaseEntry(){
  leaving=false;
  if(pendingEntry){pendingEntry.disabled=false;setRoomEntryBusy(pendingEntry,false);pendingEntry=null;}
 }
 async function enter(target,button=null){
  if(leaving)return;
  leaving=true;pendingEntry=button;el('joinStatus').textContent='';
  if(button){button.disabled=true;setRoomEntryBusy(button,true);}
  try{await openRoom(target);}
  catch(error){releaseEntry();el('joinStatus').textContent=error.message;}
 }
 function joinPublic(id,button){void enter(publicLink(id),button);}
 el('search').addEventListener('input',filter);el('refresh').onclick=()=>void refresh();
 function open(){if(leaving)return;try{void enter(invitationTarget(el('invitation').value,location.origin),el('openRoom'));}catch(error){el('joinStatus').textContent=error.message;}}
 el('openRoom').onclick=open;el('invitation').onkeydown=event=>{if(event.key==='Enter')open();};el('openRoom').disabled=false;
 el('create').onclick=async()=>{if(!await requireLogin())return;el('createNickname').value=readPreferences().nickname;el('createName').value=readPreferences().nickname+'的房间';el('createPublic').checked=false;el('createError').textContent='';roomCover.select('');el('createDialog').showModal();};
 if(new URLSearchParams(location.search).has('create'))void el('create').onclick();
 el('cancelCreate').onclick=()=>el('createDialog').close();
 el('createForm').onsubmit=async event=>{
   event.preventDefault();const submit=el('submitCreate');if(submit.disabled||leaving)return;
   const nickname=cleanNickname(el('createNickname').value),name=el('createName').value.trim();
   if(!nickname||!name){el('createError').textContent='填写昵称和房间名后即可创建。';return;}
   submit.disabled=true;el('createError').textContent='';
   const isPublic=el('createPublic').checked;
   const coverId=roomCover.value;
   if(creation?.name!==name||creation.isPublic!==isPublic||creation.coverId!==coverId){
     creation={name,isPublic,coverId,key:hex(crypto.getRandomValues(new Uint8Array(32))),requestId:hex(crypto.getRandomValues(new Uint8Array(16)))};
   }
   try{
     const {key,requestId}=creation;
     const response=await roomRequest('/api/rooms',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':requestId},body:JSON.stringify({name,coverId,public:isPublic,publicKey:isPublic?key:undefined})});
     if(!response.ok)throw roomError(response,'房间暂时无法创建，请重试');
     const room=response.data;
     if(!/^[a-f0-9]{32}$/.test(room.id)||!(/^[a-f0-9]{64}$/.test(room.listenToken)))throw Error('建房响应不完整，请重试');
     savePreferences({nickname});
     try{sessionStorage.setItem('voicebridge-owner:'+room.id,room.writeToken);}catch{}
     markRoomEntry(room.id,'create');leaving=true;el('createDialog').close();
     location.assign('/room/'+room.id+'#'+room.listenToken+'.'+key);
   }catch(error){
     if(['room_closed','request_conflict'].includes(error.code))creation=null;
     el('createError').textContent=error.message;
   }finally{submit.disabled=false;}
 };
 void currentUser().then(user=>{savePreferences({nickname:user.nickname});showProfileLink(el('accountLink'),user.nickname);}).catch(()=>{});
 window.addEventListener('pageshow',event=>{if(event.persisted&&leaving){releaseEntry();void refresh();}});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});void refresh();setInterval(()=>{if(!document.hidden)void refresh();},10000);
}
