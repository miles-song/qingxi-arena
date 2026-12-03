import assert from 'node:assert/strict';
import {test} from 'node:test';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import {createMatch, stepMatch, snapshotFor} from '../sim.mjs';
import {createWorld} from '../world.mjs';
import {FPS, HEROES, RULES, SIMULATION_HZ} from '../rules.mjs';
import {JUMP_FRAMES, hasJumpState, jumpSampleTime} from '../jump-phase.mjs';
import {actorRegionHit, hitVolumes} from '../hit-regions.mjs';

const tickSeconds = 1 / SIMULATION_HZ;
const close = (a, b, message, tolerance = 1e-8) => assert.ok(Math.abs(a-b) <= tolerance, `${message}: ${a} / ${b}`);
const events = (m, kind) => m.events.filter(e => e.kind === kind);

function flatLayout() {
  const copy = structuredClone(layout);
  copy.surfaces = [copy.surfaces[0]];
  copy.colliders = [];
  copy.concealment = [];
  copy.resources = [];
  copy.replaceables = [];
  return copy;
}

function stage(hero = 'genos', map = flatLayout(), enemy = 'saitama') {
  const m = createMatch({layout:map, seed:29, players:[
    {id:'n', name:'北方选手', hero, team:'north'},
    {id:'s', name:'南方选手', hero:enemy, team:'south'},
  ]});
  const [n, s] = m.players;
  for (const [p, x, z] of [[n, 0, 0], [s, 10, 10]]) {
    Object.assign(p, {x, y:m.world.heightAt(x,z), z, protectionUntil:0});
  }
  return {m, n, s};
}

function ticks(m, count, input = {}) {
  for (let i=0; i<count; i++) stepMatch(m, input, tickSeconds);
}

function until(m, condition, input = {}, limit = 600) {
  for (let i=0; i<limit && !condition(); i++) stepMatch(m, input, tickSeconds);
  assert.ok(condition(), `condition reached within ${limit} authority ticks`);
}

function addBox(map, id, center, size, role = 'cover') {
  map.colliders.push({id, shape:'box', center, size, role});
}

function drop(p, y) {
  Object.assign(p, {y, vy:0, airborne:true, fall:true, airStart:0, jumpApexY:y, groundY:0, clip:'Jump'});
}

for (const hero of Object.keys(HEROES)) {
  test(`${hero} uses physical takeoff, apex, floor contact and seven authored recovery frames`, () => {
    const {m, n} = stage(hero);
    ticks(m, 23, {n:{jump:true}});
    assert.equal(n.y, 0);
    assert.equal(n.airborne, false);
    assert.equal(n.action.key, 'jump');
    ticks(m, 1);
    assert.equal(n.airborne, true);
    close(n.airStart, JUMP_FRAMES.takeoff/FPS, 'takeoff time');
    close(n.vy, RULES.jumpVelocity, 'launch speed');
    close(jumpSampleTime(n,m.time), JUMP_FRAMES.takeoff/FPS, 'takeoff pose');
    until(m, () => n.fall, {}, 60);
    assert.ok(n.jumpApexY > 1.69 && n.jumpApexY < 1.71);
    assert.equal(events(m,'marker').find(e => e.name === 'apex').frame, JUMP_FRAMES.apex);
    until(m, () => n.landStart !== null);
    assert.equal(n.airborne, false);
    assert.equal(n.fall, false);
    assert.equal(n.y, 0);
    assert.equal(n.vy, 0);
    assert.equal(n.action, null);
    close(n.landImpactSpeed, RULES.jumpVelocity, 'normal impact speed');
    close(n.landUntil-n.landStart, 7/FPS, 'normal recovery');
    const land = events(m,'land')[0];
    close(land.time, n.landStart, 'contact event time');
    close(land.recovery, 7/FPS, 'contact recovery');
    close(jumpSampleTime(n,m.time), JUMP_FRAMES.land/FPS, 'contact pose');
    until(m, () => m.time >= n.landUntil);
    close(jumpSampleTime(n,m.time), JUMP_FRAMES.recover/FPS, 'recovered pose');
    const publicN = snapshotFor(m,'n').players.find(p => p.id === 'n');
    for (const field of ['y','vy','groundY','jumpApexY','jumpStart','airStart','landStart','landUntil','landImpactSpeed']) {
      assert.ok(Number.isFinite(publicN[field]), field);
    }
  });
}

test('both real terraces allow walking off and jumping off with mirrored physical falls', () => {
  for (const jumping of [false, true]) {
    const measurements = [];
    for (const side of [-1, 1]) {
      const {m, n} = stage('genos', layout);
      Object.assign(n, {x:23.9*side, y:2.4, z:0});
      let departed = false;
      let highest = n.y;
      until(m, () => n.landStart !== null, {n:{mx:side, jump:jumping}}, 360);
      for (const event of m.events) {
        if (event.kind === (jumping ? 'takeoff' : 'fall') && event.source === n.id) departed = true;
      }
      highest = Math.max(highest,n.jumpApexY);
      assert.equal(departed, true);
      assert.ok(Math.abs(n.x) > 24.85);
      close(n.y, m.world.heightAt(n.x,n.z), 'outside ground height');
      assert.ok(n.landUntil-n.landStart > RULES.landingRecovery);
      assert.ok(n.landUntil-n.landStart <= RULES.landingRecoveryMax);
      assert.ok(highest >= 2.4 + (jumping ? 1.69 : 0));
      measurements.push({x:Math.abs(n.x), time:m.time, y:n.y, impact:n.landImpactSpeed, recovery:n.landUntil-n.landStart});
    }
    assert.deepEqual(measurements[0],measurements[1]);
  }
});

test('ramps remain grounded uphill and downhill on both sides of the actual arena', () => {
  const world = createWorld(layout);
  for (const side of [-1, 1]) {
    const x = 19*side;
    for (const direction of [-1, 1]) {
      let p = {x, y:world.supportAt(x,direction > 0 ? -16 : -5), z:direction > 0 ? -16 : -5, grounded:true};
      for (let i=0; i<220; i++) {
        p = world.moveBody(p.x,p.y,p.z,0,0.05*direction,RULES.radius,HEROES.genos.height,p.grounded);
        assert.equal(p.grounded,true);
        assert.ok(p.y >= world.heightAt(p.x,p.z)-1e-8);
        assert.ok(p.y-world.heightAt(p.x,p.z) < 0.10);
      }
    }
  }
});

test('every hero can cross actual market freight in either direction', () => {
  const freight = layout.colliders.find(c => c.id === 'NorthMarketFreightCollision');
  const top = freight.center[1] + freight.size[1] / 2;
  for (const hero of Object.keys(HEROES)) for (const direction of [-1, 1]) {
    const {m,n} = stage(hero,layout);
    const farEdge = freight.center[2] + direction * (freight.size[2] / 2 + n.radius);
    Object.assign(n,{x:freight.center[0],y:0,z:freight.center[2]-direction*1.55});
    ticks(m,1,{n:{mz:direction,jump:true}});
    const forward = {n:{mz:direction}};
    let crossedCenter = false;
    for (let i=0; i<240; i++) {
      ticks(m,1,forward);
      if (!crossedCenter && direction*(n.z-freight.center[2])>=0) {
        assert.ok(n.y >= top-1e-8,`${hero} clears the top on crossing`);
        crossedCenter = true;
      }
      if (crossedCenter && direction*(n.z-farEdge)>0 && !n.airborne) break;
    }
    assert.ok(crossedCenter && direction*(n.z-farEdge)>0,`${hero} clears far edge`);
    close(n.y,m.world.supportAt(n.x,n.z,n.radius),`${hero} lands back on street`);
  }
});

test('short steps stay supported while high faces and airborne terrace entry stay blocked', () => {
  const map = flatLayout();
  map.surfaces.push({id:'short-step', shape:'rectangle', center:[1,0.2,0], size:[2,3],
    walkable:true, walkableTopY:0.2, kind:'raised-side-lane'});
  const world = createWorld(map);
  let p = {x:-1,y:0,z:0,grounded:true};
  for (let i=0;i<80;i++) {
    p = world.moveBody(p.x,p.y,p.z,0.05,0,RULES.radius,HEROES.genos.height,p.grounded);
    assert.equal(p.grounded,true);
    assert.ok(p.y === 0 || p.y === 0.2);
  }
  close(p.x,3,'crossed short step');
  assert.equal(p.y,0);
  const actual = createWorld(layout);
  for (const side of [-1,1]) {
    const stopped = actual.moveBody(26*side,0.003,0,-3*side,0,RULES.radius,HEROES.genos.height,true);
    assert.ok(Math.abs(stopped.x) >= 24.85);
    const airborne = actual.moveBody(26*side,0.55,0,-3*side,0,RULES.radius,HEROES.genos.height,false);
    assert.ok(Math.abs(airborne.x) >= 24.85);
    assert.equal(airborne.y,0.55);
  }
  const {m,n} = stage('genos',layout);
  Object.assign(n,{x:26,y:0,z:0});
  ticks(m,1,{n:{mx:-1,jump:true}});
  until(m,()=>n.landStart!==null,{n:{mx:-1}});
  assert.ok(n.x>=24.85,'2.4 m terrace side requires a ramp');
});

test('air control preserves yaw, wall collision and diagonal sliding from either side', () => {
  for (const side of [-1,1]) for (const diagonal of [false,true]) {
    const map = flatLayout();
    addBox(map,'wall',[2*side,2.5,0],[0.5,5,18]);
    const {m,n} = stage('genos',map);
    until(m, () => n.landStart !== null, {n:{jump:true,mx:side,mz:diagonal?0.65:0,yaw:1.2}});
    close(n.yaw,1.2,'air yaw');
    assert.ok(Math.abs(n.x) <= 1.40+1e-8);
    assert.ok(Math.abs(n.x) > 1);
    if (diagonal) assert.ok(n.z>0.5);
    assert.equal(n.y,0);
  }
  const {m,n} = stage();
  ticks(m,24,{n:{jump:true}});
  const x=n.x;
  ticks(m,12,{n:{mx:1,yaw:-0.7}});
  assert.ok(n.x>x && n.vx>0);
  assert.ok(n.vx < HEROES.genos.speed);
  close(n.yaw,-0.7,'updated yaw');
});

test('head sweeps stop at the actual tea canopy and then descend', () => {
  const {m,n} = stage('genos',layout);
  const canopy = layout.colliders.find(c => c.id === 'WestNorthTeaStallCanopy');
  Object.assign(n,{x:canopy.center[0],z:canopy.center[2],y:m.world.heightAt(canopy.center[0],canopy.center[2])});
  const maxFeet = canopy.center[1]-canopy.size[1]/2-HEROES.genos.height;
  let maxY=n.y;
  for (let i=0;i<110;i++) {
    ticks(m,1,{n:{jump:i===0}});
    maxY=Math.max(maxY,n.y);
    assert.ok(n.y+HEROES.genos.height <= canopy.center[1]-canopy.size[1]/2+1e-8);
  }
  close(maxY,maxFeet,'canopy contact');
  assert.equal(n.airborne,false);
  assert.equal(events(m,'land').length,1);
});

test('box tops catch descending feet, allow departures and release when disabled', () => {
  const map=flatLayout();
  addBox(map,'box',[0,0.6,0],[2,1.2,2],'breakable');
  const {m,n}=stage('genos',map);
  drop(n,2.3);
  until(m,()=>n.landStart!==null);
  close(n.y,1.2,'box top');
  const firstLand=n.landStart;
  until(m,()=>n.airborne,{n:{mx:1}});
  assert.ok(n.x>1.35);
  assert.ok(n.y>0.8);
  until(m,()=>n.landStart!==null&&n.landStart>firstLand,{n:{mx:1}});
  assert.equal(n.y,0);
  Object.assign(n,{x:0,z:0,y:1.2,airborne:false,landStart:null,landUntil:0,vx:0,vz:0});
  m.world.setColliderEnabled('box',false);
  ticks(m,1);
  assert.equal(n.airborne,true);
  close(n.y,1.2,'departure keeps world height');
  until(m,()=>n.landStart!==null);
  assert.equal(n.y,0);
});

test('deep falls never tunnel through the floor and recovery stays within the absolute cap', () => {
  for (const y of [0.3,1.2,2.4,20,150]) {
    const {m,n}=stage();
    drop(n,y);
    for (let i=0;i<600&&n.landStart===null;i++) {
      ticks(m,1);
      assert.ok(Number.isFinite(n.y)&&Number.isFinite(n.vy));
      assert.ok(n.y>=0);
    }
    assert.ok(n.landStart!==null);
    assert.equal(n.y,0);
    close(n.landImpactSpeed,Math.sqrt(2*RULES.gravity*y),'fall energy');
    assert.ok(n.landUntil-n.landStart<=RULES.landingRecoveryMax+1e-8);
    if (y>=20) close(n.landUntil-n.landStart,26/SIMULATION_HZ,'capped recovery');
  }
});

test('a defeated fighter falls from a removed support while retaining the Down pose', () => {
  const map=flatLayout();
  addBox(map,'box',[0,0.6,0],[2,1.2,2],'breakable');
  const {m,n}=stage('genos',map);
  Object.assign(n,{y:1.2,alive:false,hp:0,clip:'Down',respawnAt:300*FPS});
  m.world.setColliderEnabled('box',false);
  ticks(m,1);
  assert.equal(n.airborne,true);
  assert.equal(n.clip,'Down');
  close(n.y,1.2,'initial support departure');
  until(m,()=>n.landStart!==null);
  assert.equal(n.y,0);
  assert.equal(n.clip,'Down');
});

test('landing locks jump and skills while preserving reduced movement and camera yaw', () => {
  const {m,n}=stage();
  until(m,()=>n.landStart!==null,{n:{jump:true}});
  const contactTime=m.time;
  const input={n:{jump:true,primary:true,mx:1,yaw:0.6}};
  while (m.time+tickSeconds < n.landUntil-1e-8) ticks(m,1,input);
  assert.equal(events(m,'cast').filter(e=>e.clip!=='Jump').length,0);
  close(n.yaw,0.6,'landing yaw');
  assert.ok(n.x>0);
  assert.ok(n.vx<=HEROES.genos.speed*RULES.landingSpeedMultiplier+1e-8);
  assert.equal(n.landStart,contactTime);
  until(m,()=>m.time>=n.landUntil,input);
  ticks(m,1,input);
  assert.equal(n.action.clip,'PalmFire');
});

test('a non-Jump skill survives a ledge departure while gravity remains independent', () => {
  const {m,n}=stage('cowboy',layout);
  Object.assign(n,{x:24.3,y:2.4,z:0,yaw:Math.PI/2});
  ticks(m,1,{n:{shift:true}});
  until(m,()=>n.airborne);
  assert.equal(n.action.clip,'DrunkenStep');
  const initialY=n.y;
  ticks(m,8);
  assert.ok(n.y<initialY);
});

test('lethal direct hits identify the actual attacker and skill on both team feeds', () => {
  const {m,n,s}=stage('genos');
  Object.assign(s,{x:0,z:5,hp:1,yaw:Math.PI});
  ticks(m,1,{n:{primary:true,aimX:s.x,aimY:n.y+1,aimZ:s.z}});
  until(m,()=>!s.alive);
  const kill=events(m,'kill')[0];
  assert.deepEqual({...kill, id:0, time:0, x:0, y:0, z:0, value:0, region:null, headshot:null},
    {id:0,time:0,kind:'kill',source:'n',target:'s',x:0,y:0,z:0,sourceName:n.name,sourceHero:'genos',
      sourceTeam:'north',targetName:s.name,targetHero:'saitama',targetTeam:'south',clip:'PalmFire',
      value:0,knockdown:true,direct:true,region:null,headshot:null});
  assert.deepEqual(s.defeatedBy,{id:n.id,name:n.name,hero:n.hero,team:n.team,clip:'PalmFire',at:m.time});
  assert.equal(s.clip,'Down');
  assert.equal(events(m,'kill').length,1);
  Object.assign(n,{x:29,z:-29});
  for (const viewer of ['n','s']) {
    assert.equal(snapshotFor(m,viewer).events.find(e=>e.kind==='kill').sourceName,n.name);
  }
});

test('periodic poison retains BottleLob attribution after its source action ended', () => {
  const {m,n,s}=stage('cowboy');
  Object.assign(s,{x:0,z:6,hp:20});
  ticks(m,1,{n:{primary:true,aimX:0,aimY:0,aimZ:6}});
  until(m,()=>!s.alive,{},600);
  assert.equal(n.action,null);
  const kill=events(m,'kill')[0];
  assert.equal(kill.clip,'BottleLob');
  assert.equal(kill.direct,false);
  assert.equal(kill.knockdown,true);
  assert.equal(s.defeatedBy.clip,'BottleLob');
  assert.equal(events(m,'pool_tick').length,1);
});

test('ordinary stun keeps the fighter alive and emits no defeat record', () => {
  const {m,n,s}=stage('saitama');
  Object.assign(s,{x:0,z:2,yaw:Math.PI});
  ticks(m,1,{n:{q:true}});
  until(m,()=>s.stunUntil>m.time);
  assert.equal(s.alive,true);
  assert.equal(s.clip,'Hit');
  assert.equal(s.defeatedBy,null);
  assert.equal(events(m,'kill').length,0);
});

test('death during flight preserves authority height until landing and respawn clears state', () => {
  const {m,n,s}=stage('genos');
  Object.assign(s,{x:0,z:5,hp:1});
  drop(s,0.5);
  ticks(m,1,{n:{primary:true,aimX:0,aimY:1.6,aimZ:5}});
  until(m,()=>!s.alive);
  assert.ok(s.y>0);
  assert.equal(s.airborne,true);
  assert.equal(s.clip,'Down');
  until(m,()=>s.landStart!==null);
  assert.equal(s.y,0);
  assert.equal(s.clip,'Down');
  until(m,()=>s.alive,{},700);
  assert.equal(s.defeatedBy,null);
  assert.equal(s.airborne,false);
  assert.equal(s.fall,false);
  assert.equal(s.vy,0);
  assert.equal(s.jumpStart,null);
  assert.equal(s.airStart,null);
  assert.equal(s.landStart,null);
  assert.equal(s.landUntil,0);
  assert.equal(s.y,s.spawn.position[1]);
});

test('fixed-step batching preserves jump movement, contacts, snapshots and event order', () => {
  const a=stage(), b=stage();
  const input={n:{jump:true,mx:0.4,mz:1,yaw:0.3}};
  for (let i=0;i<120;i++) {
    stepMatch(a.m,input,1/FPS);
    ticks(b.m,2,input);
    assert.deepEqual(snapshotFor(a.m,null),snapshotFor(b.m,null));
  }
});

test('shared jump sampling keeps legacy fixtures, physical flight and landing endpoints finite', () => {
  assert.equal(hasJumpState({clipStart:2}),false);
  close(jumpSampleTime({clipStart:2},2.4),0.4,'legacy phase');
  close(jumpSampleTime({jumpStart:0},0.1),0.1,'anticipation');
  const p={jumpStart:0,airStart:0.2,airborne:true,fall:false};
  close(jumpSampleTime(p,0.2),JUMP_FRAMES.takeoff/FPS,'physical takeoff');
  close(jumpSampleTime(p,0.2+RULES.jumpVelocity/RULES.gravity),JUMP_FRAMES.apex/FPS,'physical apex');
  Object.assign(p,{fall:true,jumpApexY:3,groundY:0,y:3});
  close(jumpSampleTime(p,0.5),JUMP_FRAMES.apex/FPS,'descending start');
  p.y=0;
  close(jumpSampleTime(p,1),JUMP_FRAMES.land/FPS,'descending endpoint');
  Object.assign(p,{airborne:false,landStart:1,landUntil:1.2});
  close(jumpSampleTime(p,1),JUMP_FRAMES.land/FPS,'actual contact');
  close(jumpSampleTime(p,1.2),JUMP_FRAMES.recover/FPS,'actual recovery');
  for (const partial of [{landStart:1},{airStart:1},{airStart:1,airborne:true,fall:true},{jumpStart:0,landStart:1}]) {
    for (const time of [0,0.5,1,2]) assert.ok(Number.isFinite(jumpSampleTime(partial,time)));
  }
});

test('authoritative jump regions use actual feet height and vertical relative sweeps', () => {
  const p={hero:'saitama',x:0,y:0.5,z:0,yaw:0,clip:'Jump',clipStart:0,jumpStart:0,airStart:0.2,
    airborne:true,fall:false,vy:5,jumpApexY:0.5,groundY:0};
  const head=hitVolumes(p,0.2).find(v=>v.name==='Head');
  const standing=hitVolumes({...p,clip:'Idle'},0.2).find(v=>v.name==='Head');
  assert.ok(Math.abs(head.center[1]-standing.center[1])<0.2);
  const target={hero:'saitama',x:0,y:0.35,z:0,yaw:0,clip:'Idle',clipStart:0,airborne:true,vy:-6,vx:0,vz:0};
  const volume=hitVolumes(target,0).find(v=>v.name==='Head');
  const from={x:volume.center[0],y:volume.center[1]+0.25,z:-0.1};
  const to={...from,z:0.1};
  assert.equal(actorRegionHit(from,to,target,0,0),null);
  const hit=actorRegionHit(from,to,target,0,0,0.04);
  assert.equal(hit?.region,'head');
});
