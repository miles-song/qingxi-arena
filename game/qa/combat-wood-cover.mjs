import assert from 'node:assert/strict';
import {test} from 'node:test';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import {HEROES, RULES, SIMULATION_HZ, woodDamageState} from '../rules.mjs';
import {createMatch, snapshotFor, stepMatch} from '../sim.mjs';
import {createBotController} from '../bots.mjs';

const counterId = 'WestNorthTeaStallCounter';
const canopyId = 'WestNorthTeaStallCanopy';
const stallId = 'WestNorthTeaStall';
const freightId = 'NorthMarketFreight';
const collider = id => layout.colliders.find(c => c.id === id);
const stages = ['intact','chipped','cracked','damaged','critical','destroyed'];
const tick = 1/SIMULATION_HZ;

function fixture(hero = 'genos', extra = []) {
  const m = createMatch({layout,seed:28,players:[{id:'attacker',hero,team:'north'},...extra]});
  return {m,p:m.players[0],stall:m.woodCover.find(o=>o.id===stallId),
    freight:m.woodCover.find(o=>o.id===freightId)};
}

function place(m,p,x,z,y=m.world.heightAt(x,z),yaw=0) {
  Object.assign(p,{x,y,z,yaw,groundY:y,protectionUntil:0});
}

function cast(m,slot,aim) {
  const {x,y,z}=aim, p=m.players[0];
  p.yaw=Math.atan2(x-p.x,z-p.z);
  stepMatch(m,{[p.id]:{[slot]:true,yaw:p.yaw,aimX:x,aimY:y,aimZ:z}},tick);
}

function until(m,condition,maxTicks=400) {
  for(let i=0;i<maxTicks && !condition();i++) stepMatch(m,{},tick);
  assert.ok(condition(),'Expected simulation condition within '+maxTicks+' ticks');
}

function transitions(m,target) {
  return m.events.filter(e=>e.kind==='wood_state' && e.target===target.id);
}

test('both object classes use five inclusive thresholds and six declared render states',()=>{
  for (const maxHp of [RULES.crateHp,RULES.woodCoverHp]) {
    assert.equal(woodDamageState(maxHp,maxHp),'intact');
    for (const [i,frac] of [.8,.6,.4,.2,0].entries()) {
      const edge=Math.round(frac*maxHp);
      assert.equal(woodDamageState(edge+1,maxHp),stages[i]);
      assert.equal(woodDamageState(edge,maxHp),stages[i+1]);
    }
  }
  const {m}=fixture();
  assert.equal(m.crates.length,4);
  assert.equal(m.woodCover.length,6);
  for (const item of [...m.crates,...m.woodCover]) {
    const entry=layout.replaceables.find(e=>e.node===item.id);
    assert.deepEqual(Object.keys(entry.states),stages);
    for (const id of entry.colliderIds ?? [entry.colliderId]) assert.equal(m.woodByCollider.get(id),item);
  }
});

test('five real palm ray hits traverse every power-crate stage and spawn one crystal',()=>{
  const {m,p}=fixture(), crate=m.crates[0];
  place(m,p,crate.x,crate.z-3);
  cast(m,'primary',{x:crate.x,y:.6,z:crate.z});
  until(m,()=>crate.hp===0);
  const events=transitions(m,crate);
  assert.deepEqual(events.map(e=>[e.from,e.to]),stages.slice(1).map((to,i)=>[stages[i],to]));
  assert.ok(events.every(e=>e.colliderId===crate.colliderId && e.clip==='PalmFire' && Number.isInteger(e.tick)));
  assert.deepEqual(m.resources.filter(r=>r.id===crate.id+'-drop').map(r=>r.kind),['power-crystal']);
  assert.equal(m.events.filter(e=>e.kind==='crate_break' && e.target===crate.id).length,1);
});

test('HeatShot hits the overhanging canopy outside the counter footprint and skips grades once',()=>{
  const {m,p,stall}=fixture(), roof=collider(canopyId), counter=collider(counterId);
  const x=roof.center[0] + (roof.size[0]+counter.size[0])/4;
  place(m,p,x,roof.center[2]-3);
  cast(m,'e',{x,y:roof.center[1]+.14,z:roof.center[2]-.55});
  until(m,()=>stall.hp<stall.maxHp);
  assert.equal(stall.hp,stall.maxHp-HEROES.genos.e.damage);
  const events=transitions(m,stall);
  assert.deepEqual(events.map(e=>[e.from,e.to,e.colliderId]),[['intact','cracked',canopyId]]);
  const e=events[0], edge=m.world.closestSolidPoint(canopyId,e);
  assert.ok(edge.distance<1e-8 && Math.hypot(edge.x-e.x,edge.y-e.y,edge.z-e.z)<1e-8);
  assert.ok(Math.abs(Math.hypot(e.nx,e.ny,e.nz)-1)<1e-8);
  assert.equal(m.resources.filter(r=>r.id===stallId+'-drop').length,0);
});

test('horizontal ray through the real air gap misses both tea-stall colliders',()=>{
  const {m}=fixture();
  const center=collider(canopyId).center;
  const crossing=y=>m.world.traceSolid({x:center[0],y,z:center[2]-3},{x:center[0],y,z:center[2]+3});
  assert.equal(crossing(.8).id,counterId);
  assert.equal(crossing(1.85),null);
  assert.equal(crossing(2.45).id,canopyId);
});

test('SeriousPunch reaches the freight face while its origin is outside range of the pile center',()=>{
  const {m,p,freight}=fixture('saitama'), box=collider(freight.colliderIds[0]);
  const [x,,z]=box.center, reach=HEROES.saitama.q.range;
  place(m,p,x-reach-1,z);
  cast(m,'q',{x,y:.7,z});
  until(m,()=>freight.hp<freight.maxHp);
  assert.equal(freight.hp,freight.maxHp-HEROES.saitama.q.damage);
  const events=transitions(m,freight);
  assert.deepEqual(events.map(e=>[e.from,e.to]),[['intact','critical']]);
  assert.equal(events[0].x,x-box.size[0]/2);
  assert.equal(events[0].nx,-1);
});

test('wood behind an intervening solid receives no radial punch damage',()=>{
  const {m,p,stall}=fixture('saitama');
  const [x,,z]=collider(counterId).center;
  place(m,p,x,z-2.4);
  const blockers=structuredClone(layout);
  blockers.colliders.push({id:'regression-screen',role:'cover',shape:'box',center:[x,1.4,z-1.65],size:[6,2.8,.1]});
  const shielded=createMatch({layout:blockers,players:[{id:p.id,team:p.team,hero:p.hero}]});
  place(shielded,shielded.players[0],x,z-2.4);
  cast(shielded,'q',{x,y:.7,z});
  until(shielded,()=>shielded.players[0].action===null);
  assert.equal(shielded.woodCover.find(o=>o.id===stall.id).hp,RULES.woodCoverHp);
});

test('one charge damages a grouped stall once while pushing against its counter',()=>{
  const {m,p,stall}=fixture('saitama'), [x,,z]=collider(counterId).center;
  place(m,p,x,z-4);
  cast(m,'shift',{x,y:0,z});
  until(m,()=>p.action===null);
  assert.equal(stall.hp,stall.maxHp-HEROES.saitama.shift.damage);
  assert.deepEqual(transitions(m,stall).map(e=>e.colliderId),[counterId]);
});

test('bottle explosion and poison pulses damage a collectively destructible freight pile',()=>{
  const {m,p,freight}=fixture('cowboy'), [x,,z]=collider(freight.colliderIds[0]).center;
  place(m,p,x,z-4);
  cast(m,'primary',{x,y:.4,z});
  until(m,()=>m.events.some(e=>e.kind==='impact'));
  assert.equal(freight.hp,freight.maxHp-HEROES.cowboy.primary.damage);
  until(m,()=>m.events.some(e=>e.kind==='pool_tick' && e.value===1));
  assert.equal(freight.hp,freight.maxHp-HEROES.cowboy.primary.damage-HEROES.cowboy.primary.pool.damage);
  assert.equal(transitions(m,freight)[0].to,'chipped');
});

test('beam destroys grouped cover, immediately releases the rider, navigation, LoS, and ceiling',()=>{
  const {m,p,stall}=fixture('genos',[{id:'rider',hero:'sijidou',team:'north'}]);
  const [x,,z]=collider(counterId).center, roof=collider(canopyId);
  const top=roof.center[1]+roof.size[1]/2, rider=m.players[1], w=m.world;
  place(m,p,x,z-3); place(m,rider,x,z,top);
  stall.hp=HEROES.genos.q.damage; stall.state='critical';
  const before=w.path(x,z-2.6,x,z+2.6);
  assert.equal(w.clearWalk(x,z-2.6,x,z+2.6),false);
  assert.equal(w.lineOfSight(x,z-2.6,x,z+2.6),false);
  assert.equal(w.supportAt(x,z,0),top);
  assert.equal(w.sweepVertical(x,1.4,z,.5,.1,.75).ceiling,true);
  cast(m,'q',{x,y:.8,z});
  until(m,()=>stall.hp===0);
  assert.deepEqual(transitions(m,stall).map(e=>[e.from,e.to,e.clip]),[['critical','destroyed','Incinerate']]);
  assert.equal(rider.airborne,true);
  assert.equal(w.supportAt(x,z,0),w.heightAt(x,z));
  assert.equal(w.sweepVertical(x,1.4,z,.5,.1,.75).ceiling,false);
  assert.equal(w.clearWalk(x,z-2.6,x,z+2.6),true);
  assert.equal(w.lineOfSight(x,z-2.6,x,z+2.6),true);
  assert.notDeepEqual(w.path(x,z-2.6,x,z+2.6),before);
  assert.equal(w.traceSolid({x,y:2.45,z:z-3},{x,y:2.45,z:z+3}),null);
  for (let i=0;i<6*SIMULATION_HZ;i++) stepMatch(m,{},tick);
  assert.equal(rider.y,w.heightAt(x,z));
  assert.equal(m.resources.some(r=>r.id===stallId+'-drop'),false);
  for (const viewer of ['attacker','rider',null,'late-join']) {
    const snapshot=snapshotFor(m,viewer);
    assert.equal(snapshot.events.some(e=>e.kind==='wood_state'),false);
    assert.deepEqual(snapshot.woodCover.find(item=>item.id===stallId),{id:stallId,state:'destroyed'});
    assert.ok(snapshot.woodCover.every(item=>Object.keys(item).sort().join(',')==='id,state'));
  }
  const next=fixture();
  assert.equal(next.stall.state,'intact');
  assert.equal(next.m.world.supportAt(x,z,0),top);
  assert.equal(next.m.world.lineOfSight(x,z-2.6,x,z+2.6),false);
});

test('ten full-health wooden objects collapse in one round and all fourteen collider volumes reset on rematch',()=>{
  const {m,p}=fixture();
  const objects=[...m.crates,...m.woodCover], boxes=[];
  const crystalIds=m.crates.map(c=>c.id+'-drop').sort();
  for(const item of objects) {
    const ids=item.colliderIds ?? [item.colliderId];
    for(const id of ids) {
      const box=collider(id), [x,y,z]=box.center, offset=box.size[2]/2+.05;
      const segment=[{x,y,z:z-offset},{x,y,z:z+offset}];
      assert.equal(m.world.traceSolid(...segment)?.id,id);
      boxes.push({id,segment});
    }
    const [x,,z]=collider(ids[0]).center;
    place(m,p,x,z-3);
    assert.equal(item.hp,item.maxHp);
    while(item.hp>0) {
      until(m,()=>!p.action && p.cooldowns.primary<=0);
      const previous=item.hp;
      cast(m,'primary',{x,y:.55,z});
      until(m,()=>p.action===null);
      assert.ok(item.hp<previous,item.id);
    }
    assert.equal(transitions(m,item).filter(e=>e.to==='destroyed').length,1);
    for (const {id,segment} of boxes.filter(b=>ids.includes(b.id))) {
      assert.notEqual(m.world.traceSolid(...segment)?.id,id);
    }
  }
  assert.equal(boxes.length,14);
  assert.deepEqual(m.resources.filter(r=>r.kind==='power-crystal').map(r=>r.id).sort(),crystalIds);
  for(let i=0;i<6*SIMULATION_HZ;i++) stepMatch(m,{},tick);
  for(const viewer of [p.id,null,'late-join']) {
    const snapshot=snapshotFor(m,viewer);
    assert.equal(snapshot.events.some(e=>e.kind==='wood_state'),false);
    assert.deepEqual([...snapshot.crates,...snapshot.woodCover],objects.map(t=>({id:t.id,state:'destroyed'})));
  }
  const next=fixture().m;
  assert.deepEqual([...snapshotFor(next,null).crates,...snapshotFor(next,null).woodCover],
    objects.map(t=>({id:t.id,state:'intact'})));
  assert.equal(next.resources.filter(r=>r.kind==='power-crystal').length,0);
  for(const {id,segment} of boxes) assert.equal(next.world.traceSolid(...segment)?.id,id);
});

test('seeded Bot replaces its cached detour on the first input after a real shot and walks through the freight footprint',()=>{
  const {m,p,freight}=fixture('genos',[{id:'bot',hero:'saitama',team:'north',bot:true}]);
  const bot=m.players[1], controller=createBotController(layout,17);
  const [x,,z]=collider(freight.colliderIds[0]).center;
  place(m,p,x,z-3);
  place(m,bot,-3.5,-6.5);
  const first=controller(m).bot, goal=controller.inspect(bot.id).goal;
  assert.deepEqual(goal,{x:3,z:-4});
  assert.deepEqual(m.world.path(bot.x,bot.z,goal.x,goal.z).at(-1),goal);
  assert.equal(m.world.clearWalk(bot.x,bot.z,goal.x,goal.z),false);
  assert.notDeepEqual([first.aimX,first.aimZ],[goal.x,goal.z]);
  freight.hp=HEROES.genos.e.damage; freight.state=woodDamageState(freight.hp,freight.maxHp);
  cast(m,'e',{x,y:.6,z});
  // Feed the controller its ordinary observations while holding the bot in place.
  for(let i=0;i<100 && freight.hp;i++) {
    controller(m);
    stepMatch(m,{},tick);
  }
  assert.equal(freight.hp,0);
  const next=controller(m).bot;
  assert.deepEqual([next.aimX,next.aimZ],[goal.x,goal.z]);
  assert.equal(m.world.clearWalk(bot.x,bot.z,goal.x,goal.z),true);
  let entered=false;
  const bounds=collider(freight.colliderIds[0]).size;
  for(let i=0;i<3*SIMULATION_HZ;i++) {
    stepMatch(m,controller(m),tick);
    if(Math.abs(bot.x-x)<bounds[0]/2 && Math.abs(bot.z-z)<bounds[2]/2) entered=true;
  }
  assert.equal(entered,true);
  assert.ok(bot.z>z+bounds[2]/2);
});

test('two simultaneous attacks on the last crate HP produce one terminal transition and one collectible',()=>{
  const {m,p}=fixture('genos',[{id:'ally',hero:'genos',team:'north'}]);
  const crate=m.crates[0], ally=m.players[1];
  place(m,p,crate.x-.4,crate.z-3);
  place(m,ally,crate.x+.4,crate.z-3);
  crate.hp=1;crate.state='critical';
  const aim={primary:true,yaw:0,aimX:crate.x,aimY:.7,aimZ:crate.z};
  stepMatch(m,{[p.id]:aim,[ally.id]:aim},tick);
  until(m,()=>m.events.filter(e=>e.kind==='pulse_laser').length>=2);
  assert.deepEqual(transitions(m,crate).map(e=>[e.from,e.to]),[['critical','destroyed']]);
  assert.equal(m.resources.filter(r=>r.id===crate.id+'-drop').length,1);
  assert.equal(m.events.filter(e=>e.kind==='crate_break' && e.target===crate.id).length,1);
});

test('first pulse breaks freight and the next pulse of the same attack hits the defender through the opening',()=>{
  const {m,p,freight}=fixture('genos',[{id:'defender',team:'south',hero:'saitama'}]);
  const defender=m.players[1], [x,,z]=collider(freight.colliderIds[0]).center;
  place(m,p,x,z-3);
  place(m,defender,x,z+2.1);
  freight.hp=HEROES.genos.primary.damage; freight.state=woodDamageState(freight.hp,freight.maxHp);
  assert.equal(m.world.teamVisible(p,defender,[p],m.time),false);
  cast(m,'primary',{x,y:.9,z:defender.z});
  until(m,()=>freight.hp===0);
  assert.equal(defender.hp,defender.maxHp);
  assert.equal(m.world.teamVisible(p,defender,[p],m.time),true);
  until(m,()=>defender.hp<defender.maxHp);
  assert.deepEqual(m.events.filter(e=>e.kind==='pulse_laser').slice(0,2).map(e=>[e.contact,e.target]),
    [['solid',freight.id],['actor',defender.id]]);
});

for(const [hero,slot] of [['cowboy','q'],['sijidou','primary'],['sijidou','q']]) {
  const spec=HEROES[hero][slot];
  test(`${spec.clip} impacts the actual freight collider`,()=>{
    const {m,p,freight}=fixture(hero), [x,,z]=collider(freight.colliderIds[0]).center;
    place(m,p,x,z-(slot==='q' && hero==='sijidou'?2:4));
    cast(m,slot,{x,y:.55,z});
    until(m,()=>freight.hp<freight.maxHp);
    assert.equal(freight.hp,freight.maxHp-spec.damage);
  });
}
