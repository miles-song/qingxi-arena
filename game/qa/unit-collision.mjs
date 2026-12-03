import assert from 'node:assert/strict';
import {test} from 'node:test';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import {createMatch, stepMatch, snapshotFor} from '../sim.mjs';
import {moveUnits} from '../unit-collision.mjs';
import {FPS, HEROES, RULES, SIMULATION_HZ} from '../rules.mjs';

const dt = 1/SIMULATION_HZ;
const flat = {
  bounds:{minX:-20,maxX:20,minZ:-30,maxZ:30},
  navigation:{agentRadius:RULES.radius,agentHeight:1.81,stepHeight:0.28},
  surfaces:[{id:'floor',walkable:true,shape:'box',kind:'lane',center:[0,0,0],size:[40,60],walkableTopY:0}],
  colliders:[], concealment:[], resources:[], replaceables:[],
  objectives:['north','south'].map((team,i) => ({
    id:team,team,position:[0,0,i ? 25 : -25],height:2,footprint:[2,2],
  })),
  spawns:['north','south'].flatMap((team,j) => [0,1,2].map(i => ({
    team,position:[(i-1)*2,0,j ? 24 : -24],facingYaw:j ? 180 : 0,
  }))),
  spawnZones:['north','south'].map((team,i) => ({team,center:[0,0,i ? 24 : -24],size:[10,8]})),
};

function match({sameTeam=false,hero='saitama',other=hero,world=flat}={}) {
  const m = createMatch({layout:structuredClone(world),players:[
    {id:'a',name:'A',hero,team:'north'},
    {id:'b',name:'B',hero:other,team:sameTeam ? 'north' : 'south'},
  ]});
  const [a,b] = m.players;
  Object.assign(a,{x:0,y:0,z:-2,yaw:0,protectionUntil:0});
  Object.assign(b,{x:0,y:0,z:2,yaw:Math.PI,protectionUntil:0});
  return {m,a,b};
}

function checkVolume(m) {
  for (const a of m.players) for (const b of m.players) {
    if (String(a.id) >= String(b.id) || !a.alive || !b.alive) continue;
    if (a.y >= b.y+HEROES[b.hero].height-1e-7 || b.y >= a.y+HEROES[a.hero].height-1e-7) continue;
    assert.ok(Math.hypot(a.x-b.x,a.z-b.z) >= a.radius+b.radius-1e-7,
      `overlap ${a.id}/${b.id} at ${m.time}`);
  }
  for (const p of m.players) for (const n of [p.x,p.y,p.z,p.vx,p.vy,p.vz]) assert.ok(Number.isFinite(n));
}

function advance(m,count,inputs={}) {
  for (let i=0;i<count;i++) {
    stepMatch(m,typeof inputs === 'function' ? inputs(i) : inputs,dt);
    checkVolume(m);
  }
}

test('holding forward at the spawn wall stops once, then strafing slides along its face',() => {
  const wall=layout.colliders.find(c=>c.id==='WestSouthSpawnScreenCollision');
  const face=wall.center[2]-wall.size[2]/2;
  for (const hero of Object.keys(HEROES)) {
    const {m,a}=match({hero,world:layout});
    Object.assign(a,{x:wall.center[0],z:face-1.8,y:0,groundY:0,bodyYaw:0,yaw:0});
    const states=[], positions=[];
    for (let i=0;i<200;i++) {
      stepMatch(m,{a:{mz:1,yaw:0}},dt);
      if (a.locomotion!==states.at(-1)) states.push(a.locomotion);
      if (states.length>1) positions.push(a.z);
    }
    assert.deepEqual(states,['Run','Idle'],hero);
    assert.ok(Math.abs(face-a.radius-a.z)<.000002,hero);
    assert.ok(Math.max(...positions)-Math.min(...positions)<.000002,hero);
    const x=a.x;
    advance(m,43,{a:{mx:1,mz:1,yaw:0}});
    assert.ok(a.x>x+.4 && Math.abs(face-a.radius-a.z)<.000002,hero);
    advance(m,20,{a:{mz:-1,yaw:0}});
    assert.ok(a.z<face-a.radius-.08,hero);
  }
});

test('all four hero dimensions block allied and enemy head-on crossings without drift or order advantage',() => {
  for (const hero of Object.keys(HEROES)) for (const sameTeam of [false,true]) {
    const normal = match({hero,sameTeam}), reversed = match({hero,sameTeam});
    reversed.m.players.reverse();
    const input = {a:{mz:1},b:{mz:-1}};
    advance(normal.m,600,input);
    advance(reversed.m,600,input);
    assert.ok(Math.abs(normal.a.z+RULES.radius)<1e-7);
    assert.ok(Math.abs(normal.b.z-RULES.radius)<1e-7);
    assert.equal(normal.a.vz,0);
    assert.equal(normal.b.vz,0);
    for (const id of ['a','b']) {
      const a=normal.m.byId.get(id),b=reversed.m.byId.get(id);
      assert.deepEqual([a.x,a.y,a.z,a.vx,a.vz],[b.x,b.y,b.z,b.vx,b.vz]);
    }
  }
});

test('an idle body remains in place and glancing contact preserves tangential sliding',() => {
  const {m,a,b} = match();
  b.z=0;
  advance(m,240,{a:{mz:1}});
  assert.ok(Math.abs(a.z+2*RULES.radius)<1e-7);
  assert.equal(b.z,0);
  assert.equal(a.locomotion,'Idle');
  advance(m,240,{a:{mx:0.6,mz:0.8}});
  assert.ok(a.x>2 && a.z>2);
  assert.deepEqual([b.x,b.z],[0,0]);
});

test('simultaneous diagonal crossing and a moving queue stay separated after swapping array order',() => {
  for (const queue of [false,true]) {
    const first=match(),second=match();
    for (const {a,b} of [first,second]) {
      Object.assign(a,{x:queue ? 0 : -2,z:queue ? -1 : -2});
      Object.assign(b,{x:queue ? 0 : 2,z:queue ? 0 : -2});
    }
    second.m.players.reverse();
    const inputs=queue ? {a:{mz:1},b:{mz:0.6}} : {a:{mx:1,mz:1},b:{mx:-1,mz:1}};
    advance(first.m,240,inputs);
    advance(second.m,240,inputs);
    for (const id of ['a','b']) {
      const a=first.m.byId.get(id),b=second.m.byId.get(id);
      assert.deepEqual([a.x,a.z],[b.x,b.z]);
    }
    if (queue) assert.ok(first.a.z>0 && first.b.z>1);
  }
});

test('continuous relative sweeps reject arbitrarily long displacements and release dead bodies',() => {
  const {m,a,b}=match();
  moveUnits(m.world,m.players,new Map([['a',{dx:0,dz:15}],['b',{dx:0,dz:-15}]]));
  checkVolume(m);
  assert.ok(Math.abs(a.z+RULES.radius)<1e-7);
  assert.ok(Math.abs(b.z-RULES.radius)<1e-7);
  b.alive=false;
  moveUnits(m.world,m.players,new Map([['a',{dx:0,dz:3}]]));
  assert.ok(a.z>b.z+1);
});

test('Charge contacts one enemy without passing or pushing it and preserves authored markers',() => {
  const {m,a,b}=match();
  a.z=-3;
  b.z=0;
  advance(m,240,{a:{shift:true}});
  assert.ok(Math.abs(a.z+2*RULES.radius)<1e-7);
  assert.equal(b.z,0);
  const hits=m.events.filter(e=>e.kind==='hit' && e.source===a.id && e.target===b.id);
  assert.equal(hits.length,1);
  assert.equal(b.hp,b.maxHp-HEROES.saitama.shift.damage);
  const cast=m.events.find(e=>e.kind==='cast' && e.source===a.id);
  const expected=HEROES.saitama.shift.markers.map(marker=>[marker.name,marker.frame]);
  assert.deepEqual(m.events.filter(e=>e.kind==='marker' && e.source===a.id).map(e=>
    [e.name,Math.round((e.time-cast.time)*FPS)]),expected);
});

test('Genos jets and DrunkenStep collide with teammates during displacement windows',() => {
  for (const hero of ['genos','cowboy']) {
    const {m,a,b}=match({hero,sameTeam:true});
    Object.assign(a,{x:-2,z:0,yaw:hero==='genos' ? 0 : Math.PI/2});
    Object.assign(b,{x:0,z:0});
    advance(m,200,{a:{shift:true,mx:1}});
    assert.ok(a.x<=-2*RULES.radius+1e-7);
    assert.deepEqual([b.x,b.z],[0,0]);
  }
});

test('vertically separated cylinders cross, while partial height overlap blocks',() => {
  for (const y of [0.7,1.75,1.81,3]) {
    const {m,a,b}=match({hero:'sijidou',other:'genos'});
    a.y=y;
    a.airborne=true;
    moveUnits(m.world,m.players,new Map([['a',{dx:0,dz:6}]]));
    if (y < HEROES.genos.height) assert.ok(a.z<=b.z-2*RULES.radius+1e-7);
    else assert.ok(Math.abs(a.z-4)<1e-7);
    checkVolume(m);
  }
});

test('falling onto an idle fighter lands on its top and leaving it resumes gravity',() => {
  const {m,a,b}=match({hero:'genos',other:'sijidou'});
  Object.assign(a,{x:0,y:3,z:0,airborne:true,fall:true,airStart:-1});
  Object.assign(b,{x:0,z:0});
  advance(m,100);
  assert.ok(Math.abs(a.y-HEROES.sijidou.height)<1e-7);
  assert.equal(a.airborne,false);
  assert.equal(b.y,0);
  advance(m,120,{a:{mx:1}});
  assert.ok(a.x>1);
  assert.equal(a.y,0);
});

test('stacked falling bodies give the same height and landing state with reversed player order',() => {
  const first=match({hero:'genos',other:'sijidou'}),second=match({hero:'genos',other:'sijidou'});
  for (const {a,b} of [first,second]) {
    Object.assign(a,{z:0,y:3.3,airborne:true,fall:true,airStart:-1,vy:-2});
    Object.assign(b,{z:0,y:1.6,airborne:true,fall:true,airStart:-1,vy:-2});
  }
  second.m.players.reverse();
  advance(first.m,160);
  advance(second.m,160);
  for (const id of ['a','b']) {
    const a=first.m.byId.get(id),b=second.m.byId.get(id);
    assert.deepEqual([a.x,a.y,a.z,a.vy,a.airborne],[b.x,b.y,b.z,b.vy,b.airborne]);
  }
});

test('a jump cannot rise through an overlapping fighter underside',() => {
  const {m,a,b}=match();
  Object.assign(a,{z:0,airborne:true,airStart:-1,vy:5});
  Object.assign(b,{z:0,y:HEROES.saitama.height+0.1,airborne:true,airStart:-1,vy:0});
  advance(m,10);
  assert.ok(a.y+HEROES.saitama.height<=b.y+1e-7);
});

test('coincident six-player spawn and occupied respawn resolve safely and deterministically',() => {
  const make=() => createMatch({layout:structuredClone(flat),players:Array.from({length:6},(_,i)=>({
    id:String(i),name:String(i),hero:Object.keys(HEROES)[i%4],team:i<3 ? 'north' : 'south',
  }))});
  const first=make(),second=make();
  for (const m of [first,second]) for (const p of m.players) Object.assign(p,{x:0,z:0});
  second.players.reverse();
  advance(first,1);
  advance(second,1);
  for (const id of first.byId.keys()) {
    const a=first.byId.get(id),b=second.byId.get(id);
    assert.deepEqual([a.x,a.z],[b.x,b.z]);
  }
  const dead=first.players[0],occupant=first.players[1];
  Object.assign(occupant,{x:dead.spawn.position[0],z:dead.spawn.position[2]});
  Object.assign(dead,{alive:false,respawnAt:first.frame+0.5});
  advance(first,1);
  assert.equal(dead.alive,true);
});

test('wall-pinned blocking bodies remain outside scenery throughout repeated Charge',() => {
  const custom=structuredClone(flat);
  custom.colliders=[{id:'wall',role:'cover',center:[1,1,0],size:[1,2,8]}];
  const {m,a,b}=match({world:custom});
  Object.assign(a,{x:-3,z:0,yaw:Math.PI/2});
  Object.assign(b,{x:0.5-RULES.radius,z:0});
  advance(m,720,{a:{shift:true,mx:1}});
  assert.ok(b.x<=0.5-RULES.radius+1e-7);
  assert.ok(a.x<=b.x-2*RULES.radius+1e-7);
  const wallFace=0.5-RULES.radius;
  for (const p of [a,b]) assert.ok(p.x<=wallFace+1e-7);
});

test('spawn overlap beside a terrace separates on the available side without crossing its face',() => {
  const custom=structuredClone(flat);
  custom.surfaces.push({
    id:'terrace',walkable:true,kind:'raised-side-lane',shape:'box',
    center:[0,2.4,0],size:[2,8],walkableTopY:2.4,
  });
  const {m,a,b}=match({world:custom});
  Object.assign(a,{x:1.35,z:0});
  Object.assign(b,{x:1.45,z:0});
  advance(m,1);
  for (const p of [a,b]) {
    assert.ok(p.x>=1.35-1e-7);
    assert.equal(p.y,0);
  }
  // At the edge, the high actor's feet clear the shorter actor's head.
  Object.assign(a,{x:0.95,y:2.4,z:0});
  Object.assign(b,{x:1.5,y:0,z:0});
  advance(m,1);
  assert.equal(a.y,2.4);
  assert.equal(b.y,0);
  assert.ok(Math.hypot(a.x-b.x,a.z-b.z)<2*RULES.radius);
});

test('overlap in a narrow corridor resolves along the free axis and every body stays within walls',() => {
  const custom=structuredClone(flat);
  custom.colliders=[-1,1].map(sign => ({
    id:String(sign),role:'cover',center:[sign*0.95,1,0],size:[1,2,8],
  }));
  const {m,a,b}=match({world:custom});
  Object.assign(a,{x:-0.05,z:0});
  Object.assign(b,{x:0.05,z:0});
  advance(m,1);
  assert.ok(Math.abs(a.x)<=0.1+1e-7 && Math.abs(b.x)<=0.1+1e-7);
  assert.ok(Math.abs(a.z-b.z)>0.6);
});

test('real arena six-player movement remains scenery-safe and replays exactly',() => {
  const make=() => createMatch({layout,seed:777,players:Array.from({length:6},(_,i)=>({
    id:String(i),name:String(i),hero:Object.keys(HEROES)[i%4],team:i<3 ? 'north' : 'south',
  }))});
  const first=make(),second=make();
  for (let frame=0;frame<1200;frame++) {
    const inputs=Object.fromEntries(first.players.map((p,i) => [p.id,{
      mx:Math.sin(frame*0.013+i),mz:Math.cos(frame*0.017+i),
      jump:frame%211===i*7,shift:frame%719===i*9,yaw:i*Math.PI/3,
    }]));
    advance(first,1,inputs);
    advance(second,1,inputs);
  }
  assert.deepEqual(snapshotFor(first,null),snapshotFor(second,null));
});

test('six densely packed movers stay separated across repeated high-speed multi-contact sweeps',() => {
  const m=createMatch({layout:structuredClone(flat),players:Array.from({length:6},(_,i)=>({
    id:String(i),name:String(i),hero:Object.keys(HEROES)[i%4],team:i<3 ? 'north' : 'south',
  }))});
  for (const [i,p] of m.players.entries()) {
    p.x=Math.cos(i*Math.PI/3)*0.8;
    p.z=Math.sin(i*Math.PI/3)*0.8;
  }
  for (let tick=0;tick<720;tick++) {
    const moves=new Map(m.players.map((p,i) => {
      const targetX=Math.cos(tick*0.11+i*1.3)*1.5,targetZ=Math.sin(tick*0.13+i*1.1)*1.5;
      return [p.id,{dx:(targetX-p.x)*0.2,dz:(targetZ-p.z)*0.2}];
    }));
    moveUnits(m.world,m.players,moves);
    checkVolume(m);
  }
});

test('a wall-constrained touching pair cannot starve independent movers in the real arena',() => {
  const bodies=[
    {id:'north0',hero:'cowboy',x:-15.493842842655289,y:0,z:16.60642177712043},
    {id:'north1',hero:'genos',x:14.088029818931195,y:0,z:-16.450074036414204},
    {id:'north2',hero:'saitama',x:14.215898576330542,y:0,z:-17.13829607971211},
    {id:'south0',hero:'saitama',x:-0.6725475208389741,y:0.004,z:12.642374655382092},
    {id:'south1',hero:'genos',x:13.678575264278411,y:0,z:-7.654141628046859},
    {id:'south2',hero:'sijidou',x:0.0547848979601252,y:0.004,z:23.025803431010118},
  ];
  const deltas=[
    {dx:0,dz:0},
    {dx:0.0015767198353615446,dz:-0.0004190845360786008},
    {dx:-0.005949233325984989,dz:-0.0006843480066148242},
    {dx:0.0007211451248880316,dz:-0.006586216439306323},
    {dx:0.001437672723373381,dz:-0.006904114355604629},
    {dx:0,dz:0},
  ];
  const moves=new Map(bodies.map((body,i)=>[body.id,deltas[i]]));
  const make=() => {
    const m=createMatch({layout,players:bodies.map(body=>({
      ...body,name:body.id,team:body.id.startsWith('north') ? 'north' : 'south',
    }))});
    for (const body of bodies) Object.assign(m.byId.get(body.id),body);
    return m;
  };
  const first=make(),second=make(),independent=make();
  second.players.reverse();
  independent.players=independent.players.filter(body=>!['north1','north2'].includes(body.id));
  for (let tick=0;tick<120;tick++) {
    for (const m of [first,second,independent]) {
      moveUnits(m.world,m.players,moves);
      checkVolume(m);
    }
    for (const id of ['south0','south1']) {
      const a=first.byId.get(id),b=independent.byId.get(id);
      assert.ok(Math.hypot(a.x-b.x,a.z-b.z)<1e-8,`${id} lost independent movement at tick ${tick}`);
      if (tick===0) {
        const start=bodies.find(body=>body.id===id),delta=moves.get(id);
        assert.ok(Math.abs(a.x-start.x-delta.dx)<1e-8);
        assert.ok(Math.abs(a.z-start.z-delta.dz)<1e-8);
      }
    }
    for (const {id} of bodies) {
      const a=first.byId.get(id),b=second.byId.get(id);
      assert.deepEqual([a.x,a.y,a.z],[b.x,b.y,b.z]);
    }
  }
});
