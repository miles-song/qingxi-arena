import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import effects from '../../effects/manifest.json' with {type:'json'};
import {FPS,HEROES,SIMULATION_HZ} from '../rules.mjs';
import {createMatch,snapshotFor,stepMatch} from '../sim.mjs';
import {previewSkill} from '../skill-targeting.mjs';

const spec = HEROES.cowboy.primary;
const tick = 1/SIMULATION_HZ;
const tickFrames = FPS/SIMULATION_HZ;
const impactFrame = spec.activeFrame + spec.flightFrames;
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const horizontalDistance = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);

const require = createRequire(new URL('../../characters/package.json',import.meta.url));
const {outputFiles:[bundle]} = require('esbuild').buildSync({
  stdin:{contents:`export {createSkillPreview} from './visuals/skill-preview.mjs';
    export {createBattleEffects} from './visuals/effects.mjs';
    export {Scene} from 'three';
    export {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';`,
    resolveDir:fileURLToPath(new URL('../',import.meta.url))},
  bundle:true,write:false,platform:'node',format:'esm',
  nodePaths:[fileURLToPath(new URL('../../characters/node_modules',import.meta.url))],
});
const {createSkillPreview,createBattleEffects,Scene,GLTFLoader} =
  await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString('base64')}`);

const loader = new GLTFLoader();
const effectAssets = new Map(await Promise.all(['pool','spill'].map(async id => {
  const bytes = await readFile(new URL(`../../effects/${effects.assets[id].url}`,import.meta.url));
  const {scene} = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  return [id,scene];
})));

function fixture(x,z,aimX,aimZ,aimY) {
  const m = createMatch({layout,players:[{id:'me',hero:'cowboy',team:'south'}]});
  const p = m.players[0];
  const yaw = Math.atan2(aimX-x,aimZ-z);
  Object.assign(p,{x,y:m.world.heightAt(x,z),z,yaw});
  const aim = {yaw,aimX,aimY,aimZ};
  const preview = (point=aim,committed=false) =>
    previewSkill({hero:p.hero,slot:'primary',player:p,aim:point,committed,world:m.world});
  return {m,p,aim,preview};
}

const crateCollider = layout.colliders.find(c=>c.id==='WestNorthPowerCrateCollision');
const [crateX,,crateZ] = crateCollider.center;
const cases = [
  ['open max range',6,0,6,40,4,false],
  ['opposite and oblique aim',-7,6,-6,-30,1,false],
  ['uphill on the north ramp',-20,-16,-20,-7,2.13,false],
  ['downhill from the terrace',-20,-5,-20,-12,0.8,false],
  ['vertical terrace lip',-14.6,1,-24,1,6,true],
  ['stone spawn screen',-2.85,-18.45,-2.85,-26.45,1.4,true],
  ['tea stall canopy',-3,-8.4,-3,-16.4,2.5,true],
  ['intact power crate',crateX,crateZ+2.8,crateX,crateZ,1.3,true],
  ['lob over low freight',0,7,0,1,1.7,false],
  ['point-blank vertical aim',6,0,6,0,-0.5,false],
  ['outer arena boundary',27.8,0,40,0,1,false],
];

for (const [name,x,z,aimX,aimZ,aimY,elevated] of cases) {
  test(`BottleLob preview matches the authority at ${name}`, () => {
    const {m,p,aim,preview} = fixture(x,z,aimX,aimZ,aimY);
    const result = preview();
    const [path,area] = result.shapes;
    stepMatch(m,{me:{...aim,primary:true}},tick);
    while (m.frame < impactFrame && !m.events.some(e=>e.kind==='impact')) stepMatch(m,{},tick);
    const launch = m.events.find(e => e.kind==='launch');
    const impact = m.events.find(e => e.kind==='impact');
    const pool = m.zones.find(z => z.kind==='pool');
    assert.ok(launch && impact && pool);
    assert.ok(distance(launch,path.points[0])<1e-9);
    assert.ok(distance(impact,path.points.at(-1))<1e-9);
    assert.ok(distance(pool,area.center)<1e-9);
    assert.equal(area.radius,spec.pool.radius);
    assert.equal(impact.time*FPS < impactFrame,elevated);
    assert.equal(impact.y-pool.y > .5,elevated);
    const reach = Math.hypot(launch.aimX-p.x,launch.aimZ-p.z);
    assert.ok(reach<=spec.range+1e-9);
    if (name==='open max range') assert.ok(Math.abs(reach-spec.range)<1e-9);

    const scene = new Scene();
    const fx = createBattleEffects(scene,effects,effectAssets,m.world.heightAt);
    try {
      fx.update({time:m.time,players:[],zones:[pool],projectiles:[],events:[impact]},
        new Map(),m.time-tick,m.time,new Map(),new Map());
      const splash = scene.getObjectByName(`effect-spill-event-${impact.id}`);
      const puddle = scene.getObjectByName(`effect-pool-${pool.id}`);
      assert.ok(splash.children.length && puddle.children.length);
      assert.ok(distance(splash.position,path.points.at(-1))<1e-9);
      assert.ok(horizontalDistance(puddle.position,area.center)<1e-9);
      assert.ok(Math.abs(puddle.position.y-area.center.y-.04)<1e-9);
    } finally { fx.dispose(); }

    if (elevated) {
      const view = createSkillPreview(scene,m.world);
      try {
        view.draw(result);
        const {attributes,drawRange} = scene.getObjectByName('SkillPreview').geometry;
        const vertices = Array.from({length:drawRange.count},(_,i)=>({
          x:attributes.position.getX(i), y:attributes.position.getY(i), z:attributes.position.getZ(i),
          opacity:attributes.color.getW(i),
        }));
        // The high-opacity dot at the centre of the impact marker sits just
        // outside the contact. A floor-projected circle cannot satisfy this.
        const dot = vertices.filter(v=>v.opacity>.95).slice(-6);
        assert.equal(dot.length,6);
        const center = dot.reduce((a,v)=>({x:a.x+v.x/6,y:a.y+v.y/6,z:a.z+v.z/6}),{x:0,y:0,z:0});
        assert.ok(distance(center,impact)<.019);
      } finally { view.dispose(); }
    }
  });
}

test('BottleLob no longer impacts the power crate after its collider is disabled', () => {
  const {m,aim,preview} = fixture(crateX,crateZ+2.8,crateX,crateZ,1.3);
  const intact = preview().shapes[0].points.at(-1);
  const crate = m.crates.find(c=>c.colliderId===crateCollider.id);
  Object.assign(crate,{hp:0,state:'destroyed'});
  m.world.setColliderEnabled(crate.colliderId,false);
  const [path,area] = preview().shapes;
  assert.ok(Math.abs(intact.y-(crateCollider.center[1]+crateCollider.size[1]/2))<.001);
  assert.ok(intact.y-path.points.at(-1).y>1);
  stepMatch(m,{me:{...aim,primary:true}},tick);
  stepMatch(m,{},impactFrame/FPS);
  const impact = m.events.find(e=>e.kind==='impact');
  const pool = m.zones.find(z=>z.kind==='pool');
  assert.ok(distance(impact,path.points.at(-1))<1e-9);
  assert.ok(distance(pool,area.center)<1e-9);
});

test('BottleLob keeps the released max-range point as the cowboy backs away during windup', () => {
  const {m,p,aim,preview} = fixture(6,0,6,40,4);
  const [,heldArea] = preview().shapes;
  const later = {mz:-1,yaw:Math.PI,aimX:5,aimY:0,aimZ:-6};
  stepMatch(m,{me:{...later,...aim,primary:true}},tick);
  while (m.frame < spec.activeFrame-tickFrames) stepMatch(m,{me:later},tick);
  const windup = snapshotFor(m,p.id).players[0].castState;
  assert.equal(windup.phase,'windup');
  assert.equal(windup.aimZ,spec.range);
  const lastPreview = preview(windup,true).shapes[0].points.at(-1);
  stepMatch(m,{me:later},tick);
  const launch = m.events.find(e=>e.kind==='launch');
  const shot = preview(windup,true).shapes[0].points;
  assert.ok(p.z<-1.5);
  assert.equal(launch.aimZ,windup.aimZ);
  assert.ok(distance(launch,shot[0])<1e-9);
  stepMatch(m,{},spec.flightFrames/FPS);
  const impact = m.events.find(e=>e.kind==='impact');
  const pool = m.zones.find(z=>z.kind==='pool');
  assert.ok(distance(impact,shot.at(-1))<1e-9);
  assert.ok(distance(impact,lastPreview)<1e-9);
  assert.ok(distance(pool,heldArea.center)<.0001);
});

test('BottleLob keeps the mouse heading when the shoulder reticle clips a wall beside the player', () => {
  const {m,p,aim} = fixture(-2.85,-18.45,-2.85,-19.05,1.4);
  const heading = Math.PI / 2;
  const input = {...aim,yaw:heading};
  stepMatch(m,{me:{...input,primary:true}},tick);
  while (m.frame < spec.activeFrame) {
    stepMatch(m,{me:input},tick);
    assert.equal(p.yaw,heading);
  }
  const launch = m.events.find(e=>e.kind==='launch');
  assert.equal(p.yaw,heading);
  assert.equal(launch.yaw,Math.atan2(aim.aimX-p.x,aim.aimZ-p.z));
  assert.equal(launch.aimX,aim.aimX);
  assert.equal(launch.aimZ,aim.aimZ);
});
