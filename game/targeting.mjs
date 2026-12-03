import {clipTiming, HEROES, RULES} from './rules.mjs';
import {actorRegionHit} from './hit-regions.mjs';
import {gaitAttachedPoint} from './gait-support.mjs';
export {actorRegionHit} from './hit-regions.mjs';

export function releasePoint(p) {
  return {x: p.x, y: p.y + 1, z: p.z};
}

export function localToWorld(player,yaw,[x,y,z]) {
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  return {x:player.x + x*cos + z*sin, y:player.y + y, z:player.z - x*sin + z*cos};
}

// Defaults use the first shot from each hand. Volley callers pass the individual marker origin.
const palmOffsets = {
  'palm.R': HEROES.genos.primary.markers.find(marker=>marker.socket==='palm.R').origin,
  'palm.L': HEROES.genos.primary.markers.find(marker=>marker.socket==='palm.L').origin,
  'palms.center': clipTiming('genos','Incinerate').muzzleCenter,
};

export function pulseOrigin(player, socket, origin = palmOffsets[socket], time, frame) {
  if (Number.isFinite(frame)) origin=gaitAttachedPoint(player,'PalmFire',frame,origin,time);
  return localToWorld(player,player.bodyYaw??player.yaw,origin);
}

export function laserCenter(player) {
  return pulseOrigin(player,'palms.center');
}

export function pulseEnd(world, player, spec, aim, socket = 'palms.center') {
  const start = pulseOrigin(player,socket);
  const desired = rangedEndpoint(start,aim,player.yaw,spec.range);
  const end = world.traceSolid(start,desired,spec.radius);
  return {start,end:end ?? desired,contact:end ? 'solid':'range',colliderId:end?.id,
    radius:spec.radius,socket,sockets:socket==='palms.center'?['palm.R','palm.L']:[socket]};
}

export function tracePulse(world, players, player, spec, aim, socket, time = 0, origin, frame) {
  const start = pulseOrigin(player,socket,origin,time,frame);
  const end = rangedEndpoint(start,aim,player.yaw,spec.range);
  // A raised hand can extend through a wall while the character capsule stays outside.
  const obstruction = world.traceSolid(releasePoint(player),start,spec.pulseRadius);
  if (obstruction) return {start,end:obstruction,contact:'solid',colliderId:obstruction.id};
  const wall = world.traceSolid(start,end,spec.pulseRadius);
  let nearest = wall?.t ?? Infinity, actor, regionHit;
  for (const body of players) {
    if (!body.alive || body.team === player.team) continue;
    const hit = actorRegionHit(start,end,body,spec.pulseRadius,time);
    if (hit && hit.t < nearest) { nearest = hit.t; actor = body; regionHit = hit; }
  }
  if (actor) return {start,end:along(start,end,nearest),contact:'actor',actor,regionHit};
  return {start,end:wall ?? end,contact:wall ? 'solid':'range',colliderId:wall?.id};
}

export function targetCenter(p) {
  return {x: p.x, y: p.y + (HEROES[p.hero]?.height ?? p.height) / 2, z: p.z};
}

export function along(a, b, t) {
  return {x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t};
}

export function rangedEndpoint(start, aim, yaw, range) {
  const dx = aim.x - start.x, dz = aim.z - start.z;
  const dy = Number.isFinite(aim.y) ? aim.y - start.y : 0;
  const length = Math.hypot(dx, dy, dz);
  if (length < 1e-8) return {x: start.x + range*Math.sin(yaw), y: start.y, z: start.z + range*Math.cos(yaw)};
  return along(start, {x:aim.x,y:start.y+dy,z:aim.z}, range / length);
}

// Intersect the radial interval and the height interval of an upright gameplay cylinder.
export function actorEntry(from, to, p, padding = 0) {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const ox = from.x - p.x, oz = from.z - p.z;
  const radius = RULES.radius + padding;
  const c = ox*ox + oz*oz - radius*radius, a = dx*dx + dz*dz;
  let lo = 0, hi = 1;
  if (a > 1e-16) {
    const b = ox*dx + oz*dz, disc = b*b - a*c;
    if (disc < 0) return Infinity;
    const root = Math.sqrt(disc);
    lo = Math.max(0, (-b-root)/a);
    hi = Math.min(1, (-b+root)/a);
  } else if (c > 0) return Infinity;
  const bottom = p.y-padding, top = p.y + HEROES[p.hero].height + padding;
  if (Math.abs(dy) > 1e-8) {
    const t0 = (bottom-from.y)/dy, t1 = (top-from.y)/dy;
    lo = Math.max(lo, Math.min(t0,t1)); hi = Math.min(hi, Math.max(t0,t1));
  } else if (from.y < bottom || from.y > top) return Infinity;
  return lo <= hi ? lo : Infinity;
}
