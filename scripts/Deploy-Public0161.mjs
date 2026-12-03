import fs from 'node:fs/promises';import path from 'node:path';import {createHash,verify} from 'node:crypto';import {gunzipSync} from 'node:zlib';import {spawnSync} from 'node:child_process';import {pathToFileURL} from 'node:url';
if(process.platform!=='linux'||process.getuid?.()!==0)throw Error('Use the approved root cloud-assistant job on the existing ECS');
const [commit,expectedManifest,signature,phase='stage']=process.argv.slice(2),digest=b=>createHash('sha256').update(b).digest('hex'),hex=(s,n)=>typeof s==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(s);
if(!hex(commit,40)||!hex(expectedManifest,64)||!['stage','activate'].includes(phase)||!signature)throw Error('Pinned manifest, public signature and phase required');
const cache='/var/lib/voicebridge-deployment-0.16.1',release='/opt/voicebridge/releases/0.16.1-web1',relay=release+'/relay',node='/opt/voicebridge/runtime/node-v22.23.3-linux-x64/bin/node',api='https://api.github.com/repos/zhangmingfeng962-cyber/VoiceBridge/';
const pub=`-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAElGazA7NorQhTAalcOtePjwyBNr3f
mKpWFlhD7zfwmtn43shePD8QEnvJ8Vm3vpMoNW33Gj2nUh2wJUSG9JYTAA==
-----END PUBLIC KEY-----`;
process.umask(0o022);await fs.mkdir(cache,{recursive:true,mode:0o700});let state=await fs.lstat(cache);if(!state.isDirectory()||state.isSymbolicLink()||state.uid!==0||(state.mode&0o077))throw Error('Unsafe private deployment cache');
async function get(route,max,accept='application/vnd.github+json'){const r=await fetch(api+route,{headers:{Accept:accept,'User-Agent':'VoiceBridge-verified-release'},signal:AbortSignal.timeout(120000)});if(!r.ok)throw Error('GitHub HTTP '+r.status);let total=0,parts=[];for await(const p of r.body){total+=p.length;if(total>max)throw Error('Download bound exceeded');parts.push(p);}return Buffer.concat(parts);}
async function blob(sha,bytes,hash,file){let data;try{data=await fs.readFile(file);}catch(e){if(e.code!=='ENOENT')throw e;}if(!data||data.length!==bytes||digest(data)!==hash){data=await get('git/blobs/'+sha,Math.ceil(bytes*1.5)+8192,'application/vnd.github.raw+json');if(data.length!==bytes){const json=JSON.parse(data);if(json.encoding!=='base64')throw Error('Blob encoding');data=Buffer.from(json.content,'base64');}if(data.length!==bytes||digest(data)!==hash)throw Error('Blob integrity');await fs.writeFile(file,data,{mode:0o600});}return data;}
const response=JSON.parse(await get('contents/deployment/release-transfer-0.16.1.json?ref='+commit,131072));if(response.encoding!=='base64')throw Error('Manifest encoding');const raw=Buffer.from(response.content,'base64');if(digest(raw)!==expectedManifest)throw Error('Manifest pin mismatch');const meta=JSON.parse(raw);
const names=['VoiceBridgeSetup.exe','VoiceBridge.Desktop-0.16.1-win-x64-full.nupkg','releases.win-x64.json','VoiceBridge-v0.16.1-source.zip','build-manifest.json'];if(meta.files?.['VoiceBridge.Desktop-0.16.1-win-x64-delta.nupkg'])names.push('VoiceBridge.Desktop-0.16.1-win-x64-delta.nupkg');
if(meta.version!=='0.16.1'||meta.encoding!=='tar-gzip-chunks-v1'||meta.sourceCommit!=='b519ef2caba80fb4cd7de1c9c8beb94478b99781'||!hex(meta.sha256,64)||!Number.isSafeInteger(meta.bytes)||meta.bytes<1||meta.bytes>190000000||!Array.isArray(meta.chunks)||meta.chunks.length>45||meta.chunks.length<1||Object.keys(meta.files).sort().join('|')!==names.sort().join('|'))throw Error('Manifest invalid');
for(const c of [...meta.chunks,meta.relay])if(!hex(c.blob,40)||!hex(c.sha256,64)||!Number.isSafeInteger(c.bytes)||c.bytes<1||c.bytes>12*1024*1024)throw Error('Chunk declaration invalid');
for(const f of Object.values(meta.files))if(!hex(f.sha256,64)||!Number.isSafeInteger(f.bytes)||f.bytes<1||f.bytes>100000000)throw Error('File declaration invalid');if(meta.chunks.reduce((n,c)=>n+c.bytes,0)!==meta.bytes)throw Error('Archive size invalid');
let cursor=0;async function worker(){while(cursor<meta.chunks.length){let i=cursor++,c=meta.chunks[i];await blob(c.blob,c.bytes,c.sha256,cache+'/chunk-'+i);console.log('VERIFIED_PART',i+1,meta.chunks.length);}}await Promise.all([worker(),worker(),worker()]);
const packed=Buffer.concat(await Promise.all(meta.chunks.map((_,i)=>fs.readFile(cache+'/chunk-'+i))));if(digest(packed)!==meta.sha256||packed.length!==meta.bytes)throw Error('Archive integrity');const unpacked=gunzipSync(packed,{maxOutputLength:210000000});const files=new Map();
for(let at=0;at+512<=unpacked.length;){const header=unpacked.subarray(at,at+512);if(header.every(b=>b===0))break;let name=header.subarray(0,100).toString().split('\0')[0],size=parseInt(header.subarray(124,136).toString().replace(/\0/g,'').trim(),8);if(!names.includes(name)||files.has(name)||!Number.isSafeInteger(size)||size!==meta.files[name].bytes||![0,48].includes(header[156])||at+512+size>unpacked.length)throw Error('Unsafe archive member');let bytes=unpacked.subarray(at+512,at+512+size);if(digest(bytes)!==meta.files[name].sha256)throw Error('Archive member integrity');files.set(name,bytes);at+=512+Math.ceil(size/512)*512;}
if(files.size!==names.length)throw Error('Missing archive member');
const approvedBytes=Buffer.from(meta.approvedBuildBase64||'','base64');
if(digest(approvedBytes)!=='2642aedbcea21374a3c77f9698aea204a4ceff8997e2e5c63c9f19961aa35935')throw Error('Approved Beta build manifest differs');
const approvedBuild=JSON.parse(approvedBytes),build=JSON.parse(files.get('build-manifest.json'));
if(approvedBuild.version!=='0.16.1-beta.1'||approvedBuild.channel!=='Preview'||approvedBuild.sourceCommit!==meta.sourceCommit||
   !hex(approvedBuild.payloadSha256,64)||build.version!=='0.16.1'||build.channel!=='Stable'||build.packageId!=='VoiceBridge.Desktop'||
   build.sourceCommit!==meta.publishCommit||!hex(meta.publishCommit,40)||build.payloadSha256!==approvedBuild.payloadSha256)
 throw Error('Production installer is not the approved Beta.1 payload');
const feed=files.get('releases.win-x64.json');if(!feed.equals(Buffer.from(meta.feedBase64,'base64'))||!verify('sha256',feed,pub,Buffer.from(signature,'base64')))throw Error('Update signature invalid');
const assets=JSON.parse(feed).Assets;if(!Array.isArray(assets)||assets.length>4)throw Error('Feed asset bound');
for(const asset of assets){if(asset.PackageId!=='VoiceBridge.Desktop')throw Error('Package id');if(asset.Version==='0.16.1'){const f=meta.files[asset.FileName];if(!f||!['Full','Delta'].includes(asset.Type)||asset.Size!==f.bytes||asset.SHA256.toLowerCase()!==f.sha256)throw Error('New feed package mismatch');}else if(asset.Version!=='0.16.0'||asset.Type!=='Full'||asset.SHA256.toLowerCase()!=='29c1b809cd4a38c3426f2a833cb5ad57aa120400cd2be6d30b863d39177376a8')throw Error('Untrusted base package');}
if(!assets.some(a=>a.Version==='0.16.1'&&a.Type==='Full'))throw Error('Missing target full');
const compressed=await blob(meta.relay.blob,meta.relay.bytes,meta.relay.sha256,cache+'/relay.gz');const sources=JSON.parse(gunzipSync(compressed,{maxOutputLength:8388608}));if(Object.keys(sources).length<87||Object.keys(sources).length>150)throw Error('Unexpected relay source count');
await fs.mkdir(relay,{recursive:true,mode:0o755});for(const dir of [release,relay]){let s=await fs.lstat(dir);if(!s.isDirectory()||s.isSymbolicLink()||s.uid!==0)throw Error('Unsafe release directory');await fs.chmod(dir,0o755);}
for(const [name,value]of Object.entries(sources)){const target=path.resolve(relay,name);if(name.includes('..')||!(/^[a-zA-Z0-9_./-]+$/.test(name))||!target.startsWith(relay+'/'))throw Error('Unsafe source path');await fs.mkdir(path.dirname(target),{recursive:true,mode:0o755});await fs.writeFile(target,Buffer.from(value,'base64'),{mode:0o644});}
await fs.writeFile(relay+'/ecs-launcher.mjs',`import {startServer} from './server.mjs';const service=await startServer({host:'127.0.0.1'});for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>void service.stop().then(()=>process.exit()));\n`,{mode:0o644});
function run(command,args){const r=spawnSync(command,args,{encoding:'utf8',timeout:30000});if(r.status!==0)throw Error(command+' failed: '+(r.stderr||r.stdout).slice(0,1500));return r.stdout;}
run(node,['--check',relay+'/server.mjs']);run(node,['--check',relay+'/download-server.mjs']);
const homeControls=(page,css)=>page.includes('data-login-entry')&&['vb-download','vb-enter','vb-speaker-switch','vb-logout'].every(name=>css.includes(name));
const {startServer}=await import(pathToFileURL(relay+'/server.mjs'));const test=await startServer({port:3102,host:'127.0.0.1',origin:'http://127.0.0.1:3102',authOptions:{directory:cache+'/staging-accounts',freeRemaining:0,sendMail:null},publishKeyHash:digest('1'.repeat(64)),publicRooms:true});try{let health=await(await fetch(test.url+'/health')).json();if(health.release!=='0.16.1'||health.channel!=='stable'||!health.nativeControls||!health.lobby||!health.authRequired||!health.passwordLogin||!health.cameraShare)throw Error('Candidate health');let page=await(await fetch(test.url+'/')).text();if(!page.includes('房间大厅')||!page.includes('渝ICP备2026026961号-1')||!page.includes('https://github.com/zhangmingfeng962-cyber/VoiceBridge/releases/latest/download/VoiceBridgeSetup.exe'))throw Error('Candidate home');if((await(await fetch(test.url+'/api/lobby/rooms')).json()).rooms.length)throw Error('Candidate lobby isolation');const room=await(await fetch(test.url+'/room/'+'a'.repeat(32))).text();if(!room.includes('id="audioDock"')||!room.includes('id="cameraStart"')||!room.includes('id="screenStart"'))throw Error('Candidate room controls');const css=await(await fetch(test.url+'/uiverse-controls.css')).text();if(!homeControls(page,css))throw Error('Candidate button styles');}finally{await test.stop();}

const staged=cache+'/files';await fs.mkdir(staged,{recursive:true,mode:0o700});for(const [name,bytes]of files)await fs.writeFile(staged+'/'+name,bytes,{mode:0o600});await fs.writeFile(staged+'/releases.win-x64.json.sig',signature,{mode:0o600});
await fs.mkdir('/opt/voicebridge/downloads',{recursive:true,mode:0o755});await fs.copyFile(staged+'/VoiceBridgeSetup.exe','/opt/voicebridge/downloads/VoiceBridgeSetup-0.16.1-candidate.exe');await fs.chmod('/opt/voicebridge/downloads/VoiceBridgeSetup-0.16.1-candidate.exe',0o644);
console.log('CANDIDATE_0161_STAGED_AND_SIGNED',meta.sourceCommit);console.log(JSON.stringify(meta.files));if(phase!=='activate')process.exit(0);

const proxy='/etc/voicebridge/proxy-room.inc',nginx='/etc/nginx/nginx.conf',unit='/etc/systemd/system/voicebridge-download.service',pointer='/opt/voicebridge/current';
const previousProxy=await fs.readFile(proxy,'utf8'),previousNginx=await fs.readFile(nginx,'utf8'),previousUnit=await fs.readFile(unit,'utf8'),previousRelease=await fs.realpath(pointer);
if(previousRelease!== '/opt/voicebridge/releases/0.16.0-web1')throw Error('Unexpected production release');
const backup='/etc/voicebridge/backups/release-0.16.1-'+Date.now();
await fs.mkdir(backup,{mode:0o700});
const publicFiles=new Map([['VoiceBridgeSetup.exe','/opt/voicebridge/downloads/VoiceBridgeSetup.exe'],['releases.win-x64.json','/opt/voicebridge/updates/releases.win-x64.json'],['releases.win-x64.json.sig','/opt/voicebridge/updates/releases.win-x64.json.sig']]);
for(const [name,value] of [['nginx.conf',previousNginx],['proxy-room.inc',previousProxy],['download.service',previousUnit],['release',previousRelease+'\n']])await fs.writeFile(backup+'/'+name,value,{mode:0o600});
for(const [name,target] of publicFiles)await fs.copyFile(target,backup+'/'+name);
async function point(target){const candidate=pointer+'.0161-'+process.pid;await fs.symlink(target,candidate);await fs.rename(candidate,pointer);}
async function config(nginxText,proxyText){
 await fs.writeFile(nginx,nginxText,{mode:0o644});
 await fs.writeFile(proxy,proxyText,{mode:0o644});
 run('nginx',['-t']);run('systemctl',['reload','nginx']);
}
const peers=()=>run('ss',['-Htn','state','established','( sport = :3000 )']).trim().split('\n').filter(Boolean).length;
const creation=/location = \/api\/rooms \{[\s\S]*?\n    \}/;
let configured=false,stopped=false,assetsChanged=false;
try{
 if(peers()||!creation.test(previousNginx))throw Error('Activation requires an idle relay and the expected nginx config');
 configured=true;
 const drain=previousNginx.replace(creation,'location = /api/rooms { return 503; }');
 await config(drain,previousProxy);
 for(let i=0;i<92;i++){
   if(peers())throw Error('A room connection is active; switching cancelled');
   await new Promise(resolve=>setTimeout(resolve,1000));
 }
 const hold='if ($uri ~ "^/api/(rooms|lobby|auth|me)(/|$)") { return 503; }\n';
 await config(drain,hold+previousProxy);
 await new Promise(resolve=>setTimeout(resolve,1500));
 if(peers())throw Error('A late room connection is active');
 stopped=true;
 run('systemctl',['stop','voicebridge']);
 await fs.cp('/var/lib/voicebridge/accounts',backup+'/accounts',{recursive:true,errorOnExist:true});
 run(node,['--input-type=commonjs','-e',
   "const db=new(require('node:sqlite').DatabaseSync)(process.argv[1],{readOnly:true});const result=db.prepare('PRAGMA quick_check').all();db.close();if(result.length!==1||result[0].quick_check!=='ok')process.exit(1);",
   backup+'/accounts/accounts.sqlite']);
 await point(release);
 const nextUnit=previousUnit.replace(/^ExecStart=.*download-server\.mjs$/m,'ExecStart='+node+' '+relay+'/download-server.mjs');
 if(nextUnit===previousUnit)throw Error('Download service ExecStart was not updated');
 await fs.writeFile(unit,nextUnit,{mode:0o644});run('systemctl',['daemon-reload']);run('systemctl',['start','voicebridge']);
 let ready=false;
 for(let i=0;i<30;i++){
   try{const h=await(await fetch('http://127.0.0.1:3000/health')).json();if(h.release==='0.16.1'&&h.channel==='stable'&&h.cameraShare&&h.authRequired){ready=true;break;}}catch{}
   await new Promise(resolve=>setTimeout(resolve,300));
 }
 if(!ready)throw Error('New service did not reach readiness');
 assetsChanged=true;
 for(const name of names){
   if(name==='build-manifest.json')continue;
   const target=(name.endsWith('.nupkg')||name.endsWith('.json')?'/opt/voicebridge/updates/':'/opt/voicebridge/downloads/')+name;
   const tmp=target+'.incoming-0161';
   await fs.copyFile(staged+'/'+name,tmp);await fs.chmod(tmp,0o644);await fs.rename(tmp,target);
 }
 await fs.writeFile(publicFiles.get('releases.win-x64.json.sig')+'.incoming-0161',signature,{mode:0o644});
 await fs.rename(publicFiles.get('releases.win-x64.json.sig')+'.incoming-0161',publicFiles.get('releases.win-x64.json.sig'));
 await fs.writeFile('/opt/voicebridge/downloads/SHA256SUMS-0.16.1.txt',names.filter(n=>n!=='build-manifest.json').map(n=>meta.files[n].sha256+'  '+n).join('\n')+'\n',{mode:0o644});
 run('systemctl',['restart','voicebridge-download']);await config(previousNginx,previousProxy);
 let h;
 for(let i=0;i<15;i++){
   await new Promise(resolve=>setTimeout(resolve,400));
   try{h=JSON.parse(run('curl',['-fsS','--max-time','5','--resolve','voicebridge-room.cn:443:127.0.0.1','https://voicebridge-room.cn/health']));if(h.release==='0.16.1'&&h.channel==='stable'&&h.cameraShare&&h.authRequired)break;}catch{}
 }
 if(h?.release!=='0.16.1'||h.channel!=='stable'||!h.cameraShare||!h.authRequired)throw Error('Public HTTPS verification failed');
 const installedFeed=run('curl',['-fsS','--max-time','8','--resolve','voicebridge-room.cn:443:127.0.0.1','https://voicebridge-room.cn/updates/releases.win-x64.json']);
 const installedSignature=run('curl',['-fsS','--max-time','8','--resolve','voicebridge-room.cn:443:127.0.0.1','https://voicebridge-room.cn/updates/releases.win-x64.json.sig']).trim();
 if(digest(installedFeed)!==meta.files['releases.win-x64.json'].sha256||installedSignature!==signature)
   throw Error('Public stable update feed differs from the verified build');
 run('systemctl',['is-active','voicebridge','voicebridge-download','nginx','coturn','voicebridge-turn-bandwidth']);
 console.log('PUBLIC_0161_ACTIVE_BACKUP',backup);
 console.log(JSON.stringify(h));
}catch(error){
 if(assetsChanged)for(const [name,target] of publicFiles)await fs.copyFile(backup+'/'+name,target);
 if(stopped){
   await point(previousRelease);await fs.writeFile(unit,previousUnit,{mode:0o644});
   run('systemctl',['daemon-reload']);run('systemctl',['restart','voicebridge']);run('systemctl',['restart','voicebridge-download']);
 }
 if(configured)await config(previousNginx,previousProxy);
 console.log('ACTIVATION_CANCELLED_OR_ROLLED_BACK',backup);throw error;
}
