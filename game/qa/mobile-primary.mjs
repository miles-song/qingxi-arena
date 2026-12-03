import assert from 'node:assert/strict';
import {test} from 'node:test';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import {createMatch,snapshotFor,stepMatch} from '../sim.mjs';
import {FPS,HEROES,SIMULATION_HZ} from '../rules.mjs';
import {pulseOrigin} from '../targeting.mjs';

const step=(m,inputs={})=>stepMatch(m,inputs,1/FPS);

function duel(hero) {
  const m=createMatch({layout,players:[{id:'a',hero,team:'north'},{id:'b',hero:'saitama',team:'south'}]});
  const [a,b]=m.players;
  Object.assign(a,{x:0,y:m.world.heightAt(0,0),z:0,yaw:0,protectionUntil:0});
  Object.assign(b,{x:0,y:m.world.heightAt(0,19),z:19,protectionUntil:0});
  return {m,a,b};
}

test('primary rates use independent exact authority ticks and reject premature repeats',()=>{
  for(const [hero,expected] of Object.entries({saitama:[0,54,108],genos:[0,72],
      sijidou:[0,42,84,126],cowboy:[0,90]})){
    const {m,a}=duel(hero);
    for(let frame=0;frame<130;frame++) step(m,{[a.id]:{primary:true}});
    assert.deepEqual(m.events.filter(e=>e.kind==='cast').map(e=>Math.round(e.time*FPS)),expected,hero);
    assert.equal(Math.round(HEROES[hero].primary.cooldown*FPS),expected[1]??expected[0]);
  }
});

test('Genos held fire and rapid clicks obey the full volley cooldown at 120 Hz',()=>{
  const held=duel('genos'), clicked=duel('genos');
  for(let tick=0;tick<360;tick++){
    stepMatch(held.m,{a:{primary:true}},1/SIMULATION_HZ);
    stepMatch(clicked.m,{a:{primary:tick%2===0}},1/SIMULATION_HZ);
    const state=snapshotFor(held.m,'a').players.find(p=>p.id==='a');
    assert.ok(state.cooldowns.primary>=0);
  }
  const casts=m=>m.events.filter(e=>e.kind==='cast' && e.source==='a').map(e=>e.time*FPS);
  const pulses=m=>m.events.filter(e=>e.kind==='pulse_laser' && e.source==='a');
  assert.deepEqual(casts(held.m),[0,72,144]);
  assert.deepEqual(casts(clicked.m),casts(held.m));
  const shotFrames=m=>pulses(m).map(e=>Math.round(e.time*FPS));
  assert.deepEqual(shotFrames(held.m),
    [6,12,18,24,30,78,84,90,96,102,150,156,162,168,174]);
  assert.deepEqual(shotFrames(clicked.m),shotFrames(held.m));
  for(let i=5;i<pulses(held.m).length;i+=5){
    assert.equal(shotFrames(held.m)[i]-shotFrames(held.m)[i-1],48);
  }
});

test('Genos fires five socket-accurate laser pulses while running and turning',()=>{
  const {m,a}=duel('genos'), aim={aimX:6,aimY:1.2,aimZ:27};
  Object.assign(a,{x:6,y:m.world.heightAt(6,0)});
  const history=[];
  for(let frame=0;frame<32;frame++){
    const yaw=frame<8?0:Math.PI/3;
    step(m,{a:{primary:true,yaw,mz:frame<8?1:0.7,...(frame===0?aim:{})}});
    history.push(snapshotFor(m,'a').players.find(p=>p.id==='a'));
  }
  const shots=m.events.filter(e=>e.kind==='pulse_laser');
  assert.deepEqual(shots.map(e=>[e.frame,e.socket]),
    [[6,'palm.R'],[12,'palm.L'],[18,'palm.R'],[24,'palm.L'],[30,'palm.R']]);
  assert.ok(Math.abs(shots[0].yaw)<1e-9 &&
    shots.slice(1).every(e=>Math.abs(e.yaw-Math.PI/3)<1e-9));
  assert.equal(m.projectiles.filter(s=>s.source===a.id).length,0);
  assert.ok(shots.every(e=>e.range===HEROES.genos.primary.range && e.radius===HEROES.genos.primary.pulseRadius));
  assert.ok(Math.hypot(shots[0].startX-shots[1].startX,shots[0].startZ-shots[1].startZ)>0.35);
  for(const e of shots){
    const markerPose=history[e.frame-1];
    const marker=HEROES.genos.primary.markers.find(marker=>marker.frame===e.frame);
    const muzzle=pulseOrigin(markerPose,e.socket,marker.origin,e.time,e.frame);
    assert.ok(Math.hypot(e.startX-muzzle.x,e.startY-muzzle.y,e.startZ-muzzle.z)<1e-9);
    assert.ok(e.endZ!==e.startZ || e.endX!==e.startX);
    assert.equal(e.contact,'range');
    assert.ok(Math.abs(Math.hypot(e.endX-e.startX,e.endY-e.startY,e.endZ-e.startZ)-e.range)<1e-8);
  }
});

test('Genos palm laser obeys wall cover before direct-hit resolution',()=>{
  const {m,a,b}=duel('genos'),wall=layout.colliders.find(c=>c.id==='WestNorthSpawnScreenCollision');
  Object.assign(a,{x:wall.center[0],z:wall.center[2]+3,y:0,yaw:Math.PI});
  Object.assign(b,{x:a.x,z:a.z-6,y:0,protectionUntil:0});
  step(m,{a:{primary:true,yaw:Math.PI,aimX:b.x,aimY:1,aimZ:b.z}});
  for(let i=1;i<6;i++)step(m,{a:{primary:true}});
  const pulse=m.events.find(e=>e.kind==='pulse_laser'&&e.source===a.id);
  assert.equal(pulse.contact,'solid');
  assert.equal(b.hp,b.maxHp);
  assert.equal(m.projectiles.filter(s=>s.source===a.id).length,0);
});

test('mobile primaries retain forward locomotion phase between volleys and honor collision',()=>{
  for(const hero of Object.keys(HEROES)){
    const {m,a}=duel(hero),control=duel(hero);
    // The centre lane has cover 3.03m ahead. Use the clear parallel lane
    // for the moving part, then exercise a blocked input separately below.
    a.x=control.a.x=6;
    a.y=control.a.y=m.world.heightAt(6,a.z);
    const initial=a.z;
    for(let frame=0;frame<60;frame++) {
      step(m,{a:{primary:true,mz:1,yaw:0,aimX:0,aimY:1,aimZ:27}});
      step(control.m,{a:{mz:1,yaw:0}});
    }
    assert.ok(a.z>initial && Math.abs(a.z-control.a.z)<1e-9,`${hero} did not retain its normal locomotion`);
    assert.equal(a.locomotion,'Run');
    assert.equal(m.events.some(e=>e.kind==='launch'&&e.source===a.id&&e.projectileKind==='seed'),hero==='sijidou');
  }
  const {m,a}=duel('genos');
  a.x=layout.bounds.minX+0.35;
  for(let frame=0;frame<8;frame++)step(m,{a:{primary:true,mx:-1}});
  assert.equal(a.locomotion,'Idle');
});

for(const hero of ['saitama','cowboy']) {
  test(`${hero} can start, steer and brake throughout a primary attack`,()=>{
    const {m,a}=duel(hero), control=duel(hero);
    const framesPerTick=FPS/SIMULATION_HZ;
    const {clip,activeFrame,recoveryFrame,endFrame}=HEROES[hero].primary;
    const phases=new Set();
    // Start the attack at full speed, change direction in windup, then release movement in recovery.
    for(let f=-15; f<=endFrame; f+=framesPerTick) {
      const move = f<activeFrame/2 ? {mz:1} : f<recoveryFrame ? {mx:-1} : {};
      const input = {...move,yaw:0,aimX:0,aimY:0,aimZ:7};
      stepMatch(m,{a:{...input,primary:f===0}});
      stepMatch(control.m,{a:input});
      assert.deepEqual([a.x,a.z,a.vx,a.vz],[control.a.x,control.a.z,control.a.vx,control.a.vz],`${hero} frame ${f}`);
      const state=snapshotFor(m,'a').players.find(p=>p.id===a.id).castState;
      if(f>=0 && f+framesPerTick<endFrame) {
        assert.equal(a.clip,clip);
        assert.equal(state.phase,f+framesPerTick<activeFrame?'windup':f+framesPerTick<recoveryFrame?'active':'recovery');
        phases.add(state.phase);
      }
    }
    assert.deepEqual([...phases],['windup','active','recovery']);
    assert.equal(a.action,null);
  });
}

test('the two moving punches resolve from the current position and facing on their authored frames',()=>{
  const players = [
    {id:'a',hero:'saitama',team:'north'},
    {id:'front',hero:'saitama',team:'south'},
    {id:'rear',hero:'saitama',team:'south'},
  ];
  const m=createMatch({layout,players});
  for(const [p,z] of [[m.players[0],-6],[m.players[1],-3.15],[m.players[2],-7.25]]) {
    const x=-20;
    Object.assign(p,{x,y:m.world.heightAt(x,z),z,protectionUntil:0});
  }
  const samples=new Map(), hits=HEROES.saitama.primary.markers.map(marker=>marker.frame);
  for(let f=1; f<=hits[1]; f++) {
    step(m,{a:{primary:f===1,mz:1,yaw:f<=hits[0]?0:Math.PI}});
    const {x,z,yaw}=m.players[0];
    samples.set(f,{x,z,yaw});
  }
  assert.deepEqual(m.events.filter(e=>e.kind==='hit').map(e=>e.target),['front','rear']);
  assert.deepEqual(m.events.filter(e=>e.kind==='marker').map(e=>[e.frame,e.x,e.z,e.yaw]),
    hits.map(frame=>{const {x,z,yaw}=samples.get(frame);return [frame,x,z,yaw];}));
});

test('a moving BottleLob keeps the picked ground point through hand release',()=>{
  const {m,a}=duel('cowboy');
  Object.assign(a,{x:-20,y:m.world.heightAt(-20,-6),z:-6});
  const spec=HEROES.cowboy.primary;
  const chosen={aimX:-20,aimY:m.world.heightAt(-20,-1),aimZ:-1};
  const postCast={yaw:-Math.PI/2,aimX:-24,aimY:1,aimZ:-6};
  step(m,{a:{mx:1,primary:true,yaw:0,...chosen}});
  const castState=snapshotFor(m,'a').players.find(p=>p.id===a.id).castState;
  assert.deepEqual([castState.aimX,castState.aimY,castState.aimZ],[chosen.aimX,chosen.aimY,chosen.aimZ]);
  for(let f=1;f<spec.activeFrame;f++) step(m,{a:{mx:1,...postCast}});
  const launch=m.events.find(e=>e.kind==='launch' && e.projectileKind==='bottle');
  assert.equal(launch.time,spec.activeFrame/FPS);
  assert.deepEqual([launch.aimX,launch.aimZ],[chosen.aimX,chosen.aimZ]);
  assert.ok(a.x>-19,`throwing player only reached ${a.x}`);
  assert.ok(Math.abs(launch.yaw-Math.atan2(chosen.aimX-a.x,chosen.aimZ-a.z))<1e-9);
  step(m,{a:{mx:1,...postCast}});
  assert.equal(a.yaw,postCast.yaw);
  for(let f=spec.activeFrame+1;f<spec.activeFrame+spec.flightFrames;f++) step(m,{a:{...postCast}});
  const pool=m.zones.find(z=>z.kind==='pool');
  assert.equal(pool.born,spec.activeFrame+spec.flightFrames);
  assert.ok(Math.hypot(pool.x-chosen.aimX,pool.z-chosen.aimZ)<1e-4);
});
