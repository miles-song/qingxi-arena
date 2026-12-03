import data from './hit-region-data.json' with {type:'json'};
import {FPS, HEROES, RULES} from './rules.mjs';
import {phase,rotate,sampleBones} from './rig-pose.mjs';
import {sampleGaitStep,upperTransitionPose} from './gait-support.mjs';
import {hasJumpState, jumpSampleTime} from './jump-phase.mjs';

export const hitRegionSources = Object.fromEntries(Object.entries(data.heroes).map(([hero, asset]) =>
  [hero, {source:asset.source, sha256:asset.sha256}]));

const mobileSkills = Object.fromEntries(Object.entries(HEROES).map(([hero,kit]) =>
  [hero,new Map(Object.values(kit).filter(skill=>skill?.mobile).map(skill=>[skill.clip,skill]))]));
const poseCache = new WeakMap();

function localVolumes(player, time) {
  const asset = data.heroes[player.hero];
  if (!asset) return [];
  const clipName = player.clip ?? 'Idle', start = player.clipStart ?? 0;
  const moveName = player.locomotion ?? 'Idle', moveStart = player.locomotionStart ?? 0;
  const clip = asset.clips[clipName] ?? asset.clips.Idle;
  const authorityJump = clipName === 'Jump' && hasJumpState(player);
  const sample = authorityJump ? jumpSampleTime(player,time) : phase(clip,time-start,player);
  const slot = player.action?.key ?? player.castState?.slot;
  const casting = HEROES[player.hero][slot]?.clip === clipName;
  const cacheKey = [player.hero,clipName,start,moveName,moveStart,time,sample,player.vx,player.vz,
    player.locomotionDistance,authorityJump,casting,player.gaitStep?.start,
    ...(player.gaitStep?[player.x,player.y,player.z,player.bodyYaw??player.yaw]:[])].join('/');
  const cached = poseCache.get(player);
  if (cached?.key === cacheKey) return cached.volumes;
  const skill = mobileSkills[player.hero].get(clipName);
  const gait = skill && moveName !== 'Idle' && asset.clips[moveName];
  let entry;
  if (gait && casting && moveStart < start) {
    const firstEvent = skill.markers[0].frame/FPS;
    const window = Math.min(.20,clipName==='Guard' ? firstEvent*.5 : firstEvent);
    const elapsed = Math.max(0,time-start);
    if (elapsed < window) {
      const u = elapsed/window;
      // Anchor the outgoing gait at cast time. The authority reports collision-resolved velocity.
      const distance = Math.max(0,player.locomotionDistance-elapsed*Math.hypot(player.vx??0,player.vz??0));
      entry = {gait,phase:phase(gait,start-moveStart,player,distance),weight:u*u*(3-2*u),
        additive:clipName==='PalmFire'};
    }
  }
  const support = sampleGaitStep(player,time) ?? (gait && sampleBones(asset,gait,phase(gait,time-moveStart,player),false,true));
  const pose = sampleBones(asset,clip,sample,authorityJump,false,entry,support,upperTransitionPose(player,time));
  const volumes = asset.volumes.map(volume => {
    const q = pose.rotations[volume.bone], origin = pose.positions[volume.bone];
    return {...volume, center:rotate(q,volume.center).map((v,i) => v+origin[i]),
      axes:volume.axes.map(axis => rotate(q,axis))};
  });
  poseCache.set(player,{key:cacheKey,volumes});
  return volumes;
}

// Body-only ellipsoids follow the published GLB's skeleton, joint rotations and root Y.
// Hair, hats, capes, backpacks and carried equipment never enter these volumes.
export function hitVolumes(player, time = 0) {
  const facing=player.bodyYaw??player.yaw??0;
  const yaw = [0,Math.sin(facing/2),0,Math.cos(facing/2)];
  const origin = [player.x,player.y,player.z];
  return localVolumes(player,time).map(volume => ({
    ...volume,
    center:rotate(yaw,volume.center).map((v,i) => v+origin[i]),
    axes:volume.axes.map(axis => rotate(yaw,axis)),
  }));
}

export function actorRegionHit(from, to, player, padding = 0, time = 0, motionSeconds = 0) {
  let nearest = null;
  // In a projectile tick, sweep relative to the target's authoritative displacement.
  const shifted = {x:from.x+(player.vx??0)*motionSeconds,
    y:from.y+(player.airborne ? player.vy??0 : 0)*motionSeconds,z:from.z+(player.vz??0)*motionSeconds};
  const delta = [to.x-shifted.x,to.y-shifted.y,to.z-shifted.z];
  for (const volume of hitVolumes(player,time)) {
    const offset = [shifted.x-volume.center[0],shifted.y-volume.center[1],shifted.z-volume.center[2]];
    let a = 0, b = 0, c = -1;
    for (let i=0;i<3;i++) {
      const axis = volume.axes[i], radius = volume.radii[i]+padding;
      const origin = axis.reduce((sum,v,k) => sum+v*offset[k],0)/radius;
      const direction = axis.reduce((sum,v,k) => sum+v*delta[k],0)/radius;
      a += direction*direction;
      b += origin*direction;
      c += origin*origin;
    }
    let t = 0;
    if (c > 0) {
      const discriminant = b*b-a*c;
      if (a < 1e-16 || discriminant < 0) continue;
      t = (-b-Math.sqrt(discriminant))/a;
      if (t < 0 || t > 1) continue;
    }
    if (nearest && t >= nearest.t) continue;
    const region = volume.region;
    nearest = {t,region,multiplier:RULES.hitRegionMultipliers[region],headshot:region==='head',
      x:from.x+(to.x-from.x)*t,y:from.y+(to.y-from.y)*t,z:from.z+(to.z-from.z)*t,
      bone:volume.name};
  }
  return nearest;
}
