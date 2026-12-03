import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import esbuild from '../../characters/node_modules/esbuild/lib/main.js';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import effects from '../../effects/manifest.json' with {type:'json'};
import {createMatch, snapshotFor, stepMatch} from '../sim.mjs';
import {FPS, HEROES} from '../rules.mjs';
import {previewSkill} from '../skill-targeting.mjs';

const spec = HEROES.sijidou.q;
const [plant, bloom] = spec.markers;
const freight = layout.colliders.find(c=>c.id==='SouthMarketFreightCollision');
const breakable = layout.colliders.find(c=>c.id==='WestNorthPowerCrateCollision');
const boxTop = box => box.center[1]+box.size[1]/2;
const position = ({x,y,z}) => ({x,y,z});
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-8,`${a} differs from ${b}`);
const {outputFiles:[bundle]} = await esbuild.build({
  stdin:{
    contents:`export {Scene} from 'three';
      export {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
      export {createSkillPreview} from './visuals/skill-preview.mjs';
      export {createShowcaseEffects} from './visuals/showcase-effects.mjs';
      export {createBattleEffects} from './visuals/effects.mjs';`,
    resolveDir:fileURLToPath(new URL('../',import.meta.url)),
  },
  bundle:true,write:false,platform:'node',format:'esm',
  nodePaths:[fileURLToPath(new URL('../../characters/node_modules',import.meta.url))],
});
const {Scene,GLTFLoader,createSkillPreview,createShowcaseEffects,createBattleEffects} =
  await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString('base64')}`);

function gardenMatch(map=layout, targets=[]) {
  return createMatch({layout:map,players:[
    {id:'gardener',name:'Gardener',hero:'sijidou',team:'north'},
    ...targets,
  ]});
}

function place(m, player, x, z, y=m.world.heightAt(x,z), yaw=0) {
  Object.assign(player,{x,y,z,yaw,groundY:y,protectionUntil:0});
}

function preview(m) {
  const [player] = m.players;
  return previewSkill({hero:player.hero,slot:'q',player,world:m.world}).shapes[0];
}

function advance(m, frame) {
  stepMatch(m,{},(frame-m.frame)/FPS);
  assert.equal(m.frame,frame);
}

function planted(m) {
  return m.events.find(e=>e.kind==='marker' && e.name==='plant');
}

function garden(m) {
  return m.zones.find(z=>z.kind==='garden');
}

function drawGarden(m, fx, scene, phase) {
  fx.begin(snapshotFor(m,m.players[0].id));
  if (phase==='preparation') fx.gardenPreparation(planted(m),.2);
  else fx.vineGarden(garden(m),.05);
  fx.finish();
  const {attributes,index,drawRange} = scene.getObjectByName('Showcase surfaces').geometry;
  const used = new Set(Array.from({length:drawRange.count},(_,i)=>index.getX(i)));
  // The active surface starts with 49 radial rows, then nine bamboo segments.
  // Leaves that extend across a box edge are naturally occluded by the box.
  const supportVertices = phase==='active' ? 49*7 + 9*7*2 : Infinity;
  return [...used].filter(i=>i<supportVertices).map(i=>({
    x:attributes.position.getX(i),y:attributes.position.getY(i),z:attributes.position.getZ(i),
  }));
}

for (const box of layout.colliders.filter(c=>c.role==='breakable' || /MarketFreightCollision$/.test(c.id))) {
  test(`VineGarden selects the real support on ${box.id}`, () => {
    const m = gardenMatch(), [player] = m.players;
    const [x,,z] = box.center, top = boxTop(box);
    place(m,player,x,z,top);
    player.hp -= 50;
    const initialHP = player.hp;
    const shape = preview(m);
    close(shape.center.y,top);
    close(shape.center.z,z+spec.plantOffset);
    assert.ok(shape.boundary.some(p=>Math.hypot(p.x-x,p.z-z)>2));
    stepMatch(m,{gardener:{q:true}});
    advance(m,plant.frame);
    assert.deepEqual(planted(m).plant,shape.center);
    advance(m,bloom.frame);
    assert.deepEqual(position(garden(m)),shape.center);
    assert.equal(player.airborne,false);
    assert.equal(player.hp,initialHP+spec.healing);
  });
}

for (const direction of [1,-1]) {
  test(`VineGarden follows the slope at the terrace join (heading ${direction})`, () => {
    const m = gardenMatch(), [player] = m.players, yaw = direction===1 ? 0 : Math.PI;
    const x = -20, z = -6-direction*.17;
    place(m,player,x,z,m.world.heightAt(x,z),yaw);
    const expectedZ = z+direction*spec.plantOffset;
    const shape = preview(m);
    close(shape.center.z,expectedZ);
    close(shape.center.y,m.world.heightAt(x,expectedZ));
    assert.ok(shape.boundary.some(p=>p.y>2.39));
    assert.ok(shape.boundary.some(p=>p.y<2.15));
    stepMatch(m,{gardener:{q:true}});
    advance(m,bloom.frame);
    assert.deepEqual(position(garden(m)),shape.center);
  });
}

test('VineGarden facing off a freight lip clamps before the drop instead of sowing below the box', () => {
  const m = gardenMatch(), [player] = m.players;
  const [x,,z] = freight.center, edge = z+freight.size[2]/2;
  const top = boxTop(freight);
  place(m,player,x,edge-.12,top);
  player.hp -= 28;
  const shape = preview(m);
  close(shape.center.y,top);
  assert.ok(shape.center.z>=player.z && shape.center.z<=edge);
  assert.ok(shape.boundary.some(p=>p.z>edge && p.y<1));
  stepMatch(m,{gardener:{q:true}});
  advance(m,bloom.frame);
  assert.deepEqual(position(garden(m)),shape.center);
  assert.equal(player.hp,player.maxHp-28+spec.healing);
});

test('VineGarden chooses box or ground based on the planted point when the caster overhangs a freight lip', () => {
  for (const [yaw,onBox] of [[0,false],[Math.PI,true]]) {
    const m = gardenMatch(), [player] = m.players;
    const [x,,z] = freight.center;
    const edge = z+freight.size[2]/2, top = boxTop(freight);
    place(m,player,x,edge+.15,top,yaw);
    const shape = preview(m);
    close(shape.center.y,onBox ? top : m.world.heightAt(shape.center.x,shape.center.z));
    assert.equal(shape.center.z<edge,onBox);
    stepMatch(m,{gardener:{q:true}});
    advance(m,bloom.frame);
    assert.equal(player.airborne,false,'the capsule still overlaps the box');
    assert.deepEqual(position(garden(m)),shape.center);
  }
});

test('VineGarden on freight heals on top and hits on the open side while a raised wall occludes the far side', () => {
  const wallZ = 5.5;
  const map = {...layout,colliders:[...layout.colliders,{
    id:'GardenTestCover',role:'cover',shape:'box',center:[0,1.3,wallZ],size:[4,2.6,.20],
  }]};
  const m = gardenMatch(map,[
    {id:'ally',hero:'sijidou',team:'north'},
    {id:'open',hero:'saitama',team:'south'},
    {id:'behind',hero:'saitama',team:'south'},
  ]);
  const [player,ally,open,behind] = m.players;
  place(m,player,0,4,boxTop(freight));
  place(m,ally,1,4,boxTop(freight));
  place(m,open,0,2);
  place(m,behind,0,6.35);
  ally.hp -= 50;
  const shape = preview(m);
  assert.ok(shape.boundary[24].z<wallZ);
  assert.ok(shape.boundary[0].z<1);
  stepMatch(m,{gardener:{q:true}});
  advance(m,bloom.frame);
  assert.equal(ally.hp,ally.maxHp-50+spec.healing);
  assert.equal(open.hp,open.maxHp-spec.damage);
  assert.equal(behind.hp,behind.maxHp);
});

for (const when of ['before bloom','after bloom']) {
  test(`destroying a planted crate ${when} moves the same garden to the lower support`, t => {
    const m = gardenMatch(layout,[{id:'breaker',hero:'genos',team:'south'}]);
    const [player,breaker] = m.players;
    const [x,,z] = breakable.center, top = boxTop(breakable);
    const crate = m.crates.find(c=>c.colliderId===breakable.id);
    const phase = when==='before bloom' ? 'preparation' : 'active';
    place(m,player,x,z,top);
    place(m,breaker,x,z+3,m.world.heightAt(x,z+3),Math.PI);
    player.hp -= 70;
    crate.hp = 30;
    stepMatch(m,{gardener:{q:true}});
    advance(m,when==='before bloom'?plant.frame:bloom.frame);
    const anchor = planted(m).plant;
    const prior = garden(m);
    close(anchor.y,top);
    const scene = new Scene(), fx = createShowcaseEffects(scene,m.world);
    t.after(()=>fx.dispose());
    const nearAnchor = () => drawGarden(m,fx,scene,phase)
      .filter(p=>Math.hypot(p.x-anchor.x,p.z-anchor.z)<.095);
    const raised = nearAnchor();
    stepMatch(m,{breaker:{e:true,yaw:Math.PI,aimX:x,aimY:.65,aimZ:z}});
    while (crate.state!=='destroyed' && m.frame<bloom.frame+spec.periodFrames)
      stepMatch(m,{});
    const broken = m.events.find(e=>e.kind==='crate_break' && e.target===crate.id);
    assert.equal(broken?.time,m.time);
    assert.equal(m.frame<bloom.frame,when==='before bloom');
    const newPoint = {...anchor,y:m.world.heightAt(anchor.x,anchor.z)};
    if (prior) assert.deepEqual(position(prior),newPoint);
    const lowered = nearAnchor();
    advance(m,bloom.frame+spec.periodFrames);
    assert.equal(crate.state,'destroyed');
    const active = garden(m);
    assert.equal(active.born,bloom.frame);
    assert.equal(active.expiresAt,(bloom.frame+spec.lifeFrames)/FPS);
    if (prior) assert.equal(active.id,prior.id);
    assert.deepEqual(position(active),newPoint);
    assert.deepEqual(m.events.filter(e=>e.kind==='heal' && e.source===player.id && e.target===player.id)
      .map(e=>e.time),[bloom.frame/FPS,(bloom.frame+spec.periodFrames)/FPS]);
    assert.ok(raised.length && lowered.length);
    const minY = points => Math.min(...points.map(p=>p.y));
    assert.ok(Math.abs((minY(raised)-minY(lowered))-(top-newPoint.y))<1e-5,
      'the actual surfaces near the planted point should move down by the lost support height');
  });
}

test('VineGarden preview vertices actually use freight height beside close cover', t => {
  const map = {...layout,colliders:[...layout.colliders,{
    id:'GardenPreviewWall',role:'cover',shape:'box',center:[0,1.4,4.75],size:[4,2.8,.16],
  }]};
  const m = gardenMatch(map), [player] = m.players;
  place(m,player,0,4,boxTop(freight));
  const shape = preview(m);
  assert.ok(shape.boundary.some(p=>p.y===boxTop(freight) && p.z>4.5));
  const scene = new Scene();
  const drawn = createSkillPreview(scene,m.world);
  t.after(()=>drawn.dispose());
  drawn.draw({clip:spec.clip,shapes:[shape]});
  const {attributes,drawRange} = scene.getObjectByName('SkillPreview').geometry;
  let onBox = 0, onGround = 0;
  for (let i=0;i<drawRange.count;i++) {
    const x=attributes.position.getX(i), y=attributes.position.getY(i), z=attributes.position.getZ(i);
    const expected = shape.heightAt(x,z);
    assert.ok(Math.abs(y-expected-.055)<1e-5);
    if (expected>=boxTop(freight)-1e-5) onBox++;
    else onGround++;
  }
  assert.ok(onBox>0 && onGround>0);
});

for (const phase of ['preparation','active']) {
  test(`The actual trellis ${phase} geometry stays above the freight support`, t => {
    const m = gardenMatch(), [player] = m.players;
    const [x,,z] = freight.center, top = boxTop(freight);
    place(m,player,x,z,top);
    stepMatch(m,{gardener:{q:true}});
    advance(m,phase==='preparation' ? plant.frame : bloom.frame);
    const scene = new Scene(), fx = createShowcaseEffects(scene,m.world);
    t.after(()=>fx.dispose());
    const points = drawGarden(m,fx,scene,phase);
    const onBox = points.filter(p=>Math.abs(p.x-x)<freight.size[0]/2 && Math.abs(p.z-z)<freight.size[2]/2);
    assert.ok(onBox.length>0,'the visible surface geometry reaches the actual crate');
    const below = onBox.filter(p=>p.y<top+.015);
    assert.equal(below.length,0,`${below.length} vertices penetrate the crate top at ${top} m`);
  });
}

test('The actual GLB sprout follows a crate down between planting and bloom', async t => {
  const m = gardenMatch(layout,[{id:'breaker',hero:'genos',team:'south'}]);
  const [player,breaker] = m.players;
  const [x,,z] = breakable.center, top = boxTop(breakable);
  const crate = m.crates.find(c=>c.colliderId===breakable.id);
  crate.hp = 30;
  place(m,player,x,z,top);
  place(m,breaker,x,z+3,m.world.heightAt(x,z+3),Math.PI);
  stepMatch(m,{gardener:{q:true}});
  advance(m,plant.frame);
  const marker = planted(m);
  const loader = new GLTFLoader();
  const assets = new Map(await Promise.all(['sprout','muzzle'].map(async id=>{
    const bytes = await readFile(new URL(`../../effects/${effects.assets[id].url}`,import.meta.url));
    const {scene} = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
    return [id,scene];
  })));
  const scene = new Scene();
  const fx = createBattleEffects(scene,effects,assets,m.world.heightAt,m.world);
  t.after(()=>fx.dispose());
  const draw = () => {
    const snapshot = snapshotFor(m,player.id);
    fx.update(snapshot,new Map(),snapshot.time,snapshot.time,new Map(),new Map());
    return scene.getObjectByName(`effect-sprout-marker-${marker.id}-${plant.cues[0]}`).position;
  };
  assert.deepEqual(position(draw()),{...marker.plant,y:top+.035});
  stepMatch(m,{breaker:{e:true,yaw:Math.PI,aimX:x,aimY:.65,aimZ:z}});
  advance(m,bloom.frame-.5);
  assert.equal(crate.state,'destroyed');
  assert.deepEqual(position(draw()),{...marker.plant,y:m.world.heightAt(marker.plant.x,marker.plant.z)+.035});
});
