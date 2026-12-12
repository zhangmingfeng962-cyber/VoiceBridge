import fs from 'node:fs/promises';
import path from 'node:path';
import {resolve4} from 'node:dns/promises';
import {createHash,randomBytes,verify} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';

const [commit,manifestHash,feedSignature,inviteHash]=process.argv.slice(2);
const hex=(value,n)=>typeof value==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(value);
if(process.platform!=='linux'||process.getuid?.()!==0||!hex(commit,40)||!hex(manifestHash,64)||
   !hex(inviteHash,64)||typeof feedSignature!=='string'||!/^[A-Za-z0-9+/=]{80,180}$/.test(feedSignature))
  throw Error('Use the verified preview deployment parameters on the existing ECS');
const host='preview.voicebridge-room.cn',origin='https://'+host,publicIp='121.196.145.43',version='0.18.0-beta.1';
const api='https://api.github.com/repos/zhangmingfeng962-cyber/VoiceBridge/';
const node='/opt/voicebridge/runtime/node-v22.23.3-linux-x64/bin/node';
const cache='/var/lib/voicebridge-preview-transfer',base='/opt/voicebridge-preview',accounts='/var/lib/voicebridge-preview/accounts';
const release=base+'/releases/'+version+'-'+commit.slice(0,8),relay=release+'/relay',pub=release+'/public';
const digest=value=>createHash('sha256').update(value).digest('hex');
const updateKey='-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEnxXrGYe69fS7y43HQRFhc8nmlodQ\nAIkuXRRi39iIkvEu6xpzxD8o5n4B9Kax54LeY9W06aFqgdt04DNZRtuHyA==\n-----END PUBLIC KEY-----';
process.umask(0o022);
const addresses=await resolve4(host);
if(addresses.length!==1||addresses[0]!==publicIp)throw Error('Preview DNS has not reached the matching Hangzhou ECS address');

function run(bin,args){
  const result=spawnSync(bin,args,{encoding:'utf8',timeout:180000});
  if(result.status!==0)throw Error(bin+' failed: '+(result.stderr||result.error?.message||result.stdout||'').slice(0,1200));
  return result.stdout;
}

async function get(route,max,accept='application/vnd.github+json'){
  const response=await fetch(api+route,{headers:{Accept:accept,'User-Agent':'VoiceBridge-Preview'},signal:AbortSignal.timeout(120000)});
  if(!response.ok)throw Error('GitHub asset HTTP '+response.status);
  let size=0;const chunks=[];
  for await(const piece of response.body){size+=piece.length;if(size>max)throw Error('GitHub asset size exceeded');chunks.push(piece);}
  return Buffer.concat(chunks);
}
await fs.mkdir(cache,{recursive:true,mode:0o700});
const cacheInfo=await fs.lstat(cache);
if(!cacheInfo.isDirectory()||cacheInfo.isSymbolicLink()||cacheInfo.uid!==0||(cacheInfo.mode&0o077))throw Error('Invalid private preview cache');
const content=JSON.parse(await get('contents/deployment/preview-transfer.json?ref='+commit,131072));
const raw=Buffer.from(content.content,'base64');
if(content.encoding!=='base64'||digest(raw)!==manifestHash)throw Error('Preview manifest pin mismatch');
const manifest=JSON.parse(raw);
const packageName='VoiceBridge.Desktop.Preview-'+version+'-win-x64-preview-full.nupkg';
const feedName='releases.win-x64-preview.json';
const names=['VoiceBridgeSetup.exe',packageName,feedName,'build-manifest.json','VoiceBridge-v'+version+'-source.zip'];
if(manifest.version!==version||!hex(manifest.sourceCommit,40)||!hex(manifest.sha256,64)||
  !Array.isArray(manifest.chunks)||!manifest.chunks.length||manifest.chunks.length>48||
  Object.keys(manifest.files||{}).sort().join('|')!==[...names].sort().join('|'))throw Error('Preview manifest schema invalid');
for(const item of [...manifest.chunks,manifest.relay])
  if(!hex(item.blob,40)||!hex(item.sha256,64)||!Number.isSafeInteger(item.bytes)||item.bytes<1||item.bytes>12*1024*1024)throw Error('Invalid blob declaration');
for(const item of Object.values(manifest.files))
  if(!hex(item.sha256,64)||!Number.isSafeInteger(item.bytes)||item.bytes<1||item.bytes>95000000)throw Error('Invalid file declaration');
if(manifest.chunks.reduce((n,item)=>n+item.bytes,0)!==manifest.bytes||manifest.bytes>175000000)throw Error('Invalid transfer size');

async function blob(item){
  const local=path.join(cache,item.sha256);
  let data;
  try{data=await fs.readFile(local);}catch(e){if(e.code!=='ENOENT')throw e;}
  if(!data||data.length!==item.bytes||digest(data)!==item.sha256){
    data=await get('git/blobs/'+item.blob,item.bytes*2+4096,'application/vnd.github.raw+json');
    if(data.length!==item.bytes)data=Buffer.from(JSON.parse(data).content,'base64');
    if(data.length!==item.bytes||digest(data)!==item.sha256)throw Error('Preview blob hash mismatch');
    await fs.writeFile(local,data,{mode:0o600});
  }
  return data;
}

let cursor=0;
async function fetchChunks(){
  while(cursor<manifest.chunks.length){const index=cursor++;await blob(manifest.chunks[index]);console.log('Verified preview chunk',index+1,manifest.chunks.length);}
}
await Promise.all([fetchChunks(),fetchChunks(),fetchChunks()]);
const packed=Buffer.concat(await Promise.all(manifest.chunks.map(item=>fs.readFile(path.join(cache,item.sha256)))));
if(digest(packed)!==manifest.sha256)throw Error('Preview archive hash mismatch');
const archive=gunzipSync(packed,{maxOutputLength:195000000}),files=new Map();
for(let offset=0;offset+512<=archive.length;){
  const header=archive.subarray(offset,offset+512);
  if(header.every(b=>b===0))break;
  const name=header.subarray(0,100).toString().split('\0')[0];
  const bytes=parseInt(header.subarray(124,136).toString().replace(/\0/g,'').trim(),8);
  if(!names.includes(name)||files.has(name)||manifest.files[name].bytes!==bytes||![0,48].includes(header[156])||offset+512+bytes>archive.length)
    throw Error('Unexpected preview archive entry');
  const data=archive.subarray(offset+512,offset+512+bytes);
  if(digest(data)!==manifest.files[name].sha256)throw Error('Preview archive entry hash mismatch');
  files.set(name,data);offset+=512+Math.ceil(bytes/512)*512;
}
if(files.size!==names.length||!verify('sha256',files.get(feedName),updateKey,Buffer.from(feedSignature,'base64')))throw Error('Preview feed signature invalid');
const entries=JSON.parse(files.get(feedName)).Assets;
if(!Array.isArray(entries)||entries.length!==1||entries[0].PackageId!=='VoiceBridge.Desktop.Preview'||
  entries[0].FileName!==packageName||entries[0].SHA256.toLowerCase()!==manifest.files[packageName].sha256||
  entries[0].Size!==manifest.files[packageName].bytes)throw Error('Feed is not the isolated preview package');
const sources=JSON.parse(gunzipSync(await blob(manifest.relay),{maxOutputLength:10000000}));
if(!Object.hasOwn(sources,'server.mjs')||!Object.hasOwn(sources,'web/lobby.html')||Object.keys(sources).length>200)throw Error('Invalid preview relay');
for(const [name,contents] of Object.entries(sources)){
  if(name.includes('..')||!(/^[a-zA-Z0-9_./-]+$/.test(name))||!path.resolve(relay,name).startsWith(relay+'/'))throw Error('Unsafe preview relay entry');
  const target=path.join(relay,name);
  await fs.mkdir(path.dirname(target),{recursive:true,mode:0o755});await fs.writeFile(target,Buffer.from(contents,'base64'),{mode:0o644});
}
for(const [name,data] of files){
  const target=path.join(pub,name.endsWith('.nupkg')||name===feedName?'updates':'downloads',name);
  await fs.mkdir(path.dirname(target),{recursive:true,mode:0o755});await fs.writeFile(target,data,{mode:0o644});
}
await fs.writeFile(path.join(pub,'updates',feedName+'.sig'),feedSignature,{mode:0o644});
await fs.writeFile(path.join(pub,'downloads','SHA256SUMS.txt'),names.map(name=>manifest.files[name].sha256+'  '+name).join('\n')+'\n',{mode:0o644});
run(node,['--check',relay+'/server.mjs']);

if(spawnSync('id',['-u','voicebridge-preview']).status!==0)
  run('useradd',['--system','--user-group','--home-dir','/var/lib/voicebridge-preview','--shell','/usr/sbin/nologin','voicebridge-preview']);
await fs.mkdir(accounts,{recursive:true,mode:0o700});
run('chown',['voicebridge-preview:voicebridge-preview',path.dirname(accounts),accounts]);
await fs.chmod(accounts,0o700);
await fs.mkdir('/etc/voicebridge-preview',{recursive:true,mode:0o700});
const reference=await fs.readFile('/etc/voicebridge/relay.env','utf8');
const inherited=reference.split('\n').filter(line=>/^(MAIL_(ENABLED|USER|PASSWORD|FROM)|STUN_URLS|TURN_URLS|TURN_SHARED_SECRET)=/.test(line));
const environment=[...inherited,'PORT=3103','PUBLIC_ORIGIN='+origin,'PUBLIC_ROOM_CREATION=1','PUBLISH_KEY_HASH='+digest(randomBytes(32)),
 'AUTH_DATA_ROOT='+accounts,'VOICEBRIDGE_CHANNEL=preview','PREVIEW_INVITE_HASH='+inviteHash,
 'MAIL_FREE_REMAINING=60','MAIL_DAILY_LIMIT=10','SCREEN_VIDEO_BUDGET_BPS=2000000'].join('\n')+'\n';
const envFile='/etc/voicebridge-preview/relay.env',unit='/etc/systemd/system/voicebridge-preview.service';
const unitConfig=[
 '[Unit]','Description=VoiceBridge isolated preview','After=network-online.target nginx.service','',
 '[Service]','User=voicebridge-preview','Group=voicebridge-preview','WorkingDirectory='+relay,
 'EnvironmentFile=/etc/voicebridge-preview/relay.env','ExecStart='+node+' '+relay+'/preview-launcher.mjs',
 'Restart=on-failure','NoNewPrivileges=true','ProtectSystem=strict','ProtectHome=true','PrivateTmp=true',
 'ReadWritePaths='+accounts,'MemoryMax=512M','CPUWeight=20','','[Install]','WantedBy=multi-user.target',''
].join('\n');
await fs.writeFile(relay+'/preview-launcher.mjs',[
 "import {startServer} from './server.mjs';",
 "import {startDownloads} from './download-server.mjs';",
 "import {TransferBudget} from './transfer-budget.mjs';",
 "const budget=new TransferBudget();",
 "const active=await startServer({host:'127.0.0.1',budget});",
 "const downloads=await startDownloads({port:3104,downloadRoot:"+JSON.stringify(pub+'/downloads')+",updateRoot:"+JSON.stringify(pub+'/updates')+",budget});",
 "for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>void Promise.all([active.stop(),downloads.stop()]).then(()=>process.exit()));"
].join('\n'),{mode:0o644});

const conf='/etc/voicebridge-preview/nginx.conf',acme='/var/www/voicebridge-preview-acme';
const main='/etc/nginx/nginx.conf',include='  include '+conf+';';
const mainInfo=await fs.lstat(main),mainBefore=await fs.readFile(main,'utf8');
const httpBlock=/^[ \t]*http[ \t]*\{[ \t]*$/gm;
if(!mainInfo.isFile()||mainInfo.uid!==0||!mainBefore.includes('server_name voicebridge-room.cn;')||
   [...mainBefore.matchAll(httpBlock)].length!==1)throw Error('Unexpected VoiceBridge Nginx layout');
const mainAfter=mainBefore.split('\n').some(line=>line.trim()===include.trim())?
  mainBefore:mainBefore.replace(httpBlock,line=>line+'\n'+include);
let includeAdded=false,vhostChanged=false,serviceStarted=false,serviceFilesChanged=false;
const serviceWasEnabled=spawnSync('systemctl',['is-enabled','--quiet','voicebridge-preview']).status===0;
const serviceWasActive=spawnSync('systemctl',['is-active','--quiet','voicebridge-preview']).status===0;
async function readOptional(file){
  try{return await fs.readFile(file);}
  catch(error){if(error.code==='ENOENT')return null;throw error;}
}
const oldUnit=await readOptional(unit),oldEnvironment=await readOptional(envFile);
let old=null;
try{old=await fs.readFile(conf,'utf8');if(!old.startsWith('# VoiceBridge isolated preview\n'))throw Error('Existing preview virtual host is not managed by this deployment');}
catch(e){if(e.code!=='ENOENT')throw e;}
await fs.mkdir(acme,{recursive:true,mode:0o755});
const httpConfig=['# VoiceBridge isolated preview','server {','  listen 80;','  server_name '+host+';',
 '  location ^~ /.well-known/acme-challenge/ { root '+acme+'; default_type text/plain; try_files $uri =404; }',
 '  location / { return 308 '+origin+'$request_uri; }','}',''].join('\n');
async function replaceMain(expected,value){
  const temporary=main+'.preview-'+process.pid;
  await fs.writeFile(temporary,value,{mode:mainInfo.mode&0o777,flag:'wx'});
  try{
    if(await fs.readFile(main,'utf8')!==expected)throw Error('Nginx configuration changed during deployment');
    await fs.rename(temporary,main);
  }finally{await fs.rm(temporary,{force:true});}
}
function reloadNginx(){run('nginx',['-t']);run('systemctl',['reload','nginx']);}
async function writeConfig(value){
  vhostChanged=true;
  await fs.writeFile(conf,value,{mode:0o644});
  if(!includeAdded&&mainBefore!==mainAfter){
    await fs.writeFile('/etc/voicebridge-preview/nginx-before-'+Date.now()+'.conf',mainBefore,{mode:0o600,flag:'wx'});
    await replaceMain(mainBefore,mainAfter);
    includeAdded=true;
  }
  if(!run('nginx',['-T']).includes('server_name '+host+';'))throw Error('Preview virtual host is not included');
  run('systemctl',['reload','nginx']);
}
const stableHealth=()=>JSON.parse(run('curl',['-fsS','--max-time','10','--resolve','voicebridge-room.cn:443:127.0.0.1','https://voicebridge-room.cn/health']));
const stableBefore=stableHealth();
if(!stableBefore.ready||!stableBefore.release)throw Error('Stable health check failed before installing preview');
if(serviceWasActive){
  const deadline=Date.now()+90000;
  while(run('ss',['-Htn','state','established','( sport = :3103 )']).trim()){
    if(Date.now()>deadline)throw Error('Preview room is still active; retry after its members leave');
    await new Promise(resolve=>setTimeout(resolve,2500));
  }
}
async function restoreFile(file,previous,mode){
  if(previous)await fs.writeFile(file,previous,{mode});
  else await fs.rm(file,{force:true});
}
try{
  const cert='/etc/letsencrypt/live/'+host;
  try{await fs.access(cert+'/fullchain.pem');await fs.access(cert+'/privkey.pem');}
  catch(e){
    if(e.code!=='ENOENT')throw e;
    await writeConfig(httpConfig);
    run('certbot',['certonly','--webroot','-w',acme,'--cert-name',host,'-d',host,'--non-interactive','--reuse-key']);
  }
  serviceFilesChanged=true;
  await fs.writeFile(envFile,environment,{mode:0o600});
  await fs.writeFile(unit,unitConfig,{mode:0o644});
  run('systemctl',['daemon-reload']);
  serviceStarted=true;
  run('systemctl',['enable','voicebridge-preview']);
  run('systemctl',['restart','voicebridge-preview']);
  let health;
  for(let attempt=0;attempt<25;attempt++){
    try{health=await(await fetch('http://127.0.0.1:3103/health')).json();if(health.ready)break;}catch{}
    await new Promise(res=>setTimeout(res,400));
  }
  if(health?.release!==version||health.channel!=='preview'||health.roomLimit!==1||health.maxAttachmentBytes!==25*1024*1024)throw Error('Preview is not ready');
  const downloadHealth=await fetch('http://127.0.0.1:3104/updates/'+feedName,{method:'HEAD'});
  if(!downloadHealth.ok)throw Error('Preview download queue is not ready');
  const tlsConfig=['limit_conn_zone $server_name zone=vb_beta_downloads:1m;','server {','  listen 443 ssl;',
    '  server_name '+host+';','  ssl_certificate '+cert+'/fullchain.pem;','  ssl_certificate_key '+cert+'/privkey.pem;',
    '  ssl_protocols TLSv1.2 TLSv1.3;',
    '  if ($host != '+host+') { return 444; }',
    '  client_max_body_size 1500k;',
    '  location ~ ^/(downloads|updates)/ { proxy_pass http://127.0.0.1:3104; limit_conn vb_beta_downloads 2; proxy_buffering off; proxy_read_timeout 600s; }',
    '  location ~ "^/api/rooms/[a-f0-9]{32}/attachments/[a-f0-9]{32}$" { client_max_body_size 26m; proxy_pass http://127.0.0.1:3103; proxy_http_version 1.1; proxy_set_header Host $host; proxy_buffering off; proxy_request_buffering off; proxy_read_timeout 1200s; proxy_send_timeout 1200s; }',
    '  location / { proxy_pass http://127.0.0.1:3103; proxy_http_version 1.1; proxy_set_header Host $host;',
    '    proxy_set_header X-Real-IP $remote_addr; proxy_set_header X-Forwarded-Proto $scheme;',
    '    proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection $connection_upgrade;',
    '    proxy_read_timeout 3600s; }','}',''].join('\n');
  await writeConfig(httpConfig+tlsConfig);
  const publicHealth=JSON.parse(run('curl',['-fsS','--max-time','10','--resolve',host+':443:127.0.0.1',origin+'/health']));
  if(publicHealth.release!==version||publicHealth.channel!=='preview')throw Error('Public preview HTTPS health mismatch');
  const stableAfter=stableHealth();
  if(!stableAfter.ready||stableAfter.release!==stableBefore.release)throw Error('Stable health check failed after installing preview');
  const hook='/etc/letsencrypt/renewal-hooks/deploy/voicebridge-preview';
  await fs.writeFile(hook,[
    '#!/bin/sh','set -eu',"[ \"${RENEWED_LINEAGE:-}\" = '"+cert+"' ] || exit 0",'nginx -t','systemctl reload nginx',''
  ].join('\n'),{mode:0o750});
  console.log('Preview HTTPS ready',origin,version,manifest.sourceCommit);
}catch(error){
  if(includeAdded)await replaceMain(mainAfter,mainBefore);
  if(vhostChanged){await restoreFile(conf,old,0o644);reloadNginx();}
  if(serviceFilesChanged){
    if(serviceStarted&&!serviceWasEnabled)run('systemctl',['disable','--now','voicebridge-preview']);
    await restoreFile(unit,oldUnit,0o644);
    await restoreFile(envFile,oldEnvironment,0o600);
    run('systemctl',['daemon-reload']);
    if(serviceStarted&&serviceWasActive)run('systemctl',['restart','voicebridge-preview']);
  }
  throw error;
}
