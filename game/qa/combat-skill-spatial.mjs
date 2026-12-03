import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath,pathToFileURL} from 'node:url';
import esbuild from '../../characters/node_modules/esbuild/lib/main.js';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import effects from '../../effects/manifest.json' with {type:'json'};
import {FPS,HEROES,SIMULATION_HZ} from '../rules.mjs';
import {createMatch,snapshotFor,stepMatch} from '../sim.mjs';

const {outputFiles:[bundle]} = await esbuild.build({
  stdin:{
    contents:`export {Box3,PerspectiveCamera,Scene,Texture,Vector3} from 'three';
      export {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
      export {createActors} from './visuals/actors.mjs';
      export {createBattleEffects} from './visuals/effects.mjs';`,
    resolveDir:fileURLToPath(new URL('../',import.meta.url)),
  },
  nodePaths:[fileURLToPath(new URL('../../characters/node_modules',import.meta.url))],
  bundle:true,format:'esm',platform:'node',write:false,
});
const {Box3,PerspectiveCamera,Scene,Texture,Vector3,GLTFLoader,createActors,createBattleEffects} =
  await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString('base64')}`);
const loader = new GLTFLoader();
loader.register(() => ({name:'cpu-skill-textures',loadTexture:async () => new Texture()}));
async function load(url) {
  const bytes = await readFile(url);
  return loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
}
const modelDir = process.env.QINGXI_QA_MODELS_DIR ? pathToFileURL(resolve(process.env.QINGXI_QA_MODELS_DIR)+'/') :
  new URL('../../characters/public/models/',import.meta.url);
const models = JSON.parse(await readFile(new URL('manifest.json',modelDir),'utf8'));
const heroes = new Map(await Promise.all(models.characters.map(async definition =>
  [definition.id,{definition,asset:await load(new URL(definition.model.replace(/^models\//,''),modelDir))}])));
const assets = new Map(await Promise.all(Object.entries(effects.assets).map(async ([id,asset]) =>
  [id,(await load(new URL(`../../effects/${asset.url}`,import.meta.url))).scene])));

const dt = 1/SIMULATION_HZ;
const vec = ({x,y,z}) => new Vector3(x,y,z);
const yawAxis = new Vector3(0,1,0);
const close = (a,b,tolerance=1e-6) => assert.ok(
  Math.abs(a-b)<tolerance, `${a} vs ${b}, tolerance ${tolerance}`);
const near = (a,b,tolerance=1e-6) => assert.ok(
  vec(a).distanceTo(vec(b))<tolerance, `${vec(a).toArray()} vs ${vec(b).toArray()}, tolerance ${tolerance}`);
const horizontal = ({x,z}) => new Vector3(x,0,z);
const localSocket = (actor,name) => actor.socket(name).clone().sub(actor.root.position)
  .applyAxisAngle(yawAxis,-actor.root.rotation.y);
const effectWidth = asset => {
  const {x,z} = new Box3().setFromObject(assets.get(asset)).getSize(new Vector3());
  return Math.max(x,z);
};
const keyed = values => new Map(values.map(value=>[value.id,value]));

function fixture(t,hero,{x=6,z=0,aimX=x,aimY=1,aimZ=z+9,foe,ally}={}) {
  const scene = new Scene(), actors = createActors(scene,heroes,new PerspectiveCamera());
  const match = createMatch({layout,seed:31,players:[{id:'source',hero,team:'north'},
    ...(ally ? [{id:'ally',hero:'saitama',team:'north'}] : []),
    ...(foe ? [{id:'foe',hero:'saitama',team:'south'}] : []),
  ]});
  const {world} = match, fx = createBattleEffects(scene,effects,assets,world.heightAt);
  const yaw = Math.atan2(aimX-x,aimZ-z), aim = {yaw,aimX,aimY,aimZ};
  function place(player, px, pz, rotation) {
    const y = world.heightAt(px,pz);
    Object.assign(player,{x:px,y,z:pz,yaw:rotation,groundY:y,protectionUntil:0});
  }
  const player = match.byId.get('source');
  place(player,x,z,yaw);
  if (foe) place(match.byId.get('foe'),...foe,Math.PI+yaw);
  if (ally) {
    const injured = match.byId.get('ally');
    place(injured,...ally,yaw);
    injured.hp -= 70;
  }
  let current = snapshotFor(match,player.id), previous = current;
  function advance(frame,input={}) {
    while (match.frame < frame) {
      assert.equal(match.phase,'playing','match ended before the requested test frame');
      previous = current;
      stepMatch(match,{source:input},dt);
      current = snapshotFor(match,player.id);
    }
  }
  function draw(time=current.time) {
    const playerMap = keyed(previous.players);
    const alpha = current.time === previous.time ? 1 : (time-previous.time)/(current.time-previous.time);
    actors.update(current.players,playerMap,alpha,time,player.id);
    fx.update(current,keyed(previous.projectiles),previous.time,time,actors.actors,playerMap);
    return actors.actors.get(player.id);
  }
  const event = (kind,check=()=>true) => current.events.find(item=>item.kind===kind && check(item));
  const node = (asset,id) => scene.getObjectByName(`effect-${asset}-${id}`);
  const cue = (asset,id) => node(asset,`actor-${player.id}-${player.clipStart}-${id}`);
  const markerCue = (asset,marker,index=0) => node(asset,
    `marker-${event('marker',e=>e.name===marker.name).id}-${marker.cues[index]}`);
  t.after(() => {fx.dispose();actors.dispose();});
  return {scene,world,match,player,aim,advance,draw,event,node,cue,markerCue,
    start(slot,move={}) {advance(.5,{...aim,...move,[slot]:true});draw();},
    get snapshot() {return current;},
  };
}

for (const [hero,kit] of Object.entries(HEROES)) {
  test(`${hero} binds every kit cue to a real glTF clip, marker and socket`, () => {
    const {asset} = heroes.get(hero), sockets = new Set(['Root','Chest','Foot.R','Foot.L']);
    asset.scene.traverse(node => {if (node.userData.socket) sockets.add(node.userData.socket);});
    const clips = [...Object.values(kit).filter(spec=>spec.clip).map(spec=>spec.clip),
      ...(hero==='genos' ? ['JetLeft','JetRight'] : [])];
    for (const clip of clips) {
      const animation = asset.animations.find(clipData=>clipData.name===clip);
      const timeline = effects.heroes[hero][clip];
      close(animation.duration*FPS,timeline.authoredEnd,1e-4);
      assert.deepEqual(animation.userData.events.map(({name,frame,socket})=>({name,frame,socket})),
        timeline.markers.map(({name,frame,socket})=>({name,frame,socket})),clip);
      for (const cue of timeline.cues) {
        for (const socket of [cue.socket,cue.second,cue.targetSocket].filter(Boolean)) {
          assert.ok(sockets.has(socket),`${clip}/${cue.id}: ${socket}`);
        }
        assert.ok(assets.get(cue.asset).children.length,`${clip}/${cue.id}: ${cue.asset}`);
      }
    }
  });
}

test('Saitama punches use the matching glove and hold strike positions after movement', t => {
  const f = fixture(t,'saitama',{aimX:7,aimZ:8});
  f.start('primary',{mx:1});
  for (const {frame,socket} of HEROES.saitama.primary.markers) {
    f.advance(frame,{mx:1});
    const actor = f.draw(), cueId = `hit-${frame}-0`;
    const burst = f.cue('fist-hit',cueId);
    const expected = actor.socket(socket).clone().add(new Vector3(0,0,.1)
      .applyAxisAngle(yawAxis,actor.root.rotation.y));
    near(burst.position,expected);
    const landed = burst.position.clone();
    f.advance(frame+4,{mx:1});
    f.draw();
    near(f.cue('fist-hit',cueId).position,landed);
  }
});

test('cross-arm Guard preserves ordinary movement through entry, blocking and recovery', t => {
  const guard = fixture(t,'saitama'), control = fixture(t,'saitama');
  const spec = HEROES.saitama.e, start = 15;
  const timeline = effects.heroes.saitama.Guard;
  assert.deepEqual(timeline.cues,[]);
  assert.equal(Object.hasOwn(effects.assets,'guard'),false);
  for (let frame=.5; frame<=start+spec.endFrame+2; frame+=.5) {
    const elapsed = frame-start;
    const input = elapsed<18 ? {mz:1} : elapsed<42 ? {mx:1} : elapsed<62 ? {mz:-1} :
      elapsed<77 ? {} : elapsed<99 ? {mx:-1} : {mx:.7,mz:.7};
    input.yaw = elapsed<50 ? 0 : Math.PI/3;
    guard.advance(frame,{...input,e:elapsed===.5});
    control.advance(frame,input);
    for (const key of ['x','y','z','vx','vz','yaw','locomotion','locomotionDistance']) {
      assert.equal(guard.player[key],control.player[key],`${key} at ${elapsed}`);
    }
    assert.equal(guard.player.guard,elapsed>=spec.activeFrame && elapsed<spec.recoveryFrame);
    if (elapsed>0 && elapsed<spec.endFrame) assert.equal(guard.player.clip,'Guard');
    if ([.5,10,50,99.5,100,109,115].includes(elapsed)) {
      guard.draw();
      guard.scene.traverse(n=>assert.doesNotMatch(n.name,/^effect-(?:guard|shield)-/));
    }
  }
  assert.equal(guard.player.action,null);
  assert.equal(guard.player.clip,control.player.clip);
});

test('Charge dust stays on the route and SeriousPunch starts at the glove', t => {
  const charge = fixture(t,'saitama'), spec = HEROES.saitama.shift;
  charge.start('shift'); charge.advance(spec.moveStart);
  const driving = charge.draw(), initial = spec.markers[0].cues;
  const dust = charge.cue('dust',initial[1]).position.clone();
  near(charge.cue('charge-streak',initial[0]).position,driving.socket('feet'));
  charge.advance(spec.moveStart+10); charge.draw();
  near(charge.cue('dust',initial[1]).position,dust);
  assert.ok(charge.cue('dust',initial[2]).position.z-dust.z>1.5);
  charge.advance(spec.moveEnd); charge.draw();
  assert.ok(!charge.cue('charge-streak',initial[0]),'charge streak ends at braking');

  const heavy = fixture(t,'saitama',{aimX:7,aimZ:8});
  const marker = HEROES.saitama.q.markers[0];
  heavy.start('q'); heavy.advance(marker.frame);
  const punching = heavy.draw(), shock = heavy.cue('serious-shock',marker.cues[0]);
  near(shock.position,punching.socket(marker.socket).clone().add(new Vector3(0,0,.10)
    .applyAxisAngle(yawAxis,heavy.player.yaw)));
});

test('Genos moving palm rays stay at release and reach the authority endpoint without secondary fist effects', t => {
  const f = fixture(t,'genos',{aimY:.9,aimZ:7,foe:[6,7]});
  f.start('primary',{mx:1});
  const gaps = [];
  for (const {frame,socket} of HEROES.genos.primary.markers) {
    f.advance(frame,{...f.aim,mx:1});
    const actor = f.draw(), e = f.event('pulse_laser',event=>event.frame===frame);
    const start = new Vector3(e.startX,e.startY,e.startZ), end = new Vector3(e.endX,e.endY,e.endZ);
    const id = `pulse-${e.id}`, laser = f.node('palm-bolt',id);
    gaps.push(actor.socket(socket).distanceTo(start));
    t.diagnostic(`PalmFire ${frame} ${socket}: ${localSocket(actor,socket).toArray().map(n=>n.toFixed(6)).join(', ')}`);
    t.diagnostic(`PalmFire ${frame} release gap: ${gaps.at(-1).toFixed(6)} m`);
    near(laser.position,start);
    near(laser.localToWorld(new Vector3(0,0,1)),end,1e-5);
    if (e.contact==='actor') near(f.node('muzzle',`pulse-contact-${e.id}`).position,end);
    f.advance(frame+3,{...f.aim,mx:1});
    f.draw();
    near(f.node('palm-bolt',id).position,start);
    assert.equal(f.scene.getObjectByName('Battle effects').children.some(n=>n.name.startsWith('effect-fist-hit')),false);
  }
  for (const gap of gaps) close(gap,0,.003);
});

for (const [mx,clip] of [[-1,'JetLeft'],[0,'JetBack'],[1,'JetRight']]) {
  test(`Genos ${clip} exhaust stays on each posed ankle and points against motion`, t => {
    const f = fixture(t,'genos',{aimX:7,aimZ:8});
    const spec = HEROES.genos.shift;
    f.start('shift',{mx}); f.advance(spec.anticipationFrames+3);
    const actor = f.draw(), move = new Vector3(f.player.x-6,0,f.player.z);
    assert.equal(f.player.clip,clip);
    for (const [index,side] of ['L','R'].entries()) {
      const exhaust = f.cue('jet',`jet_start-0-${index}`);
      near(exhaust.position,actor.socket(`Foot.${side}`).clone().add(new Vector3(0,-.01,0)));
      close(new Vector3(0,0,-1).applyQuaternion(exhaust.quaternion).dot(move.normalize()),-1);
    }
  });
}

test('Incinerate holds two separate forward-facing palm cannons side by side with bent elbows', t => {
  const f = fixture(t,'genos');
  f.start('q');
  const {damageStart,damageEnd} = HEROES.genos.q;
  for (const frame of [damageStart-.5,damageStart,damageStart+12,(damageStart+damageEnd)/2,damageEnd-.5]) {
    f.advance(frame);
    const actor = f.draw();
    const left = localSocket(actor,'palm.L'), right = localSocket(actor,'palm.R');
    // The two 90-mm-wide hands sit side by side. A depth offset must not hide one cannon behind the other.
    assert.ok(left.x-right.x>.075 && left.x-right.x<.110,`socket spacing at F${frame}`);
    assert.ok(Math.abs(left.y-right.y)<.015 && Math.abs(left.z-right.z)<.015,`socket stagger at F${frame}`);
    for (const side of ['R','L']) {
      const shoulder=localSocket(actor,`UpperArm.${side}`), elbow=localSocket(actor,`Forearm.${side}`);
      const wrist=localSocket(actor,`Hand.${side}`);
      const bend=elbow.clone().sub(shoulder).angleTo(wrist.sub(elbow))*180/Math.PI;
      assert.ok(bend>55 && bend<105,`${side} elbow flexion ${bend} at F${frame}`);
      const bore=localSocket(actor,`palmAxis.${side}`).sub(localSocket(actor,`palm.${side}`)).normalize();
      assert.ok(bore.z>.99,`${side} cannon points away from aim at F${frame}`);
    }
  }
});

test('Genos beam grows from the real pair of palms, stops on cover, and leaves a world-space tail', t => {
  const wall = layout.colliders.find(c=>c.id==='WestNorthSpawnScreenCollision');
  const [x,,z] = wall.center;
  const f = fixture(t,'genos',{x,z:z+4,aimX:x,aimY:1.36,aimZ:z-6});
  const spec = HEROES.genos.q;
  f.start('q');
  f.advance(spec.damageStart+1);
  const actor = f.draw(), id = `beam-source-${f.player.clipStart}`;
  const flame = f.node('beam',id), hot = flame.userData.flame;
  const palms = actor.socket('palm.R').clone().lerp(actor.socket('palm.L'),.5);
  near(flame.position,palms);
  near(flame.position,{x:f.player.beam.startX,y:f.player.beam.startY,z:f.player.beam.startZ},.003);
  close(hot.reach,f.player.beam.reach,.003);
  assert.equal(hot.wall,false);
  f.advance(spec.damageEnd-.5);
  f.draw();
  assert.equal(f.player.beam.contact,'solid');
  const end = new Vector3(f.player.beam.endX,f.player.beam.endY,f.player.beam.endZ);
  const origin = flame.position.clone(), length = flame.userData.flame.reach;
  const direction = end.clone().sub(origin).normalize();
  near(flame.localToWorld(new Vector3(0,0,length)),end);
  assert.ok(direction.dot(new Vector3(0,0,1).applyQuaternion(flame.quaternion))>0.999999);
  close(flame.userData.flame.elapsed*60,f.match.frame-spec.damageStart);
  assert.equal(flame.userData.flame.wall,true);
  f.advance(spec.damageEnd+5);
  const recovering = f.draw();
  near(f.node('beam',id)?.position,origin);
  assert.ok(recovering.socket('palm.R').distanceTo(origin)>.02,
    'the fading flame keeps its last cast position as the actor recovers');
  f.advance(spec.damageEnd+12);
  f.draw();
  assert.ok(!f.node('beam',id),'beam fade expires');
});

for (const [hero,slot] of [['cowboy','primary'],['genos','e'],['sijidou','primary'],['sijidou','e']]) {
  test(`${HEROES[hero][slot].clip} launches from the authored socket and uses world flight and contact`, t => {
    const spec = HEROES[hero][slot], f = fixture(t,hero,{
      aimX:7,aimY:1,aimZ:8,...(spec.projectile==='remedy' && {ally:[7,8]}),
    });
    const marker = spec.markers.find(m=>['release_bottle','heat_shot','seed_fire','heal_seed'].includes(m.name));
    f.start(slot);
    f.advance(marker.frame-.5);
    f.draw();
    if (['bottle','remedy'].includes(spec.projectile)) {
      assert.ok(f.cue(spec.projectile,spec.markers[0].cues[0]));
    }
    f.advance(marker.frame);
    let actor = f.draw();
    const launch = f.event('launch'), id = launch.projectileId, kind = launch.projectileKind;
    const socket = actor.socket(marker.socket).clone();
    t.diagnostic(`release socket local position (${marker.socket}): ${localSocket(actor,marker.socket)
      .toArray().map(n=>n.toFixed(6)).join(', ')}`);
    t.diagnostic(`authoritative release gap: ${socket.distanceTo(vec(launch)).toFixed(6)} m`);
    near(f.node(kind,id).position,launch);
    f.advance(marker.frame+3);
    f.draw();
    near(f.node(kind,id).position,f.snapshot.projectiles.find(shot=>shot.id===id));
    f.advance(marker.frame+spec.flightFrames);
    f.draw();
    const impact = f.event('impact');
    assert.ok(impact);
    near(f.node(({bottle:'spill','heat-bolt':'muzzle',seed:'sprout',remedy:'heal'})[kind],`event-${impact.id}`).position,impact);
    assert.ok(!f.node(kind,id),'projectile is replaced at contact');
    const flight = effects.heroes[hero][spec.clip].cues.find(c=>c.asset===kind && c.start===marker.frame && c.space==='world');
    const releasedProp = socket.clone().add(new Vector3(...(flight?.offset ?? [0,0,0])).applyAxisAngle(yawAxis,actor.root.rotation.y));
    near(launch,releasedProp,.003);
  });
}

test('Cowboy cask transfers to its ground position before kick, then rolls into the exact break and trail', t => {
  const f = fixture(t,'cowboy',{aimX:7,aimZ:8}), spec = HEROES.cowboy.q;
  const [unstrap,place,kick] = spec.markers;
  f.start('q'); f.advance(unstrap.frame);
  const holding = f.draw();
  near(f.cue('cask',unstrap.cues[0]).position,holding.socket('back'));
  f.advance(place.frame); f.draw();
  const planted = f.cue('cask',place.cues[0]).position.clone();
  f.advance(kick.frame); f.draw();
  const launch = f.event('launch'), id = launch.projectileId;
  t.diagnostic(`cask launch gap from staged prop: ${planted.distanceTo(vec(launch)).toFixed(6)} m`);
  f.advance(kick.frame+14); f.draw();
  const barrel = f.node('cask',id), travelled = horizontal(barrel.position).distanceTo(horizontal(launch));
  near(barrel.position,f.snapshot.projectiles[0]);
  close(barrel.rotation.x,travelled/.26);
  assert.ok(f.snapshot.zones.length>=2);
  for (const patch of f.snapshot.zones) near(f.node('pool',patch.id).position,{...patch,y:patch.y+.04});
  f.advance(kick.frame+spec.flightFrames); f.draw();
  const impact = f.event('impact');
  near(f.node('cask-break',`event-${impact.id}`).position,impact);
  const patch = f.snapshot.zones.find(z=>z.kind==='slow');
  close(horizontal(impact).distanceTo(horizontal(patch)),0);
  near(launch,planted,.003);
});

test('15 Hz peers see moving releases at the skinned hand during a steering reversal',t=>{
  for(const hero of ['genos','cowboy','sijidou']){
    const f=fixture(t,hero,{x:-20,z:-6}),spec=HEROES[hero].primary;
    const renderer=createActors(new Scene(),heroes,new PerspectiveCamera());
    t.after(()=>renderer.dispose());
    const packets=[f.snapshot],castAt=40;
    const releases=spec.markers.filter(m=>m.origin || ['release_bottle','seed_fire'].includes(m.name));
    for(let tick=1;tick<=8*Math.ceil((castAt+2*releases.at(-1).frame+1)/8);tick++){
      const turn=tick>=castAt+2*releases[0].frame-3;
      f.advance(tick/2,{mz:turn?0:1,mx:turn?1:0,yaw:turn?-2.5:.5,primary:tick===castAt+1,aimX:-18,aimZ:8,aimY:1.1});
      if(tick%8===0)packets.push(f.snapshot);
    }
    let worst=0,count=0;
    for(let i=1;i<packets.length;i++){
      const prev=packets[i-1],curr=packets[i];
      for(let step=1;step<=8;step++){
        const time=prev.time+step/SIMULATION_HZ;
        renderer.update(curr.players,keyed(prev.players),step/8,time,f.player.id,8/SIMULATION_HZ);
        const marker=releases.find(m=>Math.abs(time*FPS-castAt/2-m.frame)<1e-7);
        if(!marker)continue;
        const event=curr.events.find(e=>Math.abs(e.time-time)<1e-7 && ['pulse_laser','launch'].includes(e.kind));
        assert.ok(event,`${hero}/${marker.name} missing release`);count++;
        const actor=renderer.actors.get(f.player.id),hand=actor.socket(marker.socket).clone();
        const cue=effects.heroes[hero][spec.clip].cues.find(c=>c.space==='world' &&
          c.asset===spec.projectile && c.start===marker.frame);
        if(cue?.offset)hand.add(new Vector3(...cue.offset).applyAxisAngle(yawAxis,actor.root.rotation.y));
        const source=event.kind==='launch'?vec(event):new Vector3(event.startX,event.startY,event.startZ);
        worst=Math.max(worst,source.distanceTo(hand));
      }
    }
    assert.equal(count,releases.length);
    assert.ok(worst<.0008,`${hero} moving hand gap ${worst}m`);
    t.diagnostic(`${hero}: ${count} moving release(s), maximum gap ${(1000*worst).toFixed(3)} mm`);
  }
});

test('Cowboy bottle spill precedes six pulses over a 3 s authority zone', t => {
  const f = fixture(t,'cowboy'), spec = HEROES.cowboy.primary;
  const landing = spec.activeFrame+spec.flightFrames;
  f.start('primary'); f.advance(landing);
  assert.ok(f.snapshot.zones.length);
  const pool = f.snapshot.zones[0], impact = f.event('impact');
  f.draw(landing/FPS-dt/2);
  assert.ok(!f.node('pool',pool.id),'pool is hidden before contact');
  f.draw();
  near(f.node('spill',`event-${impact.id}`).position,impact);
  near(f.node('pool',pool.id).position,{...pool,y:pool.y+.04});
  f.advance(landing+12); f.draw();
  close(f.node('pool',pool.id).scale.x*effectWidth('pool')/2,pool.radius);
  for (let tick=1;tick<=6;tick++) {
    const contact = landing+tick*30;
    if (tick===6) {
      f.advance(contact-.5); f.draw();
      f.advance(contact); f.draw(f.snapshot.time-dt/2);
      assert.ok(f.node('pool',pool.id),'pool is still drawn before exact expiry');
      f.draw();
      assert.ok(!f.node('pool',pool.id),'pool expires on the sixth tick');
    }
    f.advance(contact+19);
    f.draw();
    const event = f.event('pool_tick',e=>e.value===tick);
    assert.equal(event.zoneId,pool.id);
    close(event.time-impact.time,tick*.5);
    const ring = f.node('pool-tick',`event-${event.id}`);
    near(ring.position,{...pool,y:pool.y+.095});
    close(ring.scale.x*effectWidth('pool-tick')/2,pool.radius);
  }
  assert.ok(!f.node('pool',pool.id),'pool is gone after the sixth tick');
});

test('Cowboy DrunkenStep and CellarSnap use the actual mapped slow patch and pulse centre', t => {
  const f = fixture(t,'cowboy');
  f.start('shift');
  const spill = HEROES.cowboy.shift.markers[0], spillFrame = spill.frame;
  f.advance(spillFrame);
  const patch = f.snapshot.zones[0];
  f.draw(f.snapshot.time-dt/2);
  assert.ok(!f.node('pool',patch.id),'patch is hidden before the spill');
  f.advance(spillFrame+2); f.draw();
  near(f.markerCue('spill',spill).position,{...patch,y:patch.y+.035});
  const snapFrame = f.match.frame;
  f.advance(HEROES.cowboy.shift.endFrame);
  const marker = HEROES.cowboy.e.markers[0], onset = f.match.frame+marker.frame;
  assert.ok(snapFrame<onset);
  f.advance(f.match.frame+.5,{...f.aim,e:true});
  f.advance(onset+16); f.draw();
  const pulse = f.event('pulse');
  assert.equal(pulse.zoneId,patch.id);
  near(f.node('pool-tick',`event-${pulse.id}`).position,{...patch,y:patch.y+.095});
  assert.ok(f.node('pool-tick',`event-${pulse.id}`).scale.x*effectWidth('pool-tick')/2<=patch.radius+HEROES.cowboy.e.bonusRadius);
});

test('Sijidou releases the bell from her left hand and the scout waves continue after recovery', t => {
  const f = fixture(t,'sijidou',{foe:[6,8]}), spec = HEROES.sijidou.shift, marker = spec.markers[0];
  f.start('shift');
  const timeline = effects.heroes.sijidou.ScoutBell;
  const held = timeline.cues.find(c=>c.asset==='bell' && c.space==='attached');
  f.advance(held.end-.5);
  const actor = f.draw();
  near(f.cue('bell',held.id).position,actor.socket(held.socket).clone().add(
    new Vector3(...held.offset).applyAxisAngle(yawAxis,actor.root.rotation.y)));
  f.advance(marker.frame);
  f.draw();
  const e = f.event('marker',event=>event.name===marker.name);
  const bell = f.cue('bell',marker.cues[0]), atReveal=bell.position.clone();
  f.advance(marker.frame+6);
  f.draw();
  assert.ok(bell.position.distanceTo(atReveal)>.1,'bell continues forward in flight after revelation');
  assert.ok(f.match.byId.get('foe').revealUntil>=e.time+spec.revealSeconds-1e-8);
  f.advance(spec.endFrame+12,{...f.aim,mx:1});
  f.draw();
  for (const index of [1,2,3]) {
    const ring = f.markerCue('reveal',marker,index);
    assert.ok(ring,'every scout wave survives the cast animation');
    near(ring.position,{...e,y:f.world.heightAt(e.x,e.z)+.035});
    assert.ok(ring.scale.x*effectWidth('reveal')/2<=spec.range);
  }
});

test('Sijidou plants and grows the trellis at one terrain point across cast and zone lifetime', t => {
  const f = fixture(t,'sijidou',{x:-20,z:-12,aimX:-20,aimZ:-8}), spec = HEROES.sijidou.q;
  const [plant,bloom] = spec.markers;
  f.start('q');
  f.advance(plant.frame); f.draw();
  const plantMarker = f.event('marker',event=>event.name==='plant');
  const {x,z} = plantMarker, y = f.world.heightAt(x,z+spec.plantOffset);
  assert.ok(Math.abs(y-f.world.heightAt(x,z))>.04,'fixture has a sloped planting surface');
  const sprout = f.markerCue('sprout',plant);
  near(sprout.position,{x,y:y+.035,z:z+spec.plantOffset});
  f.advance(bloom.frame);
  const garden = f.snapshot.zones.find(z=>z.kind==='garden');
  near(garden,{x,y,z:z+spec.plantOffset});
  f.draw(bloom.frame/FPS-dt/2);
  assert.ok(!f.node('garden',garden.id),'garden is hidden before bloom');
  f.draw();
  const trellis = f.node('garden',garden.id), atBloom = trellis.scale.y;
  near(trellis.position,{...garden,y:garden.y+.04});
  f.advance(spec.endFrame+15,{...f.aim,mx:1}); f.draw();
  near(trellis.position,{...garden,y:garden.y+.04});
  assert.ok(trellis.scale.y>atBloom);
  close(trellis.scale.x*effectWidth('garden')/2,spec.range);
  f.advance(garden.born+spec.lifeFrames); f.draw();
  assert.ok(!f.node('garden',garden.id),'garden is gone after its authority lifetime');
});
