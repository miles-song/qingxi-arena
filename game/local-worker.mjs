import {createLocalMatch, LOCAL_TICK_SECONDS, LOCAL_SNAPSHOT_HZ} from './local-match.mjs';
import {SIMULATION_HZ} from './rules.mjs';

const tickMs = LOCAL_TICK_SECONDS * 1000;
const ticksPerSnapshot = SIMULATION_HZ / LOCAL_SNAPSHOT_HZ;
const maxCatchupTicks = 8;
let core, options, timer, generation = 0, paused = false;
let previous = 0, accumulator = 0, snapshotCount = 0;
let tickCpuMs = 0, maxTickCpuMs = 0, totalTickCpuMs = 0, droppedWallMs = 0;

function stopTimer() {
  clearTimeout(timer);
  timer = undefined;
  accumulator = 0;
  previous = performance.now();
}
function stats() {
  return {mode:'local', ready:true, worker:true, generation, tickRate:SIMULATION_HZ,
    snapshotRate:LOCAL_SNAPSHOT_HZ, paused, running:Boolean(core?.match.phase === 'playing' && !paused),
    snapshotCount, tickCpuMs, maxTickCpuMs, totalTickCpuMs, droppedWallMs,
    ...(core?.stats() ?? {currentTick:0, simulationTime:0, phase:null})};
}
function sendState() {
  snapshotCount++;
  postMessage({type:'state', generation, state:core.state(), stats:stats()});
}
function fail(error) {
  stopTimer();
  core?.clearInput();
  core = undefined;
  postMessage({type:'fatal', generation, error:error?.message || '本地对局运行失败，请重新准备战场'});
}
function schedule() {
  if (paused || core?.match.phase !== 'playing') return;
  timer = setTimeout(update,Math.max(0,tickMs - accumulator));
}
function update() {
  timer = undefined;
  if (paused || core?.match.phase !== 'playing') return;
  try {
    const now = performance.now();
    accumulator += Math.max(0,now - previous);
    previous = now;
    const limit = tickMs * maxCatchupTicks;
    if (accumulator > limit) {
      droppedWallMs += accumulator - limit;
      accumulator = limit;
    }
    let snapshotDue = false;
    while (accumulator + 1e-7 >= tickMs && core.match.phase === 'playing') {
      accumulator -= tickMs;
      const begin = performance.now();
      core.step();
      tickCpuMs = performance.now() - begin;
      totalTickCpuMs += tickCpuMs;
      maxTickCpuMs = Math.max(maxTickCpuMs,tickCpuMs);
      if (core.stats().currentTick % ticksPerSnapshot === 0) snapshotDue = true;
    }
    if (snapshotDue || core.match.phase === 'ended') sendState();
    if (core.match.phase === 'ended') stopTimer();
    else schedule();
  } catch (error) { fail(error); }
}
function nextSeed() {
  const value = crypto.getRandomValues(new Uint32Array(1))[0];
  return value === options?.seed ? (value + 1) >>> 0 : value;
}
function start(data) {
  const seed = Number.isFinite(data.seed) ? data.seed >>> 0 : nextSeed();
  stopTimer();
  core?.clearInput();
  core = undefined;
  core = createLocalMatch({hero:data.hero, name:data.name, seed});
  options = {hero:core.match.players[0].hero, name:core.match.players[0].name, seed};
  paused = data.paused === true;
  snapshotCount = 0;
  tickCpuMs = maxTickCpuMs = totalTickCpuMs = droppedWallMs = 0;
  sendState();
  schedule();
  return {code:'LOCAL', playerId:'local-player', mode:'local'};
}

self.addEventListener('message',event => {
  const message = event.data;
  if (!message || typeof message !== 'object') return;
  const {type, id} = message;
  try {
    let result;
    if (type === 'start') {
      if (message.generation <= generation) throw new Error('本地对局请求已过期');
      generation = message.generation;
      result = start(message.options);
    } else if (type === 'stop') {
      if (message.generation < generation) return;
      generation = message.generation;
      stopTimer();
      core?.clearInput();
      core = undefined;
      postMessage({type:'stats', generation, stats:stats()});
    } else {
      if (message.generation !== generation) return;
      if (type === 'input' && !paused) core?.input(message.packet);
      else if (type === 'pause') {
        stopTimer();
        paused = message.paused === true;
        core?.clearInput();
        postMessage({type:'stats', generation, stats:stats()});
        schedule();
      }
    }
    if (id) postMessage({type:'reply', id, generation, result, stats:stats()});
  } catch (error) {
    if (id) postMessage({type:'reply', id, generation, error:error.message, stats:stats()});
    else fail(error);
  }
});

postMessage({type:'ready', stats:stats()});
