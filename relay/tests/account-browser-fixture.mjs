// Local-only integration fixture. No production email, microphone, screen or account data.
import fs from 'node:fs/promises';import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';import {createHash,randomBytes} from 'node:crypto';import {once} from 'node:events';import WebSocket from 'ws';
import {RoomCrypto} from '../web/crypto.js';
const source=fileURLToPath(new URL('../',import.meta.url)),root=path.resolve('artifacts/account-browser'),runtime=path.join(root,'runtime');await fs.mkdir(runtime,{recursive:true});
for(const file of ['server.mjs','auth.mjs','auth-store.worker.mjs','mail.mjs','screen-room.mjs','outbound.mjs','room-chat.mjs','room-attachments.mjs','transfer-budget.mjs','presets.mjs'])await fs.copyFile(path.join(source,file),path.join(runtime,file));
await fs.writeFile(path.join(runtime,'package.json'),'{"type":"module"}');await fs.cp(path.join(source,'web'),path.join(runtime,'web'),{recursive:true});for(const dependency of ['ws','pngjs'])await fs.cp(path.join(source,'node_modules',dependency),path.join(runtime,'node_modules',dependency),{recursive:true});
await fs.copyFile(new URL('./browser/synthetic-capture.js',import.meta.url),path.join(runtime,'web/synthetic-capture.js'));
const roomHtml=path.join(runtime,'web/room.html');await fs.writeFile(roomHtml,(await fs.readFile(roomHtml,'utf8')).replace('<script type="module"','<script src="/synthetic-capture.js"></script><script type="module"'));
const {startServer}=await import(pathToFileURL(path.join(runtime,'server.mjs'))),mail=[];
const origin='http://localhost:4102',service=await startServer({port:4102,host:'127.0.0.1',origin,publicRooms:true,publishKeyHash:createHash('sha256').update('1'.repeat(64)).digest('hex'),authOptions:{directory:path.join(root,'accounts-'+Date.now()),freeRemaining:20,sendMail:async value=>mail.push(value)}});
const password='VoiceBridge synthetic test 2026!',accounts=[];
async function api(route,body,token){const response=await fetch(service.url+route,{method:'POST',headers:{'Content-Type':'application/json','X-VoiceBridge-Client':'desktop',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});const result=await response.json();if(!response.ok)throw Error(result.error);return result;}
for(const [address,nickname] of [['player.one@example.com','合成玩家一'],['player.two@example.com','合成监听端'],...Array.from({length:6},(_,i)=>['capacity.'+(i+1)+'@example.com','合成容量成员 '+(i+1)])]){await api('/api/auth/code',{address,purpose:'register'});const verified=await api('/api/auth/verify',{address,purpose:'register',code:mail.findLast(m=>m.address===address).code});accounts.push(await api('/api/auth/register',{verificationToken:verified.verificationToken,password,nickname}));}
const roomKey=randomBytes(32).toString('hex');
const room=await api('/api/rooms',{name:'本机合成连麦验证',public:true,publicKey:roomKey},accounts[1].token);
const admission={token:room.listenToken},listener=new WebSocket(origin.replace('http:','ws:')+'/api/rooms/'+room.id+'/voice',{origin,headers:{Authorization:'Bearer '+accounts[1].token}});
let frames=0,bytes=0,lastAt=0,maxGap=0,firstAt=0;const bots=[],measured=new WeakSet(),sendStats=new Map();listener.on('message',(data,binary)=>{if(binary){const at=Date.now();if(lastAt)maxGap=Math.max(maxGap,at-lastAt);firstAt ||= at;frames++;bytes+=data.length;lastAt=at;}});await once(listener,'open');listener.send(JSON.stringify({type:'join',version:4,role:'browser',token:admission.token,name:'ignored',hostToken:room.writeToken,canResume:true}));
const monitor=setInterval(()=>{for(const peer of service.peers.values())if(!measured.has(peer.socket)){const socket=peer.socket;measured.add(socket);socket.on('message',(_data,binary)=>{if(binary){const stat=sendStats.get(peer.id)||{frames:0,lastAt:0,maxGap:0};const at=Date.now();if(stat.lastAt)stat.maxGap=Math.max(stat.maxGap,at-stat.lastAt);stat.lastAt=at;stat.frames++;sendStats.set(peer.id,stat);}});}},100);monitor.unref();
async function syntheticDesktop(transfer){
  const socket=new WebSocket(origin.replace('http:','ws:')+'/api/rooms/'+room.id+'/voice',{origin,headers:{Authorization:'Bearer '+accounts[0].token}});
  bots.push(socket);
  await once(socket,'open');
  const send=message=>socket.send(JSON.stringify(message));
  const greeting=Promise.race([
    once(socket,'message',{signal:AbortSignal.timeout(6000)}),
    once(socket,'close').then(([code])=>{throw Error('Synthetic desktop was closed with code '+code);})
  ]);
  send({type:'join',version:4,role:'desktop',nativeControls:true,transfer,canResume:true});
  const welcome=JSON.parse((await greeting)[0].toString()),id=welcome.id;
  if(welcome.type!=='welcome'||!welcome.transferred)throw Error('Synthetic desktop takeover failed');
  const cipher=new RoomCrypto(room.id,roomKey),encoder=new TextEncoder();
  const sources=[{id:'proc-a',name:'合成播放器 A',active:true},{id:'proc-b',name:'合成播放器 B',active:false}];
  let connectionId,sequence=0,revision=0;
  let options={microphone:welcome.microphone,sharing:false,sourceId:'',microphoneGain:100,speakerGain:100,musicGain:100,talkMode:'free',noiseSuppression:true,autoBuffer:true};
  async function state(){
    const iv=randomBytes(12),number=sequence++,connection=connectionId;
    const payload={options,sources,microphones:[],outputs:[],microphonePeak:0,speakerPeak:0,streams:[],status:'合成客户端已连接',nativeControls:true,programCapture:true,noiseSuppressionAvailable:true,gainPatches:true,appliedRevision:revision};
    const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode([room.id,'state',id,connection,number].join('|'))},await cipher.key('VoiceBridge state v2|'+id+'|'+connection),encoder.encode(JSON.stringify(payload)));
    send({type:'state',connectionId:connection,sequence:number,iv:iv.toString('base64'),data:Buffer.from(encrypted).toString('base64')});
  }
  let commands=Promise.resolve();
  socket.on('message',(data,binary)=>{
    if(binary)return;
    const message=JSON.parse(data.toString());
    commands=commands.then(async()=>{
      if(message.type==='controllerAttached'){connectionId=message.connectionId;sequence=0;revision=0;await state();}
      if(message.type!=='control'||message.connectionId!==connectionId)return;
      const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:Buffer.from(message.iv,'base64'),additionalData:encoder.encode([room.id,'control',id,connectionId,message.sequence].join('|'))},await cipher.key('VoiceBridge control v2|'+id+'|'+connectionId),Buffer.from(message.data,'base64'));
      const command=JSON.parse(Buffer.from(plain).toString());
      if(command.action!=='configure')return;
      options=command.options;revision=command.revision;
      send({type:'flags',microphone:options.microphone,music:options.sharing,source:sources.find(source=>source.id===options.sourceId)?.name});
      await state();
    }).catch(error=>console.error('Synthetic desktop state:',error.message));
  });
  send({type:'flags',microphone:options.microphone,music:false});
  return origin+'/room/'+room.id+'#'+[room.listenToken,roomKey,'desktop',id,welcome.controlToken,'controls'].join('.');
}
let blockUpgradeUntil=0;
const upgrade=service.server.listeners('upgrade')[0];service.server.removeListener('upgrade',upgrade);
service.server.on('upgrade',(req,socket,head)=>{
 if(Date.now()<blockUpgradeUntil){socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');return;}
 void upgrade(req,socket,head);
});
const handler=service.server.listeners('request')[0];service.server.removeAllListeners('request');service.server.on('request',async(req,res)=>{
 if(req.url==='/__fixture-mail'){
  const address=req.headers['x-test-address'];
  const latest=mail.findLast(message=>message.address===address);
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify({code:latest?.code}));return;
 }
 if(req.url==='/__fixture'){res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'});res.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>VoiceBridge 本机合成验证</title><body style="background:#000;color:#fff;font:16px system-ui;padding:32px"><h1>本机合成验证 · 没有真实音视频采集</h1><p>这是可丢弃的测试账号，不发送真实邮件。</p><p>邮箱 player.one@example.com</p><p>密码 '+password+'</p><a style="color:#80c9d5" href="/login">打开实际登录页</a><p><a style="color:#80c9d5" href="/rooms/'+room.id+'">打开合成房间</a></p></body></html>');return;}
 if(req.url==='/__stats'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({syntheticOnly:true,frames,bytes,lastAt,maxGap,firstAt,members:service.peers.size,testMembers:[...service.peers.values()].filter(p=>p.userId===accounts[0].user.id).map(p=>({id:p.id,role:p.role,microphone:p.microphone,music:p.music,...sendStats.get(p.id)}))}));return;}
 if(req.method==='POST'&&req.url==='/__desktop-transfer'){
  try{
   const parts=[];for await(const piece of req)parts.push(piece);
   const {ticket}=JSON.parse(Buffer.concat(parts).toString());
   const url=await syntheticDesktop(ticket);
   res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({url}));
  }catch(error){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:error.message}));}
  return;
 }
 if(req.method==='POST'&&req.url==='/__fill'){const seats=Math.min(6,8-service.peers.size);for(let i=0;i<seats;i++){const bot=new WebSocket(origin.replace('http:','ws:')+'/api/rooms/'+room.id+'/voice',{origin,headers:{Authorization:'Bearer '+accounts[i+2].token}});bots.push(bot);const welcome=once(bot,'message');await once(bot,'open');bot.send(JSON.stringify({type:'join',version:4,role:'browser',token:room.listenToken,name:'synthetic capacity member'}));await welcome;}res.writeHead(200);res.end('{}');return;}
 if(req.method==='POST'&&req.url==='/__drop'){if(req.headers['x-hold-reconnect']==='1')blockUpgradeUntil=Date.now()+25000;for(const peer of service.peers.values())if(peer.userId===accounts[0].user.id)peer.socket.terminate();res.writeHead(200);res.end('{}');return;}
 if(req.method==='POST'&&req.url==='/__restore'){blockUpgradeUntil=0;res.writeHead(200);res.end('{}');return;}
 await handler(req,res);
});
await fs.writeFile(path.join(root,'fixture-info.json'),JSON.stringify({url:origin+'/__fixture',room:origin+'/rooms/'+room.id,syntheticOnly:true}));console.log('ACCOUNT_BROWSER_FIXTURE_READY '+origin+'/__fixture');
const timer=setInterval(()=>{for(const socket of [listener,...bots])if(socket.readyState===1)socket.send(JSON.stringify({type:'ping'}));},10000);timer.unref();let closing=false;async function stop(){if(closing)return;closing=true;clearInterval(timer);clearInterval(monitor);for(const socket of [listener,...bots])socket.terminate();await service.stop();}process.once('SIGINT',()=>void stop());process.once('SIGTERM',()=>void stop());
