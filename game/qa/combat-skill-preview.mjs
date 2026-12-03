import assert from 'node:assert/strict';
import {test} from 'node:test';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import {createMatch,stepMatch,snapshotFor} from '../sim.mjs';
import {HEROES,FPS} from '../rules.mjs';
import {previewSkill} from '../skill-targeting.mjs';

const combatX=6;

function stage(hero) {
  const m=createMatch({layout,players:[{id:'me',hero,team:'north'},{id:'ally',hero:'saitama',team:'north'},{id:'foe',hero:'genos',team:'south'}]});
  const [p,ally,foe]=m.players;
  for (const [u,x,z] of [[p,combatX,0],[ally,combatX+1,4],[foe,combatX,6]]) Object.assign(u,{x,y:m.world.heightAt(x,z),z,protectionUntil:0,yaw:0});
  ally.hp-=40;
  const aim={aimX:combatX,aimY:0.95,aimZ:6,yaw:0};
  const view=()=>snapshotFor(m,p.id).players.find(u=>u.id===p.id);
  const preview=(slot,move={})=>previewSkill({hero,slot,player:p,aim,move,world:m.world,players:snapshotFor(m,p.id).players,zones:m.zones});
  const run=(n,input={})=>{for(let i=0;i<n;i++)stepMatch(m,{me:input},1/FPS);};
  return {m,p,ally,foe,aim,view,preview,run};
}

for(const hero of Object.keys(HEROES)) for(const slot of ['e','shift','q']) {
  test(`${hero} ${slot}: preview has no side effects; cast and recovery prevent replay`,()=>{
    const {m,foe,aim,view,preview,run}=stage(hero), spec=HEROES[hero][slot];
    if(spec.moveStart!==undefined) Object.assign(foe,{x:combatX+4,y:m.world.heightAt(combatX+4,foe.z)});
    const before=snapshotFor(m,null), prediction=preview(slot,{mx:1,mz:0});
    assert.ok(prediction.shapes.length>0);
    assert.deepEqual(snapshotFor(m,null),before);
    assert.ok(view().availableSkills[slot]);
    run(1,{...aim,mx:1,[slot]:true});
    const casting=view().castState;
    assert.equal(casting.phase,'windup');assert.equal(casting.slot,slot);assert.equal(casting.clip,prediction.clip);assert.equal(casting.issuedAt,0);
    const spam={...aim,mx:1,shift:true,e:true,q:true,primary:true,jump:true};
    run(Math.round(casting.activeAt*FPS)-1,spam);assert.equal(view().castState.phase,'active');
    run(Math.round((casting.recoveryAt-casting.activeAt)*FPS),spam);assert.equal(view().castState.phase,'recovery');
    assert.ok(Object.values(view().availableSkills).every(v=>v===false));
    run(Math.round((casting.readyAt-casting.recoveryAt)*FPS),spam); assert.equal(view().castState.phase,'ready');
    assert.equal(m.events.filter(e=>e.kind==='cast').length,1);
    assert.equal(m.frame,(spec.anticipationFrames??0)+spec.endFrame);
    if(spec.moveStart!==undefined) {
      const end=prediction.shapes[0].points.at(-1);
      assert.ok(Math.hypot(view().x-end.x,view().z-end.z)<1e-8);
    }
  });
}

test('release availability checks level, stun, death and cooldown on the authority',()=>{
  for (const condition of ['lockedLevel','stunned','dead','cooldown']) {
    const {p,m,view,run}=stage('genos');
    if(condition==='lockedLevel')p.level=0;
    if(condition==='stunned')p.stunUntil=5;
    if(condition==='dead'){p.alive=false;p.respawnAt=120;}
    if(condition==='cooldown')p.ready.e=120;
    assert.equal(view().availableSkills.e,false,condition);run(10,{e:true});
    assert.equal(m.events.filter(e=>e.kind==='cast').length,0,condition);
  }
});

test('predicted cask contact, trail, bottle spill and seed trajectory match the stepped authority',()=>{
  for(const [hero,slot] of [['cowboy','q'],['cowboy','primary'],['sijidou','primary'],['genos','e']]) {
    const {m,aim,preview,run}=stage(hero);const spec=HEROES[hero][slot];
    const pred=preview(slot), path=pred.shapes.find(s=>s.kind==='path');run(1,{...aim,[slot]:true});run(spec.endFrame+spec.flightFrames);
    const impact=m.events.find(e=>e.kind==='impact');assert.ok(impact);
    const end=path.points.at(-1);
    assert.ok(Math.hypot(impact.x-end.x,impact.y-end.y,impact.z-end.z)<1e-8);
    if(slot==='q')assert.ok(pred.shapes.some(s=>s.effect==='slow'));
  }
});

test('heal chooses same visible reachable ally; remote detonation filters by owner and range',()=>{
  const h=stage('sijidou');assert.equal(h.preview('e').targetId,h.ally.id);
  h.run(25,{...h.aim,e:true});assert.equal(h.m.projectiles[0].target,h.ally.id);
  h.ally.hp=h.ally.maxHp;assert.equal(h.preview('e').targetId,null);
  const c=stage('cowboy');c.m.zones.push(...[[4,'me'],[6,'ally'],[20,'me']].map(([z,source])=>({source,x:combatX,y:0,z,radius:2})));
  const shapes=c.preview('e').shapes;assert.equal(shapes.length,1);assert.equal(shapes[0].center.z,4);assert.equal(shapes[0].radius,2.5);
});

test('beam preview hits cover, guard covers a forward semicircle, scout covers the full radius',()=>{
  const g=stage('genos');const wall=layout.colliders.find(c=>c.id==='WestNorthSpawnScreenCollision');
  Object.assign(g.p,{x:wall.center[0],z:wall.center[2]+3});Object.assign(g.aim,{yaw:Math.PI,aimX:g.p.x,aimZ:g.p.z-6,aimY:1});
  const predicted=g.preview('q').shapes[0].points.at(-1);g.run(33,{...g.aim,q:true});
  assert.ok(Math.hypot(predicted.x-g.p.beam.endX,predicted.y-g.p.beam.endY,predicted.z-g.p.beam.endZ)<1e-8);
  const guard=stage('saitama').preview('e').shapes[0], bell=stage('sijidou').preview('shift').shapes[0];
  assert.equal(guard.angle,Math.PI);assert.equal(bell.radius,13);assert.equal(bell.angle,Math.PI*2);
  const garden=stage('sijidou'), circle=garden.preview('q').shapes[0];garden.run(60,{q:true,...garden.aim});
  assert.equal(circle.center.z,garden.m.zones[0].z);assert.equal(circle.radius,garden.m.zones[0].radius);
});

test('all three jet variations expose their clip throughout the six anticipation frames',()=>{
  for(const [mx,clip] of [[-1,'JetLeft'],[0,'JetBack'],[1,'JetRight']]) {
    const {aim,run,view}=stage('genos');
    run(1,{...aim,mx,shift:true});
    assert.equal(view().castState.clip,clip);
    assert.equal(view().castState.phase,'windup');
    run(4);
    assert.equal(view().castState.clip,clip);
    run(1);
    assert.equal(view().clip,clip);
    assert.equal(view().castState.phase,'active');
  }
});

test('omitting aimY produces level fire from each Genos release socket in preview and simulation',()=>{
  for (const slot of ['primary','e','q']) {
    const {m,p,foe,run}=stage('genos');
    foe.alive=false;
    const aim={aimX:p.x,aimZ:p.z+10,yaw:0};
    const {shapes}=previewSkill({hero:p.hero,slot,player:p,aim,world:m.world});
    assert.ok(shapes.every(({points})=>points[0].y===points.at(-1).y));
    run(1,{...aim,[slot]:true});
    run(HEROES.genos[slot].activeFrame);
    if (slot==='q') {
      assert.equal(p.beam.startY,p.beam.endY);
    } else if (slot==='e') {
      const shot=m.projectiles[0];
      assert.equal(shot.startY,shot.aimY);
    } else {
      const pulse=m.events.find(event=>event.kind==='pulse_laser');
      assert.ok(pulse);
      assert.equal(pulse.startY,pulse.endY);
    }
  }
});
