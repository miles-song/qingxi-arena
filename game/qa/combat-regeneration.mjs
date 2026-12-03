import assert from 'node:assert/strict';
import {test} from 'node:test';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import {createMatch, snapshotFor, stepMatch} from '../sim.mjs';
import {FPS, RULES, SIMULATION_HZ} from '../rules.mjs';

function match() {
  const game=createMatch({layout,players:[
    {id:'tank',hero:'saitama',team:'south'}, {id:'mage',hero:'cowboy',team:'north'},
  ]});
  Object.assign(game.players[0],{x:7,y:0,z:0,hp:50,protectionUntil:0});
  Object.assign(game.players[1],{x:16,y:0,z:0,protectionUntil:0});
  return game;
}
function ticks(game,n,inputs={}) {
  for (let i=0;i<n;i++) stepMatch(game,inputs,1/SIMULATION_HZ);
}

test('an injured moving hero regenerates after four quiet seconds and never exceeds max HP',()=>{
  const game=match(), tank=game.players[0], heal=Math.round(tank.maxHp*RULES.regenFraction);
  ticks(game,RULES.regenDelay*SIMULATION_HZ-1,{tank:{mz:.4}});
  assert.equal(tank.hp,50);
  ticks(game,1);
  assert.equal(tank.hp,50+heal);
  ticks(game,SIMULATION_HZ-1);
  assert.equal(tank.hp,50+heal);
  ticks(game,1);
  assert.equal(tank.hp,50+2*heal);
  ticks(game,15*SIMULATION_HZ);
  assert.equal(tank.hp,tank.maxHp);
  assert.equal(snapshotFor(game,'tank').players[0].regenAtFrame,undefined);
});

test('an attack that misses resets the delay, movement after its recovery does not',()=>{
  const game=match(), tank=game.players[0];
  ticks(game,(RULES.regenDelay-.2)*SIMULATION_HZ);
  ticks(game,1,{tank:{primary:true,yaw:Math.PI}});
  while(tank.action) ticks(game,1);
  ticks(game,RULES.regenDelay*SIMULATION_HZ-1);
  assert.equal(tank.hp,50);
  ticks(game,1);
  assert.equal(tank.hp,50+Math.round(tank.maxHp*RULES.regenFraction));
});

test('poison pulses interrupt passive healing at the threshold and restart it after the last tick',()=>{
  const game=match(), [tank,mage]=game.players;
  ticks(game,(RULES.regenDelay-.5)*SIMULATION_HZ);
  game.zones.push({id:'test-pool',kind:'pool',team:mage.team,source:mage.id,x:tank.x,y:0,z:tank.z,
    born:game.frame,expiresAt:(game.frame+FPS)/FPS,life:FPS,period:FPS/2,radius:2,damage:4,slowSeconds:0});
  ticks(game,SIMULATION_HZ/2);
  assert.equal(tank.hp,46);
  ticks(game,SIMULATION_HZ/2);
  assert.equal(tank.hp,42);
  ticks(game,RULES.regenDelay*SIMULATION_HZ-1);
  assert.equal(tank.hp,42);
  ticks(game,1);
  assert.equal(tank.hp,42+Math.round(tank.maxHp*RULES.regenFraction));
});
