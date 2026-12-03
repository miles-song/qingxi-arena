import assert from 'node:assert/strict';
import {test} from 'node:test';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import {createMatch, stepMatch, snapshotFor} from '../sim.mjs';
import {hitVolumes} from '../hit-regions.mjs';
import {FPS, RULES} from '../rules.mjs';

function stage() {
  const m=createMatch({layout,seed:41,players:[
    {id:'n',name:'Genos',hero:'genos',team:'north'},
    {id:'s',name:'Target',hero:'saitama',team:'south'},
    {id:'a',name:'Teammate',hero:'cowboy',team:'north'},
  ]});
  const [n,s,a]=m.players;
  for (const [p,x,z,yaw] of [[n,6,0,0],[s,6,6,Math.PI],[a,2,-3,0]]) {
    Object.assign(p,{x,y:m.world.heightAt(x,z),z,yaw,protectionUntil:0});
  }
  return {m,n,s,a};
}

function steps(m,count,input={}) {
  for (let i=0;i<count;i++) stepMatch(m,input,1/FPS);
}

function fireAtHead(m,target) {
  const [aimX,aimY,aimZ]=hitVolumes(target,m.time).find(v=>v.name==='Head').center;
  steps(m,1,{n:{primary:true,aimX,aimY,aimZ}});
  steps(m,8);
  const hit=m.events.find(e=>e.kind==='hit');
  assert.ok(hit,'the real PalmFire cast hit the generated head region');
  assert.equal(hit.region,'head');
  assert.equal(hit.headshot,true);
  assert.equal(hit.multiplier,RULES.hitRegionMultipliers.head);
  return hit;
}

test('lethal Genos headshot retains the direct hit and kill for attacker and victim snapshots',()=>{
  const {m,n,s,a}=stage();
  s.hp=1;
  const hit=fireAtHead(m,s);
  const kill=m.events.find(e=>e.kind==='kill');
  assert.equal(s.alive,false);
  assert.equal(hit.value,1);
  assert.equal(hit.direct,true);
  assert.ok(kill && kill.id>hit.id);
  for (const viewer of [n,s]) {
    const view=snapshotFor(m,viewer.id);
    assert.deepEqual(view.events.find(e=>e.id===hit.id),hit);
    assert.deepEqual(view.events.find(e=>e.id===kill.id),kill);
  }
  assert.ok(!snapshotFor(m,n.id).players.some(p=>p.id===s.id));
  assert.ok(!snapshotFor(m,s.id).players.some(p=>p.id===n.id));
  assert.ok(!snapshotFor(m,a.id).events.some(e=>e.id===hit.id));
});

test('locally involved hit feedback survives later loss of sight without retaining the hidden actor',()=>{
  const {m,n,s,a}=stage();
  const hit=fireAtHead(m,s);
  assert.equal(s.alive,true);
  assert.ok(snapshotFor(m,a.id).events.some(e=>e.id===hit.id));
  Object.assign(s,{x:29,z:29,revealUntil:0});
  for (const [viewer,hidden] of [[n,s],[s,n]]) {
    const view=snapshotFor(m,viewer.id);
    assert.ok(!view.players.some(p=>p.id===hidden.id));
    assert.deepEqual(view.events.find(e=>e.id===hit.id),hit);
  }
  assert.ok(!snapshotFor(m,a.id).events.some(e=>e.id===hit.id));
});

test('local feedback retains the emission audience boundary and rejects unknown viewers',()=>{
  const {m,n,s}=stage();
  const hit=fireAtHead(m,s);
  m.eventAudience.set(hit.id,[]);
  assert.ok(!snapshotFor(m,n.id).events.some(e=>e.id===hit.id));
  assert.ok(!snapshotFor(m,s.id).events.some(e=>e.id===hit.id));
  const unknown=snapshotFor(m,'unknown-player');
  assert.equal(unknown.players.length,0);
  assert.equal(unknown.events.length,0);
});

test('local hit feedback expires with the five-second authority event retention window',()=>{
  const {m,n,s}=stage();
  const hit=fireAtHead(m,s);
  Object.assign(s,{x:29,z:29});
  assert.ok(snapshotFor(m,n.id).events.some(e=>e.id===hit.id));
  steps(m,Math.ceil((hit.time+5-m.time)*FPS)+1);
  assert.ok(!m.events.some(e=>e.id===hit.id));
  assert.ok(!m.eventAudience.has(hit.id));
  assert.ok(!snapshotFor(m,n.id).events.some(e=>e.id===hit.id));
});
