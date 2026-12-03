import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeBalanceReport} from './map-balance.mjs';
import { readFile,writeFile } from 'node:fs/promises';
import { createWorld } from '../world.mjs';
import { createBotController } from '../bots.mjs';
import { createMatch, stepMatch } from '../sim.mjs';
import { RULES, SIMULATION_HZ } from '../rules.mjs';

const layoutBytes=await readFile(new URL('../../arena/dist/layout.json',import.meta.url));
const layout=JSON.parse(layoutBytes);
const w = createWorld(layout);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
const surface=id=>layout.surfaces.find(s=>s.id===id);
const collider=id=>layout.colliders.find(c=>c.id===id);
const spawn=layout.spawns.find(s=>s.id==='northSpawn2').position;
const vault=layout.objectives.find(o=>o.team==='north');
const crate=collider('WestNorthPowerCrateCollision');
const [cx,,cz]=crate.center;
const terrace=surface('EastTerrace');
for (const deck of layout.surfaces.filter(s=>s.kind==='raised-side-lane')) {
  const ramp=layout.surfaces.find(s=>s.kind==='ramp' && s.topVertices.every(v=>v[2]>0 && Math.abs(v[0]-deck.center[0])<=deck.size[0]/2));
  const [x,,z]=deck.center, sign=Math.sign(x), edge=x-sign*deck.size[0]/2;
  const rampFoot=Math.max(...ramp.topVertices.map(v=>v[2]));
  const rampMiddle=ramp.topVertices.reduce((sum,v)=>sum+v[2]/4,0);
  near(w.heightAt(x,z),deck.walkableTopY); near(w.heightAt(x,rampMiddle),ramp.rise/2);
  near(w.move(x,rampFoot+1,0,-rampFoot-1).y,deck.walkableTopY);
  near(w.move(x,z,0,rampFoot+1).y,0);
  assert.ok(Math.abs(w.move(edge-sign*2,z,sign*5,0).x)<Math.abs(edge));
  assert.ok(Math.abs(w.move(x,z,-sign*deck.size[0],0).x)>=Math.abs(edge));
}
const screen=collider('WestNorthSpawnScreenCollision'), [sx,,sz]=screen.center;
assert.equal(w.lineOfSight(sx,sz-3,sx,sz+3),false);
assert.equal(w.lineOfSight(sx+screen.size[0],sz-3,sx+screen.size[0],sz+3),true);
const [vx,,vz]=vault.position;
assert.equal(w.lineOfSight(vx-4,vz,vx,vz),false);
assert.equal(w.lineOfSight(vx-4,vz,vx,vz,vault.id+'Collision'),true);
assert.ok(w.move(sx,sz-3,0,6).z<=sz-screen.size[2]/2-layout.navigation.agentRadius+1e-6);
near(w.move(layout.bounds.minX+1,0,-3,0).x,layout.bounds.minX+layout.navigation.agentRadius);
const grass=layout.concealment.find(g=>g.id==='WestNorthApproachGrass');
const patch={x:grass.center[0],z:grass.center[2],team:'south',alive:true};
const scout={x:patch.x-5.3,z:patch.z,team:'north',alive:true};
assert.equal(w.grassAt(patch.x,patch.z),grass.id);
assert.equal(w.visible(scout,patch),false);
assert.equal(w.visible(scout,{...patch,revealUntil:2},1),true);
assert.equal(w.visible(scout,{...patch,revealUntil:2},2),false);
assert.equal(w.teamVisible(scout,patch,[scout,{...scout,x:patch.x+.8}]),true);
assert.equal(w.teamVisible(scout,patch,[scout,{...scout,x:patch.x+.8,alive:false}]),false);
const approaches=[[spawn[0],spawn[2],0,0],[spawn[0],spawn[2],terrace.center[0],terrace.center[2]],
  [cx,cz-3,cx,cz+3],[0,0,layout.resources[0].position[0],layout.resources[0].position[2]]];
for (const [ax, az, bx, bz] of approaches) {
  // The east wharf and west orchard are distinct routes. Check both teams can traverse each approach.
  for (const sign of [-1,1]) {
    const trail=w.path(ax,sign*az,bx,sign*bz);
    assert.ok(trail.length);
    let pos={x:ax,z:sign*az};
    for (const t of trail) {
      pos=w.move(pos.x,pos.z,t.x-pos.x,t.z-pos.z);
      near(pos.x,t.x); near(pos.z,t.z);
    }
    near(pos.x,bx); near(pos.z,sign*bz);
  }
}
assert.equal(w.clearWalk(cx,cz-3,cx,cz+3),false);
w.path(cx,cz-3,cx,cz+3);
w.setColliderEnabled(crate.id,false);
assert.deepEqual(w.path(cx,cz-3,cx,cz+3),[{x:cx,z:cz+3}]);

const north = ['saitama', 'genos', 'sijidou'], south = ['cowboy', 'genos', 'saitama'];
function make(seed, swapped = false) {
  const players = ['north', 'south'].flatMap((team, i) => ((i === 0) !== swapped ? north : south).map((hero, n) =>
    ({ id: team + n, name: hero, team, hero, bot: true })));
  return createMatch({ layout, players, seed });
}
function hiddenInput(hiddenX) {
  const match = make(11), p = match.players[0];
  for (const other of match.players) other.alive = false;
  Object.assign(p, { ...scout, alive: true });
  Object.assign(match.players[3], { ...patch, x: hiddenX });
  return createBotController(layout, 11)(match)[p.id];
}
assert.deepEqual(hiddenInput(patch.x+.1), hiddenInput(patch.x-.2));
{
  const match = make(1);
  const support = match.players[2], wounded = match.players[0];
  Object.assign(support, { x: 0, z: 5 });
  Object.assign(wounded, { x: 1, z: 5, hp: 10, bot: false });
  const commands = createBotController(layout, 11)(match);
  assert.equal(commands[wounded.id], undefined);
  assert.equal(commands[support.id].e, true);
  near(commands[support.id].aimX, wounded.x);
  support.cooldowns.e = 2;
  const later = createBotController(layout, 11)(match);
  assert.equal(later[support.id].e, false);
  assert.equal(later[support.id].q, true);
}
{
  const m = make(5), drive = createBotController(layout, 5);
  for (const p of m.players) p.bot = false;
  const melee = m.players[0], vault = m.bases[1];
  Object.assign(melee, { x:vault.x-5,z:vault.z-6,bot:true });
  for (const opponent of m.players.filter(p => p.team !== melee.team)) Object.assign(opponent, { x:-terrace.center[0],z:spawn[2]+1 });
  while (m.frame < 15 * SIMULATION_HZ && vault.hp === vault.maxHp) {
    stepMatch(m, drive(m), 1 / SIMULATION_HZ);
  }
  assert.ok(vault.hp < vault.maxHp);
}
const tickTimes=[];
function play(seed, swapped = false,profile=false) {
  const m = make(seed, swapped), inputs = createBotController(layout, seed);
  let lastId = 0;
  const casts = new Set(), counts = {}, first = {}, intents={}, landmarks=new Set(), tacticalAreas=new Set();
  const deadline = RULES.lifetime + Math.ceil(RULES.baseHp / RULES.overtimeVaultLossPerSecond);
  while (m.phase === 'playing' && m.frame < SIMULATION_HZ * deadline) {
    const start=profile?performance.now():0, commands=inputs(m);
    if(profile)tickTimes.push(performance.now()-start);
    stepMatch(m, commands, 1 / SIMULATION_HZ);
    if (m.frame % (SIMULATION_HZ / 2) !== 0 && m.phase !== 'ended') continue;
    for(const p of m.players) {
      const info=inputs.inspect(p.id);if(!info)continue;
      intents[info.intent]=(intents[info.intent]??0)+1;
      if(info.landmark)landmarks.add(info.landmark);
      if(p.y>=2.3)tacticalAreas.add('high-ground');
      if(m.world.grassAt(p.x,p.z))tacticalAreas.add('grass');
      for(const c of layout.crosscuts) if(Math.hypot(p.x-c.center[0],p.z-c.center[2])<c.width/2)tacticalAreas.add(c.id);
    }
    for (const e of m.events) if (e.id > lastId) {
      if ((e.kind==='hit' || e.kind==='base_hit') && !first[e.kind]) first[e.kind]={time:e.time,team:m.byId.get(e.source).team,source:e.source,target:e.target};
      counts[e.kind] = (counts[e.kind] || 0) + 1;
      if (e.kind === 'cast') casts.add(e.clip);
      lastId = e.id;
    }
  }
  assert.equal(m.phase, 'ended');
  const standing = m.bases.filter(b => b.hp > 0);
  assert.ok(standing.length <= 1);
  assert.equal(m.winner, standing[0]?.team ?? null);
  assert.equal(m.reason, standing.length ? 'vault' : 'double_vault');
  assert.equal(counts.end, 1);
  assert.equal(counts.overtime || 0, Number(m.overtime));
  assert.ok(counts.base_hit > 0 && counts.hit > 0 && counts.kill > 0, JSON.stringify(counts));
  return { seed, swapped, winner: m.winner, reason: m.reason, seconds: m.time, overtime: m.overtime,
    vaultHP: m.bases.map(b => b.hp), kills: m.players.reduce((s,p) => s + p.kills, 0),
    firstEnemyDamage:first.hit,firstVaultDamage:first.base_hit,fromFirstVaultDamageToEnd:m.time-first.base_hit.time,
    intents,landmarks:[...landmarks].sort(),tacticalAreas:[...tacticalAreas].sort(),
    heals: counts.heal || 0, casts: [...casts].sort() };
}
const matches = [19,37,91].flatMap(seed => [false,true].map(swapped => play(seed,swapped,true)));
for (const sample of matches) {
  assert.deepEqual(play(sample.seed,sample.swapped),sample);
}
console.log(JSON.stringify(matches,null,2));

if (process.argv.includes('--report')) {
  await writeBalanceReport(matches,createHash('sha256').update(layoutBytes).digest('hex'));
  await writeFile(new URL('results/play/bots.json',import.meta.url),JSON.stringify(matches,null,2)+'\n');
}
tickTimes.sort((a,b)=>a-b);
const pct=q=>Number(tickTimes[Math.floor((tickTimes.length-1)*q)].toFixed(4));
console.error(JSON.stringify({node:process.version,ticks:tickTimes.length,controllerMs:{median:pct(.5),p95:pct(.95),p99:pct(.99),max:pct(1)}}));
