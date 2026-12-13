import http from 'node:http';
import {readFile,writeFile,rename,mkdir,readdir} from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {WebSocketServer,WebSocket} from 'ws';
import {ScreenRooms,screenConfiguration} from './screen-room.mjs';
import {Outbound} from './outbound.mjs';
import {createAuth} from './auth.mjs';
import {RoomChat} from './room-chat.mjs';
import {RoomAttachments,maxAttachmentBytes} from './room-attachments.mjs';
import {TransferBudget} from './transfer-budget.mjs';
import {coverId,defaultAvatar} from './presets.mjs';

const hex=n=>randomBytes(n).toString('hex'),hash=s=>createHash('sha256').update(s).digest('hex');
const valid=(value,n)=>typeof value==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(value);
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Permissions-Policy':'microphone=(self), camera=(), display-capture=(self)','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; media-src 'self' blob: mediastream:; worker-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"};
const json=(res,status,data)=>{res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
const clean=(value,max)=>typeof value==='string'?value.replace(/[\p{C}]/gu,'').trim().slice(0,max):'';
export async function startServer({port=Number(process.env.PORT||3000),host='0.0.0.0',origin=process.env.PUBLIC_ORIGIN||process.env.RENDER_EXTERNAL_URL,publishKeyHash=process.env.PUBLISH_KEY_HASH,publicRooms=process.env.PUBLIC_ROOM_CREATION==='1',screenConfig=screenConfiguration(),now=Date.now,idleMs=1800000,resumeMs=90000,metricsFile=process.env.DOWNLOAD_METRICS_FILE,authRequired=true,authOptions={},channel=process.env.VOICEBRIDGE_CHANNEL||'stable',budget=new TransferBudget()}={}){
  if(!['stable','preview'].includes(channel))throw Error('Invalid release channel');
  if(channel==='preview'&&(!valid(authOptions.previewInviteHash||process.env.PREVIEW_INVITE_HASH,64)||!authRequired||
    !origin||new URL(origin).hostname!=='preview.voicebridge-room.cn'&&!['localhost','127.0.0.1'].includes(new URL(origin).hostname)))
    throw Error('Preview requires its own origin, account service and registration invite');
  const preview=channel==='preview',roomLimit=preview?2:4;
  const version=preview?'0.18.0-beta.1':'0.18.0',scheme=preview?'voicebridge-preview':'voicebridge';
  const installer=preview?'/downloads/VoiceBridgeSetup.exe':'https://github.com/zhangmingfeng962-cyber/VoiceBridge/releases/latest/download/VoiceBridgeSetup.exe';
  if(!valid(publishKeyHash,64))throw new Error('Configure PUBLISH_KEY_HASH. Never publish the sender key.');
  const rooms=new Map(),peers=new Map(),creationAttempts=new Map(),creationRequests=new Map(),tickets=new Map(),joinAttempts=new Map(),transfers=new Map();let stopped=false,audioBytes=0,lastMetric=Date.now();
  const files=new RoomAttachments(budget,now);
  const assets=new Map();for(const name of await readdir(new URL('./web/',import.meta.url)))if(/^[a-z0-9.-]+\.(html|js|css|ico|svg|png|jpg|webmanifest)$/.test(name))assets.set('/'+name,await readFile(new URL('./web/'+name,import.meta.url)));
  const send=(socket,value,binary=false)=>{if(socket?.readyState!==WebSocket.OPEN)return;socket.outbound??=new Outbound(socket,now);socket.outbound.push(value,binary);};
  const screens=new ScreenRooms(send,screenConfig);
  const desktopVideoViews=peer=>[peer.controller,peer.media].filter(view=>view?.desktopVideo&&view.readyState===WebSocket.OPEN);
  function activateDesktopVideo(peer,view){
    const previous=screens.clients.get(peer.id)?.socket;
    if(previous===view)return;
    screens.attach(peer,view);
    if(previous?.videoHandoff)send(previous,{type:'screen:standby'});
  }
  function offerDesktopVideo(peer,view){
    if(!view.desktopVideo)return;
    const active=screens.clients.get(peer.id)?.socket;
    const presenting=screens.shares.get(peer.room)?.owner===peer.id||screens.cameras.has(peer.id);
    if(!desktopVideoViews(peer).includes(active)||!presenting&&(view===peer.controller?view.videoHandoff:!active.videoHandoff))
      activateDesktopVideo(peer,view);
    else if(view.videoHandoff)send(view,{type:'screen:standby'});
  }
  function closeDesktopVideo(peer,view){
    if(peers.get(peer.id)!==peer||screens.clients.get(peer.id)?.socket!==view)return;
    const [next]=desktopVideoViews(peer);
    if(next)activateDesktopVideo(peer,next);
    else screens.detach(peer.id,view);
  }
  const roster=room=>({type:'members',members:[...peers.values()].filter(p=>p.room===room).map(p=>({id:p.id,name:p.name,userId:p.userId,avatarUrl:p.avatarUrl||defaultAvatar(p.userId||p.id),shortId:p.userId?.slice(0,6),desktop:p.role==='desktop',connected:p.socket?.readyState===WebSocket.OPEN,microphone:p.microphone,music:p.music,source:p.music?p.source:''}))});
  const describe=room=>{
    const members=[...peers.values()].filter(p=>p.room===room.id);
    return {id:room.id,name:room.name,coverId:room.coverId,public:room.public,ownerId:room.host,ownerName:peers.get(room.host)?.name||'',
      count:members.filter(p=>p.socket?.readyState===WebSocket.OPEN).length,capacity:8,
      canJoin:members.filter(p=>p.disconnectedAt===null||now()-p.disconnectedAt<resumeMs).length<8};
  };
  const announce=id=>{const data=roster(id),room=rooms.get(id);for(const p of peers.values())if(p.room===id){send(p.socket,data);if(room)send(p.socket,{type:'room',...describe(room)});for(const view of [p.controller,p.media])if(view){send(view,data);if(room)send(view,{type:'room',...describe(room)});}}screens.notify(id);};
  const removeRoom=id=>{rooms.delete(id);files.leaveRoom(id);screens.dropRoom(id);for(const p of [...peers.values()])if(p.room===id){p.controller?.close(4004,'Room closed');p.media?.close(4004,'Room closed');p.socket.close(4004,'Room closed');peers.delete(p.id);}};
  const roomOccupied=id=>[...peers.values()].some(p=>p.room===id&&(p.socket?.readyState===WebSocket.OPEN||p.controller?.readyState===WebSocket.OPEN));
  const hasRoomSlot=(room,time)=>!room.started&&room.expires>=time||[...peers.values()].some(p=>p.room===room.id&&
    (p.disconnectedAt===null||time-p.disconnectedAt<resumeMs));
  function roomCapacityAvailable(room){
    const time=now();
    return room&&hasRoomSlot(room,time)||[...rooms.values()].filter(entry=>hasRoomSlot(entry,time)).length<roomLimit;
  }
  const liveRoom=id=>{const room=rooms.get(id);if(!room)return null;
    if(roomOccupied(id)){room.started=true;room.emptySince=null;}
    else if(room.started&&room.emptySince===null)room.emptySince=now();
    if(!room.started&&room.expires<now()||room.started&&room.emptySince!==null&&now()-room.emptySince>=idleMs){removeRoom(id);return null;}return room;
  };
  const dropPeer=(peer,code=1000)=>{if(peers.get(peer.id)!==peer)return;peers.delete(peer.id);screens.detach(peer.id);peer.controller?.close(4004,'Desktop left');peer.media?.close(4004,'Desktop left');peer.socket?.close(code,code===4011?'Removed by owner':'Left room');const room=rooms.get(peer.room);if(room?.host===peer.id){room.host=[...peers.values()].find(p=>p.room===peer.room&&p.socket?.readyState===WebSocket.OPEN)?.id||null;room.ownerAccountId=peers.get(room.host)?.userId||null;}liveRoom(peer.room);announce(peer.room);};
  function expireSeats(roomId){
    const time=now();
    for(const peer of peers.values())if((!roomId||peer.room===roomId)&&peer.disconnectedAt!==null&&time-peer.disconnectedAt>=resumeMs)dropPeer(peer);
  }
  function findReplaceableReservation(userId){
    const pending=[...rooms.values()].find(room=>!room.started&&room.ownerAccountId===userId);
    if(pending)return {room:pending,members:[]};
    for(const room of rooms.values()){
      const members=[...peers.values()].filter(peer=>peer.room===room.id);
      if(members.length&&members.every(peer=>peer.userId===userId&&peer.disconnectedAt!==null&&
        [peer.socket,peer.controller,peer.media].every(socket=>socket?.readyState!==WebSocket.OPEN)))return {room,members};
    }
    return null;
  }
  const auth=authRequired?await createAuth({...authOptions,previewInviteHash:preview?(authOptions.previewInviteHash||process.env.PREVIEW_INVITE_HASH):null,authorizeAttachment:(identity,body)=>{const member=peers.get(body.memberId);return member?.room===body.roomId&&member?.userId===identity.userId&&member.role==='desktop';},onChange:result=>{
    const affected=new Set();for(const peer of [...peers.values()]){
      if(result.sessionHash&&peer.sessionHash===result.sessionHash||result.revokedUserId===peer.userId&&peer.sessionHash!==result.keepSessionHash){dropPeer(peer,4003);continue;}
      if(result.user?.id===peer.userId){peer.name=result.user.nickname;peer.avatarUrl=result.user.avatarUrl;affected.add(peer.room);}
    }for(const id of affected)announce(id);
  }}):null;
  const readBody=async req=>{let size=0;const pieces=[];for await(const chunk of req){size+=chunk.length;if(size>2048)throw new Error('Body too large');pieces.push(chunk);}return Buffer.concat(pieces).toString();};
  const server=http.createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,origin||`http://127.0.0.1:${server.address().port}`);
      if(req.headers.origin&&req.headers.origin!==url.origin){json(res,403,{error:'Origin rejected'});return;}
      if(auth&&await auth.route(req,res,url,json))return;
      const identity=auth&&url.pathname.startsWith('/api/')?await auth.authenticate(req):null;
      const attachment=url.pathname.match(/^\/api\/rooms\/([a-f0-9]{32})\/attachments\/([a-f0-9]{32})$/);
      req.setTimeout(attachment?30000:15000,()=>req.destroy());
      if(attachment){
        if(!identity||identity.scope==='controller'){json(res,401,{error:'请先登录后访问房间附件'});return;}
        const [,id,attachmentId]=attachment;
        const admitted=()=>rooms.has(id)&&[...peers.values()].some(p=>p.room===id&&p.userId===identity.userId&&
          (p.socket?.readyState===WebSocket.OPEN||p.controller?.readyState===WebSocket.OPEN));
        if(!liveRoom(id)||!admitted()){json(res,403,{error:'仅当前房间成员可访问附件'});return;}
        try{
          if(req.method==='PUT'){await files.put(req,res,id,attachmentId,identity.userId,admitted);json(res,201,{attachmentId});}
          else if(req.method==='GET')await files.download(res,id,attachmentId,admitted,headers);
          else if(req.method==='DELETE'){files.cancel(id,attachmentId,identity.userId);res.writeHead(204,headers);res.end();}
          else json(res,405,{error:'不支持此附件操作'});
        }catch(error){if(!res.headersSent&&!res.destroyed)json(res,error.status||500,{error:error.status?error.message:'附件暂不可用，请重试'});else res.destroy();}
        return;
      }
      if(auth&&req.method!=='GET'&&(url.pathname.startsWith('/api/rooms')||url.pathname.startsWith('/api/lobby/'))&&!identity){json(res,401,{error:'请登录 VoiceBridge 后加入房间',code:'login_required'});return;}
      if(req.method==='GET'&&url.pathname==='/api/lobby/rooms'){for(const id of [...rooms.keys()])liveRoom(id);json(res,200,{rooms:[...rooms.values()].filter(r=>r.public&&roomOccupied(r.id)).map(describe)});return;}
      const roomStatus=url.pathname.match(/^\/api\/rooms\/([a-f0-9]{32})\/status$/);
      if(req.method==='GET'&&roomStatus){if(auth&&!identity){json(res,401,{error:'登录已失效，请重新登录',code:'login_required'});return;}const exists=!!liveRoom(roomStatus[1]);json(res,exists?200:404,exists?{exists}:{exists,code:'room_closed',error:'房间已关闭或邀请已过期'});return;}
      const handoff=url.pathname.match(/^\/api\/rooms\/([a-f0-9]{32})\/desktop-transfer(?:\/(status))?$/);
      if(req.method==='POST'&&handoff){
        if(!auth||!identity||identity.scope==='controller'){json(res,403,{error:'仅已登录的房间成员可使用桌面接管'});return;}
        const room=liveRoom(handoff[1]);
        if(!room||room.banned.has(identity.userId)){json(res,404,{error:'房间已关闭或无权加入'});return;}
        const body=JSON.parse(await readBody(req)||'{}');
        if(handoff[2]){
          const entry=valid(body.ticket,64)?transfers.get(hash(body.ticket)):null;
          if(!entry||entry.until<now()||entry.room!==room.id||entry.browserSession!==identity.sessionHash){json(res,410,{error:'打开软件的凭据已过期，请重新点击'});return;}
          const peer=peers.get(entry.member);
          if(entry.committed&&peer?.role==='desktop'&&peer.userId===entry.userId&&peer.controlToken===entry.controlToken){
            json(res,200,{ready:true,memberId:peer.id,controlToken:peer.controlToken});return;
          }
          if(!peer||peer.role!=='browser'||peer.socket!==entry.browserSocket){json(res,409,{error:'网页连接已变化，请重新打开软件'});return;}
          json(res,200,{ready:false});return;
        }
        const peer=peers.get(body.memberId);
        if(!peer||peer.room!==room.id||peer.role!=='browser'||peer.userId!==identity.userId||
          peer.sessionHash!==identity.sessionHash||peer.socket?.readyState!==WebSocket.OPEN||
          !valid(body.resumeToken,64)||!equal(hash(body.resumeToken),peer.resumeHash)){
          json(res,403,{error:'请先在当前网页加入该房间'});return;
        }
        for(const [key,value] of transfers)if(value.until<now()||value.member===peer.id&&!value.committed)transfers.delete(key);
        if(transfers.size>=128){json(res,429,{error:'操作较频繁，请稍后重试'});return;}
        const ticket=hex(32);
        transfers.set(hash(ticket),{member:peer.id,room:peer.room,userId:identity.userId,browserSession:identity.sessionHash,browserSocket:peer.socket,until:now()+300000});
        json(res,200,{ticket,expiresIn:300});return;
      }
      const publicJoin=url.pathname.match(/^\/api\/lobby\/rooms\/([a-f0-9]{32})\/join$/);
      if(req.method==='POST'&&publicJoin){
        const account=identity?.userId||req.socket.remoteAddress||'unknown';
        const time=now(),previous=joinAttempts.get(account)||{until:time+60000,count:0};
        if(previous.until<=time){previous.until=time+60000;previous.count=0;}
        if(previous.count>=30){res.setHeader('Retry-After',String(Math.ceil((previous.until-time)/1000)));json(res,429,{code:'join_rate_limited',error:'入房操作过于频繁，请稍后重试'});return;}
        previous.count++;joinAttempts.set(account,previous);
        expireSeats(publicJoin[1]);
        const room=liveRoom(publicJoin[1]);if(!room?.public||!room.started){json(res,404,{code:'room_closed',error:'房间已关闭或不再公开'});return;}
        if(identity&&room.banned.has(identity.userId)){json(res,403,{code:'removed',error:'你已被移出房间'});return;}
        if([...peers.values()].filter(p=>p.room===room.id).length>=8){json(res,409,{code:'room_full',error:'房间已满，最多 8 人'});return;}
        if(!roomCapacityAvailable(room)){json(res,503,{code:'room_capacity',error:'服务器的房间额度已满，请等其他房间空闲后重试'});return;}
        if(tickets.size>=512){json(res,429,{code:'join_rate_limited',error:'入房操作过于频繁，请稍后重试'});return;}
        const token=hex(32);tickets.set(hash(token),{room:room.id,userId:identity?.userId,until:time+30000});json(res,200,{id:room.id,name:room.name,token,key:room.publicKey,origin:url.origin});return;
      }
      if(req.method==='GET'&&url.pathname==='/health'){json(res,200,{service:'VoiceBridge encrypted music relay',protocol:3,version:3,release:version,channel,roomLimit,desktopTransfer:true,cameraShare:true,authRequired,passwordLogin:true,publicRooms,rename:true,nativeControls:true,lobby:true,resume:true,resumeMs,idleRoomMs:idleMs,roomTimeLimit:null,ready:true,voiceRooms:true,chatVersion:2,maxAttachmentBytes,screenShare:1,screenRelay:!!screenConfig.turn.length,codec:'opus',sampleRate:48000,musicBitrate:256000,frameMs:20});return;}
      if(req.method==='GET'&&(['/','/lobby','/login','/account'].includes(url.pathname)||/^\/rooms?\/[a-f0-9]{32}$/.test(url.pathname))){res.writeHead(200,{...headers,...(/^\/rooms?\//.test(url.pathname)?{'Permissions-Policy':'microphone=(self), camera=(self), display-capture=(self)'}:{}),'Content-Type':'text/html; charset=utf-8'});const page=url.pathname==='/'?'/home.html':url.pathname==='/lobby'?'/lobby.html':url.pathname==='/login'?'/login.html':url.pathname==='/account'?'/account.html':'/room.html';
        const document=assets.get(page).toString().replace('<html lang="zh-CN">','<html lang="zh-CN" data-channel="'+channel+'" data-scheme="'+scheme+'" data-version="'+version+'">');
        res.end(document.replaceAll('href="/downloads/VoiceBridgeSetup.exe"','href="'+installer+'"'));return;}
      if(req.method==='GET'&&assets.has(url.pathname)&&!url.pathname.endsWith('.html')){const extension=url.pathname.split('.').pop(),types={ico:'image/x-icon',png:'image/png',jpg:'image/jpeg',svg:'image/svg+xml',webmanifest:'application/manifest+json',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8'};res.writeHead(200,{...headers,'Content-Type':types[extension]||'application/octet-stream'});res.end(assets.get(url.pathname));return;}
      if(req.method==='POST'&&url.pathname==='/api/rooms'){
        const token=(req.headers.authorization||'').replace(/^Bearer /,''),authorized=valid(token,64)&&equal(hash(token),publishKeyHash);
        if(!authorized&&!publicRooms&&!identity){json(res,403,{error:'Public room creation is disabled'});return;}
        const body=JSON.parse(await readBody(req)||'{}');
        if(body.public===true&&!valid(body.publicKey,64)){json(res,400,{error:'Public room key required'});return;}
        const name=clean(body.name,32)||'音乐房间',isPublic=body.public===true,publicKey=isPublic?body.publicKey:null;
        const time=now(),account=identity?'user:'+identity.userId:authorized?'publisher':'address:'+(req.socket.remoteAddress||'unknown');
        const requestId=req.headers['idempotency-key'];
        if(requestId!==undefined&&!valid(requestId,32)){json(res,400,{code:'invalid_request',error:'建房请求编号无效'});return;}
        const selectedCover=typeof body.coverId==='string'&&/^r[1-6]$/.test(body.coverId)?body.coverId:null;
        const requestKey=requestId?account+':'+requestId:null,digest=requestKey?hash(JSON.stringify([name,isPublic,publicKey,selectedCover])):null;
        if(requestKey){
          const previous=creationRequests.get(requestKey);
          if(previous){
            if(previous.digest!==digest){json(res,409,{code:'request_conflict',error:'房间资料已更改，请重新发起建房'});return;}
            if(!liveRoom(previous.response.id)){json(res,410,{code:'room_closed',error:'原房间已过期，请重新创建'});return;}
            json(res,200,previous.response);return;
          }
        }
        expireSeats();
        for(const id of rooms.keys())liveRoom(id);
        const atCapacity=!roomCapacityAvailable();
        const replacement=atCapacity&&identity?findReplaceableReservation(identity.userId):null;
        if(atCapacity&&!replacement||rooms.size>=64||requestKey&&creationRequests.size>=4096){json(res,429,{code:'room_capacity',error:'服务器的房间额度已满，请等其他房间空闲后重试'});return;}
        if(!authorized){
          for(const [key,value] of creationAttempts)if(value.until<=time)creationAttempts.delete(key);
          const attempt=creationAttempts.get(account)||{count:0,until:time+60000};
          if(attempt.count>=4||creationAttempts.size>=1024&&!creationAttempts.has(account)){
            res.setHeader('Retry-After',String(Math.ceil((attempt.until-time)/1000)));
            json(res,429,{code:'create_rate_limited',error:'建房操作过于频繁，请稍后重试'});return;
          }
          attempt.count++;creationAttempts.set(account,attempt);
        }
        const id=hex(16),writeToken=hex(32),listenToken=hex(32);
        const expires=time+(authorized||requestKey?120000:30000);
        const response={id,writeToken,listenToken,protocol:3,expiresIn:(expires-time)/1000};
        if(replacement){
          // The accepted creation can reuse the caller's idle slot without disturbing other members.
          if(replacement.room.started)for(const peer of replacement.members)dropPeer(peer);
          else removeRoom(replacement.room.id);
        }
        rooms.set(id,{id,name,coverId:coverId(selectedCover,id),public:isPublic,publicKey,writeHash:hash(writeToken),listenHash:hash(listenToken),created:time,expires,started:false,emptySince:null,host:null,ownerAccountId:identity?.userId,banned:new Set(),chat:new RoomChat(now,files)});
        if(requestKey)creationRequests.set(requestKey,{digest,response,until:time+300000});
        json(res,201,response);return;
      }
      const match=url.pathname.match(/^\/api\/rooms\/([a-f0-9]{32})$/);
      if(match&&req.method==='DELETE'){
        const room=liveRoom(match[1]),token=(req.headers.authorization||'').replace(/^Bearer /,'');if(!room){json(res,404,{error:'Room closed'});return;}
        if(!valid(token,64)||!equal(hash(token),room.writeHash)){json(res,403,{error:'Owner credential invalid'});return;}
        if([...peers.values()].some(p=>p.room===room.id)){json(res,409,{error:'Members are still in this room; leaving does not close it'});return;}
        removeRoom(room.id);json(res,200,{stopped:true});return;
      }
      json(res,/^\/api\/rooms\//.test(url.pathname)?426:404,{error:'Please use VoiceBridge 0.9 or newer'});
    }catch{if(!res.headersSent)json(res,400,{error:'Invalid room request'});else res.end();}
  });
  const wss=new WebSocketServer({noServer:true,maxPayload:96000,perMessageDeflate:false,handleProtocols:protocols=>protocols.has('voicebridge')?'voicebridge':false});
  server.on('upgrade',async(req,socket,head)=>{
    try{
    const match=req.url?.match(/^\/api\/rooms\/([a-f0-9]{32})\/voice$/),expected=origin||`http://127.0.0.1:${server.address().port}`;
    if(!match||req.headers.origin!==expected){socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;}
    if(stopped||wss.clients.size>=80){socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');return;}
    if(!liveRoom(match[1])){socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');return;}
    let identity=auth?await auth.authenticate(req):null;
    if(auth&&!identity){const protocols=String(req.headers['sec-websocket-protocol']||'').split(',').map(v=>v.trim());const ticket=protocols.find(v=>/^vb-ticket\.[a-f0-9]{64}$/.test(v))?.slice(10);identity=auth.consumeAttachment(ticket);}
    if(auth&&!identity){socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');return;}
    wss.handleUpgrade(req,socket,head,ws=>{ws.identity=identity;wss.emit('connection',ws,match[1]);});
    }catch{socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');}
  });
  wss.on('connection',(socket,roomId)=>{
    let peer=null,controllerOf=null,mediaOf=null,connectionId=null,joined=false,lastSeen=now(),frames=[0,0],controls=0,start=Date.now(),lastControl=-1;
    const deadline=setTimeout(()=>socket.close(4003,'Join required'),10000);deadline.unref();socket.on('error',()=>{});socket.on('pong',()=>{lastSeen=now();});
    socket.on('close',(code)=>{
      clearTimeout(deadline);
      if(mediaOf?.media===socket){mediaOf.media=null;closeDesktopVideo(mediaOf,socket);announce(roomId);}
      if(controllerOf&&controllerOf.controller===socket){controllerOf.controller=null;closeDesktopVideo(controllerOf,socket);if(!controllerOf.nativeControls)controllerOf.microphone=false;send(controllerOf.socket,{type:'controllerDetached'});announce(roomId);}
      if(peer&&peer.socket===socket&&peers.get(peer.id)===peer){
        if(!peer.resumeHash||socket.explicitLeave||code===4003){dropPeer(peer);return;}
        peer.disconnectedAt=now();peer.microphone=false;peer.music=false;
        // Keep the paired page and an existing independent video connection alive.
        if(peer.role==='browser')screens.suspend(peer.id,socket);
        send(peer.controller,{type:'desktopConnection',connected:false});liveRoom(roomId);announce(roomId);
      }
    });
    socket.on('message',async(data,binary)=>{
      try{
        if(Date.now()-start>=1000){start=Date.now();controls=0;frames=[0,0];}
        if(!joined){
          if(binary)throw new Error('Join required');const input=JSON.parse(data.toString()),room=liveRoom(roomId);if(!room||input.type!=='join'||!([3,4].includes(input.version))||auth&&input.version!==4)throw new Error('Upgrade required');
          socket.videoVersion=input.videoVersion===2?2:1;
          socket.videoHandoff=input.videoHandoff===true&&socket.videoVersion===2;
          if(input.role==='media'){
            const target=peers.get(input.memberId),id=socket.identity;
            if(auth&&(target?.userId!==id?.userId||id.scope==='controller'&&(id.roomId!==roomId||id.memberId!==input.memberId)))throw Error('Media identity invalid');
            if(!target||target.room!==roomId||target.role!=='desktop'||!valid(input.controlToken,64)||!equal(input.controlToken,target.controlToken))throw Error('Media capability invalid');
            target.media?.close(4001,'Replaced by another media view');mediaOf=target;target.media=socket;socket.desktopVideo=true;
            joined=true;clearTimeout(deadline);send(socket,{type:'welcome',role:'media',id:target.id});
            offerDesktopVideo(target,socket);announce(roomId);return;
          }
          if(input.role==='controller'){
            const target=peers.get(input.memberId);if(auth&&(target?.userId!==socket.identity?.userId||socket.identity.scope==='controller'&&(socket.identity.roomId!==roomId||socket.identity.memberId!==input.memberId)))throw Error('Controller identity invalid');if(!target||target.room!==roomId||target.role!=='desktop'||!valid(input.controlToken,64)||!equal(input.controlToken,target.controlToken))throw new Error('Control capability invalid');
            target.controller?.close(4001,'Replaced by another control page');controllerOf=target;target.controller=socket;connectionId=hex(16);target.connectionId=connectionId;target.lastState=-1;target.pendingControl=null;if(target.hadController&&!target.nativeControls)target.microphone=false;target.hadController=true;
            socket.desktopVideo=socket.videoHandoff||input.controlOnly!==true;
            socket.roomChat=[1,2].includes(input.chatVersion)?input.chatVersion:undefined;
            joined=true;clearTimeout(deadline);send(socket,{type:'welcome',role:'controller',id:target.id,connectionId,chatVersion:socket.roomChat});offerDesktopVideo(target,socket);send(target.socket,{type:'controllerAttached',connectionId});send(socket,roster(roomId));announce(roomId);return;
          }
          if(auth&&(socket.identity.scope==='controller'||room.banned.has(socket.identity.userId))){socket.close(4011,'Not admitted');return;}
          if(!['desktop','browser'].includes(input.role))throw new Error('Invalid role');
          socket.roomChat=[1,2].includes(input.chatVersion)?input.chatVersion:undefined;
          const chatVersion=socket.roomChat;
          if(input.role==='desktop'&&input.transfer!==undefined){
            const entry=valid(input.transfer,64)?transfers.get(hash(input.transfer)):null;
            const previous=entry&&peers.get(entry.member);
            if(!auth||!entry||entry.committed||entry.until<now()||entry.room!==roomId||
              entry.userId!==socket.identity.userId||previous?.role!=='browser'||previous.socket!==entry.browserSocket||
              previous.socket.readyState!==WebSocket.OPEN){
              socket.close(4013,'Desktop transfer expired or invalid');return;
            }
            const microphone=previous.microphone,oldSocket=previous.socket,resumeToken=hex(32),controlToken=hex(32);
            screens.detach(previous.id,oldSocket);
            peer=previous;Object.assign(peer,{role:'desktop',socket,sessionHash:socket.identity.sessionHash,nativeControls:true,
              disconnectedAt:null,resumeHash:hash(resumeToken),controlToken,microphone:false,music:false,source:''});
            entry.committed=true;entry.controlToken=controlToken;entry.until=now()+60000;
            joined=true;clearTimeout(deadline);room.emptySince=null;
            send(socket,{type:'welcome',role:'desktop',id:peer.id,resumeToken,resumeMs,controlToken,transferred:true,microphone,lastSequences:peer.lastSequences,chatVersion});
            oldSocket.close(4014,'Desktop took over the seat');announce(roomId);return;
          }
          if(input.resume){
            const previous=peers.get(input.resume.memberId);
            if(!previous||auth&&previous.userId!==socket.identity.userId||previous.room!==roomId||previous.role!==input.role||!valid(input.resume.token,64)||!equal(hash(input.resume.token),previous.resumeHash)||previous.disconnectedAt!==null&&now()-previous.disconnectedAt>=resumeMs){socket.close(4010,'Resume expired');return;}
            const old=previous.socket;peer=previous;peer.socket=socket;peer.disconnectedAt=null;peer.sessionHash=socket.identity?.sessionHash;old?.close(4001,'Connection replaced');joined=true;clearTimeout(deadline);room.emptySince=null;
            send(socket,{type:'welcome',role:peer.role,id:peer.id,resumed:true,resumeMs,controlToken:peer.controlToken,controllerPresent:!!peer.controller,connectionId:peer.connectionId,pendingControl:peer.pendingControl,chatVersion});
            if(peer.role==='browser')screens.attach(peer,socket,true);
            send(peer.controller,{type:'desktopConnection',connected:true});announce(roomId);return;
          }
          expireSeats(roomId);
          const joinNonce=valid(input.joinNonce,32)?hash(input.joinNonce):null;
          const repeated=joinNonce&&[...peers.values()].find(member=>member.room===roomId&&member.role===input.role&&
            member.joinNonce===joinNonce&&(auth?member.userId===socket.identity.userId:valid(input.token,64)&&member.initialToken===hash(input.token)));
          if(repeated){
            const before=repeated.socket,resumeToken=hex(32);
            peer=repeated;peer.socket=socket;peer.disconnectedAt=null;peer.sessionHash=socket.identity?.sessionHash;
            peer.resumeHash=hash(resumeToken);peer.joinNonce=null;peer.microphone=false;peer.music=false;
            before?.close(4001,'Initial join retried');joined=true;clearTimeout(deadline);room.emptySince=null;
            send(socket,{type:'welcome',role:peer.role,id:peer.id,resumeToken,resumed:true,resumeMs,controlToken:peer.controlToken,chatVersion});
            if(peer.role==='browser')screens.attach(peer,socket,true);
            announce(roomId);return;
          }
          const admission=valid(input.token,64)?tickets.get(hash(input.token)):null;
          if(!valid(input.token,64)||!equal(hash(input.token),room.listenHash)&&!(room.public&&admission?.room===roomId&&admission.until>=now()&&(!auth||admission.userId===socket.identity.userId))){socket.close(chatVersion?4016:4003,'Invitation expired or invalid');return;}
          if(auth&&[...peers.values()].some(p=>p.room===roomId&&p.userId===socket.identity.userId)){socket.close(4012,'Account already in this room');return;}
          if([...peers.values()].filter(p=>p.room===roomId).length>=8){socket.close(4009,'Room full');return;}
          if(!roomCapacityAvailable(room)){socket.close(chatVersion?4015:4009,'Service room capacity reached');return;}
          if(admission)tickets.delete(hash(input.token));
          const owner=valid(input.hostToken,64)&&equal(hash(input.hostToken),room.writeHash)&&(!auth||room.ownerAccountId===socket.identity.userId),resumeToken=input.canResume?hex(32):null;
          peer={id:hex(16),name:socket.identity?.user.nickname||clean(input.name,20)||'朋友',userId:socket.identity?.userId,avatarUrl:socket.identity?.user.avatarUrl,sessionHash:socket.identity?.sessionHash,room:roomId,role:input.role,nativeControls:input.role==='desktop'&&input.nativeControls===true,socket,controller:null,controlToken:input.role==='desktop'?hex(32):null,connectionId:null,lastState:-1,hadController:false,microphone:false,music:false,source:'',lastSequences:[-1,-1],resumeHash:resumeToken?hash(resumeToken):null,disconnectedAt:null,pendingControl:null};
          if(joinNonce&&resumeToken){peer.joinNonce=joinNonce;peer.initialToken=hash(input.token);}
          peers.set(peer.id,peer);if(owner)room.host=peer.id;room.started=true;room.emptySince=null;joined=true;clearTimeout(deadline);send(socket,{type:'welcome',role:peer.role,id:peer.id,resumeToken,resumeMs,chatVersion,...(peer.controlToken?{controlToken:peer.controlToken}:{})});if(peer.role==='browser')screens.attach(peer,socket);announce(roomId);return;
        }
        if(peer&&peer.socket!==socket||controllerOf&&controllerOf.controller!==socket||mediaOf&&mediaOf.media!==socket)return;
        if(!liveRoom(roomId)){socket.close(4004,'Room closed');return;}
        if(binary){
          if(!peer||data.length<38||data.length>1312||data.subarray(0,4).toString()!=='VBA2'||data[4]>1)throw new Error('Audio frame invalid');
          const kind=data[4],sequence=data.readUInt32LE(5);if(++frames[kind]>80||sequence<=peer.lastSequences[kind])throw new Error('Audio rate or replay');peer.lastSequences[kind]=sequence;
          if(kind===0&&!peer.microphone||kind===1&&!peer.music)return; // Safely discard a frame already queued when a user mutes.
          const packet=Buffer.concat([Buffer.from(peer.id,'hex'),data]);for(const target of peers.values())if(target.room===roomId&&target.id!==peer.id){audioBytes+=packet.length;send(target.socket,packet,true);}return;
        }
        const message=JSON.parse(data.toString());
        if(peer&&message.type==='welcome:ack'){peer.joinNonce=null;return;}
        if(message.type==='ping'){if(++controls>60)return;send(socket,{type:'pong',at:Number.isFinite(message.at)?message.at:null,sequences:peer?.lastSequences});return;}
        if(message.type==='leave'&&peer){socket.explicitLeave=true;dropPeer(peer);return;}
        if(typeof message.type==='string'&&message.type.startsWith('chat:')){
          const author=peer||controllerOf;
          if(!author||!socket.roomChat||++controls>60)return;
          const chat=rooms.get(roomId).chat,reply=value=>send(socket,value);
          if(message.type==='chat:sync')chat.sync(message.after,reply,socket.roomChat);
          if(message.type==='chat:send')chat.submit(author,message,reply,value=>{
            for(const member of peers.values())if(member.room===roomId)for(const target of [member.socket,member.controller])
              if(target?.roomChat&&(!value.attachmentId||target.roomChat===2))send(target,value);
          },socket.roomChat);
          return;
        }
        if(message.type==='screen:activate'){
          if((controllerOf||mediaOf)&&socket.desktopVideo&&socket.videoHandoff&&++controls<=60)activateDesktopVideo(controllerOf||mediaOf,socket);
          return;
        }
        if(typeof message.type==='string'&&message.type.startsWith('screen:')){screens.handle(mediaOf||controllerOf||peer,socket,message);return;}
        if(mediaOf)return;
        if(peer&&message.type==='flags'&&typeof message.microphone==='boolean'&&typeof message.music==='boolean'){
          const source=message.music?clean(message.source,60):'';
          if(peer.microphone===message.microphone&&peer.music===message.music&&peer.source===source)return;
          // A burst of old client volume updates must not close the room or delay muting.
          if(++controls>60&&!(peer.microphone&&!message.microphone)&&!(peer.music&&!message.music))return;
          Object.assign(peer,{microphone:message.microphone,music:message.music,source});announce(roomId);return;
        }
        if(++controls>60)return;
        if(message.type==='room:update'||message.type==='member:kick'){
          const target=controllerOf||peer,room=rooms.get(roomId);if(room?.host!==target?.id){send(socket,{type:'room:error',error:'Only the owner can manage this room'});return;}
          if(message.type==='member:kick'){const victim=peers.get(message.memberId);if(victim&&victim.room===roomId&&victim!==target){if(victim.userId)room.banned.add(victim.userId);dropPeer(victim,4011);}return;}
          if(message.name!==undefined){const name=clean(message.name,32);if(!name){send(socket,{type:'room:error',error:'Room name required'});return;}room.name=name;}
          if(message.coverId!==undefined)room.coverId=coverId(message.coverId,room.id);
          if(typeof message.public==='boolean'){if(message.public&&!room.public&&!valid(message.publicKey,64)){send(socket,{type:'room:error',error:'Public room key required'});return;}
            if(!message.public&&room.public){const token=hex(32);room.listenHash=hash(token);for(const member of peers.values())if(member.room===roomId){send(member.socket,{type:'invitation',token});send(member.controller,{type:'invitation',token});}}
            room.public=message.public;if(message.public&&valid(message.publicKey,64))room.publicKey=message.publicKey;}
          announce(roomId);return;
        }
        if(message.type==='rename'){
          const target=controllerOf||peer,name=clean(message.name,20);if(!target||!name)throw new Error('Nickname required');if(auth){const result=await auth.rpc('renameUser',{userId:target.userId,nickname:name});for(const other of peers.values())if(other.userId===target.userId){other.name=result.user.nickname;announce(other.room);}}else{target.name=name;announce(roomId);}return;
        }
        if(controllerOf){
          if(message.type!=='control'||!Number.isSafeInteger(message.sequence)||message.sequence<=lastControl||typeof message.iv!=='string'||message.iv.length!==16||typeof message.data!=='string'||message.data.length>64000)throw new Error('Control packet invalid');
          lastControl=message.sequence;controllerOf.pendingControl={...message,connectionId};send(controllerOf.socket,controllerOf.pendingControl);return;
        }
        if(message.type==='state'&&peer.role==='desktop'){
          if(message.connectionId!==peer.connectionId)return;
          if(!Number.isSafeInteger(message.sequence)||message.sequence<=peer.lastState||typeof message.iv!=='string'||message.iv.length!==16||typeof message.data!=='string'||message.data.length>64000)throw new Error('State packet invalid');
          peer.lastState=message.sequence;if(peer.controller)send(peer.controller,message);return;
        }
        throw new Error('Unknown room message');
      }catch{socket.close(4003,'Invalid room message');}
    });
    socket.roomHeartbeat=()=>{if(now()-lastSeen>=45000){socket.terminate();return;}if(socket.readyState===WebSocket.OPEN)socket.ping();};
  });
  const maintenance=({heartbeat=true}={})=>{
    for(const [key,entry] of transfers)if(entry.until<now())transfers.delete(key);
    for(const [key,ticket] of tickets)if(ticket.until<now())tickets.delete(key);
    for(const [key,attempt] of joinAttempts)if(attempt.until<now())joinAttempts.delete(key);
    for(const [key,request] of creationRequests)if(request.until<=now()&&!rooms.has(request.response.id))creationRequests.delete(key);
    expireSeats();
    files.expire();
    for(const id of [...rooms.keys()])liveRoom(id);
    if(heartbeat)for(const socket of wss.clients)socket.roomHeartbeat?.();
  };
  const cleanup=setInterval(maintenance,15000);cleanup.unref();
  const flush=setInterval(()=>{for(const socket of wss.clients)socket.outbound?.flush();},10);flush.unref();
  let metricsBusy=false;
  const metrics=setInterval(async()=>{
    const at=Date.now(),elapsed=Math.max(1,at-lastMetric),bitsPerSecond=audioBytes*8000/elapsed;
    audioBytes=0;lastMetric=at;
    budget.traffic={at,audioBits:Math.ceil(bitsPerSecond*1.25),screenBits:screens.shares.size||screens.cameras.size?screenConfig.budget:0,active:peers.size>0};
    if(!metricsFile||metricsBusy)return;
    metricsBusy=true;
    try{await mkdir(path.dirname(metricsFile),{recursive:true});const temporary=metricsFile+'.'+process.pid+'.tmp';await writeFile(temporary,JSON.stringify(budget.traffic),{mode:0o640});await rename(temporary,metricsFile);}
    catch{}finally{metricsBusy=false;}
  },1000);metrics.unref();
  server.headersTimeout=10000;server.requestTimeout=20*60*1000;server.maxConnections=128;
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});
  return {server,rooms,peers,screens,maintenance,url:`http://127.0.0.1:${server.address().port}`,stop:async()=>{stopped=true;clearInterval(cleanup);clearInterval(flush);clearInterval(metrics);for(const socket of wss.clients)socket.terminate();wss.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await files.close();await auth?.stop();rooms.clear();peers.clear();screens.clients.clear();screens.shares.clear();screens.cameras.clear();creationAttempts.clear();creationRequests.clear();tickets.clear();joinAttempts.clear();transfers.clear();}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const running=await startServer();console.log('VoiceBridge room relay ready');for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>void running.stop().then(()=>process.exit()));}
