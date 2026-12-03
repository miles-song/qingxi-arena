import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {registerHooks} from 'node:module';
import {AnimationMixer,LoopOnce,Matrix4,PerspectiveCamera,Quaternion,Scene,Vector3} from '../../characters/node_modules/three/build/three.module.js';
import {GLTFLoader} from '../../characters/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import data from '../hit-region-data.json' with {type:'json'};
import {actorRegionHit,hitVolumes,hitRegionSources} from '../hit-regions.mjs';
import {actorEntry,pulseOrigin,tracePulse} from '../targeting.mjs';
import {projectileStep} from '../skill-targeting.mjs';
import {createMatch,stepMatch,snapshotFor} from '../sim.mjs';
import {FPS,HEROES,RULES} from '../rules.mjs';

const combatX=6;

function stage(hero='genos',enemy='saitama',ally='cowboy') {
  const m=createMatch({layout,seed:37,players:[
    {id:'n',hero,team:'north'}, {id:'s',hero:enemy,team:'south'}, {id:'a',hero:ally,team:'north'},
  ]});
  const [n,s,a]=m.players;
  for (const [p,x,z,yaw] of [[n,combatX,0,0],[s,combatX,6,Math.PI],[a,combatX-4,-3,0]]) {
    Object.assign(p,{x,y:m.world.heightAt(x,z),z,yaw,protectionUntil:0});
  }
  return {m,n,s,a};
}

function steps(m,count,input={}) {
  for (let i=0;i<count;i++) stepMatch(m,input,1/FPS);
}

const hits=m=>m.events.filter(e=>e.kind==='hit');
const regionBone={head:'Head',torso:'Hips',arms:'Forearm.R',legs:'Shin.R'};
function aimBody(p,region,time=0) {
  const [aimX,aimY,aimZ]=hitVolumes(p,time).find(v=>v.name===regionBone[region]).center;
  return {aimX,aimY,aimZ};
}

test('all four hit-volume sources match the actual published combined GLBs and all 54 clips',async()=>{
  let clipCount=0;
  for (const [hero,asset] of Object.entries(hitRegionSources)) {
    const bytes=await readFile(new URL(`../../${asset.source}`,import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),asset.sha256,hero);
    clipCount+=Object.keys(data.heroes[hero].clips).length;
    assert.ok(data.heroes[hero].volumes.length>=17,hero);
    assert.deepEqual(new Set(data.heroes[hero].volumes.map(v=>v.region)),new Set(['head','torso','arms','legs']));
  }
  assert.equal(clipCount,54);
});

for (const hero of Object.keys(HEROES)) {
  test(`${hero} actual body volumes resolve head, torso, arms and legs and retain the gaps`,()=>{
    const p={hero,x:2,y:0.8,z:4,yaw:0,clip:'Idle',clipStart:0};
    for (const [region,bone] of Object.entries(regionBone)) {
      const center=hitVolumes(p).find(v=>v.name===bone).center;
      const from={x:center[0],y:center[1],z:p.z-3},to={...from,z:p.z+3};
      const hit=actorRegionHit(from,to,p);
      assert.equal(hit?.region,region,`${hero} ${bone}`);
      assert.equal(hit.multiplier,RULES.hitRegionMultipliers[region]);
      assert.equal(hit.headshot,region==='head');
      assert.ok(hit.t>=0 && hit.t<=1);
    }
    const from={x:p.x,y:p.y+0.4,z:p.z-3},to={...from,z:p.z+3};
    assert.equal(actorRegionHit(from,to,p),null,'space between the lower legs');
    assert.ok(Number.isFinite(actorEntry(from,to,p)),'legacy standing cylinder remains available');
    for (const volume of hitVolumes(p)) {
      assert.ok(volume.center.every(Number.isFinite));
      assert.ok(volume.radii.every(r=>r>0 && Number.isFinite(r)));
      assert.ok(!/Hair|Hat|Cape|Cask|Backpack/.test(volume.name));
    }
  });
}

test('hair, cowboy hat and rear carried equipment do not become head or body volumes',()=>{
  for (const hero of ['genos','cowboy','sijidou']) {
    const p={hero,x:0,y:0,z:0,yaw:0,clip:'Idle',clipStart:0};
    const head=hitVolumes(p).find(v=>v.name==='Head');
    const top=head.center[1]+Math.sqrt(head.axes.reduce((sum,axis,i)=>sum+(axis[1]*head.radii[i])**2,0));
    assert.equal(actorRegionHit({x:0,y:top+0.035,z:-2},{x:0,y:top+0.035,z:2},p),null,hero);
  }
  const cask={hero:'cowboy',x:0,y:0,z:0,yaw:0,clip:'Idle',clipStart:0};
  assert.equal(actorRegionHit({x:-1,y:1,z:-0.6},{x:1,y:1,z:-0.6},cask),null);
});

test('nearest body surface wins independently of array order and solid contact wins a tie',()=>{
  const {n,s,a}=stage();
  Object.assign(a,{hero:'saitama',team:'south',x:0,y:0,z:3,alive:true});
  const spec=HEROES.genos.primary,aim=aimBody(s,'head');
  const origin=pulseOrigin(n,'palm.R');
  a.x=origin.x+(aim.aimX-origin.x)*(a.z-origin.z)/(aim.aimZ-origin.z);
  const rayY=origin.y+(aim.aimY-origin.y)*(a.z-origin.z)/(aim.aimZ-origin.z);
  a.y=rayY-hitVolumes(a).find(v=>v.name==='Head').center[1];
  const clear={traceSolid:()=>null};
  for (const players of [[s,a],[a,s]]) {
    const shot=tracePulse(clear,players,n,spec,{x:aim.aimX,y:aim.aimY,z:aim.aimZ},'palm.R');
    assert.equal(shot.actor.id,a.id);
    assert.equal(shot.regionHit.region,'head');
    const start=pulseOrigin(n,'palm.R');
    assert.ok(Math.hypot(shot.end.x-start.x,shot.end.y-start.y,shot.end.z-start.z)<3);
  }
  const direct=tracePulse(clear,[s],n,spec,{x:aim.aimX,y:aim.aimY,z:aim.aimZ},'palm.R');
  const wall={id:'flush-cover',t:direct.regionHit.t,...direct.end};
  const world={traceSolid:(from,to)=>to.z<1?null:wall};
  assert.equal(tracePulse(world,[s],n,spec,{x:aim.aimX,y:aim.aimY,z:aim.aimZ},'palm.R').actor,undefined);
  const from={x:s.x,y:1.65,z:0},to={...from,z:10};
  const enter=actorRegionHit(from,to,s,HEROES.genos.e.projectileRadius);
  const step=projectileStep({world:{traceSolid:()=>({id:'flush-cover',t:enter.t})},players:[s],team:'north',
    spec:HEROES.genos.e,start:from,endpoint:to,from,f:1});
  assert.equal(step.actor,null);
  assert.equal(step.colliderId,'flush-cover');
});

test('moving projectile sweep catches an authoritative target crossing the ray during the tick',()=>{
  const target={hero:'saitama',x:0.27,y:0,z:0,yaw:0,clip:'Idle',clipStart:0,vx:3,vz:0,
    team:'south',alive:true};
  const radius=HEROES.genos.e.projectileRadius;
  const head=hitVolumes(target).find(v=>v.region==='head');
  const extent=Math.hypot(...head.axes.map((axis,i)=>axis[0]*(head.radii[i]+radius)));
  const left=head.center.map((v,k)=>v-head.axes.reduce((d,axis,i)=>
    d+axis[0]*axis[k]*(head.radii[i]+radius)**2,0)/extent);
  // The ray misses the expanded head by a quarter-tick. Its start stays
  // outside, and its midpoint lies inside the body's relative sweep.
  const from={x:left[0]-target.vx/FPS*.25,y:left[1],z:left[2]-.35},to={...from,z:left[2]+.35};
  assert.equal(actorRegionHit(from,to,target,radius),null);
  const hit=actorRegionHit(from,to,target,radius,0,1/FPS);
  assert.equal(hit.region,'head');
  assert.ok(hit.t>0 && hit.t<1);
  assert.equal(hit.x,from.x);
  const step=projectileStep({world:{traceSolid:()=>null},players:[target],team:'north',
    spec:HEROES.genos.e,start:from,endpoint:to,from,f:1,time:0,motionSeconds:1/FPS});
  assert.equal(step.actor,target);
  assert.equal(step.regionHit.region,'head');
});

test('animated guard, jump and down move their real regions away from a standing approximation',()=>{
  for (const [hero,clip,time,bone] of [
    ['saitama','Guard',0.3,'Forearm.R'],['genos','Jump',0.4,'Shin.R'],['cowboy','Down',0.5,'Head'],
  ]) {
    const p={hero,x:0,y:0,z:0,yaw:0,clip:'Idle',clipStart:0};
    const idle=hitVolumes(p).find(v=>v.name===bone).center;
    p.clip=clip;
    const center=hitVolumes(p,time).find(v=>v.name===bone).center;
    assert.ok(Math.hypot(...center.map((v,i)=>v-idle[i]))>0.05,`${hero} ${clip}`);
    const hit=actorRegionHit({x:center[0],y:center[1],z:-3},{x:center[0],y:center[1],z:3},p,0,time);
    assert.ok(hit,`${hero} ${clip}`);
  }
});

for (const [hero,key,count] of [['genos','primary',5],['genos','e',1],['sijidou','primary',1]]) {
  for (const region of Object.keys(regionBone)) {
    test(`${hero} ${HEROES[hero][key].clip} casts apply authoritative ${region} damage and surface coordinates`,()=>{
      const {m,s}=stage(hero);
      const aim=aimBody(s,region);
      steps(m,1,{n:{[key]:true,...aim,region:'head',multiplier:100,headshot:true}});
      steps(m,65);
      const events=hits(m);
      assert.equal(events.length,count);
      const value=Math.round(HEROES[hero][key].damage*RULES.hitRegionMultipliers[region]);
      assert.equal(s.hp,s.maxHp-count*value);
      for (const e of events) {
        assert.equal(e.region,region);
        assert.equal(e.value,value);
        assert.equal(e.multiplier,RULES.hitRegionMultipliers[region]);
        assert.equal(e.headshot,region==='head');
        assert.equal(e.direct,true);
        assert.deepEqual([e.x,e.y,e.z],[e.impactX,e.impactY,e.impactZ]);
        assert.ok([e.x,e.y,e.z].every(Number.isFinite));
        assert.ok(e.z<s.z,'contact on incident body surface');
      }
    });
  }
}

test('precise hits preserve attack growth, guard rounding, protection, lethal cap and respawn',()=>{
  {
    const {m,n,s}=stage('genos');
    n.level=3;
    steps(m,1,{n:{e:true,...aimBody(s,'head')}});
    steps(m,60);
    assert.equal(hits(m)[0].value,Math.round(48*2*(1+RULES.attackGrowth*2)));
  }
  {
    const {m,n,s}=stage('genos');
    steps(m,12,{s:{e:true}});
    steps(m,1,{n:{primary:true,aimX:s.x,aimY:s.y+1,aimZ:s.z}});
    steps(m,30);
    const regions=Array(5).fill('torso');
    const values=regions.map(region=>Math.round(HEROES.genos.primary.damage*
      RULES.hitRegionMultipliers[region]*HEROES.saitama.e.damageMultiplier));
    assert.deepEqual(hits(m).map(e=>e.region),regions);
    assert.deepEqual(hits(m).map(e=>e.value),values);
    assert.equal(s.hp,s.maxHp-values.reduce((sum,value)=>sum+value,0));
  }
  {
    const {m,n,s}=stage('genos');
    const [x,y,z]=s.spawn.position;
    Object.assign(s,{x,y,z});
    Object.assign(n,{x,y,z:z-1.5});
    s.protectionUntil=3;
    steps(m,1,{n:{e:true,...aimBody(s,'head')}});
    steps(m,60);
    assert.equal(s.hp,s.maxHp);
    assert.equal(hits(m).length,0);
  }
  {
    const {m,n,s}=stage('genos');
    s.hp=10;
    steps(m,1,{n:{e:true,...aimBody(s,'head')}});
    steps(m,60);
    assert.equal(hits(m)[0].value,10);
    assert.equal(hits(m)[0].region,'head');
    assert.equal(n.kills,1);
    assert.equal(s.alive,false);
    steps(m,s.respawnAt-m.frame);
    assert.equal(s.alive,true);
    assert.equal(s.hp,s.maxHp);
    assert.ok(s.protectionUntil>m.time);
    assert.equal(s.clip,'Idle');
  }
});

test('walking Guard keeps front mitigation, rear damage and the original palm impact frames',()=>{
  for (const [side,yaw,scale] of [['front',Math.PI,HEROES.saitama.e.damageMultiplier],['rear',0,1]]) {
    const {m,s}=stage('genos');
    const initialZ=s.z;
    for (let frame=1;frame<=45;frame++) {
      steps(m,1,{s:{mz:.35,yaw,e:frame===1},
        n:{primary:frame===13,...aimBody(s,'torso',m.time)}});
    }
    assert.equal(s.guard,true);
    assert.ok(s.z>initialZ+.2,`${side} guarded movement`);
    assert.deepEqual(hits(m).map(e=>Math.round(e.time*FPS)),[18,24,30,36,42],side);
    for (const e of hits(m)) {
      assert.equal(e.value,Math.round(HEROES.genos.primary.damage*RULES.hitRegionMultipliers[e.region]*scale),side);
    }
  }
});

test('turning during a moving Guard changes which side blocks, and frontal hits resume full damage at expiry',t=>{
  const {m,s}=stage('genos');
  const guard=HEROES.saitama.e,shot=HEROES.genos.primary,states=new Map();
  const initialZ=s.z;
  for (let frame=1;frame<guard.endFrame;frame++) {
    // Two full live volleys. First show the attacker's front then turn away.
    // Face the attacker again before the second volley straddles block_off.
    const yaw=frame<=24 || frame>=70 ? Math.PI : frame<=28 ? Math.PI*(28-frame)/4 : 0;
    steps(m,1,{s:{mz:.35,yaw,e:frame===1},
      n:{primary:frame===13 || frame===85,...aimBody(s,'torso',m.time)}});
    const state=snapshotFor(m,s.id).players.find(p=>p.id===s.id);
    assert.equal(state.clip,'Guard');
    assert.equal(state.guard,frame>=guard.activeFrame && frame<guard.recoveryFrame);
    assert.ok(Math.abs(Math.atan2(Math.sin(state.yaw-yaw),Math.cos(state.yaw-yaw)))<1e-9);
    states.set(frame,state.guard && Math.cos(state.yaw)<0);
  }
  assert.ok(s.z>initialZ+.5);
  const impacts=hits(m);
  const frames=impacts.map(e=>Math.round(e.time*FPS));
  assert.deepEqual(frames,[18,24,30,36,42,90,96,102,108,114]);
  assert.deepEqual(frames.map(f=>states.get(f)),[true,true,false,false,false,true,true,false,false,false]);
  for (const [i,e] of impacts.entries()) {
    const scale=states.get(frames[i])?guard.damageMultiplier:1;
    assert.equal(e.value,Math.round(shot.damage*RULES.hitRegionMultipliers[e.region]*scale),`frame ${frames[i]}`);
  }
  assert.deepEqual(m.events.filter(e=>e.source===s.id && e.kind==='marker').map(e=>[e.name,e.frame]),
    [['block_on',10],['block_off',100]]);
  t.diagnostic(`Guard moved ${(s.z-initialZ).toFixed(3)}m; frame/region/damage `+
    impacts.map((e,i)=>`${frames[i]}/${e.region}/${e.value}`).join(', '));
});

test('real spawn cover intercepts all three direct skills before enemy body regions',()=>{
  for (const [hero,key] of [['genos','primary'],['genos','e'],['sijidou','primary']]) {
    const {m,n,s}=stage(hero);
    const wall=layout.colliders.find(c=>c.id==='WestNorthSpawnScreenCollision');
    Object.assign(n,{x:wall.center[0],y:0,z:wall.center[2]+2,yaw:Math.PI});
    Object.assign(s,{x:n.x,y:0,z:wall.center[2]-2});
    steps(m,1,{n:{[key]:true,...aimBody(s,'head')}});
    steps(m,70);
    assert.equal(hits(m).length,0,`${hero} ${key}`);
    assert.equal(s.hp,s.maxHp);
  }
});

test('world-space aimY produces head hits downhill from the elevated wharf for both teams',()=>{
  for (const [hero,key] of [['genos','primary'],['genos','e'],['sijidou','primary']]) {
    for (const team of ['north','south']) {
      const {m,n,s}=stage(hero,hero);
      const shooter=team==='north'?n:s,victim=team==='north'?s:n;
      const terrace=layout.surfaces.find(s=>s.kind==='raised-side-lane');
      const x=terrace.center[0]-terrace.size[0]/2+1.5,z=terrace.center[2];
      Object.assign(shooter,{x,y:m.world.heightAt(x,z),z,yaw:-Math.PI/2});
      Object.assign(victim,{x:x-5.9,y:m.world.heightAt(x-5.9,z),z,yaw:Math.PI/2});
      assert.ok(shooter.y>victim.y);
      steps(m,1,{[shooter.id]:{[key]:true,...aimBody(victim,'head')}});
      steps(m,65);
      const events=hits(m).filter(e=>e.source===shooter.id && e.target===victim.id);
      assert.ok(events.length>0,`${hero} ${key} ${team}`);
      assert.ok(events.every(e=>e.region==='head'),`${hero} ${key} ${team}`);
    }
  }
});

test('structures retain base damage and ground impacts retain unmultiplied damage',()=>{
  {
    const {m,n,s}=stage('genos');
    s.x=20;
    const base=m.bases.find(b=>b.team==='south');
    Object.assign(n,{x:base.x+4,y:0,z:base.z,yaw:-Math.PI/2});
    steps(m,1,{n:{e:true,aimX:base.x,aimY:1.4,aimZ:base.z,region:'head'}});
    steps(m,70);
    const e=m.events.find(e=>e.kind==='base_hit');
    assert.equal(e.value,HEROES.genos.e.damage);
    assert.equal(base.hp,base.maxHp-e.value);
    assert.equal(e.multiplier,undefined);
  }
  {
    const {m,n,s}=stage('genos');
    s.x=20;
    const crate=m.crates[0];
    Object.assign(n,{x:crate.x,y:m.world.heightAt(crate.x,crate.z+4),z:crate.z+4,yaw:Math.PI});
    steps(m,1,{n:{e:true,aimX:crate.x,aimY:crate.y+0.7,aimZ:crate.z,region:'head'}});
    steps(m,70);
    assert.equal(crate.hp,RULES.crateHp-HEROES.genos.e.damage);
    assert.equal(crate.state,'damaged');
  }
  {
    const {m,s}=stage('cowboy');
    steps(m,1,{n:{primary:true,aimX:s.x,aimY:100,aimZ:s.z,headshot:true}});
    steps(m,115);
    assert.deepEqual(hits(m).map(e=>[e.value,e.region,e.direct]),[[16,undefined,true],[9,undefined,undefined]]);
  }
});

test('same-caster bottle pools overlap with independent 3s lives and six half-second ticks each',()=>{
  const {m,s}=stage('cowboy');
  const input={n:{primary:true,aimX:s.x,aimY:0,aimZ:s.z}};
  steps(m,1,input);
  steps(m,89);
  steps(m,1,input);
  steps(m,84);
  const pools=m.zones.filter(z=>z.kind==='pool');
  assert.equal(pools.length,2);
  assert.deepEqual(pools.map(z=>z.born),[85,175]);
  assert.ok(pools.every(z=>z.expiresAt===(z.born+180)/FPS));
  steps(m,90);
  assert.deepEqual(m.zones.filter(z=>z.kind==='pool').map(z=>z.id),[pools[1].id]);
  const overlap=hits(m).filter(e=>e.time===205/FPS);
  assert.deepEqual(overlap.map(e=>e.value),[9,9]);
  steps(m,90);
  assert.equal(m.zones.filter(z=>z.kind==='pool').length,0);
  for (const pool of pools) {
    const ticks=m.events.filter(e=>e.kind==='pool_tick' && e.zoneId===pool.id);
    assert.deepEqual(ticks.map(e=>Math.round(e.time*FPS)),Array.from({length:6},(_,i)=>pool.born+30*(i+1)));
    assert.deepEqual(ticks.map(e=>e.value),[1,2,3,4,5,6]);
  }
  assert.equal(s.hp,s.maxHp-2*(16+6*9));
});

test('different casters create separate simultaneous poison pools and full independent damage',()=>{
  const {m,s,a}=stage('cowboy');
  Object.assign(a,{x:combatX,y:m.world.heightAt(combatX,0),z:0,yaw:0});
  const command={primary:true,aimX:s.x,aimY:0,aimZ:s.z};
  steps(m,1,{n:command,a:command});
  steps(m,84);
  const pools=m.zones.filter(z=>z.kind==='pool');
  assert.equal(pools.length,2);
  assert.deepEqual(new Set(pools.map(z=>z.source)),new Set(['n','a']));
  steps(m,180);
  assert.equal(m.zones.filter(z=>z.kind==='pool').length,0);
  for (const pool of pools) {
    const ticks=m.events.filter(e=>e.kind==='pool_tick' && e.zoneId===pool.id);
    assert.deepEqual(ticks.map(e=>Math.round(e.time*FPS)),[115,145,175,205,235,265]);
  }
  assert.equal(s.hp,s.maxHp-2*(16+6*9));
});

test('precise hits and animated moving targets are deterministic across fixed-step batching',()=>{
  const a=stage('genos'),b=stage('genos');
  const input={n:{primary:true,aimX:combatX,aimY:1.64,aimZ:6},s:{mx:0.2,jump:true}};
  steps(a.m,120,input);
  for (let i=0;i<20;i++) stepMatch(b.m,input,0.1);
  assert.deepEqual(snapshotFor(a.m,null),snapshotFor(b.m,null));
});

test('authoritative gait distance follows acceleration, mobile casting, braking, collision and gait resets',()=>{
  const {m,n}=stage('genos');
  let distance=0;
  for (let i=0;i<12;i++) {
    const x=n.x,z=n.z;
    steps(m,1,{n:{mz:1}});
    distance+=Math.hypot(n.x-x,n.z-z);
    assert.ok(Math.abs(n.locomotionDistance-distance)<1e-10);
  }
  const start=n.locomotionStart;
  for (let i=0;i<20;i++) {
    const x=n.x,z=n.z;
    steps(m,1,{n:{mz:1,primary:i===0,aimX:8,aimY:5,aimZ:8}});
    distance+=Math.hypot(n.x-x,n.z-z);
    assert.equal(n.locomotionStart,start);
    assert.ok(Math.abs(n.locomotionDistance-distance)<1e-10);
  }
  assert.equal(n.clip,'PalmFire');
  assert.equal(snapshotFor(m,n.id).players.find(p=>p.id===n.id).locomotionDistance,n.locomotionDistance);
  while (n.locomotion!=='Idle') {
    const x=n.x,z=n.z;
    steps(m,1);
    distance+=Math.hypot(n.x-x,n.z-z);
    assert.ok(n.locomotion==='Idle' || Math.abs(n.locomotionDistance-distance)<1e-10);
  }
  assert.equal(n.locomotionDistance,0);
  steps(m,15);
  const beforeX=n.x,beforeZ=n.z;
  steps(m,1,{n:{mx:1}});
  assert.equal(n.locomotion,'StrafeR');
  assert.ok(Math.abs(n.locomotionDistance-Math.hypot(n.x-beforeX,n.z-beforeZ))<1e-10);
  const wall=layout.colliders.find(c=>c.id==='WestNorthSpawnScreenCollision');
  Object.assign(n,{x:wall.center[0],z:wall.center[2]-wall.size[2]/2-RULES.radius-0.01,yaw:0,vx:0,vz:0});
  steps(m,35,{n:{mz:1}});
  assert.equal(n.locomotion,'Idle');
  assert.equal(n.locomotionDistance,0);
});

test('gait anchors recover after re-entry without exposing a hidden opponent trajectory',()=>{
  const {m,n,s,a}=stage();
  Object.assign(n,{x:29,z:28});Object.assign(a,{x:29,z:29});
  steps(m,6,{s:{mz:1}});
  assert.ok(s.gaitStep && !snapshotFor(m,n.id).players.some(p=>p.id===s.id));
  Object.assign(n,{x:s.x,z:s.z-1});
  const visible=snapshotFor(m,n.id).players.find(p=>p.id===s.id);
  assert.deepEqual(visible.gaitStep,s.gaitStep);
  assert.equal(visible.gaitTrail,undefined);
  assert.deepEqual(hitVolumes(JSON.parse(JSON.stringify(visible)),m.time),hitVolumes(s,m.time));
  steps(m,75);
  assert.equal(s.gaitStep,null);
});

test('Run region phase uses accumulated distance through speed changes and mobile firing',()=>{
  for (const hero of Object.keys(HEROES)) {
    const p={hero,x:0,y:0,z:0,yaw:0,clip:'Run',clipStart:0,locomotion:'Run',locomotionStart:0,
      locomotionDistance:0.73,vx:0,vz:1};
    const first=hitVolumes(p,0.4);
    p.vz=3;
    assert.deepEqual(hitVolumes(p,2.7),first,hero);
    p.locomotionDistance=0.96;
    assert.notDeepEqual(hitVolumes(p,2.7),first,hero);
  }
  for (const [hero,kit] of Object.entries(HEROES)) {
    const p={hero,x:0,y:0,z:0,yaw:0,clip:kit.primary.clip,clipStart:0,locomotion:'Run',locomotionStart:0,
      locomotionDistance:0.73,vx:0,vz:3};
    const moving=hitVolumes(p,0.15);
    p.locomotion='Idle';
    const standing=hitVolumes(p,0.15);
    p.clip='Run';
    const gait=hitVolumes(p,0.15);
    const hip=standing.find(v=>v.name==='Hips'),runner=gait.find(v=>v.name==='Hips');
    const orientation=v=>{
      const [x,y]=v.axes.map(a=>new Vector3(...a).normalize());
      return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x,y,x.clone().cross(y))).normalize();
    };
    const turn=orientation(runner).multiply(orientation(hip).invert());
    for (const [i,volume] of moving.entries()) {
      const lower=volume.name==='Hips' || volume.region==='legs';
      if(lower){assert.deepEqual(volume,gait[i],`${hero} ${volume.name}`);continue;}
      const expected=new Vector3(...standing[i].center).sub(new Vector3(...hip.center)).applyQuaternion(turn)
        .add(new Vector3(...runner.center));
      assert.ok(expected.distanceTo(new Vector3(...volume.center))<1e-6,`${hero} ${volume.name} position`);
      volume.axes.forEach((axis,j)=>assert.ok(new Vector3(...standing[i].axes[j]).applyQuaternion(turn)
        .distanceTo(new Vector3(...axis))<1e-6,`${hero} ${volume.name} axis ${j}`));
    }
  }
});

function withoutTextures(raw) {
  const size=raw.readUInt32LE(12),doc=JSON.parse(raw.subarray(20,20+size));
  for (const mesh of doc.meshes) for (const primitive of mesh.primitives) delete primitive.material;
  delete doc.images;delete doc.textures;delete doc.materials;
  const json=Buffer.from(JSON.stringify(doc)),padded=Buffer.alloc(Math.ceil(json.length/4)*4,32);
  json.copy(padded);
  const binary=raw.subarray(20+size),result=Buffer.alloc(20+padded.length+binary.length);
  raw.copy(result,0,0,12);result.writeUInt32LE(result.length,8);
  result.writeUInt32LE(padded.length,12);result.writeUInt32LE(0x4e4f534a,16);
  padded.copy(result,20);binary.copy(result,20+padded.length);
  return result.buffer.slice(result.byteOffset,result.byteOffset+result.byteLength);
}

function skeletonBones(model) {
  const bones=new Map();
  // Socket nodes also carry extras.bone, identifying their parent attachment.
  model.traverse(n=>{if (n.isBone) bones.set(n.userData.bone ?? n.name,n);});
  return bones;
}

function volumePointErrors(local,posed,bone) {
  const localCenter=new Vector3(...local.center),worldCenter=new Vector3(...posed.center);
  const errors=[bone.localToWorld(localCenter.clone()).distanceTo(worldCenter)];
  for (let k=0;k<3;k++) {
    const point=localCenter.clone().addScaledVector(new Vector3(...local.axes[k]),local.radii[k]);
    const expected=bone.localToWorld(point);
    const actual=worldCenter.clone().addScaledVector(new Vector3(...posed.axes[k]),posed.radii[k]);
    errors.push(expected.distanceTo(actual));
  }
  return errors;
}

test('all 54 server pose samplers match real GLTFLoader AnimationMixer bone centers within 2mm at 120 Hz',async(t)=>{
  let maximum=0,comparisons=0;
  for (const [hero,asset] of Object.entries(data.heroes)) {
    const raw=await readFile(new URL(`../../${asset.source}`,import.meta.url));
    const gltf=await new GLTFLoader().parseAsync(withoutTextures(raw),'');
    const bones=skeletonBones(gltf.scene);
    const mixer=new AnimationMixer(gltf.scene);
    for (const clip of gltf.animations) {
      const metadata=asset.clips[clip.name];
      const p={hero,x:0,y:0,z:0,yaw:0,clip:clip.name,clipStart:0,locomotion:'Idle',
        vx:0,vz:metadata.locomotion?.speedMetersPerSecond??0};
      const action=mixer.clipAction(clip);
      mixer.stopAllAction();
      action.setLoop(LoopOnce,0);action.clampWhenFinished=true;action.reset().play();
      const times=Array.from({length:Math.ceil(clip.duration*120-1e-4)},(_,tick)=>tick/120);
      if (!metadata.loop) times.push(clip.duration);
      for (const time of times) {
        p.locomotionDistance=time*(metadata.locomotion?.speedMetersPerSecond??0);
        action.time=time;mixer.update(0);gltf.scene.updateMatrixWorld(true);
        const posed=hitVolumes(p,time);
        for (const volume of asset.volumes) {
          const expected=bones.get(volume.name).localToWorld(new Vector3(...volume.center));
          const actual=new Vector3(...posed.find(v=>v.name===volume.name).center);
          const error=actual.distanceTo(expected);
          maximum=Math.max(maximum,error);comparisons++;
          assert.ok(error<0.002,`${hero} ${clip.name} ${volume.name} ${time}s error ${error}m`);
        }
      }
    }
    mixer.stopAllAction();mixer.uncacheRoot(gltf.scene);
    gltf.scene.traverse(n=>{if(n.isMesh){n.geometry.dispose();if(n.material) n.material.dispose();}});
  }
  t.diagnostic(`${comparisons} bone-center comparisons, maximum error ${(maximum*1000).toFixed(3)}mm`);
});

test('mobile skill hit volumes follow real gameplay playback in all five directions including Guard',async(t)=>{
  const parentURL=new URL('../../characters/package.json',import.meta.url).href;
  const hook=registerHooks({resolve(specifier,context,next){
    return next(specifier,specifier==='three' || specifier.startsWith('three/') ? {...context,parentURL} : context);
  }});
  let createActors;
  try { ({createActors}=await import('../visuals/actors.mjs')); } finally { hook.deregister(); }
  const {characters}=JSON.parse(await readFile(new URL('../../characters/public/models/manifest.json',import.meta.url),'utf8'));
  const skills=characters.flatMap(definition=>Object.entries(HEROES[definition.id])
    .filter(([,spec])=>spec?.mobile).map(([slot,spec])=>({definition,slot,spec})));
  assert.ok(skills.some(({definition,slot,spec})=>definition.id==='saitama' && slot==='e' && spec.clip==='Guard'));
  for (const {definition,slot,spec} of skills) {
    const hero=definition.id,asset=data.heroes[hero];
    const raw=await readFile(new URL(`../../${asset.source}`,import.meta.url));
    const gltf=await new GLTFLoader().parseAsync(withoutTextures(raw),'');
    const renderer=createActors(new Scene(),new Map([[hero,{asset:gltf,definition}]]),new PerspectiveCamera());
    let maximum=0,comparisons=0,transientMaximum=0,stepMaximum=0,historyOffset=0;
    try {
      for (const [gait,mx,mz] of [['Walk',0,.35],['Run',0,1],['Backpedal',0,-1],['StrafeL',-1,0],['StrafeR',1,0]]) {
        const m=createMatch({layout,players:[{id:'p',hero,team:'north'}]});
        const p=m.players[0], startFrame=gait==='Walk'?160:60;
        Object.assign(p,{x:-20,z:-6,y:m.world.heightAt(-20,-6),yaw:0});
        const previous=new Map();
        let bones,markerFrames=[];
        for (let frame=0;frame<startFrame+spec.endFrame;frame++) {
          if (frame) stepMatch(m,{p:{mx,mz,yaw:0,[slot]:frame===startFrame+1}},1/FPS);
          const snapshot=snapshotFor(m,p.id),state=snapshot.players[0];
          renderer.update([state],previous,1,snapshot.time,p.id,1/FPS);
          previous.set(p.id,state);
          const actor=renderer.actors.get(p.id);
          bones??=skeletonBones(actor.model);
          if (state.clip!==spec.clip) continue;
          assert.equal(state.locomotion,gait,`${hero} ${gait} frame ${frame}`);
          const elapsed=frame-startFrame;
          if (spec.clip==='Guard') assert.equal(state.guard,elapsed>=spec.activeFrame && elapsed<spec.recoveryFrame);
          const volumes=hitVolumes(state,snapshot.time);
          if (elapsed===1 || spec.markers.some(marker=>marker.frame===elapsed)) {
            assert.deepEqual(hitVolumes(p,m.time),volumes,`${hero} authority/snapshot frame ${elapsed}`);
          }
          if (spec.markers.some(marker=>marker.frame===elapsed)) markerFrames.push(elapsed);
          for (const [i,volume] of asset.volumes.entries()) {
            for (const error of volumePointErrors(volume,volumes[i],bones.get(volume.name))) {
              comparisons++;
              maximum=Math.max(maximum,error);
              if (elapsed<Math.min(12,spec.markers[0].frame)) transientMaximum=Math.max(transientMaximum,error);
              assert.ok(error<.002,`${hero} ${gait} ${volume.name} frame ${elapsed}: ${error}m`);
            }
          }
        }
        assert.deepEqual(markerFrames,spec.markers.map(marker=>marker.frame),`${hero} ${gait} markers`);
        renderer.clear();
      }
      // Reverse from a forward approach into a strafe, then release movement.
      // Check every axis endpoint through each step, including take-up and braking.
      const m=createMatch({layout,players:[{id:'p',hero,team:'north'}]});
      const p=m.players[0], startFrame=40, turnFrame=13;
      Object.assign(p,{x:-20,z:-6,y:m.world.heightAt(-20,-6),yaw:0});
      let bones,stepFrames=0,peakSample;
      const gaits=new Set(),previous=new Map();
      for (let frame=0;frame<startFrame+spec.endFrame;frame++) {
        const elapsed=frame-startFrame;
        const move=elapsed<turnFrame?{mz:1}:elapsed<turnFrame+(hero==='cowboy'?16:8)?{mx:1}:{};
        if (frame) stepMatch(m,{p:{...move,[slot]:elapsed===1,yaw:elapsed<turnFrame?0:-1.5}},1/FPS);
        const snapshot=snapshotFor(m,p.id),state=snapshot.players[0];
        renderer.update([state],previous,1,snapshot.time,p.id,1/FPS);
        previous.set(p.id,state);
        const actor=renderer.actors.get(p.id);
        bones??=skeletonBones(actor.model);
        if (state.clip!==spec.clip || elapsed<turnFrame) continue;
        gaits.add(state.locomotion);
        const volumes=hitVolumes(state,snapshot.time);
        if (actor.gaitContacts.stepping()) stepFrames++;
        for (const [i,v] of asset.volumes.entries()) {
          const errors=volumePointErrors(v,volumes[i],bones.get(v.name));
          assert.ok(Math.max(...errors)<.002,`${hero} steering ${v.name} frame ${elapsed}: ${Math.max(...errors)}m`);
          if (v.region==='legs' || v.name==='Hips') {
            if (Math.max(...errors)>stepMaximum) {
              stepMaximum=Math.max(...errors);
              const k=errors.indexOf(stepMaximum),point=new Vector3(...v.center);
              if (k) point.addScaledVector(new Vector3(...v.axes[k-1]),v.radii[k-1]);
              peakSample={state,time:snapshot.time,name:v.name,point,position:bones.get(v.name).localToWorld(point.clone())};
            }
          }
        }
      }
      assert.ok(stepFrames>0 && gaits.has('StrafeR') && gaits.has('Idle'),`${hero} step ${stepFrames}, gaits ${[...gaits]}`);
      // A spectator receiving this exact same snapshot has no prior foot-plant history.
      renderer.clear();
      renderer.update([peakSample.state],new Map(),1,peakSample.time,p.id);
      const newBones=skeletonBones(renderer.actors.get(p.id).model);
      historyOffset=newBones.get(peakSample.name).localToWorld(peakSample.point).distanceTo(peakSample.position);
      assert.ok(historyOffset<.002,`${hero} fresh actor diverged ${historyOffset}m`);
    } finally {
      renderer.dispose();
      gltf.scene.traverse(n=>{if(n.isMesh){n.geometry.dispose();n.material.dispose();}});
    }
    t.diagnostic(`${hero}/${spec.clip}: ${comparisons} gait/cast center and axis points, max ${(maximum*1000).toFixed(3)}mm, `+
      `entry ${(transientMaximum*1000).toFixed(3)}mm, directional-change lower-body visual offset ${(stepMaximum*1000).toFixed(1)}mm, `+
      `two real presentations of the same snapshot differ by ${(historyOffset*1000).toFixed(1)}mm`);
  }
});
