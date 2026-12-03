import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBotController } from './bots.mjs';
import { createMatch, snapshotFor, stepMatch } from './sim.mjs';
import { HEROES, SIMULATION_HZ, inputHeading } from './rules.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const project = resolve(here, '..');
const layout = JSON.parse(await readFile(resolve(project, 'arena/dist/layout.json'), 'utf8'));
const teams = ['south', 'north'];
const kits = Object.keys(HEROES);
const actions = ['shift', 'e', 'q', 'jump'];
export const SNAPSHOT_HZ = 60;
const tickSeconds = 1 / SIMULATION_HZ;
const ticksPerSnapshot = SIMULATION_HZ / SNAPSHOT_HZ;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const types = {'.html':'text/html; charset=utf-8','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.json':'application/json','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.glb':'model/gltf-binary','.woff2':'font/woff2','.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.mp4':'video/mp4'};
const routes = [
  ['/play-assets/art/', resolve(here, 'art')], ['/play-assets/', resolve(here, 'public')],
  ['/models/', resolve(project, 'characters/public/models')], ['/arena/art/', resolve(project, 'arena/art')],
  ['/arena/dist/', resolve(project, 'arena/dist')], ['/arena/', resolve(project, 'arena/dist')],
  ['/effects/', resolve(project, 'effects')], ['/art/', resolve(project, 'characters/art')],
  ['/prototypes/', resolve(here, 'prototypes')], ['/workshop/', resolve(project, 'characters/public')],
];
const directFiles = new Map([
  ['/', 'game/index.html'], ['/main.js', 'game/public/main.js'], ['/style.css', 'game/style.css'],
  ['/workshop.js', 'characters/public/workshop.js'], ['/workshop.css', 'characters/public/workshop.css'],
]);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const projectPath = file => relative(project, file).split(sep).join('/');
async function optionalText(name) {
  try { return await readFile(resolve(project, name), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
const runtimeManifest = await optionalText('runtime-manifest.json');
const frozenFiles = runtimeManifest ? JSON.parse(runtimeManifest).files : Object.fromEntries(
  [...(await optionalText('SHA256SUMS') ?? '').matchAll(/^([0-9a-f]{64})  (.+?)\r?$/gm)]
    .map(([, sha256, name]) => [name, {sha256}]));
const versions = {};
for (const [name, entry] of Object.entries(frozenFiles)) {
  if (!Object.hasOwn(types, extname(name))) continue;
  for (const [prefix, root] of routes) {
    const directory = projectPath(root) + '/';
    if (name.startsWith(directory)) versions[prefix + name.slice(directory.length)] = entry.sha256;
  }
}
for (const [url, name] of directFiles) if (frozenFiles[name]) versions[url] = frozenFiles[name].sha256;
for (const name of Object.keys(frozenFiles)) {
  if (/^characters\/public\/models\/reference\/0[1-4]-[a-z-]+\.png$/.test(name))
    versions['/art/' + name.split('/').at(-1)] = frozenFiles[name].sha256;
}
const versionScript = Buffer.from(`globalThis.__qingxiAssetVersions=${JSON.stringify(versions)};\n`);
const versionScriptDigest = sha(versionScript);
const developmentHashes = new Map();
async function developmentDigest(file, info) {
  const stamp = `${info.dev}/${info.ino}/${info.size}/${info.ctimeNs}/${info.mtimeNs}`;
  const prior = developmentHashes.get(file);
  if (prior?.stamp === stamp) return prior.digest;
  const digest = (async () => {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
  })();
  developmentHashes.set(file, {stamp, digest});
  try { return await digest; }
  catch (error) {
    if (developmentHashes.get(file)?.digest === digest) developmentHashes.delete(file);
    throw error;
  }
}
function chooseEncoding(header, variants) {
  if (!header?.trim()) return 'identity';
  const weights = new Map();
  for (const field of header.toLowerCase().split(',')) {
    const [token, ...params] = field.trim().split(/\s*;\s*/);
    const quality = params.find(p => /^q\s*=/.test(p));
    const q = quality === undefined ? 1 : Number(quality.slice(quality.indexOf('=') + 1));
    weights.set(token, Number.isFinite(q) && q >= 0 && q <= 1 ? q : 0);
  }
  let chosen, best = 0;
  for (const name of ['br', 'gzip', 'identity']) {
    if (name !== 'identity' && !variants?.[name]) continue;
    const weight = weights.get(name) ?? (name === 'identity' ? 0 : weights.get('*') ?? 0);
    if (weight > best) { best = weight; chosen = name; }
  }
  if (chosen) return chosen;
  if ((weights.get('identity') ?? (weights.get('*') === 0 ? 0 : 1)) > 0) return 'identity';
  fail(406,'没有可用的资源编码');
}
function matchesTag(value, tag, weak) {
  if (value?.trim() === '*') return true;
  return (value?.match(/(?:W\/)?"[^"]*"/g) ?? [])
    .some(item => (weak ? item.replace(/^W\//, '') : item) === tag);
}
function fail(status, message) { throw Object.assign(new Error(message), {status}); }
function json(res, status, data) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}).end(JSON.stringify(data));
}
async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) fail(413, '请求过大');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  fail(400, '请求格式无效');
}
function heroChoice(hero) {
  if (!Object.hasOwn(HEROES, hero)) fail(400, '请选择已有英雄');
  return hero;
}
function newMember(data, team) {
  return {id:randomUUID(), token:randomBytes(24).toString('hex'), name:String(data.name || '').trim().slice(0, 18) || '茶客', hero:heroChoice(data.hero ?? 'saitama'), team, bot:false, stream:null, disconnectedAt:Date.now(), input:{}, taps:{}, seq:-1};
}
function fillRoster(room) {
  const roster = [];
  for (const team of teams) {
    const seats = [...room.members.values()].filter(m => m.team === team).map(({id,name,hero,team}) => ({id,name,hero,team,bot:false}));
    const used = new Set(seats.map(p => p.hero));
    const preference = team === 'south' ? ['saitama','sijidou','genos','cowboy'] : ['cowboy','genos','saitama','sijidou'];
    while (seats.length < 3) {
      const hero = preference.find(h => !used.has(h)) ?? kits[0];
      const index = seats.length;
      seats.push({id:`bot-${team}-${index}`,name:(team === 'south' ? ['春山','青芽','渡舟'] : ['秋水','松风','白露'])[index],hero,team,bot:true});
      used.add(hero);
    }
    roster.push(...seats);
  }
  return roster;
}
function payload(room, viewer) {
  const players = room.match ? room.match.players.map(({id,name,hero,team,bot}) => ({id,name,hero,team,bot})) : fillRoster(room);
  return {room:{code:room.code,host:room.host,phase:room.match?.phase ?? 'lobby',players,
    tickRate:SIMULATION_HZ,snapshotRate:SNAPSHOT_HZ},match:room.match ? snapshotFor(room.match,viewer) : null};
}
function sendState(room, m) {
  if (!m.stream || m.stream.destroyed || m.stream.writableLength > 180_000) return;
  m.stream.write(`event: state\ndata: ${JSON.stringify(payload(room,m.id))}\n\n`);
}
function broadcast(room) { for (const m of room.members.values()) sendState(room,m); }
function resetInputs(m) { m.input = {}; m.taps = {}; }
function makeMatch(room) {
  const seed = randomInt(1, 0x7fffffff);
  room.match = createMatch({layout,players:fillRoster(room),seed});
  room.controller = createBotController(layout,seed);
  room.elapsed = 0;
  room.last = performance.now();
  room.broadcastFrame = 0;
  for (const m of room.members.values()) { resetInputs(m); m.seq = -1; }
}
function removeMember(room,m) {
  m.stream?.end();
  room.members.delete(m.id);
  if (room.host === m.id) room.host = room.members.keys().next().value ?? null;
  const p = room.match?.players.find(p => p.id === m.id);
  if (p) p.bot = true;
}
function update(room,now,wallTime) {
  if (!room.match || room.match.phase === 'ended') return;
  room.elapsed += Math.min((now-room.last)/1000,0.25);
  room.last = now;
  let sendSnapshot = false;
  while (room.elapsed >= tickSeconds && room.match.phase === 'playing') {
    room.elapsed -= tickSeconds;
    for (const p of room.match.players) {
      const m = room.members.get(p.id);
      if (m) p.bot = !m.stream && wallTime-m.disconnectedAt >= 3000;
    }
    const inputs = room.controller(room.match);
    for (const m of room.members.values()) {
      if (room.match.players.find(p => p.id === m.id)?.bot) continue;
      const fresh = wallTime-(m.inputAt ?? 0) < 700;
      inputs[m.id] = fresh ? {...m.input,...m.taps} : {};
      m.taps = {};
    }
    stepMatch(room.match,inputs,tickSeconds);
    if (++room.broadcastFrame % ticksPerSnapshot === 0 || room.match.phase === 'ended') sendSnapshot = true;
  }
  // A delayed timer can catch up several ticks. Send the resulting current state once.
  if (sendSnapshot) broadcast(room);
}
function staticPath(path) {
  if (directFiles.has(path)) return resolve(project, directFiles.get(path));
  if (/^\/art\/0[1-4]-[a-z-]+\.png$/.test(path)) return resolve(project,'characters/public/models/reference',path.slice(5));
  const route = routes.find(([prefix]) => path.startsWith(prefix));
  if (!route) fail(404,'找不到此页面');
  const [prefix,root] = route;
  const file = resolve(root,path.slice(prefix.length) || 'index.html');
  if (!file.startsWith(root+sep)) fail(404,'找不到此文件');
  return file;
}
async function serveFile(req,res,path,query) {
  const script = path === '/asset-versions.js';
  let file = script ? null : staticPath(path);
  const info = script ? null : await stat(file,{bigint:true}).catch(() => null);
  if (!script && !info?.isFile()) fail(404,'找不到此文件');
  const entry = script ? null : frozenFiles[projectPath(file)];
  const digest = script ? versionScriptDigest : entry?.sha256 ?? await developmentDigest(file,info);
  const version = query.get('v');
  if (version !== null && version !== digest) fail(410,'资源版本已更新');
  const coding = chooseEncoding(req.headers['accept-encoding'],entry?.encodings);
  let tag = `"${digest}"`, size = script ? versionScript.length : info.size.toString();
  const headers = {
    'Content-Type':types[script ? '.js' : extname(file)] ?? 'application/octet-stream',
    'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
    'Cache-Control':version === digest || /^\/play-assets\/scene-[A-Z0-9]{8}\.js$/.test(path)
      ? 'public, max-age=31536000, immutable' : 'public, no-cache',
    'Vary':'Accept-Encoding',
  };
  if (coding !== 'identity') {
    const name = entry.encodings[coding];
    const variant = frozenFiles[name];
    if (!variant || name !== `.asset-encodings/${projectPath(file)}.${coding}`) throw new Error('Invalid asset representation');
    file = resolve(project,name);
    size = variant.bytes;
    tag = `"${variant.sha256}"`;
    headers['Content-Encoding'] = coding;
  }
  // Frozen archive timestamps are constant. The representation digest is the reliable validator.
  headers.ETag = tag;
  if (req.headers['if-match'] && !matchesTag(req.headers['if-match'],tag,false)) fail(412,'资源已更新');
  if (matchesTag(req.headers['if-none-match'],tag,true)) return res.writeHead(304,headers).end();
  res.writeHead(200,{...headers,'Content-Length':size});
  if (req.method === 'HEAD') res.end();
  else if (script) res.end(versionScript);
  else createReadStream(file).on('error',() => res.destroy()).pipe(res);
}
export function createGameServer() {
  const rooms = new Map();
  const server = createServer(async (req,res) => {
    try {
      const url = new URL(req.url,'http://localhost');
      const path = decodeURIComponent(url.pathname);
      if (!path.startsWith('/api/')) return ['GET','HEAD'].includes(req.method) ? await serveFile(req,res,path,url.searchParams) : fail(405,'请求方法无效');
      const parts = path.split('/').slice(2);
      if (parts[0] !== 'rooms' || parts.length > 3) fail(404,'找不到房间接口');
      if (req.method === 'POST' && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) fail(403,'请求来源无效');
      const data = req.method === 'POST' ? await body(req) : {};
      if (parts.length === 1 && req.method === 'POST') {
        let code;
        do { code = Array.from({length:6},() => alphabet[randomInt(alphabet.length)]).join(''); } while (rooms.has(code));
        const m = newMember(data,'south');
        const room = {code,host:m.id,members:new Map([[m.id,m]]),match:null};
        rooms.set(code,room);
        return json(res,201,{code,token:m.token,playerId:m.id});
      }
      const room = rooms.get(parts[1]?.toUpperCase());
      if (!room) fail(404,'房间不存在或已关闭');
      const action = parts[2];
      if (action === 'join' && req.method === 'POST') {
        if (room.match) fail(409,'本局已经开始');
        if (room.members.size === 6) fail(409,'六个位置已满');
        const south = [...room.members.values()].filter(m => m.team === 'south').length;
        const m = newMember(data,south <= room.members.size-south ? 'south' : 'north');
        room.members.set(m.id,m);
        broadcast(room);
        return json(res,201,{code:room.code,token:m.token,playerId:m.id});
      }
      const token = req.headers.authorization?.replace(/^Bearer /,'') || (action === 'stream' && url.searchParams.get('token'));
      const m = [...room.members.values()].find(p => p.token === token);
      if (!m) fail(401,'房间凭证已失效，请重新加入');
      if (action === 'stream' && req.method === 'GET') {
        const prev = m.stream;
        m.stream = res;
        prev?.end();
        resetInputs(m);
        m.seq = -1;
        const actor = room.match?.players.find(p => p.id === m.id);
        if (actor) actor.bot = false;
        res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','Referrer-Policy':'no-referrer'});
        res.write('retry: 1000\n\n');
        sendState(room,m);
        const heartbeat = setInterval(() => { if (!res.writableLength) res.write(': ping\n\n'); },12000);
        res.on('close',() => { clearInterval(heartbeat); if (m.stream === res) {m.stream=null; m.disconnectedAt=Date.now(); resetInputs(m);} });
        return;
      }
      if (req.method !== 'POST') fail(405,'请求方法无效');
      if (action === 'status') return json(res,200,{ok:true});
      if (action === 'input') {
        if (room.match?.phase !== 'playing') return json(res,200,{ok:false});
        if (Number.isSafeInteger(data.seq) && data.seq <= m.seq) return json(res,200,{ok:true});
        if (Number.isSafeInteger(data.seq)) m.seq = data.seq;
        const num = (n,fallback) => Number.isFinite(n) ? Math.max(-1000,Math.min(1000,n)) : fallback;
        const yaw = inputHeading(data.yaw);
        const aim = {castYaw:inputHeading(data.castYaw,yaw),aimX:num(data.aimX,0),aimY:num(data.aimY,undefined),aimZ:num(data.aimZ,0)};
        m.input = {mx:num(data.mx,0),mz:num(data.mz,0),yaw,...aim,primary:data.primary === true};
        for (const k of actions) if (data[k] === true) m.taps[k] = true;
        if (data.primary === true) m.taps.primary = true;
        // A key release or a later mouse move can arrive before the next authority step.
        if (data.primary === true || actions.some(k => data[k] === true)) Object.assign(m.taps,aim);
        m.inputAt = Date.now();
        return json(res,200,{ok:true});
      }
      if (action === 'seat') {
        if (room.match) fail(409,'请在房间内更换英雄或队伍');
        const hero = heroChoice(data.hero ?? m.hero), team = data.team ?? m.team;
        if (!teams.includes(team)) fail(400,'队伍无效');
        if (team !== m.team && [...room.members.values()].filter(p => p.team === team).length >= 3) fail(409,'这支队伍已满');
        m.hero = hero; m.team = team;
      } else if (action === 'start' || action === 'rematch') {
        if (room.host !== m.id) fail(403,'请等待房主开局');
        if (action === 'start' && room.match || action === 'rematch' && room.match?.phase !== 'ended') fail(409,'当前对局状态已变化');
        makeMatch(room);
      } else if (action === 'leave') {
        removeMember(room,m);
        if (!room.members.size) rooms.delete(room.code);
      } else fail(404,'找不到房间操作');
      broadcast(room);
      json(res,200,{ok:true});
    } catch (err) {
      if (!res.headersSent) json(res,err.status ?? 500,{error:err.status ? err.message : '对局服务未能完成请求'});
      if (!err.status) console.error(err.message);
    }
  });
  const timer = setInterval(() => {
    const wall = Date.now(), now = performance.now();
    for (const room of rooms.values()) {
      for (const m of room.members.values()) if (!m.stream && wall-m.disconnectedAt > (room.match ? 300_000 : 120_000)) { removeMember(room,m); broadcast(room); }
      if (!room.members.size) rooms.delete(room.code); else update(room,now,wall);
    }
  },1000/SIMULATION_HZ);
  timer.unref();
  server.on('close',() => clearInterval(timer));
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const value = name => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i+1] : undefined; };
  const port = Number(value('--port') ?? process.env.PORT ?? 4186);
  const host = value('--host') ?? process.env.HOST ?? '127.0.0.1';
  const server = createGameServer();
  server.listen(port,host,() => console.log(`青溪茶埠 · http://${host}:${server.address().port}/`));
}
