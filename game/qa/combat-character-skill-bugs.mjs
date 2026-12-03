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

const beam = HEROES.genos.q;
const {outputFiles:[bundle]} = await esbuild.build({
  stdin:{
    contents:`export {Group,PerspectiveCamera,Scene,Vector3} from 'three';
      export {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
      export {createBattleEffects} from './visuals/effects.mjs';
      export {createChaseCamera} from './visuals/camera.mjs';`,
    resolveDir:fileURLToPath(new URL('../',import.meta.url)),
  },
  bundle:true,write:false,platform:'node',format:'esm',
  nodePaths:[fileURLToPath(new URL('../../characters/node_modules',import.meta.url))],
});
const {Group,PerspectiveCamera,Scene,Vector3,GLTFLoader,createBattleEffects,createChaseCamera} =
  await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString('base64')}`);

function battle(hero, targets = 0) {
  return createMatch({layout, players:[
    {id:'caster', name:'Caster', hero, team:'north'},
    ...Array.from({length:targets}, (_, i) => ({
      id:`target${i}`, name:`Target ${i}`, hero:'saitama', team:'south',
    })),
  ]});
}

function place(match, player, x, z, yaw) {
  const y = match.world.heightAt(x,z);
  Object.assign(player,{x,y,z,yaw,groundY:y,protectionUntil:0});
}

function advance(match, frame) {
  stepMatch(match,{},(frame-match.frame)/FPS);
  assert.equal(match.frame,frame);
}

for (const id of ['southVaultCollision','WestNorthPowerCrateCollision']) {
  for (const gap of [.36,.50,1]) {
    test(`Incinerate damages ${id} at ${gap} m when flame already touches it at release`, () => {
      const match = battle('genos');
      const [source] = match.players;
      const collider = layout.colliders.find(c => c.id === id);
      const target = [...match.bases,...match.crates].find(c => c.colliderId === id);
      const [x,,z] = collider.center;
      const side = Math.sign(z);
      const facing = side > 0 ? 0 : Math.PI;
      place(match,source,x,z-side*(collider.size[2]/2+gap),facing);
      stepMatch(match,{caster:{q:true,yaw:facing,aimX:x,aimY:source.y+1.4,aimZ:z}});
      advance(match,beam.damageStart-.5);
      assert.equal(target.hp,target.maxHp);
      advance(match,beam.damageStart);
      assert.equal(source.beam?.contact,'solid');
      assert.equal(source.beam.reach,0);
      assert.equal(target.hp,target.maxHp-beam.damage,`gap ${gap} m`);
      advance(match,beam.damageStart+beam.periodFrames-.5);
      assert.equal(target.hp,target.maxHp-beam.damage);
      advance(match,beam.damageStart+beam.periodFrames);
      assert.equal(target.hp,target.maxHp-2*beam.damage);
      advance(match,beam.damageEnd);
      assert.equal(source.beam,null);
      if (target.kind === 'crate') assert.equal(target.state,'destroyed');
      else assert.equal(target.hp,target.maxHp-7*beam.damage);
    });
  }
}

test('Incinerate reaches two players before an actual market crate and stops before the third', () => {
  const m = battle('genos',3);
  const [caster, near, middle, behind] = m.players;
  for (const [p,z] of [[caster,-2.6],[near,-.8],[middle,1.8],[behind,5.8]]) {
    place(m,p,0,z,p===caster ? 0 : Math.PI);
  }
  stepMatch(m,{caster:{q:true,aimX:0,aimY:1.4,aimZ:12}});
  advance(m,beam.damageStart+20);
  const {startX,startY,startZ,endX,endY,endZ,contact} = caster.beam;
  assert.equal(contact,'solid');
  const expected = m.world.traceSolid({x:startX,y:startY,z:startZ},{x:0,y:1.4,z:12},beam.radius);
  assert.equal(expected.id,'SouthMarketFreightCollision');
  assert.ok(Math.hypot(endX-expected.x,endY-expected.y,endZ-expected.z)<1e-8);
  const hits = p => m.events.filter(e=>e.kind==='hit' && e.target===p.id);
  const nearHits = hits(near), middleHits = hits(middle);
  assert.ok(nearHits.length>=2 && middleHits.length>=2);
  assert.ok(nearHits[0].time<middleHits[0].time);
  assert.equal(hits(behind).length,0);
  assert.equal(behind.hp,behind.maxHp);
});

test('Incinerate resolves guard activation and withdrawal before first contact in either player order', () => {
  const guard = HEROES.saitama.e, firstContact = beam.damageStart+.5;
  for (const [guardFrame, guarding] of [[guard.activeFrame,true],[guard.recoveryFrame,false]]) {
    for (const reverse of [false,true]) {
      const match = battle('genos',1);
      const [caster, target] = match.players;
      place(match,caster,6,0,0);
      place(match,target,6,1.25,Math.PI);
      if (reverse) match.players.reverse();
      const strike = Math.max(guardFrame,firstContact);
      while (match.frame<strike) {
        stepMatch(match,{
          caster:{q:match.frame===strike-firstContact,aimX:6,aimY:caster.y+1.4,aimZ:12},
          target0:{e:match.frame===strike-guardFrame},
        });
      }
      const hit = match.events.find(e=>e.kind==='hit' && e.target===target.id);
      assert.equal(hit?.time,strike/FPS);
      assert.equal(hit.value,Math.round(beam.damage*(guarding ? guard.damageMultiplier : 1)));
      assert.equal(target.guard,guarding);
    }
  }
});

test('VineGarden preview, GLB sprout and heal/damage share the same point on the caster side of a wall', async t => {
  const spec = HEROES.sijidou.q, [plant, bloom] = spec.markers;
  const match = battle('sijidou',2);
  const [caster, near, behind] = match.players;
  const wall = layout.colliders.find(c=>c.id==='WestNorthSpawnScreenCollision');
  const [x,,z] = wall.center;
  const face = z+wall.size[2]/2;
  place(match,caster,x,face+.36,Math.PI);
  place(match,near,x,face+2.4,0);
  place(match,behind,x,z-wall.size[2]/2-.9,0);
  caster.hp -= 29;
  const aim = {yaw:Math.PI,aimX:x,aimY:0,aimZ:z};
  const [footprint] = previewSkill({hero:caster.hero,slot:'q',player:caster,aim,world:match.world}).shapes;
  assert.ok(footprint.center.z>face);
  assert.ok(footprint.boundary.every(p=>p.z>=face-1e-8));
  assert.ok(footprint.boundary.some(p=>p.z>face+3));

  stepMatch(match,{caster:{...aim,q:true}});
  advance(match,plant.frame);
  const seed = match.events.find(e=>e.kind==='marker' && e.name==='plant');
  assert.deepEqual(seed.plant,footprint.center);
  const bytes = await readFile(new URL(`../../effects/${effects.assets.sprout.url}`,import.meta.url));
  const asset = await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  const scene = new Scene();
  const fx = createBattleEffects(scene,effects,new Map([['sprout',asset.scene]]),match.world.heightAt,match.world);
  t.after(()=>fx.dispose());
  const snapshot = snapshotFor(match,caster.id);
  fx.update(snapshot,new Map(),snapshot.time,snapshot.time,new Map(),new Map());
  const sprout = scene.getObjectByName(`effect-sprout-marker-${seed.id}-${plant.cues[0]}`);
  assert.deepEqual(sprout?.position.toArray(),[seed.plant.x,seed.plant.y+.035,seed.plant.z]);
  advance(match,bloom.frame);
  const zone = match.zones.find(z=>z.kind==='garden');
  assert.deepEqual({x:zone.x,y:zone.y,z:zone.z},seed.plant);
  assert.equal(caster.hp,caster.maxHp-29+spec.healing);
  assert.equal(near.hp,near.maxHp-spec.damage);
  assert.equal(behind.hp,behind.maxHp);
});

test('mouse look changes the actual Three.js view and reticle while a real wall compresses the camera', () => {
  const match = battle('genos');
  const [caster] = match.players;
  const wall = layout.colliders.find(c=>c.id==='WestNorthSpawnScreenCollision');
  const [x,,z] = wall.center;
  place(match,caster,x,z+wall.size[2]/2+.36,0);
  const camera = new PerspectiveCamera(55,16/9,.055,150);
  const root = new Group(), model = new Group();
  root.position.set(caster.x,caster.y,caster.z);
  root.add(model);
  const actors = new Map([[caster.id,{root,model,alive:true,height:HEROES.genos.height}]]);
  const chase = createChaseCamera(camera,match.world);
  chase.update(caster,actors,match.players,1/120);
  assert.ok(chase.stats().obstructionDistance<.5);
  const prior = camera.getWorldDirection(new Vector3());
  chase.look(40,-22);
  const aim = chase.getAim();
  chase.update(caster,actors,match.players,1/120);
  const after = camera.getWorldDirection(new Vector3());
  assert.equal(aim.viewYaw,-.1);
  assert.ok(Math.abs(Math.asin(after.y)-(-.14+22*.0024))<1e-12);
  assert.ok(after.distanceTo(prior)>.1);
  assert.ok(chase.stats().obstructionDistance<.5);
  const focus = new Vector3(aim.aimX,aim.aimY,aim.aimZ).sub(camera.position);
  assert.ok(focus.cross(after).length()<1e-10);
});
