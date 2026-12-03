import {assetURL} from './asset-version.mjs';

const sessionIdentity = {code:'LOCAL', playerId:'local-player', mode:'local'};
const readyTimeoutMs = 20000;

function cancelled(message = '本地对局请求已取消') {
  return Object.assign(new Error(message),{name:'AbortError'});
}

export function createLocalSession({onState = () => {}, onError = () => {}} = {}) {
  let worker, loading, resolveReady, rejectReady, readyTimer;
  let disposed = false, loaded = false, generation = 0, requestId = 0, paused = false;
  let active = false, lastStart;
  let counters = {currentTick:0, snapshotCount:0, phase:null};
  const requests = new Map();

  function rejectRequests(error) {
    for (const pending of requests.values()) pending.reject(error);
    requests.clear();
  }
  function releaseWorker(error) {
    clearTimeout(readyTimer);
    worker?.terminate();
    worker = undefined;
    loaded = false;
    loading = undefined;
    active = false;
    rejectReady?.(error);
    resolveReady = rejectReady = undefined;
    rejectRequests(error);
  }
  function workerFailed(error) {
    releaseWorker(error);
    if (!disposed) onError(error);
  }
  function ready() {
    if (disposed) return Promise.reject(new Error('本地对局会话已关闭'));
    if (loaded) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise((resolve,reject) => {resolveReady=resolve; rejectReady=reject;});
    const result = loading;
    try {
      const instance = new Worker(new URL(assetURL('/play-assets/local-worker.js'),location.origin),{type:'module'});
      worker = instance;
      instance.addEventListener('message',event => {
        if (worker !== instance) return;
        const message = event.data;
        if (message.type === 'ready') {
          clearTimeout(readyTimer);
          loaded = true;
          counters = {...counters,...message.stats};
          resolveReady?.();
          resolveReady = rejectReady = undefined;
          return;
        }
        if (message.type === 'fatal') {
          if (message.generation === generation) workerFailed(new Error(message.error));
          return;
        }
        if (message.type === 'reply') {
          const pending = requests.get(message.id);
          if (!pending) return;
          requests.delete(message.id);
          if (pending.generation !== generation) pending.reject(cancelled());
          else if (message.error) pending.reject(new Error(message.error));
          else {
            counters = {...counters,...message.stats};
            pending.resolve(message.result);
          }
          return;
        }
        if (message.generation !== generation) return;
        counters = {...counters,...message.stats};
        if (message.type === 'state') {
          active = message.state.match.phase === 'playing';
          onState(message.state);
        }
      });
      instance.addEventListener('error',event => {
        if (worker !== instance) return;
        event.preventDefault?.();
        workerFailed(new Error(event.message || '本地对局 Worker 加载失败，请重新准备战场'));
      });
      instance.addEventListener('messageerror',() => {
        if (worker === instance) workerFailed(new Error('本地对局状态读取失败，请重新准备战场'));
      });
      readyTimer = setTimeout(() => {
        if (worker === instance && !loaded) workerFailed(new Error('本地对局准备超时，请重新准备战场'));
      },readyTimeoutMs);
    } catch (error) { workerFailed(error); }
    return result;
  }
  function command(type,data = {}) {
    return new Promise((resolve,reject) => {
      const id = ++requestId;
      requests.set(id,{resolve,reject,generation});
      try {worker.postMessage({type,id,generation,...data});}
      catch (error) {
        requests.delete(id);
        reject(error);
        workerFailed(error);
      }
    });
  }
  function beginGeneration() {
    generation++;
    active = false;
    rejectRequests(cancelled());
    counters = {currentTick:0, snapshotCount:0, phase:null};
    return generation;
  }
  async function start(options = {}) {
    const current = beginGeneration();
    await ready();
    if (current !== generation || disposed) throw cancelled();
    const result = await command('start',{options:{...options,paused}});
    lastStart = {hero:options.hero,name:options.name};
    return result ?? {...sessionIdentity};
  }
  async function rematch() {
    if (!lastStart) throw new Error('请先开始单人对局');
    const current = beginGeneration();
    await ready();
    if (current !== generation || disposed) throw cancelled();
    // A failed Worker can be retried using the last successful hero selection.
    const result = await command('start',{options:{...lastStart,paused}});
    return result ?? {...sessionIdentity};
  }
  function input(packet) {
    if (!worker || !loaded || !active || paused || disposed) return false;
    try {worker.postMessage({type:'input',generation,packet}); return true;}
    catch (error) {workerFailed(error); return false;}
  }
  function setPaused(value) {
    paused = value === true;
    if (worker && loaded) worker.postMessage({type:'pause',generation,paused});
  }
  function stop() {
    beginGeneration();
    if (worker && loaded) worker.postMessage({type:'stop',generation});
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    generation++;
    releaseWorker(cancelled('本地对局会话已关闭'));
    lastStart = undefined;
    counters = {currentTick:0,snapshotCount:0,phase:null};
  }
  function stats() {
    return {...counters, mode:'local', ready:loaded, worker:Boolean(worker), generation,
      tickRate:120, snapshotRate:60, paused, running:active && !paused && !disposed};
  }
  return {ready,start,input,rematch,setPaused,stop,dispose,stats};
}
