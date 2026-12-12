import {currentUser} from './auth-client.js';

export function markRoomEntry(room,kind='join'){
  try{sessionStorage.setItem('voicebridge.enter:'+room,JSON.stringify({kind,until:Date.now()+120000}));}catch{}
}

export function takeRoomEntry(room){
  const marker='voicebridge.enter:'+room;
  try{
    const entry=JSON.parse(sessionStorage.getItem(marker));
    sessionStorage.removeItem(marker);
    if(entry?.until>=Date.now()&&['join','create'].includes(entry.kind))return entry.kind;
  }catch{}
  return null;
}

export async function openRoom(target){
 const url=new URL(target,location.origin);
 if(url.origin!==location.origin||!/^\/rooms?\/[a-f0-9]{32}$/.test(url.pathname))throw Error('房间地址无效');
  markRoomEntry(url.pathname.split('/').pop());
  try{await currentUser();}catch(error){if(error.status!==401)throw error;try{sessionStorage.setItem('voicebridge.return',url.pathname+url.hash);}catch{}location.assign('/login');return;}
 location.assign(url.pathname+url.hash);
}
