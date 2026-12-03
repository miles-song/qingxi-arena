import assert from 'node:assert/strict';
import {test} from 'node:test';
import layout from '../../arena/dist/layout.json' with {type: 'json'};
import clips from '../../characters/public/models/manifest.json' with {type: 'json'};
import {createMatch, stepMatch, snapshotFor} from '../sim.mjs';
import {FPS, SIMULATION_HZ, HEROES, RULES, clipTiming} from '../rules.mjs';
import {createBotController} from '../bots.mjs';

const combatX=6;

function duel(hero, enemy = 'saitama', ally = 'genos') {
  const m = createMatch({layout, seed: 12, players: [
    {id: 'n', name: 'North', team: 'north', hero},
    {id: 's', name: 'South', team: 'south', hero: enemy},
    {id: 'a', name: 'Ally', team: 'north', hero: ally},
  ]});
  const [n, s, a] = m.players;
  Object.assign(n, {x: combatX, y: m.world.heightAt(combatX,0), z: 0, protectionUntil: 0, yaw: 0});
  Object.assign(s, {x: combatX, y: m.world.heightAt(combatX,2), z: 2, protectionUntil: 0, yaw: Math.PI});
  Object.assign(a, {x: combatX-4, y: m.world.heightAt(combatX-4,-3), z: -3, protectionUntil: 0});
  return {m, n, s, a};
}
function steps(m, count, input = {}) { for (let i = 0; i < count; i++) stepMatch(m, input, 1 / FPS); }
function start(m, key, extra = {}) { steps(m, 1, {n: {[key]: true, ...extra}}); }
function until(m, frame) { steps(m, frame - m.frame); }
const observed = (m, kind) => m.events.filter(e => e.kind === kind);

test('current authored attack frames drive authoritative active, recovery and action locks', () => {
  for (const [hero,slot,markers,end,active,recovery] of [
    ['saitama','primary',[[14,'hit'],[28,'hit']],44,14,29],
    ['saitama','shift',[[30,'travel_start'],[84,'travel_end'],[114,'recover']],114,30,84],
    ['genos','primary',[[6,'fire'],[12,'fire'],[18,'fire'],[24,'fire'],[30,'fire']],42,6,32],
    ['cowboy','primary',[[10,'draw_bottle'],[43,'release_bottle']],78,43,49],
    ['sijidou','primary',[[17,'seed_fire']],34,17,23],
  ]) {
    const spec=HEROES[hero][slot], timing=clipTiming(hero,spec.clip);
    assert.deepEqual(spec.markers.map(m=>[m.frame,m.name]),markers,spec.clip);
    assert.equal(spec.endFrame,end,spec.clip);
    assert.equal(timing.authoredEnd,end,spec.clip);
    assert.equal(spec.activeFrame,active,spec.clip);
    assert.equal(spec.recoveryFrame,recovery,spec.clip);
    const {m,n,s}=duel(hero);
    s.x=20;
    start(m,slot==='primary'?'primary':'shift');
    until(m,end-1);
    assert.equal(n.action.clip,spec.clip);
    assert.equal(snapshotFor(m,n.id).players.find(p=>p.id===n.id).castState.phase,'recovery');
    steps(m,1);
    assert.equal(n.action,null,spec.clip);
    assert.equal(snapshotFor(m,n.id).players.find(p=>p.id===n.id).castState.phase,'ready');
  }
});

test('both teams face into the arena on spawn and respawn', () => {
  const players = ['north', 'south'].map(team => ({id:team, name:team, hero:'saitama', team}));
  const m = createMatch({layout, players});
  function checkFacing(p) {
    const [x,,z] = p.spawn.forward;
    assert.ok(Math.abs(Math.sin(p.yaw) - x) < 1e-8);
    assert.ok(Math.abs(Math.cos(p.yaw) - z) < 1e-8);
  }
  m.players.forEach(checkFacing);
  for (const p of m.players) Object.assign(p, {yaw:1.3, alive:false, respawnAt:1});
  steps(m, 1);
  for (const p of m.players) {
    assert.equal(p.alive, true);
    checkFacing(p);
  }
});

test('all 18 battle clips emit their authored names and exact marker frames', () => {
  for (const hero of clips.characters) for (const clip of hero.clips.filter(c => ['LMB', 'Shift', 'E', 'Q'].includes(c.input))) {
    const {m, s} = duel(hero.id);
    s.x = 20;
    const key = {LMB: 'primary', Shift: 'shift', E: 'e', Q: 'q'}[clip.input];
    start(m, key, {mx: clip.id === 'JetLeft' ? -1 : clip.id === 'JetRight' ? 1 : 0});
    until(m, clip.keyframes.at(-1).frame + 1);
    assert.equal(observed(m, 'cast')[0].clip, clip.id);
    const clipOrigin = observed(m, 'cast')[0].time;
    assert.deepEqual(observed(m, 'marker').map(e => [e.name, Math.round((e.time - clipOrigin) * FPS)]),
      clip.events.map(e => [e.name, e.frame]), clip.id);
  }
});

test('charge steers before lock, travels 12m over frames 30–83, brakes through 114', () => {
  const {m, n, s} = duel('saitama');
  s.x = -10;
  const clearX=layout.surfaces.find(s=>s.kind==='grass-flank').center[0];
  n.x=clearX;
  const startZ=n.z;
  const phase=()=>snapshotFor(m,n.id).players.find(p=>p.id===n.id).castState.phase;
  start(m, 'shift');
  steps(m, 28, {n: {yaw: 0.1}});
  assert.equal(n.z, 0);
  assert.equal(phase(),'windup');
  steps(m, 1, {n: {yaw: 0}});
  const firstStep=12*FPS/(54*SIMULATION_HZ);
  assert.ok(Math.abs(n.z-startZ-firstStep)<1e-8);
  assert.ok(Math.abs(n.vz-12*FPS/54)<1e-8);
  assert.equal(phase(),'active');
  steps(m, 26, {n: {mx: 1}});
  assert.ok(Math.abs(n.z-startZ-(6-12/54+firstStep))<1e-8);
  assert.equal(phase(),'active');
  steps(m, 27, {n: {mx: 1}});
  assert.ok(Math.abs(n.z-startZ-(12-12/54+firstStep))<1e-8);
  assert.ok(Math.abs(n.vz-12*FPS/54)<1e-8);
  assert.equal(phase(),'active');
  assert.equal(n.x, clearX);
  steps(m, 30, {n: {mx: 1, primary: true}});
  assert.ok(Math.abs(n.z-startZ-12)<1e-8);
  assert.equal(n.clip, 'Charge');
  assert.equal(n.x, clearX);
  assert.equal(n.vz,0);
  assert.equal(phase(),'recovery');
  steps(m, 1);
  assert.equal(n.clip, 'Idle');
  assert.equal(phase(),'ready');
  steps(m, 1, {n: {primary: true}});
  assert.equal(n.clip, 'PunchFlurry');
});

test('normal movement accelerates and brakes over several frames with mirrored team motion', () => {
  const expected = {saitama:3.15,genos:3.40,cowboy:2.55,sijidou:2.72};
  for (const [hero,speed] of Object.entries(expected)) {
    const {m,n,s} = duel(hero,hero);
    Object.assign(n,{x:combatX,z:-4,y:m.world.heightAt(combatX,-4),yaw:0});
    Object.assign(s,{x:combatX,z:4,y:m.world.heightAt(combatX,4),yaw:Math.PI});
    let startFrames=0;
    while (Math.abs(n.vz-speed)>1e-8 && startFrames<30) {
      steps(m,1,{n:{mz:1},s:{mz:-1}});
      startFrames++;
    }
    assert.equal(startFrames,Math.ceil(speed/(RULES.movementAcceleration/FPS)),hero);
    assert.ok(Math.abs(n.vz-speed)<1e-8);
    assert.ok(Math.abs(s.vz+speed)<1e-8);
    assert.ok(n.z>-4 && s.z<4);
    assert.equal(n.locomotion,'Run');
    const releaseZ=n.z;
    steps(m,1);
    assert.ok(n.z>releaseZ);
    assert.ok(n.vz>=0 && n.vz<speed);
    assert.equal(n.locomotion,'Run');
    let stopFrames=1;
    while (Math.abs(n.vz)>1e-8 && stopFrames<30) {
      steps(m,1);
      stopFrames++;
    }
    assert.equal(stopFrames,Math.ceil(speed/(RULES.movementBraking/FPS)),hero);
    assert.equal(n.vz,0);
    assert.equal(s.vz,0);
    const stoppedZ=n.z;
    steps(m,1);
    assert.equal(n.z,stoppedZ);
    assert.equal(n.locomotion,'Idle');
  }
});

test('JetBack and DrunkenStep use faster travel windows and stay locked through recovery', () => {
  {
    const {m,n} = duel('genos');
    n.x=0;
    start(m,'shift',{mx:1});
    assert.equal(n.action.clip,'JetRight');
    assert.equal(n.clip,'Idle');
    assert.equal(n.x,0);
    until(m,6);
    assert.equal(n.clip,'JetRight');
    assert.equal(n.x,0);
    until(m,17);
    assert.ok(Math.abs(n.x-3.6)<1e-8);
    assert.equal(n.vx,0);
    assert.ok(n.action);
    until(m,25);
    assert.ok(n.action);
    const landingX=n.x;
    until(m,26);
    assert.equal(n.action,null);
    assert.equal(n.x,landingX);
  }
  {
    const {m,n,s} = duel('cowboy');
    Object.assign(s,{x:combatX+4,y:m.world.heightAt(combatX+4,2)});
    start(m,'shift');
    assert.equal(n.z,0);
    steps(m,3);
    assert.equal(n.z,0);
    steps(m,1);
    assert.ok(Math.abs(n.z-5*FPS/(28*SIMULATION_HZ))<1e-8);
    assert.ok(Math.abs(n.vz-5*FPS/28)<1e-8);
    until(m,33);
    assert.ok(Math.abs(n.z-5)<1e-8);
    assert.ok(n.action);
    until(m,39);
    assert.ok(n.action);
    until(m,40);
    assert.equal(n.action,null);
    assert.ok(Math.abs(n.z-5)<1e-8);
  }
});

test('charge and jet resolve travel against the real spawn wall without passing through it', () => {
  const wall=layout.colliders.find(c=>c.id==='WestNorthSpawnScreenCollision');
  {
    const {m,n,s}=duel('saitama');
    const [x,,z]=wall.center;
    Object.assign(n,{x,z:z-3.7,y:m.world.heightAt(x,z-3.7),yaw:0});
    Object.assign(s,{x,z:z+3,y:m.world.heightAt(x,z+3),yaw:Math.PI});
    start(m,'shift');
    until(m,113);
    const stopZ=z-wall.size[2]/2-RULES.radius;
    assert.ok(n.z<=stopZ+0.02);
    assert.equal(observed(m,'hit').some(e=>e.source===n.id&&e.target===s.id),false);
    assert.equal(n.action.clip,'Charge');
    until(m,114);
    assert.equal(n.action,null);
  }
  {
    const {m,n}=duel('genos');
    Object.assign(n,{x:wall.center[0]-wall.size[0]/2-2.2,z:wall.center[2],yaw:0});
    start(m,'shift',{mx:1});
    until(m,10);
    const eastFace=wall.center[0]-wall.size[0]/2-RULES.radius;
    assert.ok(n.x<=eastFace+0.02);
    assert.ok(n.action);
  }
});

test('charge damage is applied on the same frame that movement enters contact range', () => {
  const {m,n,s}=duel('saitama');
  Object.assign(n,{x:combatX,z:0,y:m.world.heightAt(combatX,0),yaw:0});
  Object.assign(s,{x:combatX,z:6.5,y:m.world.heightAt(combatX,6.5),yaw:Math.PI});
  start(m,'shift');
  let hit;
  for(let frame=0;frame<60&&!hit;frame++) {
    stepMatch(m,{n:{shift:true}},1/FPS);
    hit=observed(m,'hit').find(e=>e.source===n.id&&e.target===s.id);
  }
  assert.ok(hit);
  const separation=Math.hypot(n.x-s.x,n.z-s.z);
  assert.ok(separation<=HEROES.saitama.shift.radius+s.radius+1e-8);
  assert.equal(Math.round(hit.time*FPS),m.frame);
  assert.ok(Math.abs(n.vz-12*FPS/54)<1e-8);
  steps(m,8,{n:{shift:true}});
  assert.equal(observed(m,'hit').filter(e=>e.source===n.id&&e.target===s.id).length,1);
});

test('bottle release at 43, contact at 85, ticks at 115/145/175/205/235/265 at the throw point', () => {
  const {m, n, s} = duel('cowboy');
  s.z = 6;
  start(m, 'primary', {aimX: combatX, aimZ: 6});
  until(m, 42);
  assert.equal(m.projectiles.length, 0);
  until(m, 43);
  assert.equal(m.projectiles[0].kind, 'bottle');
  const launchZ = m.projectiles[0].startZ;
  assert.ok(Math.abs(launchZ-(n.z+.518046))<.003);
  until(m, 64);
  assert.equal(m.projectiles[0].z, (launchZ + 6) / 2);
  n.x = combatX+6;
  until(m, 84);
  assert.equal(s.hp, s.maxHp);
  until(m, 85);
  assert.equal(s.hp, s.maxHp - 16);
  assert.ok(Math.abs(m.zones[0].z-6)<1e-5);
  until(m, 265);
  assert.ok(Math.abs(s.hp - (s.maxHp - 16 - 6 * 9))<1e-5);
  assert.equal(m.zones.length, 0);
  assert.deepEqual(observed(m, 'pool_tick').map(e => Math.round(e.time * FPS)), [115,145,175,205,235,265]);
});

test('guard front cone, spawn protection, healing and ranged travel', () => {
  const {m, n, s} = duel('genos');
  s.z = 6;
  steps(m, 12, {s: {e: true}});
  assert.equal(s.guard, true);
  const aim = {aimX:s.x, aimY:s.y+1, aimZ:s.z};
  start(m, 'primary', aim);
  until(m, 17);
  assert.equal(s.hp, s.maxHp);
  until(m, 18);
  const guardedTorso=Math.round(HEROES.genos.primary.damage*RULES.hitRegionMultipliers.torso*
    HEROES.saitama.e.damageMultiplier);
  const volleyDamage=5*guardedTorso;
  assert.equal(s.hp, s.maxHp - guardedTorso);
  assert.equal(observed(m,'hit')[0].region,'torso');
  until(m, 42);
  assert.deepEqual(observed(m,'hit').map(e=>e.region),Array(5).fill('torso'));
  assert.equal(s.hp, s.maxHp - volleyDamage);
  s.yaw = 0;
  until(m, n.ready.primary);
  start(m, 'primary', aim);
  steps(m, 30);
  const unguardedVolleyDamage=5*HEROES.genos.primary.damage;
  assert.equal(s.hp, s.maxHp - volleyDamage - unguardedVolleyDamage);
  assert.deepEqual(observed(m,'hit').slice(5).map(e=>e.region),Array(5).fill('torso'));
  assert.ok(observed(m,'hit').slice(5).every(e=>e.multiplier===RULES.hitRegionMultipliers[e.region]));
  n.protectionUntil = m.time + 3;
  const spawn=layout.spawns.find(s=>s.team==='north').position;
  Object.assign(n, {x:spawn[0], z:spawn[2]});
  Object.assign(s, {x:n.x, z:n.z+1.5, yaw: Math.PI, action: null, guard: false});
  steps(m, 30, {s: {primary: true}});
  assert.equal(n.hp, n.maxHp);

  const h = duel('sijidou');
  Object.assign(h.a, {x: combatX, z: 4, hp: 30});
  start(h.m, 'e', {aimX: combatX, aimZ: 4});
  until(h.m, 54);
  assert.equal(h.a.hp, 30);
  until(h.m, 55);
  assert.equal(h.a.hp, 88);
  start(h.m, 'q');
  until(h.m, 115);
  assert.equal(h.a.hp, 107);
  assert.ok(h.s.hp < h.s.maxHp);
});

test('guard starts and ends before a hit on the same tick in either player order', () => {
  const guard = HEROES.saitama.e, punch = HEROES.saitama.primary;
  for (const [boundary, guarded] of [[guard.activeFrame, true], [guard.recoveryFrame, false]]) {
    for (const reverse of [false, true]) {
      const {m, s} = duel('saitama');
      if (reverse) m.players.reverse();
      const strike = Math.max(punch.activeFrame, boundary);
      for (let f = 0; f < strike; f++) steps(m, 1, {
        n: {primary: f === strike - punch.activeFrame},
        s: {e: f === strike - boundary},
      });
      const hit = observed(m, 'hit').find(e => e.target === s.id);
      assert.equal(hit?.time, strike / FPS);
      assert.equal(hit.value, Math.round(punch.damage * (guarded ? guard.damageMultiplier : 1)));
      assert.equal(s.guard, guarded);
    }
  }
});

test('a hit on the tick that the target leaves spawn protection lands in either player order', () => {
  const strike = HEROES.saitama.primary.activeFrame;
  const tick = 1 / SIMULATION_HZ;
  const zone = layout.spawnZones.find(z => z.team === 'south');
  const edge = zone.center[2] - zone.size[1] / 2;
  for (const reverse of [false, true]) {
    const {m, n, s} = duel('saitama');
    Object.assign(n, {x:0, z:edge - 2});
    Object.assign(s, {x:0, z:edge + RULES.movementAcceleration * tick ** 2 / 2, protectionUntil:RULES.spawnProtection});
    if (reverse) m.players.reverse();
    start(m, 'primary');
    stepMatch(m, {}, (strike - 1) / FPS - tick);
    assert.ok(s.z > edge && s.protectionUntil > m.time);
    stepMatch(m, {s:{mz:-1}}, tick);
    assert.ok(s.z < edge);
    assert.equal(s.protectionUntil, 0);
    const hit = observed(m, 'hit').find(e => e.target === s.id);
    assert.equal(hit?.time, strike / FPS);
    assert.equal(hit.value, HEROES.saitama.primary.damage);
  }
});

test('direct projectiles stop at stone wall; vault loss, scoreboard, frozen final state', () => {
  const {m, n, s} = duel('genos');
  const wall = layout.colliders.find(c => c.id === 'WestNorthSpawnScreenCollision');
  assert.ok(wall);
  Object.assign(n, {x: wall.center[0], z: wall.center[2] + 2, yaw: Math.PI});
  Object.assign(s, {x: n.x, z: wall.center[2] - 2});
  start(m, 'e');
  steps(m, 60);
  assert.equal(s.hp, s.maxHp);
  const base = m.bases.find(b => b.team === 'south');
  Object.assign(n, {x: base.x + 4, z: base.z, yaw: -Math.PI / 2});
  base.hp = 20;
  start(m, 'primary');
  steps(m, 45);
  assert.equal(m.phase, 'ended');
  assert.equal(m.winner, 'north');
  assert.equal(n.baseDamage, 20);
  assert.ok(observed(m,'base_hit').every(e=>e.direct && e.value>0));
  assert.equal(snapshotFor(m, 'n').players.length, 3);
  const before = snapshotFor(m, null);
  steps(m, 4, {n: {primary: true}});
  assert.deepEqual(snapshotFor(m, null), before);
});

test('coins, crate drops, leveling, kill credit, assists and respawn', () => {
  const {m, n, s, a} = duel('saitama');
  s.hp = 2*HEROES.genos.primary.damage+HEROES.saitama.primary.damage;
  Object.assign(a, {x: combatX, z: 0.1, yaw: 0});
  steps(m, 1, {a: {primary: true, aimX:s.x, aimY:s.y+1.2, aimZ:s.z}, n: {primary: true}});
  steps(m, 28);
  assert.equal(n.kills, 1);
  assert.equal(a.assists, 1);
  const assistHit=observed(m,'hit').find(e=>e.source===a.id);
  assert.equal(assistHit.region,'torso');
  assert.equal(assistHit.value,HEROES.genos.primary.damage);
  assert.equal(n.coins, RULES.killCoins);
  assert.equal(a.coins, RULES.assistCoins);
  assert.equal(s.coins, 0);
  assert.equal(s.alive, false);
  assert.ok(snapshotFor(m, n.id).events.some(e => e.kind === 'kill' && e.target === s.id));
  until(m, s.respawnAt);
  assert.ok(s.alive && s.hp === s.maxHp && s.protectionUntil > m.time);
  const crate = m.crates[0];
  Object.assign(n, {x: crate.x, z: crate.z - 2, yaw: 0});
  start(m, 'q');
  steps(m, 76);
  assert.equal(crate.state, 'destroyed');
  const crystal = m.resources.find(r => r.kind === 'power-crystal');
  assert.ok(crystal.active);
  Object.assign(n, {x: crystal.x, z: crystal.z});
  steps(m, 1);
  assert.equal(crystal.active, false);
  assert.equal(n.level, 2);
  assert.equal(n.coins, RULES.killCoins + RULES.crystalValue);
  assert.equal(n.maxHp, Math.round(HEROES.saitama.hp * (1 + RULES.hpGrowth)));
});

test('a coin goes to one collector, refreshes after 16 seconds, and level caps at five', () => {
  const {m, n, a} = duel('saitama');
  const coin = m.resources[0];
  Object.assign(n, {x: coin.x, y:m.world.heightAt(coin.x,coin.z), z: coin.z});
  Object.assign(a, {x: coin.x, y:m.world.heightAt(coin.x,coin.z), z: coin.z});
  steps(m, 1);
  assert.deepEqual([n.coins, a.coins, coin.active], [2, 0, false]);
  steps(m, 16 * FPS - 1);
  assert.equal(n.coins, 2);
  steps(m, 1);
  assert.equal(n.coins, 4);
  assert.equal(n.level, 2);
  steps(m, 7 * 16 * FPS);
  assert.equal(n.coins, 18);
  assert.equal(n.level, 5);
  assert.equal(a.coins, 0);
});

test('healing a concealed teammate does not expose their identifier or coordinates via the projectile', () => {
  const {m, n, s, a} = duel('sijidou');
  const [gx,,gz] = layout.concealment[0].center;
  Object.assign(a, {x: gx, z: gz, hp: 10});
  Object.assign(s, {x: gx - 5, z: gz});
  Object.assign(n, {x: gx - 4, z: gz + 0.5});
  start(m, 'e', {aimX: gx + 0.4, aimZ: gz});
  until(m, 25);
  assert.equal(m.projectiles[0].target, a.id);
  assert.ok(snapshotFor(m, s.id).players.some(t => t.id === n.id));
  assert.ok(!snapshotFor(m, s.id).players.some(t => t.id === a.id));
  assert.equal(snapshotFor(m, s.id).projectiles.length, 0);
  assert.ok(!snapshotFor(m, s.id).events.some(e => e.kind === 'launch'));
  until(m, 55);
  assert.ok(a.hp > 10);
  assert.ok(snapshotFor(m,n.id).events.some(e=>e.kind==='heal' && e.direct && e.target===a.id));
  assert.ok(!snapshotFor(m, s.id).events.some(e => e.kind === 'impact' || e.kind === 'heal'));
});

test('rolling cask leaves slowing ground and breaks on contact; the bottle arc clears the spawn screen', () => {
  const {m, n, s} = duel('cowboy');
  s.z = 6;
  start(m, 'q');
  until(m, 48);
  assert.equal(m.projectiles[0].kind, 'cask');
  assert.ok(m.zones.some(z => z.kind === 'trail'));
  until(m, 90);
  assert.ok(m.zones.some(z => z.kind === 'slow'));
  assert.equal(s.hp, s.maxHp - 68);
  assert.equal(m.projectiles.length, 0);
  const wall = layout.colliders.find(c => c.id === 'WestNorthSpawnScreenCollision');
  Object.assign(n, {x: wall.center[0], z: wall.center[2] + 3, yaw: Math.PI});
  const castFrame = m.frame;
  start(m, 'primary', {aimX: n.x, aimZ: wall.center[2] - 3});
  until(m, castFrame + 84);
  assert.ok(m.projectiles.some(p => p.kind === 'bottle'));
  until(m, castFrame + 85);
  const pool = m.zones.find(z => z.kind === 'pool');
  assert.ok(Math.abs(pool.z-(wall.center[2]-3)) < 0.001);
});

test('team snapshots suppress hidden sources, targets and old events; bell reveal expires', () => {
  const {m, n, s, a} = duel('sijidou', 'genos');
  const grass = layout.concealment[0].center;
  Object.assign(s, {x: grass[0], z: grass[2]});
  Object.assign(n, {x: s.x + 4.5, z: s.z});
  Object.assign(a, {x:0, z:layout.spawns.find(s=>s.team==='north').position[2]});
  const seen = () => snapshotFor(m, n.id).players.some(p => p.id === s.id);
  assert.equal(seen(), false);
  start(m, 'shift');
  until(m, 18);
  assert.equal(seen(), true);
  steps(m, 1, {s: {primary: true}});
  assert.ok(snapshotFor(m, n.id).events.some(e => e.kind === 'cast' && e.source === s.id));
  until(m, 199);
  assert.equal(seen(), false);
  assert.ok(snapshotFor(m, n.id).events.every(e => e.source !== s.id && e.target !== s.id));
});

test('fixed step batching and cooldown limits are deterministic', () => {
  const a = duel('genos'), b = duel('genos');
  const inputs = {n: {primary: true}};
  steps(a.m, 120, inputs);
  for (let i = 0; i < 20; i++) stepMatch(b.m, inputs, 0.1);
  assert.deepEqual(snapshotFor(a.m, null), snapshotFor(b.m, null));
  assert.equal(observed(a.m, 'cast').length, 2);
});

test('seeded Bot rooms reproduce accelerated movement and skill state frame by frame', () => {
  const createRoom=()=>createMatch({layout,seed:29,players:[
    ...['saitama','genos','sijidou'].map((hero,i)=>({id:`n${i}`,hero,team:'north',bot:true})),
    ...['cowboy','genos','saitama'].map((hero,i)=>({id:`s${i}`,hero,team:'south',bot:true})),
  ]});
  const a=createRoom(), b=createRoom();
  const botA=createBotController(layout,29),botB=createBotController(layout,29);
  for(let frame=0;frame<120;frame++) {
    const inputA=botA(a), inputB=botB(b);
    assert.deepEqual(inputA,inputB);
    if(frame===0) {
      const firstCommands=a.players.filter(p=>Math.hypot(inputA[p.id].mx,inputA[p.id].mz)>0.01);
      assert.ok(firstCommands.length>0);
      stepMatch(a,inputA,1/FPS);
      stepMatch(b,inputB,1/FPS);
      assert.ok(firstCommands.every(p=>Math.hypot(p.vx,p.vz)<=RULES.movementAcceleration/FPS+1e-8));
    } else {
      stepMatch(a,inputA,1/FPS);
      stepMatch(b,inputB,1/FPS);
    }
    assert.deepEqual(snapshotFor(a,null),snapshotFor(b,null));
  }
});

function beforeOvertime(m) {
  m.frame = RULES.lifetime * FPS - 1;
  m.time = m.frame / FPS;
}

test('overtime is visible on both team snapshots; idle teams lose both full vaults on the same frame', () => {
  const {m} = duel('genos');
  beforeOvertime(m);
  steps(m, 1);
  for (const viewer of ['n', 's', null]) {
    const view = snapshotFor(m, viewer);
    assert.equal(view.phase, 'playing');
    assert.equal(view.overtime, true);
    assert.equal(view.timeRemaining, 0);
    assert.equal(view.events.filter(e => e.kind === 'overtime').length, 1);
  }
  steps(m, FPS - 1);
  assert.ok(m.bases.every(b => b.hp === RULES.baseHp));
  steps(m, 1);
  assert.ok(m.bases.every(b => b.hp === RULES.baseHp - RULES.overtimeVaultLossPerSecond));
  assert.equal(observed(m, 'vault_decay').length, 2);
  steps(m, FPS * (Math.ceil(RULES.baseHp / RULES.overtimeVaultLossPerSecond) - 1));
  assert.equal(m.phase, 'ended');
  assert.equal(m.reason, 'double_vault');
  assert.equal(m.winner, null);
  assert.ok(m.bases.every(b => b.hp === 0 && b.state === 'destroyed'));
  assert.ok(m.players.every(p => p.baseDamage === 0));
  assert.deepEqual(snapshotFor(m, 'n'), snapshotFor(m, 's'));
  assert.equal(observed(m, 'end').length, 1);
});

test('a trailing team can win in overtime by destroying the opposing vault', () => {
  const {m, n} = duel('saitama');
  const target = m.bases.find(b => b.team === 'south');
  m.bases.find(b => b.team === 'north').hp = 1;
  target.hp = 20;
  Object.assign(n, {x: target.x + 2.2, z: target.z, yaw: -Math.PI / 2});
  beforeOvertime(m);
  steps(m, 1);
  assert.equal(m.phase, 'playing');
  start(m, 'primary');
  steps(m, FPS - 1);
  assert.equal(m.reason, 'vault');
  assert.equal(m.winner, 'north');
  assert.equal(target.hp, 0);
  assert.equal(n.baseDamage, 20);
});

test('opposing synchronized punches can destroy both vaults in regulation, regardless of player order', () => {
  for (const reverse of [false, true]) {
    const {m, n, s} = duel('saitama');
    for (const p of [n, s]) {
      const base = m.bases.find(b => b.team !== p.team);
      base.hp = 1;
      Object.assign(p, {x: base.x + 2.2, z: base.z, yaw: -Math.PI / 2});
    }
    if (reverse) m.players.reverse();
    steps(m, 20, {n: {primary: true}, s: {primary: true}});
    assert.equal(m.phase, 'ended');
    assert.equal(m.reason, 'double_vault');
    assert.equal(m.winner, null);
    assert.equal(n.baseDamage, 1);
    assert.equal(s.baseDamage, 1);
    assert.equal(observed(m, 'end').length, 1);
  }
});

test('reticle-directed shots miss overhead and hit the torso for either team, including firing downhill from the wharf', () => {
  for (const hero of ['genos','sijidou']) for (const team of ['north','south']) for (const high of [false,true]) {
    const {m,n,s} = duel(hero,hero), shooter=team==='north'?n:s, victim=team==='north'?s:n;
    const sign=team==='north'?1:-1;
    const terrace=layout.surfaces.find(s=>s.kind==='raised-side-lane');
    const x=terrace.center[0]-(terrace.size[0]/2-1.5), z=terrace.center[2]+sign*0.5;
    Object.assign(shooter,{x,z,y:m.world.heightAt(x,z)});
    Object.assign(victim,{x:x-5.9,z,y:m.world.heightAt(x-5.9,z)});
    const key=hero==='genos'?'e':'primary';
    const aim={yaw:-Math.PI/2,aimX:victim.x,aimY:high?5:victim.y+0.85,aimZ:z};
    steps(m,1,{[shooter.id]:{[key]:true,...aim}});steps(m,60);
    const hits=observed(m,'hit').filter(e=>e.source===shooter.id && e.target===victim.id);
    assert.equal(hits.length,high?0:1,JSON.stringify({hero,team,high}));
    if (!high) assert.equal(hits[0].direct,true);
  }
  for (const key of ['primary','e','q']) {
    const {m,s}=duel('genos');s.z=6;
    start(m,key,{aimX:combatX,aimY:5,aimZ:6});steps(m,105);
    assert.equal(s.hp,s.maxHp);
    assert.ok(!m.events.some(e=>e.direct));
  }
});

test('beam authority publishes the blocked visible endpoint and its active window; solid trace respects destructible state', () => {
  const {m,n,s}=duel('genos');
  const wall=layout.colliders.find(c=>c.id==='WestNorthSpawnScreenCollision');
  Object.assign(n,{x:wall.center[0],z:wall.center[2]+3,y:0});
  Object.assign(s,{x:n.x,z:n.z-6,y:0});
  start(m,'q',{yaw:Math.PI,aimX:s.x,aimY:1,aimZ:s.z});
  until(m,32); assert.equal(n.beam,null);
  until(m,33); const b=snapshotFor(m,n.id).players.find(p=>p.id===n.id).beam;
  assert.ok(Math.abs(b.endZ-(wall.center[2]+wall.size[2]/2+b.radius))<0.01);
  const [socketX,socketY,socketZ]=clipTiming('genos','Incinerate').muzzleCenter;
  assert.ok(Math.hypot(b.startX-(n.x-socketX),b.startY-(n.y+socketY),b.startZ-(n.z-socketZ))<1e-8);
  assert.ok(Number.isFinite(b.endY));
  until(m,100);assert.equal(n.beam,null);assert.equal(s.hp,s.maxHp);assert.ok(!m.events.some(e=>e.direct));
  const crate=m.crates[0], startPos={x:crate.x,y:crate.y+0.7,z:crate.z-2}, endPos={...startPos,z:crate.z+2};
  assert.equal(m.world.traceSolid(startPos,endPos).id,crate.colliderId);
  m.world.setColliderEnabled(crate.colliderId,false);
  assert.equal(m.world.traceSolid(startPos,endPos),null);
  const slope=layout.surfaces.find(s=>s.id==='EastSouthRamp');
  const center=slope.topVertices.reduce((sum,v)=>sum.map((n,i)=>n+v[i]/4),[0,0,0]);
  const [x,y,z]=center, ramp=m.world.traceSolid({x,y:y+3,z},{x,y:0,z});
  assert.ok(Math.abs(ramp.y-y)<1e-8);
});

test('a low obstacle clears the full bottle arc; early wall and canopy contacts interrupt flight and anchor all six ticks', () => {
  for (const [id,offset,distance,blocked] of [
    ['SouthMarketFreightCollision',3,6,false],['WestNorthSpawnScreenCollision',0.85,8,true],['WestNorthTeaStallCanopy',2.1,8,true],
  ]) {
    const {m,n}=duel('cowboy'); const wall=layout.colliders.find(c=>c.id===id);
    Object.assign(n,{x:wall.center[0],z:wall.center[2]+offset,y:m.world.heightAt(wall.center[0],wall.center[2]+offset)});
    const goal=n.z-distance;
    start(m,'primary',{yaw:Math.PI,aimX:n.x,aimZ:goal,aimY:0});until(m,85);
    const impact=observed(m,'impact')[0], pool=m.zones.find(z=>z.kind==='pool');
    assert.ok(impact && pool,id);
    if (blocked) {
      assert.ok(impact.time*FPS<85,id); assert.ok(pool.z>goal+1,id);
      if(id!=='WestNorthTeaStallCanopy') assert.ok(pool.z>wall.center[2]+wall.size[2]/2,id);
      else assert.ok(impact.y>=2.36,id);
    } else { assert.equal(impact.time*FPS,85); assert.ok(Math.abs(pool.z-goal)<0.001); }
    until(m,pool.born+180);
    const ticks=observed(m,'pool_tick'); assert.equal(ticks.length,6);
  for(const [i,e] of ticks.entries()) { assert.equal(e.time*FPS,pool.born+30*(i+1)); assert.ok(Math.abs(e.z-pool.z)<1e-5); }
  }
});

test('direct feedback distinguishes impact, damage over time, healing, full HP and activated pools', () => {
  const {m,n,s}=duel('cowboy');s.z=6;
  start(m,'primary',{aimX:combatX,aimZ:6,aimY:0});until(m,85);
  assert.deepEqual(observed(m,'hit').map(e=>[e.value,e.direct]),[[16,true]]);
  start(m,'e');until(m,115);
  assert.deepEqual(observed(m,'hit').map(e=>[e.value,e.direct]),[[16,true],[35,undefined],[9,undefined]]);
  const h=duel('sijidou');Object.assign(h.a,{x:combatX,z:2,hp:40});
  start(h.m,'e',{aimX:combatX,aimY:1,aimZ:2});until(h.m,55);
  assert.equal(observed(h.m,'heal')[0].direct,true);
  start(h.m,'q');until(h.m,116);
  assert.equal(observed(h.m,'heal').at(-1).direct,undefined);
  assert.equal(observed(h.m,'hit').at(-1).direct,undefined);
  const full=duel('sijidou'); start(full.m,'e');until(full.m,55);
  assert.ok(!full.m.events.some(e=>e.direct));
  const friendly=duel('genos'); friendly.s.x=12;Object.assign(friendly.a,{x:combatX,z:4});
  start(friendly.m,'e',{aimX:combatX,aimY:1,aimZ:4});until(friendly.m,70);
  assert.equal(friendly.a.hp,friendly.a.maxHp);assert.ok(!friendly.m.events.some(e=>e.direct));
});

test('punch, charge, beam pulses and cask impacts flag only applied direct hits', () => {
  for (const [hero,key,distance,frames] of [
    ['saitama','primary',2,44],['saitama','q',2,75],['saitama','shift',5,114],
    ['genos','q',6,100],['cowboy','q',6,110],
  ]) {
    const {m,s}=duel(hero);s.z=distance;
    start(m,key,{aimX:s.x,aimY:0.9,aimZ:s.z});until(m,frames);
    const hits=observed(m,'hit').filter(e=>e.target===s.id);
    assert.ok(hits.length>0,`${hero} ${key}`);
    assert.ok(hits.every(e=>e.value>0 && e.direct===true));
  }
});

test('Genos five-pulse volley uses alternating palms and authoritative contact', () => {
  const {m,n,s}=duel('genos'); s.z=6;
  start(m,'primary',{aimX:s.x,aimY:1,aimZ:s.z}); until(m,30);
  const pulses=observed(m,'pulse_laser').filter(e=>e.source===n.id);
  assert.deepEqual(pulses.map(e=>[e.frame,e.socket]),
    [[6,'palm.R'],[12,'palm.L'],[18,'palm.R'],[24,'palm.L'],[30,'palm.R']]);
  assert.equal(m.projectiles.filter(p=>p.source===n.id).length,0);
  assert.ok(pulses.every(e=>e.startY>1.4 && e.endZ>e.startZ));
  assert.equal(observed(m,'hit').filter(e=>e.source===n.id).length,5);
});

test('Genos R beam broadcasts shared two-palm origin and stops at cover', () => {
  const {m,n,s}=duel('genos');
  const wall=layout.colliders.find(c=>c.id==='WestNorthSpawnScreenCollision');
  Object.assign(n,{x:wall.center[0],z:wall.center[2]+3,y:0,yaw:Math.PI});
  Object.assign(s,{x:n.x,z:n.z-6,y:0});
  start(m,'q',{aimX:s.x,aimY:1.5,aimZ:s.z}); until(m,33);
  assert.ok(n.beam && n.beam.socket==='palms.center');
  assert.deepEqual(n.beam.sockets,['palm.R','palm.L']);
  assert.equal(n.beam.contact,'solid');
  assert.equal(m.world.traceSolid(
    {x:n.beam.startX,y:n.beam.startY,z:n.beam.startZ},
    {x:s.x,y:n.beam.startY,z:s.z},n.beam.radius).id,wall.id);
});
