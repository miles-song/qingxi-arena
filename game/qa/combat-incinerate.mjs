import assert from 'node:assert/strict';
import {test} from 'node:test';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import {createMatch,stepMatch} from '../sim.mjs';
import {FPS,HEROES} from '../rules.mjs';
import {actorEntry,along} from '../targeting.mjs';

function fixture({wall=false,elevated=false}={}) {
  const match=createMatch({layout,seed:73,players:[
    {id:'g',name:'Genos',hero:'genos',team:'north'},
    ...['a','b','c'].map(id=>({id,name:id,hero:'saitama',team:'south'})),
  ]});
  const [source,...targets]=match.players;
  Object.assign(source,{x:0,y:elevated?3:0,z:-7,yaw:0,protectionUntil:0});
  targets.forEach((p,i)=>Object.assign(p,{x:0,y:0,z:-4+i*4,yaw:Math.PI,protectionUntil:0}));
  // Preserve the actual actor and skill code while isolating the line under test.
  const floor=match.world.heightAt;
  match.world.heightAt=(x,z)=>elevated&&z<-6?3:floor(x,z);
  match.world.traceSolid=(from,to,padding=0)=>{
    const z=wall?1-padding:Infinity;
    if(to.z<=z||from.z>=z) return null;
    const t=(z-from.z)/(to.z-from.z);
    return {id:'regression-wall',t,...along(from,to,t)};
  };
  const aim={aimX:0,aimY:1,aimZ:8};
  stepMatch(match,{g:{q:true,...aim}},1/FPS);
  return {match,source,targets};
}
function advance(match,frame) {
  while(match.frame<frame) stepMatch(match,{},1/FPS);
}
function hits(match,id) { return match.events.filter(e=>e.kind==='hit'&&e.target===id); }

test('Incinerate front reaches successive bodies before damage, then repeats at ten-frame intervals',()=>{
  const {match,source,targets}=fixture();
  const spec=HEROES.genos.q;
  advance(match,spec.damageStart);
  assert.equal(source.beam.reach,0);
  assert.equal(match.events.filter(e=>e.kind==='hit').length,0);
  const firstFrames=[];
  for(let frame=spec.damageStart+1;frame<spec.damageEnd;frame++) {
    advance(match,frame);
    const beam=source.beam;
    const start={x:beam.startX,y:beam.startY,z:beam.startZ};
    const end={x:beam.endX,y:beam.endY,z:beam.endZ};
    const length=Math.hypot(end.x-start.x,end.y-start.y,end.z-start.z);
    const front=along(start,end,beam.reach/length);
    for(const p of targets) {
      const events=hits(match,p.id), current=events.filter(e=>Math.round(e.time*FPS)===frame);
      if(current.length) assert.ok(actorEntry(start,front,p,spec.radius)<=1);
    }
  }
  for(const p of targets) {
    const frames=hits(match,p.id).map(e=>Math.round(e.time*FPS));
    assert.ok(frames.length>=4,p.id);
    firstFrames.push(frames[0]);
    assert.ok(frames.slice(1).every((f,i)=>f-frames[i]===spec.periodFrames));
  }
  assert.ok(firstFrames[0]<firstFrames[1]&&firstFrames[1]<firstFrames[2],firstFrames);
  advance(match,spec.damageEnd);
  assert.equal(source.beam,null);
});

test('First wall stops the front and protects actors behind it while allowing piercing before it',()=>{
  const {match,source,targets}=fixture({wall:true});
  advance(match,HEROES.genos.q.damageStart+20);
  assert.equal(source.beam.contact,'solid');
  assert.ok(source.beam.endZ<1);
  assert.ok(hits(match,targets[0].id).length);
  assert.ok(hits(match,targets[1].id).length);
  assert.equal(hits(match,targets[2].id).length,0);
});

test('Pitched downward flame uses the same three-dimensional front for player hits',()=>{
  const {match,source,targets}=fixture({elevated:true});
  advance(match,HEROES.genos.q.damageStart+20);
  assert.ok(source.beam.startY>source.beam.endY+2);
  assert.equal(hits(match,targets[0].id).length,0,'near body below the flame is skipped');
  assert.ok(hits(match,targets[2].id).length,'distant body on the downward ray is hit');
});

test('Incinerate simulation and front snapshots are deterministic',()=>{
  const a=fixture({wall:true}), b=fixture({wall:true});
  advance(a.match,110); advance(b.match,110);
  assert.deepEqual(a.match.events,b.match.events);
  assert.deepEqual(a.match.players.map(p=>[p.hp,p.beam]),b.match.players.map(p=>[p.hp,p.beam]));
});
