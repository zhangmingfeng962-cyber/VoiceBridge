import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash, verify} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const version = '0.18.0';
const previous = '0.17.0';
const node = '/opt/voicebridge/runtime/node-v22.23.3-linux-x64/bin/node';
const base = '/opt/voicebridge';
const cache = '/var/lib/voicebridge-deployment-0.18.0';
const release = base + '/releases/0.18.0-web1';
const relay = release + '/relay';
const pointer = base + '/current';
const host = 'voicebridge-room.cn';
const api = 'https://api.github.com/repos/zhangmingfeng962-cyber/VoiceBridge/';
const reviewed = 'b8aa23da608a24f601b59e40843e8f841c9490a1';
const reviewedPayload = 'd7052c3b2fcde0f2a94e0731e6ea419e15b0a06be6b568dd5bb18207248697a4';
const previousFullSha = 'e16dddb12c681c155e869550beba7e5d90470a1f5e07dfb75fbcf83f4ce3f71f';
const publicKey = '-----BEGIN PUBLIC KEY-----\n' +
  'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAElGazA7NorQhTAalcOtePjwyBNr3f\n' +
  'mKpWFlhD7zfwmtn43shePD8QEnvJ8Vm3vpMoNW33Gj2nUh2wJUSG9JYTAA==\n' +
  '-----END PUBLIC KEY-----';
const digest = data => createHash('sha256').update(data).digest('hex');
const hex = (value, size) => typeof value === 'string' && new RegExp('^[a-f0-9]{' + size + '}$').test(value);
const [commit, manifestHash, signature, expectedSource, phase = 'stage'] = process.argv.slice(2);
if (process.platform !== 'linux' || process.getuid?.() !== 0 || !hex(commit, 40) || !hex(manifestHash, 64) ||
    !hex(expectedSource, 40) || !/^[A-Za-z0-9+/]{80,112}={0,2}$/.test(signature || '') ||
    !['stage', 'activate'].includes(phase)) throw Error('Expected the pinned stable deployment inputs');
process.umask(0o022);
await fs.mkdir(cache, {recursive: true, mode: 0o700});
const cacheInfo = await fs.lstat(cache);
if (!cacheInfo.isDirectory() || cacheInfo.isSymbolicLink() || cacheInfo.uid !== 0 || (cacheInfo.mode & 0o077))
  throw Error('Unsafe release cache');

function run(command, args) {
  const result = spawnSync(command, args, {encoding: 'utf8', timeout: 30000});
  if (result.status !== 0) throw Error(command + ' failed: ' + (result.stderr || result.stdout || result.error?.message || '').slice(0, 1300));
  return result.stdout;
}

async function get(route, max, accept = 'application/vnd.github+json') {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(api + route, {
        headers: {Accept: accept, 'User-Agent': 'VoiceBridge-verified-release'},
        signal: AbortSignal.timeout(90000)
      });
      if (!response.ok) throw Error('GitHub HTTP ' + response.status);
      const chunks = [];
      let total = 0;
      for await (const chunk of response.body) {
        total += chunk.length;
        if (total > max) throw Error('Download bound exceeded');
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    } catch (error) {
      if (attempt === 2) throw error;
      await pause(1000 * (attempt + 1));
    }
  }
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function blob(item) {
  const file = cache + '/' + item.sha256;
  const cached = await fs.readFile(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (cached?.length === item.bytes && digest(cached) === item.sha256) return cached;
  let data = await get('git/blobs/' + item.blob, Math.ceil(item.bytes * 1.5) + 8192, 'application/vnd.github.raw+json');
  if (data.length !== item.bytes) {
    const payload = JSON.parse(data);
    if (payload.encoding !== 'base64') throw Error('Unexpected blob encoding');
    data = Buffer.from(payload.content, 'base64');
  }
  if (data.length !== item.bytes || digest(data) !== item.sha256) throw Error('Release blob integrity failed');
  await fs.writeFile(file, data, {mode: 0o600});
  return data;
}

const fileInfo = JSON.parse(await get('contents/deployment/release-transfer-0.18.0.json?ref=' + commit, 131072));
const rawManifest = Buffer.from(fileInfo.content || '', 'base64');
if (fileInfo.encoding !== 'base64' || digest(rawManifest) !== manifestHash) throw Error('Release manifest pin mismatch');
const manifest = JSON.parse(rawManifest);
const full = 'VoiceBridge.Desktop-0.18.0-win-x64-full.nupkg';
const delta = 'VoiceBridge.Desktop-0.18.0-win-x64-delta.nupkg';
const oldFull = 'VoiceBridge.Desktop-0.17.0-win-x64-full.nupkg';
const setup = 'VoiceBridgeSetup.exe';
const source = 'VoiceBridge-v0.18.0-source.zip';
const feed = 'releases.win-x64.json';
const checksumName = 'SHA256SUMS-0.18.0.txt';
const names = [setup, full, delta, source, feed, 'build-manifest.json', 'install-smoke.json', 'delta-verification.json'];
if (manifest.version !== version || manifest.sourceCommit !== expectedSource || !hex(manifest.publishCommit, 40) ||
    manifest.previewSource !== reviewed || manifest.approvedPayloadSha256 !== reviewedPayload ||
    manifest.encoding !== 'tar-gzip-chunks-v1' || !hex(manifest.sha256, 64) || !Number.isSafeInteger(manifest.bytes) ||
    manifest.bytes < 1 || manifest.bytes > 190000000 || !Array.isArray(manifest.chunks) || !manifest.chunks.length ||
    manifest.chunks.length > 45 || Object.keys(manifest.files || {}).sort().join('|') !== [...names].sort().join('|'))
  throw Error('Unexpected release manifest');
for (const item of [...manifest.chunks, manifest.relay]) {
  if (!hex(item?.blob, 40) || !hex(item.sha256, 64) || !Number.isSafeInteger(item.bytes) ||
      item.bytes < 1 || item.bytes > 12 * 1024 * 1024) throw Error('Invalid release part');
}
for (const file of Object.values(manifest.files)) {
  if (!hex(file.sha256, 64) || !Number.isSafeInteger(file.bytes) || file.bytes < 1 || file.bytes > 100000000)
    throw Error('Invalid file declaration');
}
if (manifest.chunks.reduce((total, item) => total + item.bytes, 0) !== manifest.bytes) throw Error('Invalid archive size');

const signedFeed = Buffer.from(manifest.feedBase64, 'base64');
if (digest(signedFeed) !== manifest.files[feed].sha256 ||
    !verify('sha256', signedFeed, publicKey, Buffer.from(signature, 'base64'))) throw Error('Update signature invalid');
const entries = JSON.parse(signedFeed).Assets;
if (!Array.isArray(entries) || entries.length !== 3) throw Error('Unexpected stable feed size');
for (const entry of entries) {
  if (entry.PackageId !== 'VoiceBridge.Desktop') throw Error('Unexpected stable package identity');
  if (entry.Version === previous && entry.FileName === oldFull && entry.Type === 'Full' &&
      entry.SHA256.toLowerCase() === previousFullSha) continue;
  const name = entry.Type === 'Full' ? full : delta;
  const expected = manifest.files[name];
  if (entry.Version !== version || !['Full', 'Delta'].includes(entry.Type) || entry.FileName !== name ||
      entry.Size !== expected.bytes || entry.SHA256.toLowerCase() !== expected.sha256)
    throw Error('Unexpected current stable update asset');
}
for (const name of [oldFull, full, delta]) {
  if (entries.filter(entry => entry.FileName === name).length !== 1) throw Error('Missing stable update asset');
}
if (digest(await fs.readFile(base + '/updates/' + oldFull)) !== previousFullSha)
  throw Error('Existing stable delta base differs');
console.log('Verified stable update signature.');

let cursor = 0;
async function stageParts() {
  while (cursor < manifest.chunks.length) {
    const index = cursor++;
    await blob(manifest.chunks[index]);
    console.log('Verified stable archive part', index + 1, manifest.chunks.length);
  }
}
await Promise.all([stageParts(), stageParts(), stageParts()]);
const packed = Buffer.concat(await Promise.all(manifest.chunks.map(item => fs.readFile(cache + '/' + item.sha256))));
if (digest(packed) !== manifest.sha256) throw Error('Stable archive integrity failed');
const tar = gunzipSync(packed, {maxOutputLength: 210000000});
const files = new Map();
for (let offset = 0; offset + 512 <= tar.length;) {
  const header = tar.subarray(offset, offset + 512);
  if (header.every(value => value === 0)) break;
  const name = header.subarray(0, 100).toString().split('\0')[0];
  const size = Number.parseInt(header.subarray(124, 136).toString().replace(/\0/g, '').trim(), 8);
  if (!names.includes(name) || files.has(name) || size !== manifest.files[name].bytes || ![0, 48].includes(header[156]) ||
      offset + 512 + size > tar.length) throw Error('Unsafe stable archive entry');
  const data = tar.subarray(offset + 512, offset + 512 + size);
  if (digest(data) !== manifest.files[name].sha256) throw Error('Stable archive entry failed verification');
  files.set(name, data);
  offset += 512 + Math.ceil(size / 512) * 512;
}
if (files.size !== names.length || !files.get(feed).equals(signedFeed)) throw Error('Stable archive is incomplete');
const build = JSON.parse(files.get('build-manifest.json'));
const installed = JSON.parse(files.get('install-smoke.json'));
const deltaCheck = JSON.parse(files.get('delta-verification.json'));
if (build.version !== version || build.channel !== 'Stable' || build.packageId !== 'VoiceBridge.Desktop' ||
    build.sourceCommit !== manifest.publishCommit || build.payloadSha256 !== reviewedPayload ||
    !installed.passed || installed.version !== version || installed.approvedBeta !== '0.18.0-beta.2' ||
    installed.sourceCommit !== expectedSource || installed.previewSource !== reviewed || installed.payloadSha256 !== reviewedPayload ||
    installed.reviewedFilesMatched < 250 || !deltaCheck.deltaMatchesFull) throw Error('Windows validation receipts differ');

const sources = JSON.parse(gunzipSync(await blob(manifest.relay), {maxOutputLength: 12000000}));
if (Object.keys(sources).length < 90 || Object.keys(sources).length > 200 ||
    !Object.hasOwn(sources, 'web/room-chat.js') || !Object.hasOwn(sources, 'transfer-budget.mjs'))
  throw Error('Unexpected relay source count');
await fs.mkdir(relay, {recursive: true, mode: 0o755});
for (const dir of [release, relay]) {
  const info = await fs.lstat(dir);
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== 0) throw Error('Unsafe release directory');
}
for (const [name, content] of Object.entries(sources)) {
  const to = path.resolve(relay, name);
  if (name.includes('..') || !/^[A-Za-z0-9_./-]+$/.test(name) || !to.startsWith(relay + '/')) throw Error('Unsafe relay path');
  await fs.mkdir(path.dirname(to), {recursive: true, mode: 0o755});
  await fs.writeFile(to, Buffer.from(content, 'base64'), {mode: 0o644});
}
const launcher = [
  "import {startServer} from './server.mjs';",
  "import {startDownloads} from './download-server.mjs';",
  "import {TransferBudget} from './transfer-budget.mjs';",
  "const budget = new TransferBudget();",
  "const rooms = await startServer({host: '127.0.0.1', budget});",
  "let downloads;",
  "try { downloads = await startDownloads({port: 3101, budget}); }",
  "catch (error) { await rooms.stop(); throw error; }",
  "let stopping = false;",
  "for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {",
  "  if (stopping) return;",
  "  stopping = true;",
  "  await Promise.all([rooms.stop(), downloads.stop()]);",
  "});",
  "",
].join('\n');
await fs.writeFile(relay + '/ecs-launcher.mjs', launcher, {mode: 0o644});
for (const file of ['server.mjs', 'download-server.mjs', 'ecs-launcher.mjs']) run(node, ['--check', relay + '/' + file]);

function ready(health) {
  return health?.release === version && health.channel === 'stable' && health.ready && health.authRequired &&
    health.roomLimit === 4 && health.chatVersion === 2 && health.cameraShare && health.maxAttachmentBytes === 25 * 1024 * 1024;
}
const {startServer} = await import(pathToFileURL(relay + '/server.mjs'));
const test = await startServer({port: 3102, host: '127.0.0.1', origin: 'http://127.0.0.1:3102', channel: 'stable',
  authOptions: {directory: cache + '/staging-accounts', freeRemaining: 0, sendMail: null},
  publishKeyHash: digest('1'.repeat(64)), publicRooms: true});
try {
  const check = uri => fetch(test.url + uri);
  if (!ready(await (await check('/health')).json())) throw Error('Release relay did not pass loopback health');
  const landing = await (await check('/')).text();
  const room = '/rooms/' + 'a'.repeat(32);
  const roomPage = await (await check(room)).text();
  const chat = await (await check('/room-chat.js')).text();
  if (!landing.includes('data-version="0.18.0"') || !landing.includes('/releases/latest/download/VoiceBridgeSetup.exe') ||
      !roomPage.includes('id="chatForm"') || !roomPage.includes('id="chatFile"') ||
      !chat.includes('previewObserver = new IntersectionObserver') ||
      (await check('/room-cover-r1.jpg')).status !== 200 || (await check('/avatar-preset-p01.png')).status !== 200 ||
      (await check('/api' + room + '/attachments/' + 'a'.repeat(32))).status !== 401)
    throw Error('Candidate pages or the attachment route did not verify');
} finally { await test.stop(); }

const staged = cache + '/files';
await fs.mkdir(staged, {recursive: true, mode: 0o700});
for (const [name, data] of files) await fs.writeFile(staged + '/' + name, data, {mode: 0o600});
console.log('CANDIDATE_0180_STAGED_AND_SIGNED', expectedSource);
if (phase !== 'activate') process.exit(0);

const nginx = '/etc/nginx/nginx.conf';
const proxy = '/etc/voicebridge/proxy-room.inc';
const downloadUnit = '/etc/systemd/system/voicebridge-download.service';
const nginxBefore = await fs.readFile(nginx, 'utf8');
const proxyBefore = await fs.readFile(proxy, 'utf8');
const previousRelease = await fs.realpath(pointer);
if (previousRelease !== base + '/releases/0.17.0-web1') throw Error('Unexpected current stable release');
const stableConnections = () => !!run('ss', ['-Htn', 'state', 'established', '( sport = :3000 or sport = :3101 )']).trim();
const previewConnections = () => !!run('ss', ['-Htn', 'state', 'established', '( sport = :3103 or sport = :3104 )']).trim();
if (stableConnections()) throw Error('Production rooms or downloads are active. Activation deferred.');
const nginxTree = run('nginx', ['-T']);
if (/^\s*worker_shutdown_timeout\s+(?!0(?:s|ms)?;)\S+/m.test(nginxTree) && previewConnections())
  throw Error('Preview connections are active and Nginx limits graceful shutdown. Activation deferred.');
const createRoute = /location = \/api\/rooms \{[\s\S]*?\n    \}/g;
if ([...nginxBefore.matchAll(createRoute)].length !== 1 || !nginxBefore.includes('server_name ' + host + ';'))
  throw Error('Unexpected stable Nginx layout');
const attachmentRoute = [
  'location ~ "^/api/rooms/[a-f0-9]{32}/attachments/[a-f0-9]{32}$" {',
  '      client_max_body_size 26m;',
  '      proxy_pass http://127.0.0.1:3000;',
  '      proxy_http_version 1.1;',
  '      proxy_set_header Host $host;',
  '      proxy_set_header X-Real-IP $remote_addr;',
  '      proxy_set_header X-Forwarded-Proto $scheme;',
  '      proxy_request_buffering off;',
  '      proxy_buffering off;',
  '      proxy_read_timeout 1200s;',
  '      proxy_send_timeout 1200s;',
  '    }',
].join('\n');
const drained = nginxBefore.replace(createRoute, 'location = /api/rooms { return 503; }');
const finalConfig = nginxBefore.replace(createRoute, old => attachmentRoute + '\n    ' + old);
const hold = 'if ($uri ~ "^/api/(rooms|lobby|auth|me)(/|$)") { return 503; }\n';
const backup = '/etc/voicebridge/backups/release-0.18.0-' + Date.now();
const previousFiles = new Map([
  [setup, base + '/downloads/' + setup],
  [feed, base + '/updates/' + feed],
  [feed + '.sig', base + '/updates/' + feed + '.sig'],
]);
const newFiles = new Map([
  [full, base + '/updates/' + full],
  [delta, base + '/updates/' + delta],
  [source, base + '/downloads/' + source],
  [checksumName, base + '/downloads/' + checksumName],
]);
for (const target of newFiles.values()) {
  const existing = await fs.lstat(target).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (existing) throw Error('A versioned stable destination already exists');
}

await fs.mkdir(backup, {mode: 0o700});
await fs.writeFile(backup + '/nginx.conf', nginxBefore, {mode: 0o600});
await fs.writeFile(backup + '/proxy-room.inc', proxyBefore, {mode: 0o600});
await fs.copyFile(downloadUnit, backup + '/download.service');
await fs.writeFile(backup + '/release', previousRelease + '\n', {mode: 0o600});
for (const [name, target] of previousFiles) await fs.copyFile(target, backup + '/' + name);

async function swap(target, data) {
  const next = target + '.0180-' + process.pid;
  try {
    await fs.writeFile(next, data, {mode: 0o644, flag: 'wx'});
    await fs.rename(next, target);
  } finally { await fs.rm(next, {force: true}); }
}

async function point(to) {
  const next = pointer + '.0180-' + process.pid;
  try {
    await fs.symlink(to, next);
    await fs.rename(next, pointer);
  } finally { await fs.rm(next, {force: true}); }
}

async function config(nginxText, proxyText) {
  await swap(nginx, nginxText);
  await swap(proxy, proxyText);
  run('nginx', ['-t']);
  run('systemctl', ['reload', 'nginx']);
}

const https = route => run('curl', ['-fsS', '--noproxy', '*', '--max-time', '8', '--resolve', host + ':443:127.0.0.1', 'https://' + host + route]);
const previewHealth = () => JSON.parse(run('curl', ['-fsS', '--noproxy', '*', '--max-time', '8', '--resolve',
  'preview.' + host + ':443:127.0.0.1', 'https://preview.' + host + '/health']));
const oldHealth = JSON.parse(https('/health'));
const previewBefore = previewHealth();
if (oldHealth.release !== previous || oldHealth.channel !== 'stable' || !oldHealth.ready ||
    previewBefore.channel !== 'preview' || !previewBefore.ready ||
    run('systemctl', ['is-enabled', 'voicebridge-download']).trim() !== 'enabled')
  throw Error('Production services changed before cutover');
let configured = false;
let stopped = false;
let assetSwap = false;
const added = [];
try {
  if (stableConnections()) throw Error('A production connection arrived before the drain');
  configured = true;
  await config(drained, proxyBefore);
  console.log('Stable room admissions paused. Waiting for the recovery window.');
  for (let index = 0; index < 92; index++) {
    if (stableConnections()) throw Error('A production connection arrived during the drain');
    await pause(1000);
  }
  await config(drained, hold + proxyBefore);
  await pause(1800);
  if (stableConnections()) throw Error('A late production connection is active');

  stopped = true;
  run('systemctl', ['stop', 'voicebridge', 'voicebridge-download']);
  await fs.cp('/var/lib/voicebridge/accounts', backup + '/accounts', {recursive: true, errorOnExist: true});
  run(node, ['--input-type=commonjs', '-e',
    "const db = new (require('node:sqlite').DatabaseSync)(process.argv[1], {readOnly:true}); const checks = db.prepare('PRAGMA quick_check').all(); db.close(); if (checks.length !== 1 || checks[0].quick_check !== 'ok') process.exit(1);",
    backup + '/accounts/accounts.sqlite']);
  console.log('Account database backup verified.');
  await point(release);
  run('systemctl', ['disable', 'voicebridge-download']);
  run('systemctl', ['start', 'voicebridge']);
  let internalReady = false;
  for (let index = 0; index < 30; index++) {
    try {
      const local = await fetch('http://127.0.0.1:3000/health', {signal: AbortSignal.timeout(2500)});
      const distribution = await fetch('http://127.0.0.1:3101/updates/' + feed, {method: 'HEAD', signal: AbortSignal.timeout(2500)});
      if (ready(await local.json()) && distribution.ok) { internalReady = true; break; }
    } catch {}
    await pause(350);
  }
  if (!internalReady) throw Error('Stable service did not start');

  assetSwap = true;
  for (const [name, target] of newFiles) {
    if (name === checksumName) continue;
    await swap(target, files.get(name));
    added.push(target);
  }
  await swap(previousFiles.get(setup), files.get(setup));
  await swap(previousFiles.get(feed), files.get(feed));
  await swap(previousFiles.get(feed + '.sig'), signature);
  const checksums = [setup, full, delta, source, feed].map(name => manifest.files[name].sha256 + '  ' + name);
  checksums.push(digest(signature) + '  ' + feed + '.sig');

  if (!ready(JSON.parse(https('/health'))) || digest(https('/updates/' + feed)) !== manifest.files[feed].sha256 ||
      https('/updates/' + feed + '.sig').trim() !== signature)
    throw Error('Public stable health or signed feed mismatch');
  await config(finalConfig, proxyBefore);
  const roomAssets = await fetch('http://127.0.0.1:3000/room-chat.js');
  if (!roomAssets.ok || !https('/room-chat.js').includes('previewObserver = new IntersectionObserver') ||
      previewHealth().release !== previewBefore.release)
    throw Error('Public webpage or preview verification failed');
  const attachmentStatus = run('curl', ['-sS', '--noproxy', '*', '--max-time', '8', '--resolve', host + ':443:127.0.0.1',
    '-o', '/dev/null', '-w', '%{http_code}', 'https://' + host + '/api/rooms/' + 'a'.repeat(32) + '/attachments/' + 'a'.repeat(32)]);
  if (attachmentStatus !== '401') throw Error('Unexpected public attachment authentication response');
  run('systemctl', ['is-active', 'voicebridge', 'nginx', 'coturn', 'voicebridge-turn-bandwidth']);
  // The GitHub finalizer waits for the checksum file, so expose it after activation checks.
  await swap(newFiles.get(checksumName), checksums.join('\n') + '\n');
  added.push(newFiles.get(checksumName));
  console.log('VOICEBRIDGE_0180_OFFICIAL_ACTIVE', backup);
} catch (error) {
  if (stopped) {
    run('systemctl', ['stop', 'voicebridge']);
    await point(previousRelease);
  }
  if (assetSwap) {
    for (const [name, target] of previousFiles) await swap(target, await fs.readFile(backup + '/' + name));
    for (const filename of added) await fs.rm(filename, {force: true});
  }
  if (stopped) {
    run('systemctl', ['enable', 'voicebridge-download']);
    run('systemctl', ['start', 'voicebridge', 'voicebridge-download']);
  }
  if (configured) await config(nginxBefore, proxyBefore);
  console.log('ACTIVATION_CANCELLED_OR_ROLLED_BACK', backup);
  throw error;
}
