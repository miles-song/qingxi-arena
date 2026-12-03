import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath,pathToFileURL} from 'node:url';
import esbuild from '../../characters/node_modules/esbuild/lib/main.js';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import manifest from '../../effects/manifest.json' with {type:'json'};
import {FPS,HEROES,SIMULATION_HZ} from '../rules.mjs';
import {createMatch,snapshotFor,stepMatch} from '../sim.mjs';
import {createWorld} from '../world.mjs';

const {outputFiles:[bundle]} = await esbuild.build({
  stdin:{
    contents:`export {PerspectiveCamera,Scene,Texture,Vector3} from 'three';
      export {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
      export {createActors} from './visuals/actors.mjs';
      export {createBattleEffects} from './visuals/effects.mjs';`,
    resolveDir:fileURLToPath(new URL('../',import.meta.url)),
  },
  nodePaths:[fileURLToPath(new URL('../../characters/node_modules',import.meta.url))],
  bundle:true,format:'esm',platform:'node',write:false,
});
const {PerspectiveCamera,Scene,Texture,Vector3,GLTFLoader,createActors,createBattleEffects} =
  await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString('base64')}`);
const loader = new GLTFLoader();
loader.register(() => ({name:'cpu-showcase-textures',loadTexture:async () => new Texture()}));
async function load(url) {
  const bytes = await readFile(url);
  return loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
}
const modelDir = process.env.QINGXI_QA_MODELS_DIR ? pathToFileURL(resolve(process.env.QINGXI_QA_MODELS_DIR)+'/') :
  new URL('../../characters/public/models/',import.meta.url);
const models = JSON.parse(await readFile(new URL('manifest.json',modelDir),'utf8'));
const definition = models.characters.find(model=>model.id==='saitama');
const hero = {definition,asset:await load(new URL(definition.model.replace(/^models\//,''),modelDir))};
const effects = new Map(await Promise.all(Object.entries(manifest.assets).map(async ([id,asset]) =>
  [id,(await load(new URL(`../../effects/${asset.url}`,import.meta.url))).scene])));
const dt = 1/SIMULATION_HZ;
const types = {surface:'Showcase surfaces',light:'Showcase light'};
const vec = ({x,y,z}) => new Vector3(x,y,z);
const byId = values => new Map(values.map(value=>[value.id,value]));
const close = (a,b,tolerance=2e-5) => assert.ok(Math.abs(a-b)<=tolerance,`${a} vs ${b}, tolerance ${tolerance}`);
const closePosition = (a,b,tolerance=2e-5) => close(vec(a).distanceTo(vec(b)),0,tolerance);

function vertices(mesh) {
  const {geometry} = mesh;
  const count = geometry.drawRange.count;
  if (!count) return [];
  const position = geometry.getAttribute('position'), color = geometry.getAttribute('color');
  let maxIndex = 0;
  for (let i = 0; i < count; i++) maxIndex = Math.max(maxIndex,geometry.index.getX(i));
  return Array.from({length:maxIndex+1},(_,i) => ({
    x:position.getX(i),y:position.getY(i),z:position.getZ(i),a:color.getW(i),
  }));
}

function fixture(t,heroId,{x=6,z=0,yaw=0,ally,pose=false}={}) {
  const render = new Scene();
  const match = createMatch({layout,seed:907,players:[{id:'owner',hero:heroId,team:'north'},
    ...(ally ? [{id:'teammate',hero:'saitama',team:'north'}] : []),
  ]});
  const {world} = match;
  const fx = createBattleEffects(render,manifest,effects,world.heightAt,world);
  const actors = pose ? createActors(render,new Map([['saitama',hero]]),new PerspectiveCamera()) : null;
  const owner = match.byId.get('owner');
  function move(player,x,z) {
    const y = world.heightAt(x,z);
    Object.assign(player,{x,y,z,yaw,groundY:y,protectionUntil:0});
  }
  move(owner,x,z);
  const teammate = match.byId.get('teammate');
  if (teammate) {move(teammate,...ally);teammate.hp -= 130;}
  let current = snapshotFor(match,owner.id), previous = current;
  function advance(frame,input={}) {
    while (match.frame < frame) {
      assert.equal(match.phase,'playing');
      previous = current;
      stepMatch(match,{owner:input},dt);
      current = snapshotFor(match,owner.id);
    }
  }
  function draw(time=current.time,view=current) {
    const before = byId(previous.players), alpha = current.time > previous.time ?
      (time-previous.time)/(current.time-previous.time) : 1;
    actors?.update(view.players,before,alpha,time,owner.id);
    fx.update(view,byId(previous.projectiles),previous.time,time,actors?.actors ?? new Map(),before);
  }
  function start(slot, aim={}) {
    advance(.5,{yaw,aimX:x+Math.sin(yaw)*9,aimY:1,aimZ:z+Math.cos(yaw)*9,...aim,[slot]:true});
  }
  t.after(() => {fx.dispose();actors?.dispose();});
  return {
    render,fx,match,world,owner,teammate,actors,advance,draw,move,start,
    get snapshot(){return current;},
    batch:type=>render.getObjectByName(types[type]),
  };
}

function event(snapshot,kind,test=()=>true) {
  const e = snapshot.events.find(item=>item.kind===kind && test(item));
  assert.ok(e,`missing ${kind}`);
  return e;
}
function maximumRadius(points,center) {
  return Math.max(...points.map(p=>Math.hypot(p.x-center.x,p.z-center.z)));
}
function finite(meshes) {
  return meshes.every(mesh => vertices(mesh).every(p=>Object.values(p).every(Number.isFinite)));
}

test('SeriousPunch paints its front sector from the authored F39 right glove', t => {
  const f = fixture(t,'saitama',{pose:true}), spec = HEROES.saitama.q;
  const marker = spec.markers[0];
  f.start('q');
  f.advance(marker.frame-18);
  f.draw();
  assert.equal(f.batch('light').visible,false);
  f.advance(marker.frame-.5);
  f.draw();
  assert.equal(f.batch('surface').visible,false);
  const winding = vertices(f.batch('light'));
  assert.ok(winding.some(p=>p.a>.4));
  closePosition(winding.at(-2),f.actors.actors.get(f.owner.id).socket(marker.socket));
  f.advance(marker.frame);
  f.draw();
  const hit = event(f.snapshot,'marker',e=>e.name==='heavy_hit');
  const fist = f.actors.actors.get(f.owner.id).socket(marker.socket).clone();
  const light = vertices(f.batch('light'));
  closePosition(light[1],fist);
  assert.ok(light.some(p=>p.a>.45 && vec(p).distanceTo(fist)>.1));
  f.advance(marker.frame+9); f.draw();
  const surface = vertices(f.batch('surface'));
  assert.ok(surface.every(p=>p.z>=hit.z-2e-5));
  close(maximumRadius(surface,hit),spec.range);
  assert.ok(surface.some(p=>p.a>.4));
  assert.ok(!f.render.getObjectByName(`effect-serious-shock-actor-${f.owner.id}-${f.owner.clipStart}-${marker.cues[0]}`));
  f.advance(marker.frame+25.5); f.draw();
  assert.equal(f.batch('light').visible,false);
  assert.equal(f.batch('surface').visible,false);
});

test('SeriousPunch cover stops the forward ground stroke and the airborne front arc', t => {
  const wall = layout.colliders.find(o=>o.id==='WestNorthSpawnScreenCollision');
  const [x,,z] = wall.center, nearFace = z+wall.size[2]*.5;
  const f = fixture(t,'saitama',{x,z:nearFace+1.8,yaw:Math.PI});
  f.start('q');
  f.advance(HEROES.saitama.q.activeFrame+13); f.draw();
  const width = wall.size[0] * .41;
  for (const type of ['surface','light']) {
    const centerline = vertices(f.batch(type)).filter(p=>Math.abs(p.x-x)<width);
    assert.ok(centerline.length>15);
    assert.ok(centerline.every(p=>p.z>=nearFace-.025));
    t.diagnostic(`${type} wall gap ${Math.min(...centerline.map(p=>p.z-nearFace)).toFixed(4)} m`);
  }
});

test('GreenRemedy shows its flight then sends the success burst to the moved ally inside tolerance', t => {
  const f = fixture(t,'sijidou',{ally:[6,8.75]}), spec = HEROES.sijidou.e;
  const release = spec.markers.find(m=>m.name==='heal_seed').frame;
  f.start('e',{aimZ:8.75});
  f.advance(release);
  const launch = event(f.snapshot,'launch');
  assert.equal(launch.target,f.teammate.id);
  assert.ok(Math.hypot(f.teammate.x-f.owner.x,f.teammate.z-f.owner.z)<10);
  f.draw();
  const beanName = `effect-remedy-${launch.projectileId}`;
  closePosition(f.render.getObjectByName(beanName).position,launch);
  f.advance(release+12); f.draw();
  const trail = vertices(f.batch('light'));
  assert.ok(trail.length>20);
  assert.ok(trail.every(p=>p.z<f.teammate.z-1));
  f.move(f.teammate,7.45,8.75);
  f.advance(release+spec.flightFrames); f.draw();
  const impact = event(f.snapshot,'impact'), heal = event(f.snapshot,'heal');
  assert.equal(impact.time,heal.time);
  assert.equal(heal.target,f.teammate.id);
  assert.equal(heal.value,spec.healing);
  const moved = Math.hypot(heal.x-impact.x,heal.z-impact.z);
  assert.ok(moved>1 && moved<spec.radius);
  assert.ok(vertices(f.batch('surface')).every(p=>Math.hypot(p.x-heal.x,p.z-heal.z)<.6));
  assert.ok(!f.render.getObjectByName(beanName));
  f.advance(release+spec.flightFrames+34); f.draw();
  assert.equal(f.batch('surface').visible,false);
});

test('GreenRemedy contact outside the tolerance does not show a successful healing bloom', t => {
  const f = fixture(t,'sijidou',{ally:[6,8]}), spec = HEROES.sijidou.e;
  const release = spec.markers.find(m=>m.name==='heal_seed').frame;
  f.start('e',{aimZ:8});
  f.advance(release+4);
  const hp = f.teammate.hp;
  f.move(f.teammate,6,8+spec.radius+.12);
  f.advance(release+spec.flightFrames); f.draw();
  event(f.snapshot,'impact');
  assert.equal(f.teammate.hp,hp);
  assert.equal(f.snapshot.events.some(e=>e.kind==='heal'),false);
  assert.equal(f.batch('surface').visible,false);
  assert.equal(f.batch('light').visible,true);
  f.advance(release+spec.flightFrames+14); f.draw();
  assert.equal(f.batch('light').visible,false);
});

test('VineGarden stays centered at the planted point and repeats its pulse every 0.75 s', t => {
  const f = fixture(t,'sijidou',{x:-20,z:-12,ally:[-20,-11]}), spec = HEROES.sijidou.q;
  const [plant,bloom] = spec.markers;
  f.start('q');
  f.advance(plant.frame);
  f.draw();
  const place = event(f.snapshot,'marker',e=>e.name===plant.name);
  const seedling = f.render.getObjectByName(`effect-sprout-marker-${place.id}-${plant.cues[0]}`);
  assert.ok(seedling);
  f.advance(bloom.frame);
  const zone = f.snapshot.zones.find(z=>z.kind==='garden');
  close(zone.x,seedling.position.x);
  close(zone.z,seedling.position.z);
  close(zone.z-place.z,.49);
  close(zone.y+.035,seedling.position.y);
  f.draw(zone.born/FPS-dt/3);
  const preparation = vertices(f.batch('surface'));
  assert.ok(preparation.length>0);
  assert.ok(maximumRadius(preparation,zone)<.4,'the pre-bloom trellis does not draw the area');
  const tickPeaks = [];
  for (let tick = 0; tick < 4; tick++) {
    const frame = zone.born + tick*spec.periodFrames;
    f.advance(frame);
    f.draw();
    const coverage = vertices(f.batch('surface')).slice(0,49*7);
    assert.equal(coverage.length,49*7);
    for (const p of coverage) close(p.y,f.world.heightAt(p.x,p.z)+.042,.0002);
    close(maximumRadius(coverage,zone),4);
    const bright = coverage[0].a;
    f.advance(frame+33); f.draw();
    const dim = vertices(f.batch('surface'))[0].a;
    assert.ok(bright>dim+.10);
    tickPeaks.push(frame/FPS);
  }
  for (const [i,time] of tickPeaks.entries()) close(time-tickPeaks[0],i*.75);
  close(zone.expiresAt-zone.born/FPS,3);
  f.advance(zone.born+spec.lifeFrames); f.draw();
  assert.equal(f.batch('surface').visible,false);
  assert.equal(f.batch('light').visible,false);
});

test('RollingCask travels up to 11 m, stops at first cover, then paints its 2.5, 2 and 0.95 m footprints', t => {
  const spec = HEROES.cowboy.q;
  const kick = spec.markers.find(m=>m.name==='kick_cask').frame;
  const open = fixture(t,'cowboy',{x:6,z:0});
  open.start('q');
  open.advance(kick+spec.flightFrames); open.draw();
  const openImpact = event(open.snapshot,'impact');
  close(Math.hypot(openImpact.x-6,openImpact.z),11);
  const openSpill = open.snapshot.zones.find(o=>o.kind==='slow');
  open.draw(open.snapshot.time,{...open.snapshot,zones:[openSpill],events:[]});
  close(maximumRadius(vertices(open.batch('surface')).slice(0,49*7),openSpill),2);
  open.draw(open.snapshot.time,{...open.snapshot,zones:[],events:[openImpact]});
  close(maximumRadius(vertices(open.batch('surface')).slice(0,49*7),openImpact),2.5);
  const wall = layout.colliders.find(o=>o.id==='WestNorthSpawnScreenCollision');
  const [x,,z] = wall.center, face = z+wall.size[2]/2;
  const f = fixture(t,'cowboy',{x,z:face+3,yaw:Math.PI});
  f.start('q');
  f.advance(kick);
  const launch = event(f.snapshot,'launch');
  f.advance(kick+9.5); f.draw();
  const first = f.snapshot.zones[0];
  assert.equal(first.kind,'trail');
  const trail = vertices(f.batch('surface')).slice(0,25*7);
  close(maximumRadius(trail,first),.95);
  const barrel = f.render.getObjectByName(`effect-cask-${launch.projectileId}`);
  closePosition(barrel.position,f.snapshot.projectiles[0]);
  close(barrel.rotation.x,Math.hypot(barrel.position.x-launch.x,barrel.position.z-launch.z)/.26);
  while (!f.snapshot.events.some(e=>e.kind==='impact')) f.advance(f.match.frame+.5);
  const impact = event(f.snapshot,'impact');
  assert.ok(impact.time<launch.time+spec.flightFrames/FPS);
  close(impact.z,face,.001);
  f.draw(impact.time-dt/2);
  assert.ok(f.render.getObjectByName(barrel.name),'interpolated travel ends at contact time');
  f.draw();
  assert.ok(!f.render.getObjectByName(barrel.name));
  const slow = f.snapshot.zones.find(o=>o.kind==='slow');
  closePosition(slow,{...impact,y:f.world.heightAt(impact.x,impact.z)});
  assert.equal(slow.radius,2);
  assert.ok(f.batch('light').visible);
  f.advance(Math.ceil(slow.expiresAt*FPS)+1);
  f.draw();
  assert.equal(f.batch('surface').visible,false);
  assert.equal(f.batch('light').visible,false);
});

test('The shared footprint refreshes immediately when its breakable cover is destroyed',t => {
  const world = createWorld(layout), render = new Scene();
  const fx = createBattleEffects(render,manifest,effects,world.heightAt,world);
  t.after(()=>fx.dispose());
  const crate = layout.colliders.find(c=>c.id==='EastNorthPowerCrateCollision');
  const [x,,z] = crate.center, face = z+crate.size[2]/2;
  const event = {id:1,time:1,kind:'marker',clip:'SeriousPunch',name:'heavy_hit',
    source:'caster',x,y:world.heightAt(x,face+2),z:face+2,yaw:Math.PI};
  const snapshot = {time:1.2,players:[{id:'caster',hero:'saitama'}],events:[event],zones:[]};
  const surface = render.getObjectByName(types.surface);
  function draw(state) {
    fx.update({...snapshot,crates:[{state}]},new Map(),1.18,1.19,new Map(),new Map());
    return Math.min(...vertices(surface).filter(p=>Math.abs(p.x-x)<.04).map(p=>p.z));
  }
  assert.ok(draw('intact')>=face-.01);
  world.setColliderEnabled(crate.id,false);
  assert.ok(draw('destroyed')<face-1.5);
});

test('Showcase batches share geometry across frames, honor visibility, and release resources', t => {
  const world = createWorld(layout), render = new Scene();
  const fx = createBattleEffects(render,manifest,effects,world.heightAt,world);
  const surface = render.getObjectByName(types.surface), light = render.getObjectByName(types.light);
  const players = Array.from({length:6},(_,i)=>({id:`caster${i}`,hero:'cowboy'}));
  const zones = players.flatMap((p,i) => Array.from({length:9},(_,j) => ({
    id:`cask${i}-${j}`,source:p.id,kind:j===8?'slow':'trail',x:6+i,z:j-4,y:0,
    radius:j===8?2:.95,born:(j+1)*7,expiresAt:2,
  })));
  const events = players.map((p,i) => ({id:i,source:p.id,kind:'impact',projectileKind:'cask',
    x:6+i,y:.27,z:4,time:1}));
  const snapshot = {time:1.1,players,zones,events};
  const draw = (view,time) => fx.update(view,new Map(),view.time-dt,time,new Map(),new Map());
  draw(snapshot,1.1);
  assert.equal(fx.count(),60);
  assert.deepEqual(render.getObjectByName('Battle effects').children,[surface,light]);
  assert.ok(finite([surface,light]));
  assert.ok(vertices(surface).length < surface.geometry.attributes.position.count);
  const start = vertices(surface), startLight = vertices(light);
  draw(snapshot,1.16);
  draw(snapshot,1.1);
  assert.deepEqual(vertices(surface),start);
  assert.deepEqual(vertices(light),startLight);
  t.diagnostic(`${start.length + startLight.length} vertices, ${(surface.geometry.drawRange.count+light.geometry.drawRange.count)/3} triangles`);
  const stale = {id:'hidden-flight',kind:'cask',source:players[0].id,yaw:0,startX:6,startY:.27,startZ:0,x:6,y:.27,z:2};
  fx.update({...snapshot,time:1.2,players:[],zones:[],events:[{...events[0],time:1.2,projectileId:stale.id}]},
    new Map([[stale.id,stale]]),1.1,1.15,new Map(),new Map());
  assert.equal(render.getObjectByName('effect-cask-hidden-flight'),undefined);
  draw({time:1.2,players:[],zones:[],events:[]},1.2);
  assert.equal(fx.count(),0);
  assert.equal(surface.visible,false);
  assert.equal(light.visible,false);
  fx.clear();
  const single = {...events[0],x:6,z:0};
  draw({...snapshot,zones:[],events:[single]},1.11);
  close(maximumRadius(vertices(surface).slice(0,49*7),single),2.5);
  let released = 0;
  for (const mesh of [surface,light]) for (const resource of [mesh.geometry,mesh.material])
    resource.addEventListener('dispose',()=>released++);
  fx.dispose();
  assert.equal(released,4);
  assert.equal(render.getObjectByName('Battle effects'),undefined);
});
