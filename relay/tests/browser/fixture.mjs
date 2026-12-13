import fs from 'node:fs';import path from 'node:path';import {pathToFileURL,fileURLToPath} from 'node:url';import {createHash,randomBytes} from 'node:crypto';import {once} from 'node:events';
import WebSocket from '../../node_modules/ws/wrapper.mjs';
import {RoomCrypto} from '../../web/crypto.js';
import dgram from 'node:dgram';
import {screenConfiguration} from '../../screen-room.mjs';
import {turnIssuer} from './turn-issuer.mjs';
// Real loopback STUN binding responses avoid dependence on local multicast DNS in this test environment.
const stun=dgram.createSocket('udp4');stun.on('message',(request,remote)=>{if(request.length<20||request.readUInt16BE(0)!==1||request.readUInt32BE(4)!==0x2112a442)return;const response=Buffer.alloc(32);response.writeUInt16BE(0x101,0);response.writeUInt16BE(12,2);request.copy(response,4,4,20);response.writeUInt16BE(0x20,20);response.writeUInt16BE(8,22);response[25]=1;response.writeUInt16BE(remote.port^0x2112,26);const ip=remote.address.split('.').reduce((n,b)=>(n*256+Number(b))>>>0,0);response.writeUInt32BE((ip^0x2112a442)>>>0,28);stun.send(response,remote.port,remote.address);});
await new Promise(resolve=>stun.bind(0,'127.0.0.1',resolve));
const source=fileURLToPath(new URL('../../',import.meta.url)),fixtures=fileURLToPath(new URL('./',import.meta.url)),base=path.resolve('artifacts/browser-test'),runtime=path.join(base,'runtime');fs.mkdirSync(runtime,{recursive:true});fs.cpSync(path.join(source,'web'),path.join(runtime,'web'),{recursive:true});
fs.mkdirSync(path.join(runtime,'node_modules'),{recursive:true});fs.cpSync(path.join(source,'node_modules/ws'),path.join(runtime,'node_modules/ws'),{recursive:true});
fs.copyFileSync(path.join(source,'screen-room.mjs'),path.join(runtime,'screen-room.mjs'));
fs.copyFileSync(path.join(source,'outbound.mjs'),path.join(runtime,'outbound.mjs'));
fs.copyFileSync(path.join(source,'room-chat.mjs'),path.join(runtime,'room-chat.mjs'));
for(const name of ['auth.mjs','mail.mjs','room-attachments.mjs','transfer-budget.mjs','presets.mjs'])fs.copyFileSync(path.join(source,name),path.join(runtime,name));
for(const name of ['synthetic-capture.js','browser-test.js'])fs.copyFileSync(path.join(fixtures,name),path.join(runtime,'web',name));
const transport=process.env.VB_TURN_TEST||'',approved=['turn:voicebridge-room.cn:3478?transport=udp','turn:voicebridge-room.cn:3478?transport=tcp','turns:voicebridge-room.cn:5349?transport=tcp'];
if(transport&&!approved.includes(transport))throw Error('Unapproved TURN test transport');
const issuer=transport?await turnIssuer(path.join(runtime,'turn-ice.json')):null;
if(transport){
 let script=fs.readFileSync(path.join(runtime,'web/browser-test.js'),'utf8');
 script=script.replace('new RTCPeerConnection(configuration)','new RTCPeerConnection({...configuration,iceTransportPolicy:"relay"})').replace('socket.onmessage=event=>','socket.onmessage=async event=>');
 script=script.replace("if(message.type.startsWith('screen:'))",`if(message.type==='screen:hello'){const temporary=await fetch('/__fixture/ice?index='+index).then(r=>r.json());message.iceServers=temporary.iceServers;message.expires=temporary.expires;message.relayAvailable=true;}if(message.type.startsWith('screen:'))`);
 script=script.replace('turnTested:false','turnTested:true,turnTransport:'+JSON.stringify(transport));fs.writeFileSync(path.join(runtime,'web/browser-test.js'),script);
}
let code=fs.readFileSync(path.join(source,'server.mjs'),'utf8').replace("from 'ws'",'from '+JSON.stringify(pathToFileURL(path.join(source,'node_modules/ws/wrapper.mjs')).href));
code=code.replace("'brand.ico']","'brand.ico','synthetic-capture.js','browser-test.js']");
const marker="if(req.method==='GET'&&url.pathname==='/health')";
if(!code.includes(marker))throw Error('Fixture route marker missing');
code=code.replace(marker,`if(req.method==='GET'&&url.pathname==='/__fixture/config'){json(res,200,JSON.parse(await readFile(new URL('./fixture-config.json',import.meta.url),'utf8')));return;}
if(req.method==='GET'&&url.pathname==='/__fixture/ice'){const value=JSON.parse(await readFile(new URL('./turn-ice.json',import.meta.url),'utf8')),index=Number(url.searchParams.get('index'));if(![0,1,2].includes(index))throw Error('Invalid test index');json(res,200,{expires:value.expires,iceServers:value.profiles[index].filter(x=>x.username).map(x=>({...x,urls:x.urls.filter(u=>u===${JSON.stringify(transport)})})).filter(x=>x.urls.length)});return;}
if(req.method==='POST'&&url.pathname==='/__fixture/drop-controller'){for(const peer of peers.values())peer.controller?.terminate();json(res,200,{synthetic:true});return;}
if(req.method==='POST'&&url.pathname==='/__fixture/report'){const pieces=[];let total=0;for await(const piece of req){total+=piece.length;if(total>65536)throw Error('Fixture report too large');pieces.push(piece);}const value=JSON.parse(Buffer.concat(pieces).toString());(await import('node:fs/promises')).writeFile(new URL('../browser-report.json',import.meta.url),JSON.stringify(value,null,2));json(res,200,{saved:true});return;}
if(req.method==='GET'&&url.pathname==='/__screen-fixture'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(await readFile(new URL('./web/fixture.html',import.meta.url)));return;}
${marker}`);
fs.writeFileSync(path.join(runtime,'server.mjs'),code);
let landing=fs.readFileSync(path.join(runtime,'web/home.html'),'utf8').replace('<script type="module"','<script src="/synthetic-capture.js"></script><script type="module"');fs.writeFileSync(path.join(runtime,'web/home.html'),landing);
let html=fs.readFileSync(path.join(runtime,'web/room.html'),'utf8').replace('<script type="module"','<script src="/synthetic-capture.js"></script><script type="module"');fs.writeFileSync(path.join(runtime,'web/room.html'),html);
fs.writeFileSync(path.join(runtime,'web/fixture.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>VoiceBridge 屏幕共享浏览器验证</title><style>body{background:#101927;color:#edf6ff;font:16px system-ui;margin:32px}button{font:inherit;padding:12px 20px;border:0;border-radius:8px;background:#68d8b0;color:#10251e;cursor:pointer}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin:20px 0}article{background:#1b2b3f;border:1px solid #38516b;border-radius:12px;padding:15px}video{width:100%;aspect-ratio:16/9;background:#050b11}li{padding:6px;color:#92e9c7}p{color:#b8cee4}#status{font-size:20px;color:#8ee6bd}</style><h1>屏幕共享 · 真实浏览器验证</h1><p>画面来自合成画布，只验证视频管道；不读取真实屏幕或麦克风。</p><button id="run">开始视频验证</button><p id="status">等待开始</p><div class="grid">${[0,1,2].map((i)=>`<article><h3>${['发起者','观看者一','观看者二'][i]}</h3><p id="state${i}">待连接</p><video id="video${i}" autoplay muted playsinline></video></article>`).join('')}</div><ol id="results"></ol><script src="/synthetic-capture.js"></script><script type="module" src="/browser-test.js"></script></html>`);
const {startServer}=await import(pathToFileURL(path.join(runtime,'server.mjs')));
const service=await startServer({authRequired:false,port:4091,host:'127.0.0.1',publicRooms:true,publishKeyHash:createHash('sha256').update('1'.repeat(64)).digest('hex'),screenConfig:screenConfiguration({STUN_URLS:'stun:127.0.0.1:'+stun.address().port})});
const created=await(await fetch(service.url+'/api/rooms',{method:'POST',body:'{}'})).json(),root=randomBytes(32).toString('hex'),cipher=new RoomCrypto(created.id,root);
fs.writeFileSync(path.join(runtime,'fixture-config.json'),JSON.stringify({id:created.id,listenToken:created.listenToken,key:root,turnTransport:transport}));
const socket=new WebSocket(service.url.replace('http:','ws:')+`/api/rooms/${created.id}/voice`,{origin:service.url});let member,control,connection,sequence=0,revision=0,attached=false,options={microphone:true,microphoneGain:100,speakerGain:0,talkMode:'free',talkKey:86,sharing:false,sourceId:'synthetic',musicGain:100,autoBuffer:true,memberVoice:{},memberMusic:{}};
const send=message=>{if(socket.readyState===1)socket.send(JSON.stringify(message));};await once(socket,'open');send({type:'join',version:3,role:'desktop',token:created.listenToken,name:'合成验证主持人',hostToken:created.writeToken});
socket.on('message',async(data,binary)=>{if(binary)return;const message=JSON.parse(data);
  if(message.type==='welcome'){member=message.id;control=message.controlToken;fs.writeFileSync(path.join(base,'fixture-links.json'),JSON.stringify({test:service.url+'/__screen-fixture',controller:`${service.url}/room/${created.id}#${created.listenToken}.${root}.desktop.${member}.${control}`,syntheticOnly:true}));}
  if(message.type==='controllerAttached'){if(attached)options.microphone=false;attached=true;connection=message.connectionId;sequence=revision=0;}
  if(message.type==='controllerDetached'){connection=null;options.microphone=false;}
  if(message.type==='control'&&message.connectionId===connection){const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:Buffer.from(message.iv,'base64'),additionalData:new TextEncoder().encode(`${created.id}|control|${member}|${connection}|${message.sequence}`)},await cipher.key(`VoiceBridge control v2|${member}|${connection}`),Buffer.from(message.data,'base64'));const command=JSON.parse(new TextDecoder().decode(plain));if(command.action==='configure'){options=command.options;revision=command.revision;send({type:'flags',microphone:options.microphone,music:options.sharing});}}
});
const timer=setInterval(async()=>{if(!connection||!member)return;const conn=connection,seq=sequence++,iv=crypto.getRandomValues(new Uint8Array(12)),value={options,noiseSuppressionAvailable:true,microphones:[{id:'synthetic',name:'合成输入 · 无真实麦克风'}],outputs:[{id:'synthetic',name:'合成静音输出'}],sources:[{id:'synthetic',name:'合成播放器',active:true}],status:'合成验证：无真实设备采集',streams:[],microphonePeak:0,speakerPeak:0,appliedRevision:revision};const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(`${created.id}|state|${member}|${conn}|${seq}`)},await cipher.key(`VoiceBridge state v2|${member}|${conn}`),new TextEncoder().encode(JSON.stringify(value)));send({type:'state',connectionId:conn,sequence:seq,iv:Buffer.from(iv).toString('base64'),data:Buffer.from(encrypted).toString('base64')});},500);
let stopping=false;async function stop(){if(stopping)return;stopping=true;clearInterval(timer);clearTimeout(expire);socket.terminate();stun.close();await service.stop();await issuer?.stop();}
process.on('SIGINT',()=>void stop());process.on('SIGTERM',()=>void stop());const expire=setTimeout(()=>void stop(),1800000);
console.log('Synthetic screen fixture ready at '+service.url+'/__screen-fixture');
