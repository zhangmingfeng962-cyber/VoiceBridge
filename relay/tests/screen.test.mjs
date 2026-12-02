import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createHash,createHmac} from 'node:crypto';
import WebSocket from 'ws';
import {startServer} from './test-server.mjs';
import {screenConfiguration,screenIce} from '../screen-room.mjs';

const master='1'.repeat(64),hash=createHash('sha256').update(master).digest('hex');
const offer={type:'offer',sdp:'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n'};
function mailbox(socket){
  const saved=[],pending=[];
  socket.on('message',(data,binary)=>{const value=binary?data:JSON.parse(data);const index=pending.findIndex(p=>p.match(value));if(index<0)saved.push(value);else pending.splice(index,1)[0].resolve(value);});
  return (match,fresh=false)=>{if(fresh){for(let n=saved.length-1;n>=0;n--)if(match(saved[n]))saved.splice(n,1);}const index=saved.findIndex(match);if(index>=0)return Promise.resolve(saved.splice(index,1)[0]);return new Promise((resolve,reject)=>{const item={match,resolve:value=>{clearTimeout(timer);resolve(value);}},timer=setTimeout(()=>{pending.splice(pending.indexOf(item),1);reject(Error('Screen message timeout'));},2500);pending.push(item);});};
}
async function setup(){const service=await startServer({port:0,host:'127.0.0.1',publishKeyHash:hash,screenConfig:screenConfiguration({})}),clients=[];return {service,clients,close:async()=>{clients.forEach(s=>s.terminate());await service.stop();}};}
async function room(service){return (await fetch(service.url+'/api/rooms',{method:'POST',headers:{Authorization:'Bearer '+master},body:'{}'})).json();}
async function join(ctx,r,role='browser',extra={}){
  const socket=new WebSocket(ctx.service.url.replace('http:','ws:')+`/api/rooms/${r.id}/voice`,{origin:ctx.service.url}),next=mailbox(socket);ctx.clients.push(socket);await once(socket,'open');
  socket.send(JSON.stringify({type:'join',version:3,role,token:r.listenToken,name:role,...extra}));const welcome=await next(m=>m.type==='welcome');return {socket,next,...welcome,send:message=>socket.send(JSON.stringify(message))};
}
async function claim(client,requestId='capture'){
  client.send({type:'screen:claim',requestId,mode:'balanced',surface:'window'});return (await client.next(m=>m.type==='screen:claimed'&&m.requestId===requestId)).session;
}

test('screen claim is exclusive, pause preserves audio, stop lets a different member present',async()=>{
  const ctx=await setup();try{
    const r=await room(ctx.service),a=await join(ctx,r),b=await join(ctx,r),session=await claim(a);
    b.send({type:'screen:claim',requestId:'second',mode:'balanced',surface:'monitor'});assert.equal((await b.next(m=>m.type==='screen:error')).code,'busy');
    b.send({type:'screen:update',session,paused:true,mode:'clear',surface:'monitor'});assert.equal((await b.next(m=>m.type==='screen:error')).code,'forbidden');
    a.send({type:'flags',microphone:true,music:true});await b.next(m=>m.type==='members'&&m.members.some(p=>p.id===a.id&&p.music));
    a.send({type:'screen:update',session,paused:true,mode:'clear',surface:'monitor'});const paused=await b.next(m=>m.type==='screen:state'&&m.paused);assert.equal(paused.owner,a.id);assert.equal(ctx.service.peers.get(a.id).microphone,true);assert.equal(ctx.service.peers.get(a.id).music,true);
    b.send({type:'screen:stop',session});assert.equal((await b.next(m=>m.type==='screen:error')).code,'forbidden');
    a.send({type:'screen:stop',session});await b.next(m=>m.type==='screen:state'&&!m.owner);
    assert.notEqual(await claim(b),session);
  }finally{await ctx.close();}
});

test('screen SDP and ICE are scoped to a current presenter/viewer pair, room and link epoch',async()=>{
  const ctx=await setup();try{
    const r=await room(ctx.service),r2=await room(ctx.service),a=await join(ctx,r),b=await join(ctx,r),c=await join(ctx,r2),session=await claim(a);
    let leaks=0;c.socket.on('message',(data,binary)=>{if(!binary&&JSON.parse(data).type==='screen:signal')leaks++;});
    b.send({type:'screen:watch',session});const watching=await b.next(m=>m.type==='screen:watching'),link=watching.link;await a.next(m=>m.type==='screen:viewer'&&m.joined);
    a.send({type:'screen:signal',session,link,to:c.id,description:offer});assert.equal((await a.next(m=>m.type==='screen:error')).code,'forbidden');
    a.send({type:'screen:signal',session,link,to:b.id,description:offer,from:c.id});const forwarded=await b.next(m=>m.type==='screen:signal');assert.equal(forwarded.from,a.id);assert.deepEqual(forwarded.description,offer);assert.equal(leaks,0);
    b.send({type:'screen:signal',session,link,to:a.id,description:offer});assert.equal((await b.next(m=>m.type==='screen:error')).code,'invalid');
    b.send({type:'screen:signal',session,link,to:a.id,candidates:[{candidate:'candidate:1',sdpMid:'0',sdpMLineIndex:0}]});assert.equal((await a.next(m=>m.type==='screen:signal')).candidates.length,1);
    b.send({type:'screen:watch',session,restart:true});const next=await b.next(m=>m.type==='screen:watching');assert.notEqual(next.link,link);
    a.send({type:'screen:signal',session,link,to:b.id,description:offer});assert.equal((await a.next(m=>m.type==='screen:error')).code,'forbidden');
    a.send({type:'screen:signal',session,link:next.link,to:b.id,description:{type:'offer',sdp:offer.sdp+'m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'}});assert.equal((await a.next(m=>m.type==='screen:error')).code,'invalid');
    b.send({type:'screen:unwatch',session});await a.next(m=>m.type==='screen:viewer'&&!m.joined);assert.equal(ctx.service.screens.shares.get(r.id).viewers.size,0);
  }finally{await ctx.close();}
});

test('current desktop control page owns screen capability; replacement/disconnect releases the screen without leaking to native audio',async()=>{
  const ctx=await setup();try{
    const r=await room(ctx.service),desktop=await join(ctx,r,'desktop'),viewer=await join(ctx,r);let nativeSignals=0;
    desktop.socket.on('message',(data,binary)=>{if(!binary&&JSON.parse(data).type.startsWith('screen:'))nativeSignals++;});
    const control=await join(ctx,r,'controller',{memberId:desktop.id,controlToken:desktop.controlToken});await claim(control);assert.equal(ctx.service.screens.state(r.id).owner,desktop.id);
    const replacement=await join(ctx,r,'controller',{memberId:desktop.id,controlToken:desktop.controlToken});await replacement.next(m=>m.type==='screen:state'&&!m.owner);assert.equal(ctx.service.screens.shares.has(r.id),false);
    const session=await claim(replacement),released=viewer.next(m=>m.type==='screen:state'&&!m.owner,true);replacement.socket.close();await released;assert.equal(ctx.service.screens.shares.has(r.id),false);assert.equal(nativeSignals,0);assert.ok(session);
  }finally{await ctx.close();}
});

test('browser controls and embedded view share one video slot without interrupting active capture or desktop audio',async()=>{
  const ctx=await setup();
  try{
    const r=await room(ctx.service),desktop=await join(ctx,r,'desktop',{nativeControls:true}),viewer=await join(ctx,r,'browser',{videoVersion:2});
    const capability={memberId:desktop.id,controlToken:desktop.controlToken,videoVersion:2,videoHandoff:true};
    const embedded=await join(ctx,r,'media',capability);
    await embedded.next(m=>m.type==='screen:hello');
    const original=await claim(embedded);
    desktop.send({type:'flags',microphone:true,music:true});
    const browser=await join(ctx,r,'controller',{...capability,controlOnly:true});
    await browser.next(m=>m.type==='screen:standby');
    assert.equal(ctx.service.screens.state(r.id).session,original);

    viewer.send({type:'screen:activate'});desktop.send({type:'screen:activate'});
    browser.send({type:'screen:stop',session:original});
    browser.send({type:'ping'});
    await browser.next(m=>m.type==='pong');
    assert.equal(ctx.service.screens.state(r.id).session,original);

    browser.send({type:'screen:activate'});
    await browser.next(m=>m.type==='screen:hello'&&m.cameras);
    await embedded.next(m=>m.type==='screen:standby');
    assert.equal(ctx.service.screens.state(r.id).owner,null);
    browser.send({type:'screen:claim',cameraOwner:desktop.id,requestId:'camera',mode:'balanced',surface:'camera'});
    const camera=await browser.next(m=>m.type==='screen:claimed'&&m.cameraOwner===desktop.id);
    await viewer.next(m=>m.type==='screen:cameras'&&m.cameras.some(share=>share.session===camera.session));
    assert.equal(ctx.service.peers.size,2);

    browser.socket.close();
    await embedded.next(m=>m.type==='screen:hello');
    assert.equal(ctx.service.screens.cameras.has(desktop.id),false);
    assert.equal(ctx.service.peers.get(desktop.id).microphone,true);
    assert.equal(ctx.service.peers.get(desktop.id).music,true);

    const nextBrowser=await join(ctx,r,'controller',{...capability,controlOnly:true});
    await nextBrowser.next(m=>m.type==='screen:hello'&&m.cameras);
    assert.ok(await claim(nextBrowser));
  }finally{await ctx.close();}
});

test('ICE messages use a separate rate budget and never enter the audio packet path',async()=>{
  const ctx=await setup();try{
    const r=await room(ctx.service),a=await join(ctx,r),b=await join(ctx,r),session=await claim(a);b.send({type:'screen:watch',session});const {link}=await b.next(m=>m.type==='screen:watching');
    for(let n=0;n<70;n++)a.send({type:'screen:signal',session,link,to:b.id,candidates:[{candidate:'candidate:'+n,sdpMid:'0',sdpMLineIndex:0}]});
    a.send({type:'flags',microphone:false,music:true});const packet=Buffer.alloc(64);packet.write('VBA2');packet[4]=1;a.socket.send(packet);assert.equal((await b.next(Buffer.isBuffer)).length,80);assert.equal(a.socket.readyState,WebSocket.OPEN);
  }finally{await ctx.close();}
});

test('screen budget is shared across rooms and viewers; presenter loss frees the session',async()=>{
  const ctx=await setup();try{
    const r=await room(ctx.service),r2=await room(ctx.service),a=await join(ctx,r),b=await join(ctx,r),c=await join(ctx,r),other=await join(ctx,r2),session=await claim(a);await claim(other);
    b.send({type:'screen:watch',session});await b.next(m=>m.type==='screen:watching');c.send({type:'screen:watch',session});await c.next(m=>m.type==='screen:watching');
    assert.equal(ctx.service.screens.state(r.id).maxBitrate,1000000);
    const released=b.next(m=>m.type==='screen:state'&&!m.owner,true);a.socket.close();await released;assert.equal(ctx.service.screens.shares.has(r.id),false);assert.equal(ctx.service.screens.state(r2.id).maxBitrate,4500000);
  }finally{await ctx.close();}
});

test('TURN REST credentials are temporary, member scoped, HMAC authenticated and absent without configuration',()=>{
  const config=screenConfiguration({TURN_URLS:'turn:voicebridge-room.cn:3478?transport=udp,turns:voicebridge-room.cn:5349?transport=tcp',TURN_SHARED_SECRET:'secret-for-test-only-'.repeat(3),STUN_URLS:'stun:voicebridge-room.cn:3478'}),now=1792630000000;
  const result=screenIce(config,'room','member',now),turn=result.iceServers[1];assert.equal(result.expires,1792630600);assert.equal(turn.username,'1792630600:room:member');assert.equal(turn.credential,createHmac('sha1',config.secret).update(turn.username).digest('base64'));assert.equal(result.relayAvailable,true);
  assert.equal(JSON.stringify(result).includes(config.secret),false);assert.equal(screenIce(screenConfiguration({}),'room','member').relayAvailable,false);
  assert.throws(()=>screenConfiguration({TURN_URLS:'turn:example.com:3478'}));assert.throws(()=>screenConfiguration({TURN_URLS:'https://evil.example',TURN_SHARED_SECRET:'a'.repeat(40)}));
});

test('direct viewers do not consume the relay budget and two relay legs count twice',async()=>{
 const ctx=await setup();try{
  const r=await room(ctx.service),a=await join(ctx,r),b=await join(ctx,r),c=await join(ctx,r),session=await claim(a);
  b.send({type:'screen:watch',session});const bl=(await b.next(m=>m.type==='screen:watching')).link;c.send({type:'screen:watch',session});const cl=(await c.next(m=>m.type==='screen:watching')).link;
  a.send({type:'screen:route',session,link:bl,to:b.id,relay:false,relayHops:0});await a.next(m=>m.type==='screen:state'&&m.budgets?.[b.id]===4500000);
  assert.equal(ctx.service.screens.state(r.id).budgets[c.id],2000000);
  a.send({type:'screen:route',session,link:cl,to:c.id,relay:true,relayHops:1});await a.next(m=>m.type==='screen:state'&&m.budgets?.[c.id]===4000000);
  a.send({type:'screen:route',session,link:cl,to:c.id,relay:true,relayHops:2});await a.next(m=>m.type==='screen:state'&&m.budgets?.[c.id]===2000000);
  c.send({type:'screen:route',session,link:bl,to:b.id,relay:false});assert.equal((await c.next(m=>m.type==='screen:error')).code,'forbidden');
 }finally{await ctx.close();}
});

test('multiple camera publishers coexist with a screen and switch atomically per member',async()=>{
 const ctx=await setup();
 try{
  const r=await room(ctx.service),a=await join(ctx,r,'browser',{videoVersion:2}),b=await join(ctx,r,'browser',{videoVersion:2}),
    c=await join(ctx,r,'browser',{videoVersion:2}),viewer=await join(ctx,r,'browser',{videoVersion:2}),legacy=await join(ctx,r);
  const screenSession=await claim(a);
  async function camera(member,requestId,replaceSession){
    member.send({type:'screen:claim',cameraOwner:member.id,requestId,mode:'smooth',surface:'camera',replaceSession});
    return (await member.next(m=>m.type==='screen:claimed'&&m.requestId===requestId&&m.cameraOwner===member.id)).session;
  }
  const session=await camera(b,'camera-b');
  await camera(c,'camera-c');
  const list=await viewer.next(m=>m.type==='screen:cameras'&&m.cameras.length===2);
  assert.deepEqual(list.cameras.map(s=>s.owner).sort(),[b.id,c.id].sort());
  assert.equal((await legacy.next(m=>m.type==='screen:hello')).cameras,false);
  assert.equal(ctx.service.screens.state(r.id).owner,a.id);
  viewer.send({type:'screen:watch',cameraOwner:b.id,session});
  const link=(await viewer.next(m=>m.type==='screen:watching'&&m.cameraOwner===b.id)).link;
  b.send({type:'screen:signal',cameraOwner:b.id,session,to:viewer.id,link,description:offer});
  assert.equal((await viewer.next(m=>m.type==='screen:signal'&&m.cameraOwner===b.id)).from,b.id);
  a.send({type:'screen:claim',cameraOwner:a.id,requestId:'no-replace',mode:'smooth',surface:'camera'});
  assert.equal((await a.next(m=>m.type==='screen:error'&&m.requestId==='no-replace')).code,'busy');
  await camera(a,'replace-screen',screenSession);
  assert.equal(ctx.service.screens.shares.has(r.id),false);
  assert.equal(ctx.service.screens.cameras.size,3);
  const left=viewer.next(m=>m.type==='screen:cameras'&&m.cameras.length===2&&!m.cameras.some(s=>s.owner===b.id),true);
  b.socket.close();await left;
  assert.equal(ctx.service.screens.cameras.has(b.id),false);
 }finally{await ctx.close();}
});
