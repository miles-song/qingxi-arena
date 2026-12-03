import assert from 'node:assert/strict';
import {createGameAudio} from '../audio.mjs';

const started = [], contexts = [];
const value = initial => ({
  value:initial,
  setTargetAtTime(next) { this.value = next; },
});
const node = extra => ({connect() {}, disconnect() {}, ...extra});
class TestContext {
  currentTime = 1;
  state = 'suspended';
  destination = node();
  constructor() { contexts.push(this); }
  createGain() { return node({gain:value(1)}); }
  createDynamicsCompressor() {
    return node(Object.fromEntries(['threshold','knee','ratio','attack','release'].map(key => [key,value(0)])));
  }
  createStereoPanner() { return node({pan:value(0)}); }
  createBufferSource() {
    const source = node({
      playbackRate:value(1), loop:false,
      start() { started.push(source); },
      stop() { source.onended?.(); },
    });
    return source;
  }
  async resume() { this.state = 'running'; }
  async close() { this.state = 'closed'; }
  async decodeAudioData(data) { return {duration:0.5, data}; }
}
const ids = ['punch','laser','beam','charge','cask-roll','footstep','hit','land','guard',
  'victory','defeat','draw','ui-click','ui-error','ui-confirm','bottle-break','poison','coin','overtime'];
const manifest = {schemaVersion:1, clips:Object.fromEntries(ids.map(id =>
  [id,{file:`${id}.wav`,duration:0.5,gain:0.7,maxVoices:4}]))};
const requests = [];
const storage = {value:null, getItem() { return this.value; }, setItem(key, value) { this.value=value; }};
const audio = createGameAudio({
  contextFactory:() => new TestContext(), maxVoices:5, storage,
  fetchImpl:async url => {
    requests.push(String(url));
    return {ok:true,json:async () => manifest,arrayBuffer:async () => new ArrayBuffer(8)};
  },
});
let progress = 0;
await audio.preload({onProgress:(label, value) => { progress=value; }});
assert.equal(progress, 1);
assert.equal(audio.getState().ready, true);
assert.equal(requests.length, ids.length+1);
assert.equal(audio.ui('click'), null, 'browser gesture is required before playback');
await audio.unlock();
assert.equal(audio.getState().unlocked, true);
audio.ui('click');
assert.equal(started.length, 1);

const player = {id:'me',team:'north',hero:'saitama',x:0,y:0,z:0,yaw:0,
  alive:true,clip:'Idle',locomotion:'Idle'};
const snap = (time, events = [], extras = {}) =>
  ({time,phase:'playing',winner:null,players:[{...player}],events,projectiles:[],...extras});
audio.update(snap(1,[{id:1,time:1,kind:'marker',name:'hit',source:'me',x:0,z:0}]),'me');
assert.equal(started.length, 2);
audio.update(snap(1.01,[{id:1,time:1,kind:'marker',name:'hit',source:'me',x:0,z:0}]),'me');
assert.equal(started.length, 2, 'repeated snapshots deduplicate sound events');
audio.update(snap(2,[{id:2,time:1,kind:'marker',name:'fire',source:'me',x:0,z:0}]),'me');
assert.equal(started.length, 2, 'stale reconnect history remains silent');
audio.update(snap(2.1,[{id:3,time:2.1,kind:'marker',name:'fire',source:'me',x:100,z:0}]),'me');
assert.equal(started.length, 2, 'distant visible sources attenuate to silence');

contexts[0].currentTime += 0.1;
audio.update(snap(2.2,[],{players:[{...player,beam:{endX:10,endZ:10}}]}),'me');
assert.equal(started.at(-1).loop, true);
assert.equal(audio.getState().activeVoices, 3);
audio.update(snap(2.3),'me');
assert.equal(audio.getState().activeVoices, 2, 'beam loop stops at authoritative beam end');
audio.update(snap(2.4,[],{players:[{...player,clip:'Charge',castState:{phase:'windup'}}]}),'me');
assert.equal(audio.getState().activeVoices, 2);
audio.update(snap(2.5,[],{players:[{...player,clip:'Charge',castState:{phase:'active'}}]}),'me');
assert.equal(started.at(-1).loop, true);
audio.setMuted(true);
assert.equal(audio.getState().activeVoices, 0);
assert.equal(audio.play('punch'), null);
audio.setVolume(2);
assert.equal(audio.getState().volume, 1);
audio.setMuted(false);
assert.equal(JSON.parse(storage.value).muted, false);

audio.update(snap(3,[],{players:[{...player,locomotion:'Run'}]}),'me');
const beforeStep = started.length;
contexts[0].currentTime += 0.3;
audio.update(snap(3.3,[],{players:[{...player,x:0.9,locomotion:'Run'}]}),'me');
assert.equal(started.length, beforeStep + 1, 'travelled distance drives footsteps');
contexts[0].currentTime += 0.3;
audio.update(snap(3.6,[],{players:[{...player,x:1.8,locomotion:'Run',airborne:true}]}),'me');
assert.equal(started.length, beforeStep + 1, 'airborne movement has no footstep');

for (let index=0; index<12; index++) {
  contexts[0].currentTime += 0.1;
  audio.play(index % 2 ? 'laser' : 'punch');
}
assert.ok(audio.getState().activeVoices <= 5, 'global voice count is bounded');
audio.reset();
contexts[0].currentTime += 0.1;
audio.update(snap(5),'me');
audio.update(snap(5.1,[{id:10,time:5.1,kind:'end',x:0,z:0}],
  {phase:'ended',winner:'north'}),'me');
assert.equal(audio.getState().activeVoices, 1);
const resultCount = started.length;
audio.update(snap(5.1,[{id:10,time:5.1,kind:'end',x:0,z:0}],
  {phase:'ended',winner:'north'}),'me');
assert.equal(started.length, resultCount);
audio.update(null,'me');
assert.equal(audio.getState().activeVoices, 0);
await audio.dispose();
assert.equal(contexts[0].state, 'closed');
assert.equal(audio.getState().disposed, true);

const broken = createGameAudio({contextFactory:() => new TestContext(), storage:null,
  fetchImpl:async () => ({ok:false})});
await assert.rejects(broken.preload(), /清单加载失败/);
await broken.dispose();

const loopInput = Float32Array.from({length:1000}, (_, index) => index / 1000);
let preparedLoop;
class LoopContext extends TestContext {
  async decodeAudioData() {
    return {numberOfChannels:1, sampleRate:1000, length:1000,
      getChannelData:() => loopInput};
  }
  createBuffer(channels, length, sampleRate) {
    const data = new Float32Array(length);
    preparedLoop = {numberOfChannels:channels, length, sampleRate,
      getChannelData:() => data};
    return preparedLoop;
  }
}
const loopAudio = createGameAudio({contextFactory:() => new LoopContext(), storage:null,
  fetchImpl:async () => ({ok:true,
    json:async () => ({schemaVersion:1, clips:{beam:{file:'beam.mp3',loop:true}}}),
    arrayBuffer:async () => new ArrayBuffer(8)})});
await loopAudio.preload();
assert.equal(preparedLoop.length, 960);
assert.ok(Math.abs(preparedLoop.getChannelData(0)[0] - 0.96) < 0.00001);
assert.ok(Math.abs(preparedLoop.getChannelData(0).at(-1) -
  preparedLoop.getChannelData(0)[0]) < 0.002, 'loop seam is crossfaded');
await loopAudio.dispose();
const globalCue = createGameAudio({contextFactory:() => new TestContext(), storage:null,
  fetchImpl:async () => ({ok:true,json:async () => manifest,
    arrayBuffer:async () => new ArrayBuffer(8)})});
await globalCue.preload();
await globalCue.unlock();
globalCue.update(snap(8,[],{players:[{...player,x:50,z:50}]}),'me');
const beforeWarning = started.length;
globalCue.update(snap(8.1,[{id:20,time:8.1,kind:'overtime',x:0,z:0}],
  {players:[{...player,x:50,z:50}]}),'me');
assert.equal(started.length, beforeWarning + 1, 'overtime is heard throughout the arena');
await globalCue.dispose();
console.log(JSON.stringify({ok:true,checks:29,preloaded:ids.length,
  tested:['gesture unlock','preload','fresh marker events','reconnect deduplication',
    'spatial culling','authoritative loops','distance footsteps','voice limits',
    'mute/master persistence','results once','reset/dispose','startup errors',
    'decoded loop crossfade','global overtime cue']},null,2));
