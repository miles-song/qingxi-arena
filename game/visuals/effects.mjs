import * as THREE from 'three';
import {FPS,HEROES} from '../rules.mjs';
import {areaShape,gardenSupport,moveHeading} from '../skill-targeting.mjs';
import {rangedEndpoint,releasePoint} from '../targeting.mjs';
import {createIncinerateFlame} from '../../effects/runtime.mjs';
import {coverRevision,createShowcaseEffects,isCaskZone} from './showcase-effects.mjs';
import {createPalmDischarges} from './genos-fire.mjs';
import {alignWineWave,installWineFilm,updateBottleFilm} from './cowboy-pools.mjs';

const markerEffect = cue => cue.asset === 'reveal' || cue.id.startsWith('plant-') ||
  cue.id.startsWith('slow_spill-') && cue.asset === 'spill';
const remedyContact = e => `${e.source}/${e.target}/${e.time}`;
const groundSegments = 48;
const groundDirections = Array.from({length:groundSegments+1},(_,i)=>{
  const a = (i/groundSegments*2-1)*Math.PI;
  return {x:Math.sin(a),z:Math.cos(a)};
});

function clippedGroundMaterial(original, film) {
  const material = film ? new THREE.MeshBasicMaterial({transparent:true,depthWrite:false,
    side:THREE.DoubleSide,forceSinglePass:true,toneMapped:false}) : original.clone();
  const center = {value:new THREE.Vector2()};
  const points = {value:groundDirections.map(()=>new THREE.Vector2())};
  material.userData.groundMask = {center,points};
  material.onBeforeCompile = shader => {
    shader.uniforms.effectCenter = center;
    shader.uniforms.effectBoundary = points;
    shader.vertexShader = `varying vec2 effectGround;\n${shader.vertexShader}`.replace('#include <project_vertex>',`
      #include <project_vertex>
      effectGround = (modelMatrix * vec4(transformed,1.0)).xz;
    `);
    shader.fragmentShader = `
      varying vec2 effectGround;
      uniform vec2 effectCenter, effectBoundary[${groundSegments+1}];
      ${shader.fragmentShader.replace('#include <clipping_planes_fragment>',`
        #include <clipping_planes_fragment>
        vec2 radial = effectGround - effectCenter;
        if (dot(radial,radial) > 1e-10) {
          float angle = atan(radial.x,radial.y);
          int index = int(clamp(floor((angle / PI + 1.0) * ${groundSegments/2}.0),0.0,${groundSegments-1}.0));
          vec2 a = effectBoundary[index], b = effectBoundary[index + 1];
          vec2 edge = b - a, delta = radial - a;
          if (max(dot(a,a),dot(b,b)) < 1e-10 || edge.x * delta.y > edge.y * delta.x + 1e-7) discard;
        }
      `)}
    `;
  };
  if (film) installWineFilm(material);
  else {
    material.transparent=true;
    material.depthWrite=false;
    material.forceSinglePass=true;
  }
  return material;
}

// Travel, impact, and area damage are determined by the match authority.
// The remaining cues use the same socket names and timing as the GLB workshop.
function actorCue(cue) {
  if (cue.asset === 'bell' && cue.motion === 'flight' && cue.flightOrigin) return true;
  if (cue.asset === 'beam' || markerEffect(cue)) return false;
  if (cue.id.startsWith('beam_on-') || cue.id.startsWith('beam_off-')) return false;
  if (cue.id.startsWith('land-')) return false; // Land contacts use the ground particle batch.
  if (cue.asset === 'palm-bolt' && cue.space === 'attached') return false;
  if (cue.asset === 'muzzle' && cue.space === 'attached' && cue.id.startsWith('fire-')) return false;
  if (['arcGround','roll','flight','pool'].includes(cue.motion)) return false;
  if (['garden','pool-tick','cask-break'].includes(cue.asset)) return false;
  if (cue.id.startsWith('release_bottle') || cue.id.startsWith('kick_cask') || cue.id.startsWith('garden_on')) return false;
  return !['fire','heat_shot','seed_fire','heal_seed'].some(prefix =>
    cue.id.startsWith(prefix+'-') && cue.space === 'world');
}

export function createBattleEffects(scene, manifest, assets, heightAt, world) {
  const group = new THREE.Group(), nodes = new Map(), used = new Set();
  const lastBeams = new Map(), knownZones = new Map(), groundMasks = new Map();
  const usedMasks = new Set();
  let coverState;
  const axis = new THREE.Vector3(0,1,0), offset = new THREE.Vector3(), target = new THREE.Vector3();
  const forward = new THREE.Vector3(0,0,1), travel = new THREE.Vector3();
  const bounds = new THREE.Box3();
  const sizes = new Map([...assets].map(([k,v]) => [k, bounds.setFromObject(v).getSize(new THREE.Vector3())]));
  const timelines = new Map(), markerCues = new Map();
  const beamCue = manifest.heroes.genos?.Incinerate?.cues.find(cue => cue.asset === 'beam');
  const extent = asset => Math.max(sizes.get(asset).x,sizes.get(asset).z);
  // A fade value belongs to an event, while the GPU program and geometry are reusable.
  const materialPool = new Map();
  const flamePool = [];
  const discharges = createPalmDischarges();
  const showcase = world && createShowcaseEffects(group,world);
  for (const [hero, clips] of Object.entries(manifest.heroes)) {
    for (const [clip, tl] of Object.entries(clips)) {
      timelines.set(`${hero}/${clip}`, tl.cues.filter(cue =>
        actorCue(cue) && (!showcase || cue.asset !== 'serious-shock')));
      for (const marker of tl.markers ?? []) {
        const cues = tl.cues.filter(cue => marker.cues.includes(cue.id) && markerEffect(cue));
        if (cues.length) markerCues.set(`${clip}/${marker.name}`,cues);
      }
    }
  }
  group.name = 'Battle effects'; scene.add(group);

  function instance(id, asset) {
    used.add(id);
    let node = nodes.get(id);
    if (!node) {
      const flame = asset === 'beam' ? flamePool.pop() ?? createIncinerateFlame({THREE}) : null;
      node = flame ? flame.root : assets.get(asset).clone();
      if (flame) node.userData.controller = flame;
      node.name = `effect-${asset}-${id}`;
      const fades = asset === 'palm-bolt' || asset === 'muzzle';
      const clipsGround = world && (asset === 'pool' || asset === 'pool-tick' ||
        asset === 'spill' && id.startsWith('event-'));
      if (fades || clipsGround) {
        const materials = materialPool.get(asset)?.pop() ?? [];
        let index = 0;
        node.traverse(child => {
          if (!child.isMesh) return;
          const material = materials[index] ?? (clipsGround ? clippedGroundMaterial(child.material,asset==='pool') : new THREE.MeshBasicMaterial({
            vertexColors: true,
            color: 0xffffff,
            transparent: true,
            opacity: 1,
            depthTest: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            toneMapped: false,
          }));
          if (fades) material.opacity = 1;
          child.material = material;
          if (clipsGround && asset === 'pool-tick') child.renderOrder=2;
          materials[index++] = material;
        });
        node.userData.effectMaterials = materials;
        node.userData.effectAsset = asset;
      }
      nodes.set(id, node); group.add(node);
    }
    return node;
  }
  function maskGround(node,id,center,radius) {
    if (!world) return;
    const key = `${id}/${radius}`;
    usedMasks.add(key);
    let mask = groundMasks.get(key);
    if (!mask) {
      const {boundary} = areaShape(world,center,radius);
      mask = boundary.map((point,index)=>{
        const ray = groundDirections[index];
        const dx = point.x-center.x, dz = point.z-center.z;
        // Stay on each sampled ray when areaShape clamps a point at the arena edge.
        const edge = Math.min(Math.abs(ray.x)>1e-8 ? dx/ray.x : Infinity,
          Math.abs(ray.z)>1e-8 ? dz/ray.z : Infinity);
        return new THREE.Vector2(ray.x*edge,ray.z*edge);
      });
      groundMasks.set(key,mask);
    }
    for (const material of node.userData.effectMaterials) {
      const {center:origin,points} = material.userData.groundMask;
      if (points.value === mask) continue;
      origin.value.set(center.x,center.z);
      points.value = mask;
    }
  }
  function fade(node, opacity) {
    for (const material of node.userData.effectMaterials || []) {
      material.opacity = (material.userData.effectBaseOpacity ?? 1) * opacity;
    }
  }
  function release(node) {
    node.removeFromParent();
    node.userData.wineGeometry?.dispose();
    discharges.release(node);
    if (node.userData.controller) { flamePool.push(node.userData.controller); return; }
    if (node.userData.effectMaterials) {
      const key = node.userData.effectAsset;
      if (!materialPool.has(key)) materialPool.set(key,[]);
      materialPool.get(key).push(node.userData.effectMaterials);
    }
  }
  function positionAt(point, displacement, yaw, ground, lift = .035) {
    if (displacement) point.add(offset.fromArray(displacement).applyAxisAngle(axis,yaw));
    if (ground) point.y = heightAt(point.x,point.z) + (displacement?.[1] ?? 0) + lift;
  }
  function cueProgress(frame, cue) {
    return frame >= cue.start && frame < cue.end ? (frame-cue.start)/(cue.end-cue.start) : -1;
  }
  function cueScale(cue, t, frame) {
    const scale = cue.scale ?? 1;
    if (cue.motion === 'burst') return scale*(.4+Math.sin(t*Math.PI)*.9);
    if (cue.motion === 'shrink') return scale*(1-t);
    if (cue.motion === 'glow') return scale*(1+.035*Math.sin(frame));
    if (cue.motion === 'grow') return scale*Math.min(1,.15+t*2.5);
    return scale;
  }
  function drawBeam(id, sample, time, opacity) {
    const {beam,beamStart,left,right,startedAt,elapsed,blockedImpact} = sample;
    const node = instance(`beam-${id}-${beamStart}`,'beam');
    node.userData.controller.update({left,right,end:target.set(beam.endX,beam.endY,beam.endZ),
      time:time-startedAt,frontDistance:elapsed*(beam.speed ?? 60),opacity,wall:beam.contact==='solid',blockedImpact});
  }
  function blockedBeamImpact(caster, startedAt, events) {
    const {beam,yaw} = caster;
    if (!world || beam.contact !== 'solid') return null;
    const span = Math.hypot(beam.endX-beam.startX,beam.endY-beam.startY,beam.endZ-beam.startZ);
    if (!(span < .001)) return null;
    const start = {x:beam.startX,y:beam.startY,z:beam.startZ};
    const marker = events.find(e => e.source === caster.id && e.time === startedAt &&
      e.kind === 'marker' && e.name === 'beam_on');
    const aim = marker ? {x:marker.aimX,y:marker.aimY,z:marker.aimZ} : start;
    const tip = rangedEndpoint(start,aim,yaw,beam.radius);
    // Clear the full compact flare. The hand can extend past cover while the
    // caster's collision body remains on the incident side.
    const clearance = .32;
    const impact = world.traceSolid(releasePoint(caster),start,clearance) ?? world.traceSolid(start,tip,clearance);
    return {position:impact ?? start,direction:{x:tip.x-start.x,y:tip.y-start.y,z:tip.z-start.z}};
  }
  function updateBeam(p, prior, actor, snapshot, time) {
    if (!beamCue || !actor?.root.visible) {
      lastBeams.delete(p.id);
      return;
    }
    let last = lastBeams.get(p.id);
    const snapshotTime = snapshot.time;
    const caster = p.beam ? p : time < snapshotTime && prior?.beam ? prior : null;
    if (caster) {
      const {beam,clipStart:beamStart} = caster;
      const startedAt = beam.startedAt ?? beamStart+beamCue.start/FPS;
      const end = beamStart+beamCue.end/FPS;
      const interrupted = p.clip !== caster.clip || p.clipStart !== beamStart;
      const expires = interrupted ? Math.min(end,p.clipStart) : end;
      if (time >= startedAt && time < expires) {
        if (!last || last.beamStart !== beamStart) {
          last = {beamStart,startedAt,end,left:new THREE.Vector3(),right:new THREE.Vector3()};
          lastBeams.set(p.id,last);
        }
        last.beam = beam;
        last.left.copy(actor.socket('palm.L'));
        last.right.copy(actor.socket('palm.R'));
        last.elapsed = time-startedAt;
        last.blockedImpact = blockedBeamImpact(caster,startedAt,snapshot.events);
        drawBeam(p.id,last,time,1);
        return;
      }
    }
    if (!last) return;
    const interrupted = p.clip !== 'Incinerate' || p.clipStart !== last.beamStart;
    last.stoppedAt ??= Math.min(last.end,interrupted ? p.clipStart : snapshotTime);
    const opacity = 1-Math.max(0,time-last.stoppedAt)/.18;
    if (opacity > 0) drawBeam(p.id,last,time,opacity);
    else lastBeams.delete(p.id);
  }
  function drawShot(shot, from, to, fraction, time) {
    const n = instance(shot.id, shot.kind);
    if (shot.kind === 'remedy' || shot.kind === 'seed') {
      const clip = shot.kind === 'remedy' ? 'GreenRemedy' : 'SeedFlick';
      const cue = manifest.heroes.sijidou[clip].cues.find(c => c.asset === shot.kind && c.motion === 'flight');
      n.scale.setScalar(cue?.scale ?? 1);
    }
    n.position.set(from.x,from.y,from.z).lerp(target.set(to.x,to.y,to.z),fraction);
    travel.set(to.x-from.x,to.y-from.y,to.z-from.z);
    if (travel.lengthSq() < 1e-12 && Number.isFinite(shot.aimY))
      travel.set(shot.aimX-shot.startX,shot.aimY-shot.startY,shot.aimZ-shot.startZ);
    n.rotation.order = 'YXZ';
    n.rotation.set(0,shot.yaw,0);
    if (shot.kind === 'cask') n.rotation.x = Math.hypot(n.position.x-shot.startX,n.position.z-shot.startZ)/0.26;
    else {
      if (travel.lengthSq() > 1e-12) n.quaternion.setFromUnitVectors(forward,travel.normalize());
      if (shot.kind === 'bottle') n.rotateX(-6*(time*FPS-shot.born)/shot.frames);
    }
    showcase?.projectileTrail(shot,n.position);
  }
  function update(snapshot, previousShots, previousTime, time, actors, previousPlayers) {
    used.clear();
    usedMasks.clear();
    const cover = coverRevision(world,snapshot);
    if (cover !== coverState) groundMasks.clear();
    coverState = cover;
    const present = new Set(snapshot.players.map(p=>p.id));
    showcase?.begin(snapshot);
    for (const id of lastBeams.keys()) if (!present.has(id)) lastBeams.delete(id);
    for (const p of snapshot.players) {
      const actor = actors.get(p.id);
      const prior = previousPlayers.get(p.id);
      updateBeam(p,prior,actor,snapshot,time);
      if (!actor?.root.visible) continue;
      const pose = prior && time < p.clipStart ? prior : p;
      const frame = (time-pose.clipStart)*FPS+1e-8;
      if (actor.carriedCask) {
        const inFlight=snapshot.projectiles?.some(s=>s.source===p.id && s.kind==='cask' && time>=s.born/FPS);
        actor.carriedCask.update({clip:pose.clip,frame,worldCaskActive:inFlight});
      }
      if (showcase && pose.clip === 'SeriousPunch')
        showcase.punchWindup(actor.socket('grip.R'),actor.root.rotation.y,frame);
      for (const cue of timelines.get(`${p.hero}/${pose.clip}`) || []) {
        const t = cueProgress(frame,cue);
        if (t < 0) continue;
        const node = instance(`actor-${p.id}-${pose.clipStart}-${cue.id}`, cue.asset);
        const yaw = actor.root.rotation.y;
        if (cue.asset === 'bell' && cue.motion === 'flight' && cue.flightOrigin) {
          if (!node.userData.start) {
            const start = actor.root.localToWorld(new THREE.Vector3().fromArray(cue.flightOrigin));
            const heading = new THREE.Vector3().fromArray(cue.travel).applyAxisAngle(axis,yaw);
            const contact = world?.traceSolid(start,target.copy(start).add(heading),.04);
            node.userData.start = start;
            node.userData.travel = heading;
            node.userData.limit = contact?.t ?? 1;
          }
          const f = Math.min(t,node.userData.limit);
          node.position.copy(node.userData.start).addScaledVector(node.userData.travel,f);
          node.position.y += 4*cue.height*f*(1-f);
          const pitch = THREE.MathUtils.smoothstep(frame-cue.start,0,cue.pitchFrames ?? cue.end-cue.start);
          node.rotation.set(THREE.MathUtils.degToRad(THREE.MathUtils.lerp(cue.pitchStart ?? 0,cue.pitchEnd,pitch)),
            yaw,0,'YXZ');
          node.scale.setScalar(cue.scale);
          continue;
        }
        if (!node.userData.anchored || cue.space === 'attached') {
          node.position.copy(actor.socket(cue.socket));
          if (cue.second) node.position.lerp(actor.socket(cue.second), 0.5);
          positionAt(node.position,cue.offset,yaw,cue.ground,cue.asset === 'cask' ? 0 : .035);
          // The jet mesh extends along -Z, directly behind the movement heading.
          node.rotation.y = cue.asset === 'jet' ? moveHeading(pose.clip,yaw) : yaw+(cue.yaw ?? 0)*Math.PI/180;
          node.userData.anchored = true;
          if (cue.motion === 'transfer') node.userData.start = node.position.clone();
        }
        if (cue.motion === 'ringBell') node.rotation.z = Math.sin(frame*0.73)*(1-t)*0.57;
        if (cue.motion === 'transfer') {
          target.copy(actor.socket(cue.targetSocket));
          positionAt(target,cue.targetOffset,yaw,true,0);
          node.position.lerpVectors(node.userData.start,target,t);
        }
        node.scale.setScalar(cueScale(cue,t,frame));
      }
    }
    for (const shot of snapshot.projectiles || []) {
      const start = shot.born/FPS;
      if (time < start) continue;
      const prev = previousShots.get(shot.id);
      const from = prev ?? {x:shot.startX,y:shot.startY ?? shot.y,z:shot.startZ};
      const t0 = prev ? previousTime : start;
      const f = snapshot.time > t0 ? THREE.MathUtils.clamp((time-t0)/(snapshot.time-t0),0,1) : 1;
      drawShot(shot,from,shot,f,time);
    }
    const currentZones = new Set();
    for (const z of snapshot.zones || []) {
      currentZones.add(z.id);
      knownZones.set(z.id,z);
    }
    for (const [id,z] of knownZones) {
      if (!currentZones.has(id) && (!present.has(z.source) || snapshot.time < z.expiresAt || time >= z.expiresAt+.36)) {
        knownZones.delete(id);
        continue;
      }
      if (time < z.born/FPS || time >= z.expiresAt) continue;
      if (showcase && z.kind === 'garden') {
        showcase.vineGarden(z,time-z.born/FPS);
        continue;
      }
      if (showcase && isCaskZone(z)) {
        showcase.caskSpill(z,time-z.born/FPS);
        continue;
      }
      const asset = z.kind === 'garden' ? 'garden' : 'pool';
      const n = instance(z.id,asset);
      const growth = Math.min(1,0.5+Math.max(0,time*FPS-z.born)/12);
      const width = 2*z.radius/extent(asset);
      n.position.set(z.x,z.y+0.04,z.z);
      n.scale.set(width*growth, growth, width*growth);
      if (asset === 'pool') {
        maskGround(n,z.id,z,z.radius);
        if (showcase) {
          updateBottleFilm(n,extent(asset),z,time-z.born/FPS,heightAt);
          showcase.bottleBubbles(z,time-z.born/FPS);
        }
      }
      if (z.kind === 'pool' && growth < 1 && assets.has('pool-tick')) {
        // The stain spreads during its first six frames. The splash hits its entire radius on contact.
        const rim = instance(`bottle-contact-${z.id}`,'pool-tick');
        rim.position.set(z.x,z.y+.095,z.z);
        rim.scale.setScalar(2*z.radius/extent('pool-tick'));
        maskGround(rim,z.id,z,z.radius);
        if (world) alignWineWave(rim,heightAt);
        fade(rim,.42*(1-(growth-.5)*2));
      }
    }
    const recentPunches = new Set(), remedyImpacts = new Map(), confirmedRemedies = new Set();
    if (showcase) for (const event of snapshot.events) {
      if (time < event.time || time-event.time >= .56) continue;
      if (event.kind === 'marker' && event.clip === 'SeriousPunch' && event.name === 'heavy_hit')
        recentPunches.add(`${event.source}/${event.time}`);
      if (event.kind === 'impact' && event.projectileKind === 'remedy') {
        remedyImpacts.set(event.projectileId,event);
        remedyImpacts.set(remedyContact(event),event);
      }
      if (event.kind === 'heal' && event.direct && present.has(event.target))
        confirmedRemedies.add(event.projectileId ?? remedyContact(event));
    }
    for (const e of snapshot.events) {
      const age = time-e.time;
      if (showcase && present.has(e.source)) {
        if (e.kind === 'marker' && e.clip === 'SeriousPunch' && e.name === 'heavy_hit')
          showcase.seriousPunch(e,age,actors.get(e.source));
        if (e.kind === 'marker' && e.clip === 'VineGarden' && e.name === 'plant')
          showcase.gardenPreparation(e,age);
        if (e.kind === 'impact' && e.projectileKind === 'cask') showcase.caskBreak(e,age);
        if (e.kind === 'impact' && e.projectileKind === 'remedy' &&
            !confirmedRemedies.has(e.projectileId) && !confirmedRemedies.has(remedyContact(e)))
          showcase.remedyMiss(e,age);
        if (e.kind === 'heal' && present.has(e.target)) {
          const impact = e.direct ? remedyImpacts.get(e.projectileId ?? remedyContact(e)) : undefined;
          showcase.remedyBurst(e,age,impact,e.direct ? 1 : .4);
        }
      }
      if (e.kind === 'marker') {
        const frame = e.frame+age*FPS+1e-8;
        for (const cue of markerCues.get(`${e.clip}/${e.name}`) || []) {
          const t = cueProgress(frame,cue);
          if (t < 0) continue;
          const n = instance(`marker-${e.id}-${cue.id}`,cue.asset);
          if (cue.asset === 'sprout' && e.plant) {
            const {x,y,z} = world ? gardenSupport(world,e.plant) : e.plant;
            n.position.set(x,y+.035,z);
          } else {
            n.position.set(e.x,e.y,e.z);
            positionAt(n.position,cue.offset,e.yaw,true);
          }
          n.rotation.y = e.yaw;
          const scale = cue.asset === 'reveal' ? 2*HEROES.sijidou.shift.range*t/extent('reveal') : cueScale(cue,t,frame);
          n.scale.setScalar(scale);
        }
      }
      if (e.kind === 'pulse_laser' && age >= 0 && age < .15) {
        const length = travel.set(e.endX-e.startX,e.endY-e.startY,e.endZ-e.startZ).length();
        if (length <= 1e-5) continue;
        travel.multiplyScalar(1/length);
        const opacity = THREE.MathUtils.clamp(Math.min(age/.012,(.15-age)/.042),0,1);
        const pulse = instance(`pulse-${e.id}`,'palm-bolt');
        pulse.position.set(e.startX,e.startY,e.startZ);
        pulse.quaternion.setFromUnitVectors(forward,travel);
        // A 0.14m visible pulse stays narrow while remaining readable at shoulder distance.
        pulse.scale.set(.14/sizes.get('palm-bolt').x,.14/sizes.get('palm-bolt').y,
          length/sizes.get('palm-bolt').z);
        fade(pulse,opacity*.63);
        discharges.update(pulse,length,age);
        if (e.contact !== 'range') {
          const impact = instance(`pulse-contact-${e.id}`,'muzzle');
          impact.position.set(e.endX,e.endY,e.endZ);
          impact.quaternion.setFromUnitVectors(forward,travel);
          impact.scale.setScalar(.42+.32*Math.sin(Math.PI*age/.15));
          fade(impact,opacity);
        }
      }
      if (e.kind === 'impact' && age < 0 && e.time > previousTime) {
        const prev = previousShots.get(e.projectileId);
        if (prev && present.has(prev.source) && (!prev.target || present.has(prev.target)))
          drawShot(prev,prev,e,(time-previousTime)/(e.time-previousTime),time);
      }
      if (age < 0 || age >= 0.36) continue;
      if (showcase && (e.kind === 'heal' || e.kind === 'impact' && ['remedy','cask'].includes(e.projectileKind))) continue;
      const melee = (e.kind === 'hit' || e.kind === 'base_hit') && e.direct && actors.get(e.source)?.hero === 'saitama';
      const asset = e.kind === 'impact' ? ({
        'palm-bolt':'muzzle','heat-bolt':'muzzle',bottle:'spill',cask:'cask-break',remedy:'heal',seed:'sprout',
      })[e.projectileKind] : melee && !recentPunches.has(`${e.source}/${e.time}`)
        ? 'fist-hit' : ({pool_tick:'pool-tick',pulse:'pool-tick',heal:'heal'})[e.kind];
      if (!asset) continue;
      const n = instance(`event-${e.id}`,asset);
      if (asset === 'pool-tick') {
        const zone = knownZones.get(e.zoneId);
        const radius = e.radius ?? (e.kind === 'pool_tick' ? HEROES.cowboy.primary.pool.radius :
          (zone?.radius ?? HEROES.cowboy.primary.pool.radius)+HEROES.cowboy.e.bonusRadius);
        n.position.set(e.x,e.y+.095,e.z);
        n.scale.setScalar(2*radius/extent(asset)*Math.min(1,.25+age/.3));
        maskGround(n,e.zoneId ?? e.id,e,radius);
        if (world) alignWineWave(n,heightAt);
        fade(n,(e.kind==='pulse' ? .84 : .59)*(1-THREE.MathUtils.smoothstep(age,.13,.36)));
      } else {
        n.position.set(e.x,e.kind === 'impact' ? e.y : e.y+.85,e.z);
        n.scale.setScalar(.3+Math.sin(Math.PI*age/.36));
        if (world && asset==='spill') maskGround(n,e.id,e,HEROES.cowboy.primary.pool.radius);
      }
    }
    for (const [id,n] of nodes) if (!used.has(id)) { release(n); nodes.delete(id); }
    for (const key of groundMasks.keys()) if (!usedMasks.has(key)) groundMasks.delete(key);
    showcase?.finish();
  }
  async function warmup(renderer,camera) {
    const ids = [];
    const warmCamera = camera.clone();
    warmCamera.position.set(0,2,-5);
    warmCamera.lookAt(0,1,2);
    warmCamera.updateMatrixWorld();
    const previousTarget = renderer.getRenderTarget();
    const viewport = renderer.getViewport(new THREE.Vector4());
    const scissor = renderer.getScissor(new THREE.Vector4());
    const scissorTest = renderer.getScissorTest();
    try {
      for (const asset of assets.keys()) {
        const id = `warmup-${asset}`, node = instance(id,asset);
        ids.push(id);
        node.position.set(0,1,0);
        if (asset === 'palm-bolt') discharges.update(node,4,.025);
        if (asset === 'beam') node.userData.controller.update({
          left:new THREE.Vector3(-.06,1,0),right:new THREE.Vector3(.06,1,0),
          end:new THREE.Vector3(0,1,8),time:.4,frontDistance:8,wall:true,
        });
      }
      showcase?.ready();
      // Use the gameplay framebuffer so color-space and vertex-alpha variants match.
      renderer.setRenderTarget(null);
      renderer.setViewport(0,0,64,64);
      renderer.setScissor(0,0,64,64);
      renderer.setScissorTest(true);
      await renderer.compileAsync(scene,warmCamera);
      renderer.render(scene,warmCamera);
    } finally {
      renderer.setRenderTarget(previousTarget);
      renderer.setViewport(viewport);
      renderer.setScissor(scissor);
      renderer.setScissorTest(scissorTest);
      for (const id of ids) { release(nodes.get(id)); nodes.delete(id); }
      showcase?.clear();
    }
  }
  function clear() {
    for (const node of nodes.values()) release(node);
    nodes.clear(); lastBeams.clear(); knownZones.clear(); groundMasks.clear(); showcase?.clear();
  }
  function dispose() {
    clear();
    for (const flame of flamePool) flame.dispose();
    flamePool.length = 0;
    for (const batches of materialPool.values()) for (const batch of batches)
      for (const material of batch) material.dispose();
    materialPool.clear();
    discharges.dispose();
    showcase?.dispose();
    group.removeFromParent();
  }
  return {update,warmup,clear,dispose,count:()=>nodes.size+(showcase?.count() ?? 0)};
}
