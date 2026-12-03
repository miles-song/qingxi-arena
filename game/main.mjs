import {createUI} from './ui.mjs';
import {preloadArt} from './ui-art.mjs';
import {SKILL_CODES} from './bindings.mjs';
import {createGameAudio} from './audio.mjs';
import {createLocalSession} from './local-session.mjs';

const canvas = document.getElementById('arena-canvas');
const audio = createGameAudio();
const localSession = createLocalSession({onState:acceptLocalState,onError:localSessionFailed});
const audioControls = document.getElementById('audio-controls');
const audioMute = document.getElementById('audio-mute');
const audioVolume = document.getElementById('audio-volume');
function updateAudioControls() {
  const settings=audio.getState();
  audioMute.textContent=settings.muted?'开启声音':'静音';
  audioMute.setAttribute('aria-pressed',String(settings.muted));
  audioVolume.value=String(Math.round(settings.volume*100));
}
updateAudioControls();
audioMute.addEventListener('click',()=>{
  void audio.unlock().catch(()=>{});
  audio.setMuted(!audio.getState().muted);
  updateAudioControls();
});
audioVolume.addEventListener('input',()=>{
  void audio.unlock().catch(()=>{});
  audio.setVolume(Number(audioVolume.value)/100);
  updateAudioControls();
});
document.addEventListener('click',event=>{
  void audio.unlock().then(()=>{
    if(event.target.closest('button')&&!audioControls.contains(event.target))audio.ui('click');
  }).catch(()=>{});
});
const storageKey = 'qingxi.room.v1';
const held = new Set();
const taps = {};
const moveKeys = new Set(['KeyW','KeyA','KeyS','KeyD']);
const graphicsKey='qingxi.graphics.v1';
const graphicsToggle=document.getElementById('graphics-uncapped');
const graphicsQuality=document.getElementById('graphics-quality');
const graphicsHint=document.getElementById('graphics-hint');
const graphicsHelp=document.getElementById('graphics-help');
const settingsSummary=document.getElementById('settings-summary');
const graphicsFps=document.getElementById('graphics-fps');
const graphicsRenderer=document.getElementById('graphics-renderer');
let uncapped=false;
try {
  const saved=JSON.parse(localStorage.getItem(graphicsKey));
  uncapped=saved?.uncapped===true;
  if (['balanced','full'].includes(saved?.quality)) graphicsQuality.value=saved.quality;
} catch {}
graphicsToggle.checked=uncapped;
let previewSlot = null;
let joined, stream, state = {room:null,match:null,playerId:null};
let scene, scenePromise, primary = false, sequence = 0, inFlight = false;
let lastFrame = 0, lastSent = 0, connected = false, pending = false, connectedSince = 0, raf = 0;
let inputGeneration = 0;
const renderInterval = 1000 / 120;
const localInputInterval = 1000 / 120;
const inputInterval = 1000 / 60;
let nextRenderAt = 0;
const frameLimit=()=>uncapped?null:120;
function graphicsReadout(stats=scene?.stats?.()) {
  const fps=!playing()?'进入对局后显示':stats?.fps>0?`${Math.round(stats.fps)} FPS`:'正在采样';
  if (graphicsFps.textContent!==fps) graphicsFps.textContent=fps;
  const gpu=stats?.gpu ? stats.gpuUnmasked ? stats.gpu : `${stats.gpu}（设备型号未公开）` : '设备信息未公开';
  if (graphicsRenderer.textContent!==gpu) graphicsRenderer.textContent=gpu;
  const deviceLabel=stats?.deviceClass==='integrated'?'核显':stats?.deviceClass==='software'?'软件渲染':'';
  const summary=deviceLabel?`设置 · 当前使用${deviceLabel}`:'设置';
  if (settingsSummary.textContent!==summary) settingsSummary.textContent=summary;
  const reduced=graphicsQuality.value==='balanced' || (graphicsQuality.value==='auto' && deviceLabel);
  const hint=reduced?'流畅画质已启用，3D 画面最多渲染约 92 万像素。':'游戏已向浏览器请求高性能显卡。';
  if (graphicsHint.textContent!==hint) graphicsHint.textContent=hint;
  graphicsHelp.hidden=!(/Windows/i.test(navigator.userAgent) && deviceLabel);
}
function saveGraphics() {
  try {localStorage.setItem(graphicsKey,JSON.stringify({uncapped,quality:graphicsQuality.value}));} catch {}
}
graphicsQuality.addEventListener('change',()=>{
  saveGraphics(); scene?.resize(); graphicsReadout();
});
graphicsToggle.addEventListener('change',()=>{
  uncapped=graphicsToggle.checked;
  saveGraphics();
  nextRenderAt=0;
  scene?.resetFrameRate?.();
  graphicsReadout();
});
audioControls.addEventListener('toggle',()=>{if(audioControls.open) graphicsReadout();});
const startup = {phase:'loading',progress:0,message:'正在读取战场资源',error:'',detail:'',attempt:0};
let startupPromise, sceneModuleLoaded=false;
const ui = createUI({
  onPractice:async data => {
    await prepareScene();
    await enterPractice(data);
  },
  onCreate:async data => enter(await api('/api/rooms',data)),
  onJoin:async ({code,...data}) => enter(await api(`/api/rooms/${encodeURIComponent(code)}/join`,data)),
  onSeat:data => action('seat',data), onStart:() => action('start'),
  onRematch:() => action('rematch'), onLeave:async () => { await action('leave'); leave(); },
  onFocus:focusPlay, getViewYaw:() => scene?.getAim().viewYaw,
  onRetryStartup:retryStartup,
  onReconnect:() => {if(joined)enter(joined);},
  onDisconnect:() => {if(joined)void action('leave').catch(()=>{});leave();},
});
const playing = () => state.match?.phase === 'playing';
const overlay = () => Boolean(document.querySelector('dialog[open]'));

async function api(path,data,auth) {
  const headers = {'Content-Type':'application/json'};
  if (auth) headers.Authorization = `Bearer ${auth}`;
  const r = await fetch(path,{method:'POST',headers,body:JSON.stringify(data ?? {})});
  const payload = await r.json();
  if (!r.ok) throw Object.assign(new Error(payload.error || '无法连接房间'),{status:r.status});
  return payload;
}
function action(command,data) {
  if (!joined) throw new Error('请先加入房间');
  if (joined.mode === 'local') {
    if (command === 'rematch') return localSession.rematch();
    if (command === 'leave') {localSession.stop();return Promise.resolve({ok:true});}
    throw new Error('请通过联网房间使用这项操作');
  }
  return api(`/api/rooms/${joined.code}/${command}`,data,joined.token);
}
function persist(value) {
  try { if (value) sessionStorage.setItem(storageKey,JSON.stringify(value)); else sessionStorage.removeItem(storageKey); } catch {}
}
function clearInput() {
  held.clear(); primary=false;
  for (const k of Object.keys(taps)) delete taps[k];
  setPreview(null);
}
function resetInputSession() {
  inputGeneration++;
  inFlight=false; pending=false; lastSent=0;
  clearInput(); sequence=0;
}
function player() { return state.match?.players.find(p => p.id === state.playerId); }
function mayPreview(slot) {
  const me = player();
  return connected && playing() && scene && !overlay() && me?.alive &&
    (me.availableSkills?.[slot] ?? ((me.cooldowns?.[slot] ?? 0) <= 0));
}
function setPreview(slot) {
  if (previewSlot === slot) return;
  previewSlot = slot;
  ui.setSkillPreview?.(slot);
  scene?.setSkillPreview?.(slot, slot ? movement(scene.getAim().viewYaw) : undefined);
}
function beginPreview(slot) {
  if (!mayPreview(slot)) return;
  primary = false;
  setPreview(slot);
}
function releasePreview(slot) {
  if (previewSlot !== slot) return;
  const valid = mayPreview(slot);
  // Read the same slot and camera state used for the visible telegraph.
  if (valid) press(slot);
  setPreview(null);
  if (!valid) return;
  void sendInputs(true);
}
function leave() {
  stream?.close(); stream=null; joined=null; connected=false; persist(null); resetInputSession();
  localSession.stop();
  audio.reset();
  if (document.pointerLockElement) document.exitPointerLock();
  state={room:null,match:null,playerId:null};
  scene?.update(null,null,0);
  ui.setStatus(''); ui.setState(state);
  if (audioControls.open) graphicsReadout();
}
async function prepareScene() {
  if (scene) return scene;
  if (!scenePromise) scenePromise = import('./scene.mjs')
    .then(({createScene}) => {
      sceneModuleLoaded=true;
      return createScene(canvas,{getFrameLimit:frameLimit,getQuality:()=>graphicsQuality.value,onProgress:(message,progress) => {
        const warmup=progress>=1 || /预热|编译|着色/.test(message);
        setStartup({phase:warmup?'warmup':'loading',
          progress:warmup ? .92 : .08+Math.min(1,Math.max(0,progress||0))*.77,
          message:warmup?'正在预热英雄、技能与材质':message});
      }});
    })
    .then(s => {scene=s; s.resize(); graphicsReadout(); return s;})
    .catch(err => {scenePromise=null;throw err;});
  return scenePromise;
}
function setStartup(update) {
  Object.assign(startup,update,{progress:Math.max(startup.progress,update.progress??0)});
  ui.setStartup(startup);
}
function retryStartup() {
  if(startupPromise)return startupPromise;
  if(startup.attempt && !sceneModuleLoaded) {location.reload();return;}
  setStartup({phase:'loading',message:'正在读取战场资源',error:'',detail:'',attempt:startup.attempt+1});
  startupPromise=(async()=>{
    const results=await Promise.allSettled([prepareScene(),preloadArt(),audio.preload(),localSession.ready()]);
    const failed=results.find(result=>result.status==='rejected');
    if(failed)throw failed.reason;
    setStartup({phase:'ready',progress:1,message:'战场已就绪',error:''});
    audioControls.hidden=false;
    try {
      const saved=JSON.parse(sessionStorage.getItem(storageKey) || 'null');
      if(saved?.code&&saved.token&&saved.playerId) {
        ui.setStatus('正在恢复上次对局…',true);
        enter(saved);
      }
    } catch {persist(null);}
  })().catch(error=>{
    const message=/webgl|context/i.test(error.message)
      ?'浏览器未能建立 3D 场景，请开启硬件加速后重新加载。'
      :'战场准备失败，请检查网络后重新加载。';
    setStartup({phase:'error',message:'战场准备未完成',error:message,detail:error.message});
  }).finally(()=>{startupPromise=null;});
  return startupPromise;
}
function acceptState(payload,playerId) {
  const wasPlaying=playing();
  const first=!connected;
  const sameRound=wasPlaying && payload.match?.phase==='playing' && state.playerId===playerId &&
    state.room?.code===payload.room?.code;
  if (sameRound && !first && payload.match.time<state.match.time) return;
  if (!sameRound && payload.match?.phase==='playing') scene?.update(null,null,0);
  connected=true;
  if (first) {connectedSince=performance.now(); ui.setStatus('');}
  state={...payload,playerId};
  ui.setState(state);
  if(!document.hidden)audio.update(state.match,state.playerId);
  if (previewSlot && !mayPreview(previewSlot)) setPreview(null);
  if (playing() && !wasPlaying) {
    clearInput(); scene?.resize(); scene?.resetFrameRate?.(); lastFrame=0; startFrames();
  } else if (!playing() && wasPlaying) {
    clearInput(); if (document.pointerLockElement) document.exitPointerLock();
    ui.setStatus(''); if (audioControls.open) graphicsReadout();
  }
}
function acceptLocalState(payload) {
  if (joined?.mode === 'local') acceptState(payload,joined.playerId);
}
function localSessionFailed(error) {
  if (joined?.mode !== 'local') return;
  leave();
  ui.setError(error.message || '本机对局运行中断，请重新开始人机对战。');
}
async function enterPractice(data) {
  stream?.close(); stream=null;
  localSession.stop();
  resetInputSession(); connected=false; persist(null); audio.reset();
  joined={mode:'local',code:'LOCAL',playerId:'local-player'};
  try {
    await localSession.ready();
    await localSession.start(data);
    localSession.setPaused(document.hidden);
  } catch(error) {
    leave();
    throw error;
  }
}
function enter(session) {
  localSession.stop();
  stream?.close(); resetInputSession(); joined=session; persist(session);
  audio.reset();
  const events = new EventSource(`/api/rooms/${session.code}/stream?token=${encodeURIComponent(session.token)}`);
  stream=events; connected=false;
  events.addEventListener('state',ev => {
    if (stream !== events) return;
    acceptState(JSON.parse(ev.data),session.playerId);
  });
  let checking=false;
  events.onerror=async () => {
    if (stream !== events) return;
    connected=false; clearInput(); ui.resetAimFeedback(); ui.setStatus('连接中断，正在重连…',true);
    audio.reset();
    if (checking) return;
    checking=true;
    try { await action('status'); }
    catch(e) { if (stream === events && [401,404].includes(e.status)) {leave(); ui.setError(e.message);} }
    finally {checking=false;}
  };
}
function aimUnavailable() {
  if (!playing() || document.pointerLockElement === canvas) return;
  release();
  ui.setError('鼠标捕获未成功，请点击战场重试。按 Esc 可释放鼠标。');
}
function focusPlay() {
  if (!playing() || overlay()) return;
  if (!scene) return;
  void audio.unlock().catch(()=>{});
  canvas.focus({preventScroll:true});
  if (document.pointerLockElement === canvas) return;
  if (!canvas.requestPointerLock) {
    ui.setError('当前浏览器无法捕获鼠标，请使用支持鼠标捕获的桌面浏览器打开游戏。');
    return;
  }
  try {canvas.requestPointerLock()?.catch?.(aimUnavailable);} catch {aimUnavailable();}
}
function press(key) {
  taps[key]=true;
  if (scene) {
    const {yaw,castYaw,aimX,aimY,aimZ}=scene.getAim(key);
    Object.assign(taps,{castYaw:castYaw ?? yaw,aimX,aimY,aimZ});
  }
}
function movement(angle = 0) {
  const forward=Number(held.has('KeyW'))-Number(held.has('KeyS'));
  const right=Number(held.has('KeyD'))-Number(held.has('KeyA'));
  const mag=Math.max(1,Math.hypot(forward,right));
  return {mx:(Math.sin(angle)*forward-Math.cos(angle)*right)/mag,
    mz:(Math.cos(angle)*forward+Math.sin(angle)*right)/mag};
}
function inputPacket() {
  const me=player();
  const aim=scene?.getAim(primary ? 'primary' : undefined) ?? {yaw:me?.yaw ?? 0,aimX:me?.x ?? 0,aimZ:me?.z ?? 0};
  return {...movement(aim.viewYaw ?? aim.yaw),
    aimX:aim.aimX,aimY:aim.aimY,aimZ:aim.aimZ,castYaw:aim.castYaw,primary:primary||!!taps.primary,...taps,
    yaw:aim.yaw,seq:++sequence};
}
async function sendInputs(force=false) {
  if (!playing() || !connected) return;
  if (inFlight) {pending ||= force; return;}
  const interval=joined?.mode === 'local' ? localInputInterval : inputInterval;
  if (!force && performance.now()-lastSent < interval - 0.35) return;
  lastSent=performance.now(); inFlight=true;
  const generation=inputGeneration;
  const packet=inputPacket(); for (const k of Object.keys(taps)) delete taps[k];
  try {
    if (joined?.mode === 'local') localSession.input(packet);
    else await action('input',packet);
  }
  catch(e) { if (generation === inputGeneration && connected && playing() && e.status && e.status !== 409) ui.setError(e.message); }
  finally {
    if (generation === inputGeneration) {
      inFlight=false;
      if (pending) {pending=false; void sendInputs(true);}
    }
  }
}
function release() {
  clearInput();
  if (joined?.mode === 'local') localSession.input({clear:true});
  else void sendInputs(true);
}
document.addEventListener('keydown',ev => {
  if (ev.code === 'Escape' && previewSlot) { setPreview(null); return; }
  if (!playing() || overlay() || document.pointerLockElement !== canvas ||
      ev.ctrlKey || ev.metaKey || ev.altKey || ev.target.closest?.('input,textarea,button')) return;
  const slot = SKILL_CODES[ev.code];
  if (!slot && ev.code !== 'Space' && !moveKeys.has(ev.code)) return;
  ev.preventDefault();
  if (ev.repeat || held.has(ev.code)) return;
  held.add(ev.code);
  if (slot) { beginPreview(slot); return; }
  if (ev.code === 'Space') { if (previewSlot) setPreview(null); press('jump'); }
  void sendInputs(true);
});
document.addEventListener('keyup',ev => {
  if (!held.delete(ev.code)) return;
  const slot=SKILL_CODES[ev.code];
  if (slot) {
    if (slot === 'shift' && (held.has('ShiftLeft') || held.has('ShiftRight'))) return;
    releasePreview(slot);
  } else void sendInputs(true);
});
canvas.addEventListener('mousedown',ev => {
  if (!playing() || overlay() || !scene) return;
  if (document.pointerLockElement !== canvas) return;
  if (ev.button === 2 && previewSlot) { setPreview(null); ev.preventDefault(); return; }
  if (ev.button === 0 && !previewSlot) {
    if (player()?.hero === 'cowboy') beginPreview('primary');
    else {primary=true; press('primary'); void sendInputs(true);}
  }
});
document.addEventListener('mouseup',ev => {
  if (ev.button === 0 && previewSlot === 'primary') { releasePreview('primary'); return; }
  if (ev.button === 0 && primary) {primary=false; void sendInputs(true);}
});
document.addEventListener('mousemove',ev => {if (playing() && !overlay() &&
  document.pointerLockElement === canvas)
  scene?.look(ev.movementX,ev.movementY);});
canvas.addEventListener('contextmenu',ev => ev.preventDefault());
document.addEventListener('pointerlockchange',() => {
  if (document.pointerLockElement === canvas) document.body.dataset.aim='locked';
  else {
    delete document.body.dataset.aim;
    release();
  }
});
document.addEventListener('pointerlockerror',aimUnavailable);
window.addEventListener('blur',release);
document.addEventListener('visibilitychange',() => {
  if (document.hidden) {release();audio.reset();}
  else if (playing() && joined?.mode !== 'local') scene?.resumePlayback();
  lastFrame=0;nextRenderAt=0;scene?.resetFrameRate?.();
  if (joined?.mode === 'local') localSession.setPaused(document.hidden);
});
window.addEventListener('pagehide',event => {if (!event.persisted) localSession.dispose();});
window.addEventListener('resize',() => scene?.resize());
new ResizeObserver(() => scene?.resize()).observe(canvas);
function startFrames() {
  if (!raf && playing()) raf=requestAnimationFrame(draw);
}
function draw(now) {
  raf=0;
  if (!playing()) return;
  if (document.hidden || (!uncapped && lastFrame && now + 0.35 < nextRenderAt)) {
    startFrames();
    return;
  }
  if (!uncapped) {
    if (!lastFrame || now-nextRenderAt > renderInterval) nextRenderAt=now;
    nextRenderAt+=renderInterval;
  }
  if (scene) {
    if (previewSlot) scene.setSkillPreview?.(previewSlot,movement(scene.getAim().viewYaw));
    scene.update(state.match,state.playerId,lastFrame ? Math.min((now-lastFrame)/1000,0.1) : 0);
  }
  const stats=scene?.stats?.();
  ui.updateRadar(stats);
  if (audioControls.open) graphicsReadout(stats);
  lastFrame=now;
  if (!document.hidden && connected && now-connectedSince > 70) void sendInputs();
  startFrames();
}
// Expose the visible snapshot and renderer counters for replay and frame-time checks.
Object.defineProperty(window,'qingxi',{value:{getState:() => state,getSkillPreview:() => previewSlot,
  stats:() => scene?.stats?.() ?? null,audio:()=>audio.getState(),practiceStats:()=>localSession.stats(),
  graphics:()=>({uncapped,targetFps:frameLimit(),powerPreference:'high-performance'}),
  startup:() => ({...startup}),retryStartup}});
void retryStartup();
