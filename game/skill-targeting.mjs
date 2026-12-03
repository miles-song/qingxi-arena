import {clipTiming,FPS,SIMULATION_HZ,HEROES,RULES} from './rules.mjs';
import {actorEntry,actorRegionHit,along,localToWorld,rangedEndpoint,releasePoint,targetCenter,tracePulse,pulseEnd} from './targeting.mjs';
import {moveUnits} from './unit-collision.mjs';
import {gaitAttachedPoint} from './gait-support.mjs';
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));

// The GLB's grip is the reference point. The held prop's artwork can be offset from its grip.
function throwOrigin(hero,clip,asset,socket) {
  const cue = clipTiming(hero,clip).cues.find(c=>c.asset===asset && c.space==='world' &&
    (c.motion==='flight' || c.motion==='arcGround'));
  return {socket,offset:cue.offset};
}
const projectileOffsets = {
  bottle:throwOrigin('cowboy','BottleLob','bottle',[-.103158,1.799670,.518046]),
  'heat-bolt':{socket:[-.246581497,1.619255788,.538485362]},
  seed:throwOrigin('sijidou','SeedFlick','seed',[-.150087,1.071004,.494997]),
  remedy:throwOrigin('sijidou','GreenRemedy','remedy',[.199764,1.023513,.395755]),
  cask:{socket:[0,.27,.5]},
};
export function aimPoint(p, range, input) {
  const hasAim = Number.isFinite(input.aimX) && Number.isFinite(input.aimZ);
  const dx = hasAim ? input.aimX - p.x : Math.sin(p.yaw) * range;
  const dz = hasAim ? input.aimZ - p.z : Math.cos(p.yaw) * range;
  const ratio = Math.min(1, range / (Math.hypot(dx, dz) || 1));
  const y = p.y + 1;
  return {x: p.x + dx * ratio, z: p.z + dz * ratio,
    y: hasAim && Number.isFinite(input.aimY) ? y + (input.aimY - y) * ratio : undefined};
}

export function projectileEnds(world, p, a, spec, target,time) {
  const {projectile: kind, range} = spec;
  const base = kind==='cask' ? {...p,y:world.heightAt(p.x,p.z)} : p;
  const center = kind==='cask' ? {x:p.x,y:base.y+.27,z:p.z} : releasePoint(p);
  // The capsule can stay outside cover with a hand extended inside it.
  const marker=spec.markers.find(m=>m.name==='release_bottle'||m.name==='seed_fire');
  const {socket,offset}=projectileOffsets[kind];
  const grip=marker?gaitAttachedPoint(p,spec.clip,marker.frame,socket,time):socket;
  const origin=offset?grip.map((v,i)=>v+offset[i]):grip;
  const muzzle = localToWorld(base,p.bodyYaw??a.yaw,origin);
  const obstruction = world.traceSolid(center,muzzle);
  const start = obstruction ? along(center,muzzle,Math.max(0,obstruction.t-.0001)) : muzzle;
  let endpoint;
  if (kind === 'bottle') {
    const {minX,maxX,minZ,maxZ} = world.bounds;
    const x = clamp(a.aim.x,minX,maxX), z = clamp(a.aim.z,minZ,maxZ);
    endpoint = {x, y:world.heightAt(x,z), z};
  } else if (kind === 'remedy') {
    endpoint = targetCenter(target);
  } else if (kind === 'cask') {
    endpoint = {x:p.x+Math.sin(a.yaw)*range, z:p.z+Math.cos(a.yaw)*range, y:start.y};
  } else {
    endpoint = rangedEndpoint(start, a.aim, a.yaw, range);
  }
  return {start,endpoint};
}

export function projectileStep({world,players,team,spec,start,endpoint,from,f,time=0,motionSeconds=0}) {
  const next = along(start, endpoint, f);
  const bottle = spec.projectile === 'bottle', cask = spec.projectile === 'cask', remedy = spec.projectile === 'remedy';
  if (bottle) next.y += 4*f*(1-f)*spec.arcHeight;
  if (cask) {
    const floor = world.heightAt(next.x,next.z);
    // Follow ramps, but sweep into the vertical face of an abrupt step.
    next.y = Math.min(floor + 0.27, from.y + world.stepHeight);
  }
  const wall = world.traceSolid(from, next, cask || bottle || remedy ? 0 : spec.projectileRadius);
  let t = wall?.t ?? Infinity, struck = null, regionHit = null;
  if (!bottle && !remedy) {
    for (const actor of players) {
      if (!actor.alive || actor.team === team) continue;
      const hit = cask ? null : actorRegionHit(from,next,actor,spec.projectileRadius,time,motionSeconds);
      const enter = cask ? actorEntry(from,next,actor,spec.projectileRadius) : hit?.t ?? Infinity;
      if (enter < t) { t = enter; struck = actor; regionHit = hit; }
    }
  }
  const hit = Number.isFinite(t);
  // Keep a surface impact on the incident side for subsequent area line-of-sight checks.
  const position = hit ? along(from, next, Math.max(0,t - 0.0001)) : next;
  return {hit,position,actor:struck,regionHit,colliderId:struck ? null : wall?.id};
}

export function skillClip(spec,yaw,move) {
  if (spec.clip!=='JetBack') return spec.clip;
  const side=(move.mx||0)*Math.cos(yaw)-(move.mz||0)*Math.sin(yaw);
  return Math.abs(side)<spec.sideThreshold?'JetBack':side>0?'JetRight':'JetLeft';
}

export function moveHeading(clip,yaw) {
  if (clip==='JetBack') return yaw+Math.PI;
  if (clip==='JetRight') return yaw+Math.PI/2;
  if (clip==='JetLeft') return yaw-Math.PI/2;
  return yaw;
}

const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
export function healTarget(p,aim,spec,world,players) {
  const start=releasePoint(p);
  let best=null, closest=Infinity;
  for (const ally of players) {
    if (!ally.alive || ally.team!==p.team || ally.hp>=ally.maxHp || distance(p,ally)>spec.range || world.traceSolid(start,targetCenter(ally))) continue;
    const d=distance(ally,aim);
    if (d<closest) { best=ally; closest=d; }
  }
  return best;
}
export function pulseZones(p,spec,zones) {
  return zones.filter(z=>z.source===p.id && distance(p,z)<=spec.range);
}
export function plantPoint(p,yaw,spec,world) {
  const x=p.x+Math.sin(yaw)*spec.plantOffset, z=p.z+Math.cos(yaw)*spec.plantOffset;
  const clearance = .04;
  const maxY = p.y+world.stepHeight;
  const from = {x:p.x,y:p.y+clearance,z:p.z};
  const to = {x,y:world.supportAt(x,z,0,maxY)+clearance,z};
  const contact = world.traceSolid(from,to);
  const point = contact ? along(from,to,Math.max(0,contact.t-clearance/spec.plantOffset)) : to;
  return {x:point.x,y:world.supportAt(point.x,point.z,0,maxY),z:point.z};
}

export function gardenSupport(world, {x,y,z}) {
  return {x,y:world.supportAt(x,z,0,y),z};
}

function gardenHeightAt(world, center, x, z) {
  const maxY = Math.max(world.heightAt(x,z),center.y+world.stepHeight);
  return world.supportAt(x,z,0,maxY);
}

export function gardenLineOfSight(world, center, target) {
  const y = gardenHeightAt(world,center,target.x,target.z);
  return world.lineOfSight(center.x,center.z,target.x,target.z,target.colliderId,center.y,y);
}

// The radius is the skill's contact radius, independent of the target's own volume.
// For area attacks the perimeter samples the same ground sightlines as the authority.
export function areaShape(world,center,radius,yaw=0,angle=Math.PI*2,occluded=true) {
  const boundary=[];
  const garden = center.kind === 'garden';
  const heightAt = garden ? (x,z) => gardenHeightAt(world,center,x,z) : world.heightAt;
  const visible = garden
    ? (x,z) => gardenLineOfSight(world,center,{x,z})
    : (x,z) => world.lineOfSight(center.x,center.z,x,z);
  for (let i=0;i<=48;i++) {
    const a=yaw-angle/2+angle*i/48, dx=radius*Math.sin(a), dz=radius*Math.cos(a);
    let r=1;
    if (occluded && !visible(center.x+dx,center.z+dz)) {
      let lo=0, hi=1;
      for (let j=0;j<10;j++) {
        const m=(lo+hi)/2;
        if (visible(center.x+dx*m,center.z+dz*m)) lo=m;
        else hi=m;
      }
      r=lo;
    }
    const x=clamp(center.x+dx*r,world.bounds.minX,world.bounds.maxX);
    const z=clamp(center.z+dz*r,world.bounds.minZ,world.bounds.maxZ);
    boundary.push({x,y:heightAt(x,z),z});
  }
  return {kind:angle===Math.PI*2?'circle':'sector',
    center:{x:center.x,y:garden ? center.y : heightAt(center.x,center.z),z:center.z},
    radius,yaw,angle,boundary,...(garden && {heightAt})};
}

export function previewSkill({hero,slot,player,aim={},committed=false,move={},world,players=[],zones=[],time=0}) {
  const spec=HEROES[hero]?.[slot];
  if (!spec || !world || !player) return null;
  const yaw=aim.castYaw ?? (Number.isFinite(aim.yaw)?aim.yaw:player.yaw);
  const p={...player,yaw}, clip=skillClip(spec,yaw,move), shapes=[];
  const mobileFocus=spec.mobile && spec.projectile!=='bottle' && Number.isFinite(aim.aimX) && Number.isFinite(aim.aimZ);
  const point=mobileFocus || (committed && spec.projectile==='bottle')
    ? {x:aim.aimX,y:aim.aimY,z:aim.aimZ}
    : aimPoint(p,spec.range,aim);
  const result={slot,clip,shapes,targetId:null};
  if (spec.pulseRadius !== undefined) {
    for (const {socket,frame,origin} of spec.markers) {
      const {start,end}=tracePulse(world,players,p,spec,point,socket,time+frame/FPS,origin,frame);
      shapes.push({kind:'path', points:[start,end], radius:spec.pulseRadius});
    }
    return result;
  }
  if (spec.socket && spec.clip === 'Incinerate') {
    const pulse=pulseEnd(world,p,spec,point,spec.socket);
    const desired=rangedEndpoint(pulse.start,point,p.yaw,spec.range);
    shapes.push({kind:'path',points:[pulse.start,pulse.end],radius:pulse.radius,
      direction:{x:desired.x-pulse.start.x,y:desired.y-pulse.start.y,z:desired.z-pulse.start.z}});
    return result;
  }
  if (spec.moveStart!==undefined) {
    const heading=moveHeading(clip,yaw), frames=spec.moveEnd-spec.moveStart;
    const frameStep=FPS/SIMULATION_HZ, stride=spec.range*frameStep/frames;
    const forecast=[p,...players.filter(body=>body.id!==p.id && body.alive).map(body=>({...body}))];
    const moves=new Map([[p.id,{dx:Math.sin(heading)*stride,dz:Math.cos(heading)*stride}]]);
    const points=[{x:p.x,y:p.y,z:p.z}];
    const spillFrame=clip==='DrunkenStep'?spec.markers.find(m=>m.name==='slow_spill').frame:null;
    for (let f=spec.moveStart;f<spec.moveEnd;f+=frameStep) {
      moveUnits(world,forecast,moves);
      points.push({x:p.x,y:p.y,z:p.z});
      if (f===spillFrame) shapes.push(areaShape(world,p,spec.spill.radius));
    }
    shapes.unshift({kind:'path',points,radius:spec.radius??RULES.radius});
    return result;
  }
  if (spec.projectile) {
    const ally=spec.projectile==='remedy'?healTarget(p,point,spec,world,players):null;
    const releaseFrame=spec.markers.find(m=>['heat_shot','seed_fire','release_bottle','kick_cask','heal_seed'].includes(m.name)).frame;
    const {start,endpoint}=projectileEnds(world,p,{yaw,aim:point},spec,ally??p,time+releaseFrame/FPS);
    let from=start; const points=[start], trail=[];
    const frameStep=FPS/SIMULATION_HZ;
    for (let frame=frameStep;frame<=spec.flightFrames;frame+=frameStep) {
      const step=projectileStep({world,players,team:p.team,spec,start,endpoint,from,f:frame/spec.flightFrames,
        time:time+(releaseFrame+frame)/FPS});
      from=step.position;points.push(from);
      if (spec.projectile==='cask' && (frame-1)%spec.trailPeriodFrames===0) trail.push(from);
      if (step.hit) break;
    }
    if (spec.projectile==='remedy') {
      shapes.push(areaShape(world,p,spec.range,0,Math.PI*2,false));
      if (!ally) return result;
      result.targetId=ally.id;
    }
    shapes.push({kind:'path',points,radius:spec.projectileRadius??0});
    if (spec.projectile==='bottle') shapes.push(areaShape(world,from,spec.pool.radius));
    if (spec.projectile==='cask') shapes.push(areaShape(world,from,spec.radius));
    if (spec.projectile==='cask') {
      for (const center of trail) shapes.push({...areaShape(world,center,spec.trail.radius),effect:'slow'});
      shapes.push({...areaShape(world,from,spec.spill.radius),effect:'slow'});
    }
    return result;
  }
  if (clip==='Incinerate') {
    const start=releasePoint(p), end=rangedEndpoint(start,point,yaw,spec.range);
    shapes.push({kind:'path',points:[start,world.traceSolid(start,end,spec.radius)??end],radius:spec.radius,
      direction:{x:end.x-start.x,y:end.y-start.y,z:end.z-start.z}});
  } else if (clip==='CellarSnap') {
    for (const z of pulseZones(p,spec,zones)) shapes.push(areaShape(world,z,z.radius+spec.bonusRadius));
    if (!shapes.length) shapes.push({...areaShape(world,p,spec.range,0,Math.PI*2,false),guide:true});
  } else if (clip==='VineGarden') {
    shapes.push(areaShape(world,{...plantPoint(p,yaw,spec,world),kind:'garden'},spec.range));
  }
  else if (clip==='ScoutBell') shapes.push(areaShape(world,p,spec.range,0,Math.PI*2,false));
  else if (clip==='Guard') shapes.push(areaShape(world,p,RULES.radius,yaw,Math.PI,false));
  else shapes.push(areaShape(world,p,spec.range,yaw,Math.PI));
  return result;
}
