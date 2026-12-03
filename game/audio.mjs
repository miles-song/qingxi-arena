import {assetURL} from './asset-version.mjs';

const DEFAULT_BASE = '/play-assets/art/audio/';
const SETTINGS_KEY = 'qingxi.audio.v1';
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

const MARKER_SOUNDS = {
  hit:'punch', heavy_hit:'serious-punch', block_on:'guard',
  fire:'laser', heat_shot:'heat-shot', release_bottle:'throw',
  slow_spill:'spill', pool_pulse:'poison', reveal_ping:'bell',
  seed_fire:'seed', heal_seed:'seed', plant:'plant', garden_on:'garden',
};

/** Local Web Audio playback. Call unlock directly from a click or key gesture. */
export function createGameAudio({
  baseUrl = DEFAULT_BASE,
  fetchImpl = url => globalThis.fetch(assetURL(url)),
  contextFactory = () => {
    const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AudioContext) throw new Error('浏览器不支持游戏音频');
    return new AudioContext({latencyHint:'interactive'});
  },
  storage = globalThis.localStorage,
  maxVoices = 24,
} = {}) {
  let context, master, limiter, manifest, preloadPromise;
  let volume = 0.65, muted = false, disposed = false, unlocked = false;
  let lastEvent = 0, lastTime = null, currentPhase = null, listener = null;
  let failures = [], played = 0, dropped = 0;
  const buffers = new Map(), voices = new Set(), loops = new Map();
  const cooldown = new Map(), footsteps = new Map();

  try {
    const saved = JSON.parse(storage?.getItem(SETTINGS_KEY) ?? 'null');
    if (Number.isFinite(saved?.volume)) volume = clamp(saved.volume, 0, 1);
    if (typeof saved?.muted === 'boolean') muted = saved.muted;
  } catch {}

  function ensureContext() {
    if (disposed) throw new Error('游戏音频已关闭');
    if (context) return context;
    context = contextFactory();
    master = context.createGain();
    limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 16;
    limiter.ratio.value = 5;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.16;
    master.gain.value = muted ? 0 : volume;
    master.connect(limiter);
    limiter.connect(context.destination);
    return context;
  }

  function applySettings() {
    if (master) master.gain.setTargetAtTime(muted ? 0 : volume, context.currentTime, 0.02);
    try { storage?.setItem(SETTINGS_KEY, JSON.stringify({volume, muted})); } catch {}
  }

  function preload({onProgress} = {}) {
    if (preloadPromise) return preloadPromise;
    preloadPromise = (async () => {
      ensureContext();
      const response = await fetchImpl(new URL('manifest.json', absoluteBase()));
      if (!response.ok) throw new Error('游戏音效清单加载失败');
      manifest = await response.json();
      if (manifest.schemaVersion !== 1 || !Object.keys(manifest.clips ?? {}).length) {
        throw new Error('游戏音效清单格式错误');
      }
      const entries = Object.entries(manifest.clips);
      let completed = 0;
      failures = [];
      // Six small downloads at a time also bounds decode work during startup.
      const pending = [...entries];
      await Promise.all(Array.from({length:Math.min(6, entries.length)}, async () => {
        while (pending.length) {
          const [id, clip] = pending.shift();
          try {
            const audio = await fetchImpl(new URL(clip.file, absoluteBase()));
            if (!audio.ok) throw new Error(`音效 ${id} 加载失败`);
            let buffer = await context.decodeAudioData(await audio.arrayBuffer());
            if (clip.loop && context.createBuffer && buffer.numberOfChannels) {
              // Crossfade decoded loop boundaries while retaining the provider MP3.
              const overlap = Math.min(Math.round(buffer.sampleRate * 0.04),
                Math.floor(buffer.length / 8));
              const prepared = context.createBuffer(buffer.numberOfChannels,
                buffer.length - overlap, buffer.sampleRate);
              for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
                const input = buffer.getChannelData(channel);
                const output = prepared.getChannelData(channel);
                output.set(input.subarray(0, output.length));
                for (let frame = 0; frame < overlap; frame++) {
                  const weight = frame / overlap;
                  output[frame] = input[frame] * weight +
                    input[input.length - overlap + frame] * (1 - weight);
                }
              }
              buffer = prepared;
            }
            if (!disposed) buffers.set(id, buffer);
          } catch (error) { failures.push({id, message:error.message}); }
          completed++;
          onProgress?.('正在读取游戏音效', completed / entries.length);
        }
      }));
      if (disposed) return getState();
      if (failures.length) throw new Error(`有 ${failures.length} 个音效加载失败`);
      return getState();
    })().catch(error => {
      preloadPromise = null;
      throw error;
    });
    return preloadPromise;
  }

  function absoluteBase() {
    return new URL(baseUrl, globalThis.location?.href ?? 'http://localhost/');
  }

  async function unlock() {
    const audioContext = ensureContext();
    await audioContext.resume();
    unlocked = audioContext.state === 'running';
    return unlocked;
  }

  function stopVoice(voice) {
    if (!voice || voice.stopped) return;
    voice.stopped = true;
    try { voice.source.stop(); } catch {}
    voice.source.disconnect();
    voice.gain.disconnect();
    voice.pan?.disconnect();
    voices.delete(voice);
  }

  function spatial(position, gain) {
    if (!position || !listener) return {gain, pan:0};
    const dx = position.x - listener.x, dz = position.z - listener.z;
    const distance = Math.hypot(dx, dz);
    const attenuation = clamp(1 - distance / 28, 0, 1) ** 1.3;
    const right = -Math.cos(listener.yaw || 0) * dx + Math.sin(listener.yaw || 0) * dz;
    return {gain:gain * attenuation, pan:clamp(right / Math.max(3, distance), -0.85, 0.85)};
  }

  function play(id, {position, gain = 1, rate = 1, loop = false, priority = 1} = {}) {
    if (disposed || muted || !unlocked || context?.state !== 'running') return null;
    const clip = manifest?.clips[id], buffer = buffers.get(id);
    if (!clip || !buffer) return null;
    const level = spatial(position, gain * (clip.gain ?? 0.7));
    if (level.gain < 0.015) return null;
    const now = context.currentTime;
    if (!loop && now - (cooldown.get(id) ?? -Infinity) < (clip.minInterval ?? 0.035)) return null;
    const same = [...voices].filter(voice => voice.id === id);
    if (same.length >= (clip.maxVoices ?? 4)) stopVoice(same[0]);
    if (voices.size >= maxVoices) {
      const expendable = [...voices].find(voice => !voice.loop && voice.priority <= priority);
      if (!expendable) { dropped++; return null; }
      stopVoice(expendable);
    }
    const source = context.createBufferSource();
    const gainNode = context.createGain();
    const pan = context.createStereoPanner?.();
    source.buffer = buffer;
    source.playbackRate.value = clamp(rate, 0.7, 1.4);
    source.loop = loop;
    gainNode.gain.value = level.gain;
    source.connect(gainNode);
    if (pan) {
      pan.pan.value = level.pan;
      gainNode.connect(pan);
      pan.connect(master);
    } else gainNode.connect(master);
    const voice = {id, source, gain:gainNode, pan, loop, priority, stopped:false};
    source.onended = () => stopVoice(voice);
    voices.add(voice);
    source.start();
    cooldown.set(id, now);
    played++;
    return voice;
  }

  function eventSound(event, players, playerId, snapshot) {
    const at = {position:event};
    if (event.kind === 'marker') {
      if (event.name === 'jet_start') play('jet', at);
      else if (MARKER_SOUNDS[event.name]) play(MARKER_SOUNDS[event.name], at);
      return;
    }
    if (event.kind === 'impact') {
      const id = {bottle:'bottle-break', cask:'cask-break', 'heat-bolt':'blast',
        seed:'hit', remedy:'heal'}[event.projectileKind];
      if (id) play(id, at);
      return;
    }
    if (event.kind === 'end') {
      const team = players.get(playerId)?.team;
      play(snapshot.winner === null ? 'draw' : snapshot.winner === team ? 'victory' : 'defeat',
        {priority:3});
      return;
    }
    if (event.kind === 'overtime') {
      play('overtime', {priority:3});
      return;
    }
    if (event.kind === 'hit') {
      play('hit', {...at, gain:event.target === playerId ? 0.8 : 0.4});
      const target = players.get(event.target);
      if (target?.guard) play('guard', {...at, gain:0.65});
      return;
    }
    const id = {
      land:'land', takeoff:'jump', base_hit:'vault-hit', crate_break:'cask-break',
      pool_tick:'poison', pulse:'poison', kill:'ko', heal:'heal',
      pickup:'coin', respawn:'respawn',
    }[event.kind];
    if (id) play(id, {...at, gain:event.kind === 'heal' ? 0.55 : 1});
  }

  function syncLoops(snapshot) {
    const wanted = new Map();
    if (snapshot.phase === 'playing') {
      for (const player of snapshot.players) {
        if (!player.alive) continue;
        if (player.beam) wanted.set(`beam:${player.id}`, {id:'beam', position:player, gain:0.55});
        if (player.clip === 'Charge' && player.castState?.phase === 'active') {
          wanted.set(`charge:${player.id}`, {id:'charge', position:player, gain:0.55});
        }
      }
      for (const shot of snapshot.projectiles ?? []) {
        if (shot.kind === 'cask') wanted.set(`cask:${shot.id}`, {id:'cask-roll', position:shot, gain:0.55});
      }
    }
    for (const [key, voice] of loops) {
      if (!wanted.has(key) || !voices.has(voice)) { stopVoice(voice); loops.delete(key); }
    }
    for (const [key, sound] of wanted) {
      let voice = loops.get(key);
      if (!voice) {
        voice = play(sound.id, {...sound, loop:true});
        if (voice) loops.set(key, voice);
      } else {
        const level = spatial(sound.position, sound.gain * (manifest.clips[sound.id].gain ?? 0.7));
        voice.gain.gain.setTargetAtTime(level.gain, context.currentTime, 0.04);
        voice.pan?.pan.setTargetAtTime(level.pan, context.currentTime, 0.04);
      }
    }
  }

  function updateFootsteps(snapshot) {
    const visible = new Set();
    for (const player of snapshot.players) {
      visible.add(player.id);
      const previous = footsteps.get(player.id);
      const sample = {x:player.x, z:player.z, distance:previous?.distance ?? 0,
        last:previous?.last ?? -Infinity};
      const moving = player.alive && !player.airborne && !player.fall &&
        ['Run','Walk','StrafeL','StrafeR','Backpedal'].includes(player.locomotion ?? player.clip);
      if (previous && moving) {
        const distance = Math.hypot(player.x - previous.x, player.z - previous.z);
        if (distance < 1.5) sample.distance += distance;
        const stride = player.hero === 'sijidou' ? 0.64 : 0.8;
        if (sample.distance >= stride && snapshot.time - sample.last >= 0.18) {
          play('footstep', {position:player, gain:player.id === listener?.id ? 0.5 : 0.28,
            rate:player.hero === 'sijidou' ? 1.14 : player.hero === 'cowboy' ? 0.86 : 1});
          sample.distance %= stride;
          sample.last = snapshot.time;
        }
      } else sample.distance = 0;
      footsteps.set(player.id, sample);
    }
    for (const id of footsteps.keys()) if (!visible.has(id)) footsteps.delete(id);
  }

  function update(snapshot, playerId) {
    if (disposed) return;
    if (!snapshot) { reset(); return; }
    if (lastTime !== null && snapshot.time < lastTime - 0.25) reset();
    const players = new Map(snapshot.players.map(player => [player.id, player]));
    listener = players.get(playerId) ?? null;
    const first = lastTime === null;
    for (const event of snapshot.events ?? []) {
      if (event.id <= lastEvent) continue;
      lastEvent = event.id;
      // Reconnects and initial snapshots carry history. Only fresh events are audible.
      if (snapshot.time - event.time > 0.25 || (first && event.kind === 'end')) continue;
      eventSound(event, players, playerId, snapshot);
    }
    if (currentPhase === 'playing' && snapshot.phase === 'ended' &&
        !(snapshot.events ?? []).some(event => event.kind === 'end' && snapshot.time - event.time <= 0.25)) {
      play(snapshot.winner === null ? 'draw' : snapshot.winner === listener?.team ? 'victory' : 'defeat',
        {priority:3});
    }
    syncLoops(snapshot);
    updateFootsteps(snapshot);
    currentPhase = snapshot.phase;
    lastTime = snapshot.time;
  }

  function reset() {
    for (const voice of [...voices]) stopVoice(voice);
    loops.clear();
    cooldown.clear();
    footsteps.clear();
    lastEvent = 0;
    lastTime = null;
    currentPhase = null;
    listener = null;
  }

  function getState() {
    return {available:Boolean(context), unlocked, ready:Boolean(manifest) &&
      buffers.size === Object.keys(manifest.clips).length, loaded:buffers.size,
    total:Object.keys(manifest?.clips ?? {}).length, muted, volume,
    activeVoices:voices.size, maxVoices, played, dropped, failures:[...failures], disposed};
  }

  return {
    preload, unlock, update, reset, getState,
    play,
    ui(action) {
      const id = {click:'ui-click', select:'ui-click', confirm:'ui-confirm', error:'ui-error'}[action];
      return id ? play(id, {gain:0.65, priority:2}) : null;
    },
    setMuted(value) {
      muted = Boolean(value);
      if (muted) { for (const voice of [...voices]) stopVoice(voice); loops.clear(); }
      applySettings();
    },
    setVolume(value) {
      if (Number.isFinite(value)) { volume = clamp(value, 0, 1); applySettings(); }
    },
    async dispose() {
      reset();
      disposed = true;
      buffers.clear();
      await context?.close();
    },
  };
}
