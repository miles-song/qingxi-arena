import * as THREE from 'three';
import {actorEntry, rangedEndpoint, releasePoint, targetCenter, pulseOrigin, laserCenter} from '../targeting.mjs';
import {HEROES} from '../rules.mjs';

const clamp = THREE.MathUtils.clamp;

export function createChaseCamera(camera, world) {
  const ray = new THREE.Ray(), hit = new THREE.Vector3(), origin = new THREE.Vector3();
  const direction = new THREE.Vector3(), desired = new THREE.Vector3();
  const visible = [];
  let yaw = 0, pitch = -0.14, focusId, lastPlayer, lastActors, pendingLook = false;
  let boomLength, coverFraction, lastPivot;
  const lead = new THREE.Vector3(), probe = new THREE.Vector3(), eye = new THREE.Vector3();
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
  function coverAt(start) {
    const room = world.cameraClearance(start,1.45,2);
    return THREE.MathUtils.smoothstep(room,.48,1.45);
  }
  let lastPlayers, reticleOnActor;
  const aim = {yaw: 0, viewYaw: 0, aimX: 0, aimY: 1, aimZ: 0};

  function update(me, actors, players, dt = 0, render = true) {
    const hero = me && actors.get(me.id);
    if (!hero?.root || !hero.model || !Number.isFinite(hero.height) ||
        ![me.x,me.y,me.z,me.yaw,...hero.root.position].every(Number.isFinite)) return;
    lastPlayer = me; lastActors = actors; lastPlayers = players; pendingLook = false;
    if (focusId !== me.id) {
      yaw = me.yaw;
      pitch = -0.14;
      boomLength = coverFraction = lastPivot = undefined;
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
    // The lens and shoulder share one orientation. Lagging only the shoulder
    // makes it orbit through the shot after the player has stopped turning.
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    const horizontal = distanceBehind*cp;
    desired.set(origin.x-sy*horizontal-cy*side,
      origin.y-distanceBehind*sp+.15,origin.z-cy*horizontal+sy*side);
    ray.origin.copy(origin); ray.direction.subVectors(desired, origin).normalize();
    const fullLength = origin.distanceTo(desired);
    const safe = clearBoom(origin,ray.direction,fullLength);
    let target = coverAt(origin);
    if (elapsed>0 && lastPivot && origin.distanceToSquared(lastPivot)>1e-10) {
      // Start easing in before the moving shoulder reaches a corner. A future
      // position can only shorten the target, never authorize extra travel.
      lead.subVectors(origin,lastPivot).multiplyScalar(.20/elapsed).clampLength(0,1).add(origin);
      target = Math.min(target,coverAt(lead));
    }
    const blend = 1-Math.exp(-8*elapsed);
    // Damp the clearance change caused by walking. Turning changes the ray
    // immediately, so its previous collision distance cannot pull the eye
    // forward for several hundred milliseconds after mouse input has ended.
    const maxChange = 6*elapsed/fullLength;
    const framing = coverFraction===undefined ? target :
      coverFraction+clamp((target-coverFraction)*blend,-maxChange,maxChange);
    const reach = Math.min(safe,fullLength*framing);
    ray.at(Math.max(0, reach - 0.12), eye);
    eye.y = Math.max(eye.y, world.heightAt(eye.x, eye.z) + 0.14);
    if (render) {
      (lastPivot ??= new THREE.Vector3()).copy(origin);
      coverFraction = framing;
      boomLength = reach;
      const closeDistance = Math.min(2.8, 1.2 / Math.min(1, camera.aspect));
      const coverage = THREE.MathUtils.smoothstep(reach,closeDistance,closeDistance+.5);
      hero.readability?.setCameraCoverage(coverage);
      hero.model.visible = coverage>0;
      camera.position.copy(eye);
      camera.rotation.set(pitch, yaw + Math.PI, 0, 'YXZ');
      camera.updateMatrixWorld();
    }

    ray.set(eye, direction);
    ray.at(50, desired);
    let fraction = world.traceSolid(eye, desired)?.t ?? 1;
    reticleOnActor = false;
    visible.length = 0;
    for (const p of players) {
      const actor = actors.get(p.id);
      if (p.id === me.id || !actor?.alive || !actor.root?.visible ||
          ![...actor.root.position].every(Number.isFinite)) continue;
      const pos = actor.root.position;
      const body = {hero:actor.hero, team:p.team, x:pos.x, y:pos.y, z:pos.z};
      visible.push(body);
      const entry = actorEntry(eye, desired, body);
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
    const depth = desired.copy(targetCenter(foreground)).sub(eye).dot(direction);
    if (depth <= 0 || depth >= eye.distanceTo(hit)) return aim;
    const near = ray.at(depth,desired);
    if (origins.some(from=>Number.isFinite(actorEntry(from,rangedEndpoint(from,near,aim.yaw,spec.range),foreground,pad)))) return aim;
    return {...aim, aimX:near.x, aimY:near.y, aimZ:near.z};
  }
  return {
    update, getAim(slot) {
      if (pendingLook && lastPlayer) update(lastPlayer,lastActors,lastPlayers,0,false);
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
    reset() { focusId = lastPlayer = lastActors = lastPlayers = boomLength = coverFraction = lastPivot = undefined; pendingLook = false; },
  };
}
