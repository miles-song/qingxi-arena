import * as THREE from 'three';
import {actorEntry, rangedEndpoint, releasePoint, targetCenter, pulseOrigin, laserCenter} from '../targeting.mjs';
import {HEROES} from '../rules.mjs';

const clamp = THREE.MathUtils.clamp;

export function createChaseCamera(camera, world) {
  const ray = new THREE.Ray(), hit = new THREE.Vector3(), origin = new THREE.Vector3();
  const direction = new THREE.Vector3(), desired = new THREE.Vector3();
  const visible = [];
  let yaw = 0, pitch = -0.14, focusId, lastPlayer, lastActors, pendingLook = false;
  let boomLength, lastPivot, orbitYaw, orbitPitch;
  const lead = new THREE.Vector3(), probe = new THREE.Vector3();
  // Each step stays inside a sphere that is clear of every solid and floor.
  // Three conservative steps suffice for a shoulder camera and keep the reach
  // continuous through a grazing contact, including a turn between two boxes.
  function clearBoom(start,unit,length) {
    let distance = 0;
    for (let i=0; i<3 && distance<length; i++) {
      probe.copy(start).addScaledVector(unit,distance);
      distance += world.cameraClearance(probe,length-distance);
    }
    return distance;
  }
  // Near cover, rotate at the eye. Looking along or away from a wall must
  // not reopen a shoulder orbit while the player is still standing there.
  function orbitTarget(start,length,safe) {
    const room = world.cameraClearance(start,1.45,2);
    return Math.min(safe,length*THREE.MathUtils.smoothstep(room,.48,1.45));
  }
  let lastPlayers, reticleOnActor;
  const aim = {yaw: 0, viewYaw: 0, aimX: 0, aimY: 1, aimZ: 0};

  function update(me, actors, players, dt = 0) {
    const hero = me && actors.get(me.id);
    if (!hero?.root || !hero.model || !Number.isFinite(hero.height) ||
        ![me.x,me.y,me.z,me.yaw,...hero.root.position].every(Number.isFinite)) return;
    lastPlayer = me; lastActors = actors; lastPlayers = players; pendingLook = false;
    if (focusId !== me.id) {
      orbitYaw = yaw = me.yaw;
      orbitPitch = pitch = -0.14;
      boomLength = lastPivot = undefined;
    }
    focusId = me.id;
    const pos = hero.root.position, h = hero.height;
    // The shoulder view leaves the reticle clear and keeps the head above
    // mid-frame, including when the fighter leans forward to charge.
    const landscape = THREE.MathUtils.smoothstep(camera.aspect, 0.6, 1.35);
    const side = THREE.MathUtils.lerp(0.48, 0.56, landscape);
    const distanceBehind = THREE.MathUtils.lerp(3.5, 1.9, landscape);
    origin.copy(pos).y += h * 0.78;
    const elapsed = Number.isFinite(dt) ? Math.max(0,dt) : 0;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    direction.set(Math.sin(yaw)*cp,sp,Math.cos(yaw)*cp);
    // Mouse input rotates the lens immediately. Limit only its travel around
    // the actor so a single 180-degree input cannot teleport the viewpoint.
    const turn = Math.atan2(Math.sin(yaw-orbitYaw),Math.cos(yaw-orbitYaw));
    const tilt = pitch-orbitPitch;
    const arc = Math.hypot(Math.hypot(distanceBehind,side)*turn,distanceBehind*tilt);
    const fractionOfArc = arc>0 ? Math.min(1,14*elapsed/arc) : 0;
    orbitYaw += turn*fractionOfArc;
    orbitPitch += tilt*fractionOfArc;
    const sy = Math.sin(orbitYaw), cy = Math.cos(orbitYaw);
    const horizontal = distanceBehind*Math.cos(orbitPitch);
    desired.set(origin.x-sy*horizontal-cy*side,
      origin.y-distanceBehind*Math.sin(orbitPitch)+.15,origin.z-cy*horizontal+sy*side);
    ray.origin.copy(origin); ray.direction.subVectors(desired, origin).normalize();
    const fullLength = origin.distanceTo(desired);
    const safe = clearBoom(origin,ray.direction,fullLength);
    let target = orbitTarget(origin,fullLength,safe);
    if (elapsed>0 && lastPivot && origin.distanceToSquared(lastPivot)>1e-10) {
      // Start easing in before the moving shoulder reaches a corner. A future
      // position can only shorten the target, never authorize extra travel.
      lead.subVectors(origin,lastPivot).multiplyScalar(.20/elapsed).clampLength(0,1).add(origin);
      target = Math.min(target,orbitTarget(lead,fullLength,clearBoom(lead,ray.direction,fullLength)));
    }
    if (elapsed>0 || !lastPivot) (lastPivot ??= new THREE.Vector3()).copy(origin);
    const blend = 1-Math.exp(-8*elapsed);
    const maxTravel = 6*elapsed;
    boomLength = Math.min(safe,boomLength===undefined ? target :
      boomLength+clamp((target-boomLength)*blend,-maxTravel,maxTravel));
    ray.at(Math.max(0, boomLength - 0.12), camera.position);
    camera.position.y = Math.max(camera.position.y, world.heightAt(camera.position.x, camera.position.z) + 0.14);
    const closeDistance = Math.min(2.8, 1.2 / Math.min(1, camera.aspect));
    const coverage = THREE.MathUtils.smoothstep(boomLength,closeDistance,closeDistance+.5);
    hero.readability?.setCameraCoverage(coverage);
    hero.model.visible = coverage>0;
    // Mouse look owns orientation, including when collision collapses the boom.
    camera.rotation.set(pitch, yaw + Math.PI, 0, 'YXZ');
    camera.updateMatrixWorld();

    ray.set(camera.position, direction);
    ray.at(50, desired);
    let fraction = world.traceSolid(camera.position, desired)?.t ?? 1;
    reticleOnActor = false;
    visible.length = 0;
    for (const p of players) {
      const actor = actors.get(p.id);
      if (p.id === me.id || !actor?.alive || !actor.root?.visible ||
          ![...actor.root.position].every(Number.isFinite)) continue;
      const pos = actor.root.position;
      const body = {hero:actor.hero, team:p.team, x:pos.x, y:pos.y, z:pos.z};
      visible.push(body);
      const entry = actorEntry(camera.position, desired, body);
      if (entry < fraction) { fraction = entry; reticleOnActor = true; }
    }
    ray.at(50 * fraction, hit);
    aim.aimX = hit.x; aim.aimY = hit.y; aim.aimZ = hit.z;
    // The reticle ray can strike a wall between the camera and the player's
    // shoulder. That surface is a targeting result, never a turn command.
    aim.yaw = yaw;
    aim.viewYaw = yaw;
  }
  function directAim(slot) {
    const spec = HEROES[lastPlayer?.hero]?.[slot];
    if (reticleOnActor && (spec?.clip==='PunchFlurry' || spec?.clip==='SeriousPunch')) {
      const dx=hit.x-lastPlayer.x, dz=hit.z-lastPlayer.z;
      if (Math.hypot(dx,dz)>1e-8) return {...aim,castYaw:Math.atan2(dx,dz)};
    }
    const pad = spec?.pulseRadius ?? spec?.projectileRadius ?? (spec?.clip === 'Incinerate' ? spec.radius : undefined);
    if (pad === undefined || spec.projectile === 'cask') return aim;
    if (!reticleOnActor && spec.projectile !== 'bottle') {
      const from = releasePoint(lastPlayer);
      const forward = (hit.x-from.x)*Math.sin(yaw)+(hit.z-from.z)*Math.cos(yaw);
      // Before the hit clears the gun, fire along the view. Ease into
      // convergence beyond the gun; projectile collision still stops at cover.
      if (forward < 1.6) {
        const alongView = Math.max(1.6,forward)/Math.cos(pitch);
        const w = THREE.MathUtils.smoothstep(forward,0.8,1.6);
        return { ...aim,
          aimX:THREE.MathUtils.lerp(from.x+alongView*direction.x,hit.x,w),
          aimY:THREE.MathUtils.lerp(from.y+alongView*direction.y,hit.y,w),
          aimZ:THREE.MathUtils.lerp(from.z+alongView*direction.z,hit.z,w) };
      }
    }
    const origins = spec.pulseRadius !== undefined
      ? spec.markers.map(m=>pulseOrigin({...lastPlayer,yaw:aim.yaw},m.socket,m.origin))
      : spec.clip==='Incinerate'?[laserCenter({...lastPlayer,yaw:aim.yaw})]:[releasePoint(lastPlayer)];
    let nearest = Infinity, foreground;
    for (const from of origins) {
      const to = rangedEndpoint(from,hit,aim.yaw,spec.range);
      const wall = world.traceSolid(from,to,pad);
      for (const body of visible) {
        if (body.team === lastPlayer.team) continue;
        const t = actorEntry(from,to,body,pad);
        if (t < nearest && t < (wall?.t ?? Infinity)) { nearest=t; foreground=body; }
      }
    }
    if (!foreground) return aim;
    // At shoulder-camera depth a distant background point can send the shot
    // through a nearby body that the crosshair cleared. Converge at its depth.
    const depth = desired.copy(targetCenter(foreground)).sub(camera.position).dot(direction);
    if (depth <= 0 || depth >= camera.position.distanceTo(hit)) return aim;
    const near = ray.at(depth,desired);
    if (origins.some(from=>Number.isFinite(actorEntry(from,rangedEndpoint(from,near,aim.yaw,spec.range),foreground,pad)))) return aim;
    return {...aim, aimX:near.x, aimY:near.y, aimZ:near.z};
  }
  return {
    update, getAim(slot) {
      if (pendingLook && lastPlayer) update(lastPlayer,lastActors,lastPlayers);
      return {...(slot ? directAim(slot) : aim)};
    },
    look(dx, dy) {
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
      yaw -= dx * 0.0025;
      pitch = clamp(pitch - dy * 0.0024, -1.02, 0.70);
      pendingLook = true;
      aim.viewYaw = yaw;
    },
    stats: () => ({viewYaw:yaw, viewPitch:pitch, obstructionDistance:boomLength ?? null}),
    reset() { focusId = lastPlayer = lastActors = lastPlayers = boomLength = lastPivot = undefined; pendingLook = false; },
  };
}
