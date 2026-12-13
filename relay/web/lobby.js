import {desktopScheme} from './release-channel.js';
import {decorateRoomEntry} from './uiverse-controls.js';
import {coverUrl} from './room-presets.js';
export async function roomRequest(route,options={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
  try{
    const response=await fetch(route,{...options,signal:controller.signal});
    const data=await response.json().catch(error=>{if(controller.signal.aborted)throw error;return {};});
    return {ok:response.ok,status:response.status,data:data||{},retryAfter:Number(response.headers?.get('Retry-After'))||0};
  }catch(error){
    if(controller.signal.aborted)throw Object.assign(Error('网络响应超时，请稍后重试'),{code:'timeout'});
    if(error instanceof TypeError)throw Object.assign(Error('暂时无法连接 VoiceBridge，请检查网络后重试'),{code:'network'});
    throw error;
  }finally{clearTimeout(timer);}
}
export function roomError(response,fallback){
  const {status,data,retryAfter}=response;
  const code=data.code||(status===401?'login_required':data.error==='Too many active rooms'?'room_capacity':
    data.error==='Please wait before creating another room'?'create_rate_limited':null);
  const message={login_required:'登录已失效，请重新登录',room_capacity:'服务器的房间额度已满，请等其他房间空闲后重试',
    create_rate_limited:retryAfter?`建房操作过于频繁，请在 ${retryAfter} 秒后重试`:'建房操作过于频繁，请稍后重试',
    room_full:'房间已满，最多 8 人',removed:'你已被移出房间',room_closed:'房间已关闭或邀请已过期',
    join_rate_limited:'入房操作过于频繁，请稍后重试',request_conflict:'房间资料已更改，请重新发起建房'}[code]||fallback;
  return Object.assign(Error(message),{status,code});
}
export async function getRooms(){const response=await roomRequest('/api/lobby/rooms',{cache:'no-store'});if(!response.ok)throw Error('大厅暂时无法刷新');if(!Array.isArray(response.data.rooms))throw Error('大厅返回异常，请稍后刷新');return response.data.rooms;}
export async function publicAdmission(id){const response=await roomRequest('/api/lobby/rooms/'+id+'/join',{method:'POST',body:'{}',headers:{'Content-Type':'application/json'}});if(!response.ok)throw roomError(response,response.status===409?'房间已满，请稍后重试':response.status===404?'房间已关闭或不再公开':'暂时无法获取入房凭据，请重试');return response.data;}
export function publicLink(id){return location.origin+'/rooms/'+id;}
export function renderRooms(container,rooms,onJoin){
 container.replaceChildren();
 if(!rooms.length){const empty=document.createElement('p');empty.className='emptyRoom';empty.textContent='还没有公开房间。创建一个房间，与朋友碰面。';container.append(empty);return;}
 for(const room of rooms){
   const row=document.createElement('article'),identity=document.createElement('div'),details=document.createElement('div');
   row.className='lobbyRow';identity.className='lobbyRoomIdentity';
   const url=coverUrl(room.coverId);
   if(url){const image=document.createElement('img');image.src=url;image.alt='';identity.append(image);}
   const name=document.createElement('h2'),owner=document.createElement('p');
   name.textContent=room.name;owner.textContent='房主 '+(room.ownerName||'正在连接');owner.className='small';
   details.append(name,owner);identity.append(details);
   const count=document.createElement('span');count.className='roomCount';count.textContent=room.count+' / '+room.capacity+' 人';
   const buttons=document.createElement('div');buttons.className='buttons';
   const join=document.createElement('button');join.type='button';
   const full=room.canJoin===false||room.count>=room.capacity;
   join.textContent=full?'已满':'网页加入';join.disabled=full;decorateRoomEntry(join);join.onclick=()=>onJoin(room.id,join);
   const desktop=document.createElement('a');desktop.className='desktopJoin';desktop.textContent='软件加入';
   if(full)desktop.setAttribute('aria-disabled','true');else desktop.href=desktopScheme+'://join/'+room.id;
   buttons.append(join,desktop);row.append(identity,count,buttons);container.append(row);
 }
}
