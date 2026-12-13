import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {createHash} from 'node:crypto';import {once} from 'node:events';import WebSocket from 'ws';
import {startServer} from './test-server.mjs';
import {createAuth} from '../auth.mjs';
import {RoomCrypto} from '../web/crypto.js';
const password='一起听歌 一起开黑 secure-2026',master='1'.repeat(64),publishKeyHash=createHash('sha256').update(master).digest('hex');
test('attached controllers and room members share encrypted attachments while outsiders and legacy clients are isolated',async()=>{
 const f=await fixture();try{
  const author=await f.register('attachment-owner@example.com','发布文件'),other=await f.register('attachment-member@example.com','在房间'),outsider=await f.register('attachment-outsider@example.com','其他房间');
  const {data:room}=await f.call('/api/rooms',{name:'文件验收',coverId:'r3'},author.token);
  const native=await f.join(room,author,{role:'desktop',hostToken:room.writeToken,nativeControls:true,chatVersion:2});
  const controller=await f.join(room,author,{role:'controller',memberId:native.id,controlToken:native.controlToken,chatVersion:2});
  const reader=await f.join(room,other,{chatVersion:2});
  assert.equal(controller.id,native.id);assert.equal(f.service.peers.size,2);
  assert.equal((await reader.next(m=>m.type==='room')).coverId,'r3');
  const id='e'.repeat(32),cipher=new RoomCrypto(room.id,'a'.repeat(64)),plaintext=new TextEncoder().encode('这是测试文件。');
  const endpoint=f.service.url+'/api/rooms/'+room.id+'/attachments/'+id;
  const headers=token=>({Authorization:'Bearer '+token});
  const bytes=await cipher.encryptAttachment(id,plaintext);
  assert.equal((await fetch(endpoint,{headers:headers(outsider.token)})).status,403);
  assert.equal((await fetch(endpoint,{headers:headers(other.token)})).status,404);
  assert.equal((await fetch(endpoint,{method:'PUT',headers:headers(author.token),body:bytes})).status,201);
  assert.equal((await fetch(endpoint,{headers:headers(other.token)})).status,404);
  const packet=await cipher.sealChat(controller.id,id,JSON.stringify({name:'test.txt',size:plaintext.length,image:false}),id);
  controller.socket.send(JSON.stringify(packet));
  const notice=await reader.next(m=>m.type==='chat:message'&&m.attachmentId===id);
  assert.equal((await native.next(m=>m.type==='chat:message'&&m.id===id)).sequence,notice.sequence);
  assert.equal(JSON.parse(await cipher.openChat(notice)).name,'test.txt');
  const downloaded=await fetch(endpoint,{headers:headers(other.token)});
  assert.equal(downloaded.status,200);
  assert.deepEqual(new Uint8Array(await cipher.decryptAttachment(id,await downloaded.arrayBuffer())),plaintext);
  const left=once(reader.socket,'close');reader.socket.send('{"type":"leave"}');await left;
  assert.equal((await fetch(endpoint,{headers:headers(other.token)})).status,403);
  const legacy=await f.join(room,other,{chatVersion:1});
  legacy.socket.send('{"type":"chat:sync","after":0}');
  controller.socket.send(JSON.stringify(await cipher.sealChat(controller.id,'d'.repeat(32),'文字照常可见')));
  assert.equal(await cipher.openChat(await legacy.next(m=>m.type==='chat:message')),'文字照常可见');
 }finally{await f.close();}
});
async function fixture(options={}){
 const directory=await mkdtemp(path.join(os.tmpdir(),'vb-auth-')),mail=[],clients=[];
 const service=await startServer({port:0,host:'127.0.0.1',publicRooms:true,publishKeyHash,authRequired:true,authOptions:{directory,freeRemaining:20,sendMail:async value=>mail.push(value),...options}});
 const call=async(route,body,token,method='POST',headers={})=>{const response=await fetch(service.url+route,{method,headers:{'Content-Type':'application/json','X-VoiceBridge-Client':'desktop',...(token?{Authorization:'Bearer '+token}:{}),...headers},...(method==='GET'?{}:{body:JSON.stringify(body||{})})});return {status:response.status,data:await response.json(),headers:response.headers};};
 async function verified(address,purpose='register'){assert.equal((await call('/api/auth/code',{address,purpose})).status,200);const code=mail.findLast(m=>m.address===address).code;const response=await call('/api/auth/verify',{address,purpose,code});assert.equal(response.status,200);return {ticket:response.data.verificationToken,code};}
 async function register(address='friend@example.com',nickname='朋友'){const {ticket}=await verified(address);const response=await call('/api/auth/register',{verificationToken:ticket,password,nickname});assert.equal(response.status,200,JSON.stringify(response.data));return response.data;}
 async function join(room,identity,extra={}){const socket=new WebSocket(service.url.replace('http:','ws:')+'/api/rooms/'+room.id+'/voice',{origin:service.url,headers:{Authorization:'Bearer '+identity.token}});clients.push(socket);const messages=[],waiters=[];socket.on('message',bytes=>{const message=JSON.parse(bytes);messages.push(message);for(const w of [...waiters])if(w.match(message)){waiters.splice(waiters.indexOf(w),1);w.done(message);}});const next=match=>{const found=messages.find(match);if(found)return Promise.resolve(found);return new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Auth test message timeout')),2500);waiters.push({match,done:value=>{clearTimeout(timer);resolve(value);}});});};await once(socket,'open');socket.send(JSON.stringify({type:'join',version:4,role:'browser',token:room.listenToken,name:'spoofed',canResume:true,...extra}));return {socket,next,...await next(m=>m.type==='welcome')};}
 return {service,mail,call,register,verified,join,directory,close:async()=>{for(const c of clients)c.terminate();await service.stop();if(!path.resolve(directory).startsWith(path.resolve(os.tmpdir())+path.sep+'vb-auth-'))throw Error('Unexpected test directory');await rm(directory,{recursive:true,force:true});}};
}
test('registration requires one-use email verification; password login and private profile persist',async()=>{
 const f=await fixture();try{
  assert.equal((await f.call('/api/auth/register',{password,nickname:'伪造'})).status,400);
  const {ticket,code}=await f.verified('friend@example.com');
  assert.equal((await f.call('/api/auth/verify',{address:'friend@example.com',purpose:'register',code})).status,400);
  const result=await f.call('/api/auth/register',{verificationToken:ticket,password,nickname:'玩家一'});assert.equal(result.status,200);const identity=result.data;
  assert.equal((await f.call('/api/auth/register',{verificationToken:ticket,password,nickname:'重用'})).status,400);
  assert.equal((await f.call('/api/auth/login',{address:'friend@example.com',password:'wrong password'})).status,401);
  const login=await f.call('/api/auth/login',{address:'friend@example.com',password});assert.equal(login.status,200);assert.equal(login.data.user.id,identity.user.id);assert.equal(login.data.user.nickname,'玩家一');assert.equal('email' in login.data.user,false);
  const profile=await f.call('/api/me',{nickname:'已改名'},login.data.token,'PATCH');assert.equal(profile.data.user.nickname,'已改名');
  const bytes=await readFile(path.join(f.directory,'accounts.sqlite-wal'));assert.equal(bytes.includes(Buffer.from(password)),false);
 }finally{await f.close();}
});
test('creation retries return one room and rate limits identify the account',async()=>{
 const f=await fixture();try{
  const first=await f.register(),second=await f.register('another@example.com','其他账号');
  const create=(who,key=undefined,name='重试建房')=>f.call('/api/rooms',{name},who.token,'POST',key?{'Idempotency-Key':key}:{});
  const retry='a'.repeat(32),created=await Promise.all([create(first,retry),create(first,retry)]);
  assert.deepEqual(created.map(r=>r.status).sort(),[200,201]);assert.deepEqual(created[0].data,created[1].data);
  assert.equal((await create(first,retry,'新内容')).data.code,'request_conflict');
  const initial=await f.join(created[0].data,first,{hostToken:created[0].data.writeToken});
  let left=once(initial.socket,'close');initial.socket.send('{"type":"leave"}');await left;
  for(let n=0;n<3;n++){
   const room=await create(first);assert.equal(room.status,201);
   const member=await f.join(room.data,first,{hostToken:room.data.writeToken});left=once(member.socket,'close');member.socket.send('{"type":"leave"}');await left;
  }
  const limited=await create(first);assert.equal(limited.data.code,'create_rate_limited');assert.ok(Number(limited.headers.get('retry-after'))>0);
  const other=await create(second,retry);assert.equal(other.status,201);assert.notEqual(other.data.id,created[0].data.id);
  assert.equal((await create(first,retry)).data.id,created[0].data.id);
 }finally{await f.close();}
});

test('a full service can replace only the creating account’s unused reservation',async()=>{
 const f=await fixture();
 try{
  const owner=await f.register(),other=await f.register('other-quota@example.com','其他账号');
  const create=(identity,key,name)=>f.call('/api/rooms',{name},identity.token,'POST',{'Idempotency-Key':key.repeat(32)});
  const disconnect=async member=>{
   const closed=once(f.service.peers.get(member.id).socket,'close');
   member.socket.close(1001);await closed;
  };
  const occupied=[];
  for(const key of ['a','b','c']){
   const result=await create(other,key,'正在使用');
   assert.equal(result.status,201);
   occupied.push(await f.join(result.data,other));
  }
  const pending=await create(owner,'d','未进入的房间');
  assert.equal(pending.status,201);
  assert.equal((await create(owner,'d','未进入的房间')).data.id,pending.data.id);
  assert.equal((await create(other,'e','没有空余房间')).data.code,'room_capacity');

  const replacement=await create(owner,'f','替换建房');
  assert.equal(replacement.status,201);
  assert.equal(f.service.rooms.has(pending.data.id),false);
  assert.equal((await create(owner,'d','未进入的房间')).status,410);
  const host=await f.join(replacement.data,owner,{hostToken:replacement.data.writeToken});
  assert.equal((await create(owner,'1','当前房间仍在线')).data.code,'room_capacity');
  const guest=await f.join(replacement.data,other);
  await disconnect(guest);
  await disconnect(host);
  assert.equal((await create(owner,'2','还有其他成员正在重连')).data.code,'room_capacity');
  assert.equal(f.service.peers.has(host.id),true);

  const resumed=await f.join(replacement.data,other,{resume:{memberId:guest.id,token:guest.resumeToken}});
  assert.equal(resumed.id,guest.id);
  const left=once(f.service.peers.get(resumed.id).socket,'close');
  resumed.socket.send('{"type":"leave"}');
  await left;
  const next=await create(owner,'3','独自离开后再建房');
  assert.equal(next.status,201);
  assert.equal(f.service.rooms.has(replacement.data.id),true);
  assert.equal(f.service.peers.has(host.id),false);
  assert.ok(occupied.every(member=>member.socket.readyState===WebSocket.OPEN));

  const member=await f.join(next.data,owner);
  const finished=once(f.service.peers.get(member.id).socket,'close');
  member.socket.send('{"type":"leave"}');
  await finished;
  assert.ok((await f.join(replacement.data,owner)).id);
 }finally{await f.close();}
});

test('initial join retry keeps the seat and encrypted chat catches up across roles',async()=>{
 const f=await fixture();try{
  const owner=await f.register(),friend=await f.register('chat@example.com','聊天成员');
  const {data:room}=await f.call('/api/rooms',{},owner.token);
  const joinNonce='e'.repeat(32),first=await f.join(room,owner,{joinNonce,chatVersion:1});
  const retried=await f.join(room,owner,{joinNonce,chatVersion:1});assert.equal(retried.id,first.id);assert.equal(f.service.peers.size,1);
  retried.socket.send('{"type":"welcome:ack"}');
  const native=await f.join(room,friend,{role:'desktop',nativeControls:true,chatVersion:1});
  const cipher=new RoomCrypto(room.id,'a'.repeat(64)),text='<b>同频测试</b>',packet=await cipher.sealChat(retried.id,'c'.repeat(32),text);
  retried.socket.send(JSON.stringify(packet));
  const heard=await native.next(m=>m.type==='chat:message');assert.equal(heard.name,owner.user.nickname);assert.equal(await cipher.openChat(heard),text);
  await assert.rejects(cipher.openChat({...heard,memberId:native.id}));assert.doesNotMatch(JSON.stringify(heard),/同频测试|example.com/);
  retried.socket.send(JSON.stringify(packet));
  const lost=once(native.socket,'close');native.socket.terminate();await lost;
  const next=await cipher.sealChat(retried.id,'d'.repeat(32),'断线期间');retried.socket.send(JSON.stringify(next));
  await retried.next(m=>m.type==='chat:message'&&m.id===next.id);
  const resumed=await f.join(room,friend,{role:'desktop',chatVersion:1,resume:{memberId:native.id,token:native.resumeToken}});
  resumed.socket.send(JSON.stringify({type:'chat:sync',after:heard.sequence}));
  const history=await resumed.next(m=>m.type==='chat:history');assert.deepEqual(history.messages.map(m=>m.sequence),[heard.sequence+1]);
  assert.equal(await cipher.openChat(history.messages[0]),'断线期间');
  assert.equal(resumed.id,native.id);
 }finally{await f.close();}
});
test('password reset revokes existing sessions and does not allow code reuse',async()=>{
 const f=await fixture();try{const user=await f.register(),other=await f.call('/api/auth/login',{address:'friend@example.com',password});const {ticket}=await f.verified('friend@example.com','reset');const nextPassword=password+' 新';assert.equal((await f.call('/api/auth/reset',{verificationToken:ticket,password:nextPassword})).status,200);assert.equal((await f.call('/api/me',null,user.token,'GET')).status,401);assert.equal((await f.call('/api/me',null,other.data.token,'GET')).status,401);assert.equal((await f.call('/api/auth/login',{address:'friend@example.com',password})).status,401);assert.equal((await f.call('/api/auth/login',{address:'friend@example.com',password:nextPassword})).status,200);assert.equal((await f.call('/api/auth/reset',{verificationToken:ticket,password})).status,400);}finally{await f.close();}
});
test('changing password retains current session, invalidates other sessions, and logout is final',async()=>{
 const f=await fixture();try{const user=await f.register(),other=(await f.call('/api/auth/login',{address:'friend@example.com',password})).data;assert.equal((await f.call('/api/auth/password',{currentPassword:'bad',newPassword:password+'!'},user.token)).status,401);assert.equal((await f.call('/api/auth/password',{currentPassword:password,newPassword:password+'!'},user.token)).status,200);assert.equal((await f.call('/api/me',null,user.token,'GET')).status,200);assert.equal((await f.call('/api/me',null,other.token,'GET')).status,401);await f.call('/api/auth/logout',{},user.token);assert.equal((await f.call('/api/me',null,user.token,'GET')).status,401);}finally{await f.close();}
});
test('mail quotas fail closed and wrong codes have a bounded attempt count',async()=>{
 const f=await fixture({freeRemaining:1});try{assert.equal((await f.call('/api/auth/code',{address:'a@example.com',purpose:'register'})).status,200);assert.equal((await f.call('/api/auth/code',{address:'b@example.com',purpose:'register'})).status,503);const real=f.mail[0].code,wrong=real==='000000'?'999999':'000000';for(let n=0;n<5;n++)assert.equal((await f.call('/api/auth/verify',{address:'a@example.com',purpose:'register',code:wrong})).status,400);assert.equal((await f.call('/api/auth/verify',{address:'a@example.com',purpose:'register',code:real})).status,400);}finally{await f.close();}
});
test('mandatory login guards creation/admission, member identity is server supplied, passive close resumes',async()=>{
 const f=await fixture();try{assert.equal((await f.call('/api/rooms',{name:'无登录'})).status,401);const user=await f.register(),created=await f.call('/api/rooms',{name:'账号房间',public:true,publicKey:'a'.repeat(64)},user.token);assert.equal(created.status,201);const room=created.data;
  assert.equal((await f.call('/api/lobby/rooms/'+room.id+'/join',{})).status,401);
  const owner=await f.join(room,user,{hostToken:room.writeToken});const roster=await owner.next(m=>m.type==='members');assert.equal(roster.members[0].name,'朋友');assert.equal(roster.members[0].userId,user.user.id);assert.equal(JSON.stringify(roster).includes('friend@example.com'),false);
  const closed=once(owner.socket,'close');owner.socket.close(1001);await closed;const resumed=await f.join(room,user,{resume:{memberId:owner.id,token:owner.resumeToken}});assert.equal(resumed.id,owner.id);assert.equal(resumed.resumed,true);
 }finally{await f.close();}
});
test('avatar validates decoded PNG and normalizes output; profile persists through a fresh account worker',async()=>{
 const f=await fixture();try{const user=await f.register();assert.equal((await f.call('/api/me/avatar',{png:Buffer.from('<svg/>').toString('base64')},user.token)).status,400);const {PNG}=await import('pngjs');const raw=new PNG({width:32,height:32});raw.data.fill(255);const upload=await f.call('/api/me/avatar',{png:PNG.sync.write(raw).toString('base64')},user.token);assert.equal(upload.status,200);const fresh=await createAuth({directory:f.directory,freeRemaining:0,sendMail:null});try{assert.equal((await fresh.rpc('who',{token:user.token})).user.avatarUrl,upload.data.user.avatarUrl);}finally{await fresh.stop();}const response=await fetch(f.service.url+upload.data.user.avatarUrl),bytes=Buffer.from(await response.arrayBuffer());assert.equal(bytes.readUInt32BE(16),256);assert.equal(bytes.readUInt32BE(20),256);}finally{await f.close();}
});

test('embedded screen ticket is one-use and bound to the signed-in native member',async()=>{
 const f=await fixture();let controller;try{
  const user=await f.register(),other=await f.register('other@example.com','其他账号');
  const room=(await f.call('/api/rooms',{name:'控制票据',publicKey:'a'.repeat(64)},user.token)).data;
  const native=await f.join(room,user,{role:'desktop',nativeControls:true,hostToken:room.writeToken});
  const scope={roomId:room.id,memberId:native.id};
  assert.equal((await f.call('/api/auth/desktop-ticket',scope,other.token)).status,403);
  const issued=await f.call('/api/auth/desktop-ticket',scope,user.token);assert.equal(issued.status,200);
  controller=new WebSocket(f.service.url.replace('http:','ws:')+'/api/rooms/'+room.id+'/voice',['voicebridge','vb-ticket.'+issued.data.ticket],{origin:f.service.url});
  const message=once(controller,'message');await once(controller,'open');
  assert.equal(controller.protocol,'voicebridge');
  controller.send(JSON.stringify({type:'join',version:4,role:'controller',memberId:native.id,controlToken:native.controlToken}));
  assert.equal(JSON.parse((await message)[0]).role,'controller');
  const repeated=new WebSocket(f.service.url.replace('http:','ws:')+'/api/rooms/'+room.id+'/voice',['voicebridge','vb-ticket.'+issued.data.ticket],{origin:f.service.url});
  const status=await new Promise((resolve,reject)=>{repeated.once('unexpected-response',(_req,res)=>{res.resume();resolve(res.statusCode);});repeated.once('open',()=>{repeated.terminate();reject(Error('Reused ticket accepted'));});repeated.once('error',()=>{});});
  assert.equal(status,401);assert.equal(f.service.peers.size,1);
 }finally{controller?.terminate();await f.close();}
});

test('one account occupies one seat across browser, native and concurrent joins',async()=>{
 const f=await fixture();
 try{
  const user=await f.register(),entry=await f.call('/api/rooms',{name:'去重测试'},user.token),room=entry.data;
  const original=await f.join(room,user);
  const attempts=await Promise.all(['desktop','browser'].map(async role=>{
    const socket=new WebSocket(f.service.url.replace('http:','ws:')+'/api/rooms/'+room.id+'/voice',{origin:f.service.url,headers:{Authorization:'Bearer '+user.token}});
    const closed=once(socket,'close');
    await once(socket,'open');
    socket.send(JSON.stringify({type:'join',version:4,role,token:room.listenToken,canResume:true}));
    return (await closed)[0];
  }));
  assert.deepEqual(attempts,[4012,4012]);
  assert.equal(original.socket.readyState,WebSocket.OPEN);
  assert.equal(f.service.peers.size,1);
  const close=once(original.socket,'close');original.socket.terminate();await close;
  const resumed=await f.join(room,user,{resume:{memberId:original.id,token:original.resumeToken}});
  assert.equal(resumed.id,original.id);
  assert.equal(f.service.peers.size,1);
 }finally{await f.close();}
});

test('six-character password policy applies only when creating or setting credentials',async()=>{
 const f=await fixture();
 try{
  const {ticket}=await f.verified('six@example.com');
  for(const value of ['abcd1','abcdef','一二三四五六','12    ']){
   const rejected=await f.call('/api/auth/register',{verificationToken:ticket,password:value,nickname:'短密码'});
   assert.equal(rejected.status,400);
  }
  const created=await f.call('/api/auth/register',{verificationToken:ticket,password:'开黑守望12',nickname:'短密码'});
  assert.equal(created.status,200);
  assert.equal((await f.call('/api/auth/login',{address:'six@example.com',password:'开黑守望12'})).status,200);
  assert.equal((await f.call('/api/auth/password',{currentPassword:'开黑守望12',newPassword:'ab cd!'},created.data.token)).status,200);
 }finally{await f.close();}
});

test('a burst of unchanged legacy flags keeps connection available and muting immediate',async()=>{
 const f=await fixture();
 try{
  const user=await f.register();
  const room=(await f.call('/api/rooms',{name:'音量测试'},user.token)).data;
  const peer=await f.join(room,user);
  const send=(message)=>peer.socket.send(JSON.stringify(message));
  for(let i=0;i<260;i++)send({type:'flags',microphone:true,music:false});
  send({type:'flags',microphone:false,music:false});
  send({type:'ping',at:234});
  await peer.next(message=>message.type==='pong'&&message.at===234);
  assert.equal(f.service.peers.get(peer.id).microphone,false);
  assert.equal(peer.socket.readyState,WebSocket.OPEN);
 }finally{await f.close();}
});

test('desktop takeover is account- and browser-session-bound, keeps the seat and carries audio sequences',async()=>{
 const f=await fixture();
 try{
  const user=await f.register(),wrong=await f.register('other@example.com'),room=(await f.call('/api/rooms',{name:'接管验证'},user.token)).data;
  const browser=await f.join(room,user),route='/api/rooms/'+room.id+'/desktop-transfer';
  assert.equal((await f.call(route,{memberId:browser.id,resumeToken:browser.resumeToken},wrong.token)).status,403);
  const issued=await f.call(route,{memberId:browser.id,resumeToken:browser.resumeToken},user.token);
  assert.equal(issued.status,200);const {ticket}=issued.data;
  assert.equal((await f.call(route+'/status',{ticket},wrong.token)).status,410);
  assert.deepEqual((await f.call(route+'/status',{ticket},user.token)).data,{ready:false});
  const wrongSocket=new WebSocket(f.service.url.replace('http:','ws:')+'/api/rooms/'+room.id+'/voice',{origin:f.service.url,headers:{Authorization:'Bearer '+wrong.token}});
  const failed=once(wrongSocket,'close');await once(wrongSocket,'open');
  wrongSocket.send(JSON.stringify({type:'join',version:4,role:'desktop',transfer:ticket}));
  assert.equal((await failed)[0],4013);
  assert.equal(browser.socket.readyState,WebSocket.OPEN);
  const old=f.service.peers.get(browser.id);old.lastSequences=[44,91];
  const browserClose=once(browser.socket,'close');
  const desktop=await f.join(room,user,{role:'desktop',transfer:ticket});
  assert.equal((await browserClose)[0],4014);
  assert.equal(desktop.id,browser.id);assert.equal(desktop.transferred,true);
  assert.equal(desktop.microphone,false);assert.deepEqual(desktop.lastSequences,[44,91]);
  assert.equal(f.service.peers.size,1);
  const ready=await f.call(route+'/status',{ticket},user.token);
  assert.deepEqual(ready.data,{ready:true,memberId:desktop.id,controlToken:desktop.controlToken});
  const media=await f.join(room,user,{role:'media',memberId:desktop.id,controlToken:desktop.controlToken,videoVersion:2});
  const control=await f.join(room,user,{role:'controller',memberId:desktop.id,controlToken:desktop.controlToken,controlOnly:true});
  assert.equal(media.role,'media');assert.equal(control.role,'controller');
  const seat=f.service.peers.get(browser.id);
  assert.equal(f.service.screens.clients.get(browser.id).socket,seat.media);
  assert.notEqual(seat.controller,seat.media);assert.equal(f.service.peers.size,1);
  const replay=new WebSocket(f.service.url.replace('http:','ws:')+'/api/rooms/'+room.id+'/voice',{origin:f.service.url,headers:{Authorization:'Bearer '+user.token}});
  const replayClosed=once(replay,'close');await once(replay,'open');
  replay.send(JSON.stringify({type:'join',version:4,role:'desktop',transfer:ticket}));
  assert.equal((await replayClosed)[0],4013);
 }finally{await f.close();}
});

test('preview requires a registration invitation and exposes its own scheme and room quota',async()=>{
 const invite='synthetic-beta-invitation',dir=await mkdtemp(path.join(os.tmpdir(),'vb-preview-')),mail=[];
 const previewInviteHash=createHash('sha256').update(invite).digest('hex');
 const service=await startServer({port:0,host:'127.0.0.1',origin:'http://127.0.0.1',channel:'preview',publishKeyHash,
  authRequired:true,authOptions:{directory:dir,previewInviteHash,freeRemaining:10,sendMail:async message=>mail.push(message)}});
 const post=async(route,body,bearer)=>{
  const result=await fetch(service.url+route,{method:'POST',headers:{'Content-Type':'application/json','X-VoiceBridge-Client':'desktop',...(bearer?{Authorization:'Bearer '+bearer}:{})},body:JSON.stringify(body)});
  return [result.status,await result.json()];
 };
 try{
  const health=await (await fetch(service.url+'/health')).json();
  assert.match(health.release,/^\d+\.\d+\.\d+-beta\.[1-9]\d*$/);assert.equal(health.roomLimit,2);
  const lobby=await (await fetch(service.url+'/lobby')).text();
  assert.match(lobby,/data-scheme="voicebridge-preview"/);
  assert.ok(lobby.includes('data-version="'+health.release+'"'));
  const address='preview-test@example.com',purpose='register';
  assert.equal((await post('/api/auth/code',{address,purpose}))[0],403);
  assert.equal(mail.length,0);
  assert.equal((await post('/api/auth/code',{address,purpose,previewInvite:invite}))[0],200);
  const [,grant]=await post('/api/auth/verify',{address,purpose,code:mail[0].code});
  const [,login]=await post('/api/auth/register',{verificationToken:grant.verificationToken,password,nickname:'测试用户'});
  const [firstStatus,first]=await post('/api/rooms',{name:'测试房一'},login.token);
  const [secondStatus,second]=await post('/api/rooms',{name:'测试房二'},login.token);
  assert.equal(firstStatus,201);assert.equal(secondStatus,201);
  assert.notEqual(first.id,second.id);
  assert.equal(service.rooms.size,2);
 }finally{await service.stop();await rm(dir,{recursive:true,force:true});}
});
