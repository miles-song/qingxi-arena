import {HEROES, RULES} from './rules.mjs';

// Upright gameplay cylinders share the existing 0.35 m world/attack radius.
// Feet are at body.y and the top uses each hero's authored standing height.
const epsilon = 1e-8;
const height = body => HEROES[body.hero].height;
const radius = body => body.radius ?? RULES.radius;
const ordered = bodies => bodies.filter(body => body.alive).sort((a,b) =>
  String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0);
const overlapHeight = (a,b) => a.y < b.y + height(b) - epsilon &&
  b.y < a.y + height(a) - epsilon;

export function unitSupportAt(body, bodies, maxY) {
  let support = -Infinity;
  if (!body.alive) return support;
  for (const other of bodies) {
    if (other === body || !other.alive) continue;
    const top = other.y + height(other), r = radius(body) + radius(other);
    if (top <= maxY + epsilon && Math.hypot(body.x-other.x,body.z-other.z) < r - epsilon) {
      support = Math.max(support,top);
    }
  }
  return support;
}

export function sweepUnitVertical(body, bodies, dy, worldResult) {
  if (!body.alive) return worldResult;
  const result = {...worldResult};
  for (const other of bodies) {
    if (other === body || !other.alive) continue;
    const r = radius(body) + radius(other);
    if (Math.hypot(body.x-other.x,body.z-other.z) >= r - epsilon) continue;
    const top = other.y + height(other);
    if (dy <= 0 && body.y >= top - epsilon && result.y <= top) {
      result.y = top;
      result.grounded = true;
    } else if (dy > 0 && body.y + height(body) <= other.y + epsilon &&
      result.y + height(body) >= other.y) {
      result.y = other.y - height(body);
      result.ceiling = true;
    }
  }
  return result;
}

function worldMove(world, body, dx, dz) {
  if (Math.abs(dx)+Math.abs(dz) < 1e-12) return body;
  return world.moveBody(body.x,body.y,body.z,dx,dz,radius(body),height(body),!body.airborne);
}

function displace(world, body, dx, dz) {
  const next = worldMove(world,body,dx,dz);
  Object.assign(body,{x:next.x,y:next.y,z:next.z});
}

// Only invalid initial/spawn overlaps need separation. Regular movement sweeps
// to contact, without giving a moving fighter the ability to push an idle one.
export function separateUnits(world, bodies) {
  const units = ordered(bodies);
  for (let pass = 0; pass < 64; pass++) {
    let deepest = 0, moved = 0;
    for (let i = 0; i < units.length; i++) for (let j = i+1; j < units.length; j++) {
      const a = units[i], b = units[j];
      if (!overlapHeight(a,b)) continue;
      const dx = a.x-b.x, dz = a.z-b.z, distance = Math.hypot(dx,dz);
      const depth = radius(a)+radius(b)-distance;
      if (depth <= epsilon) continue;
      deepest = Math.max(deepest,depth);
      // Coincident spawn centres use a stable pair direction independent of
      // player-array order. Try the perpendicular too when a wall pins both.
      const angle = ((i+1)*2.399963229728653 + j) % (2*Math.PI);
      const nx = distance > epsilon ? dx/distance : Math.cos(angle);
      const nz = distance > epsilon ? dz/distance : Math.sin(angle);
      const ax = a.x, az = a.z, bx = b.x, bz = b.z;
      displace(world,a,nx*(depth+epsilon)/2,nz*(depth+epsilon)/2);
      const movedA = Math.max(0,(a.x-ax)*nx+(a.z-az)*nz);
      displace(world,b,-nx*(depth+epsilon-movedA),-nz*(depth+epsilon-movedA));
      const movedB = Math.max(0,(bx-b.x)*nx+(bz-b.z)*nz);
      if (movedA+movedB < depth) {
        const rest = depth+epsilon-movedA-movedB;
        displace(world,a,nx*rest,nz*rest);
      }
      if (Math.hypot(a.x-ax,a.z-az,b.x-bx,b.z-bz) < epsilon) {
        displace(world,a,-nz*(depth+epsilon),nx*(depth+epsilon));
        displace(world,b,nz*(depth+epsilon),-nx*(depth+epsilon));
      }
      moved += Math.hypot(a.x-ax,a.z-az,b.x-bx,b.z-bz);
    }
    if (deepest <= epsilon || moved < epsilon) break;
  }
}

// Swept disc interval intersected with the vertical overlap interval. Terrain
// heights come from moveBody, so separate terraces and airborne actors pass.
function contactTime(a,b,da,db) {
  const x = a.x-b.x, z = a.z-b.z, dx = da.x-db.x, dz = da.z-db.z;
  const r = radius(a)+radius(b), c = x*x+z*z-r*r;
  const speed2 = dx*dx+dz*dz, inward = x*dx+z*dz;
  let enter = 0, exit = 1;
  if (speed2 > epsilon*epsilon) {
    const disc = inward*inward-speed2*c;
    if (disc < 0) return null;
    const root = Math.sqrt(disc);
    enter = Math.max(enter,(-inward-root)/speed2);
    exit = Math.min(exit,(-inward+root)/speed2);
  } else if (c > epsilon) return null;
  const y = a.y-b.y, dy = da.y-db.y;
  if (Math.abs(dy) < epsilon) {
    if (!overlapHeight(a,b)) return null;
  } else {
    const low = (-height(a)+epsilon-y)/dy, high = (height(b)-epsilon-y)/dy;
    enter = Math.max(enter,Math.min(low,high));
    exit = Math.min(exit,Math.max(low,high));
  }
  if (enter > exit || exit < 0 || enter > 1) return null;
  const cx = x+dx*enter, cz = z+dz*enter, d = Math.hypot(cx,cz);
  if (d < epsilon) return null;
  const nx = cx/d, nz = cz/d;
  if (dx*nx+dz*nz >= -epsilon) return null;
  return {time:enter,nx,nz};
}

// All fighters submit one displacement for the same 120 Hz authority step.
// Resolve the earliest relative contact, remove only its closing component,
// and sweep the remaining tangential motion again against bodies and scenery.
export function moveUnits(world, bodies, moves) {
  const units = ordered(bodies);
  separateUnits(world,units);
  const starts = new Map(units.map(body => [body.id,{x:body.x,z:body.z}]));
  let pending = units.map(body => ({x:moves.get(body.id)?.dx ?? 0,z:moves.get(body.id)?.dz ?? 0}));
  if (pending.every(d => Math.abs(d.x)+Math.abs(d.z) < 1e-12)) return starts;
  const zeroTimePairs = new Set();
  for (let iteration = 0; iteration < 32; iteration++) {
    const deltas = units.map((body,i) => {
      const end = worldMove(world,body,pending[i].x,pending[i].z);
      return {x:end.x-body.x,y:end.y-body.y,z:end.z-body.z};
    });
    let first = null;
    for (let i = 0; i < units.length; i++) for (let j = i+1; j < units.length; j++) {
      const hit = contactTime(units[i],units[j],deltas[i],deltas[j]);
      if (hit && (!first || hit.time < first.time)) first = {...hit,i,j};
    }
    const fraction = first?.time ?? 1;
    for (let i = 0; i < units.length; i++) {
      displace(world,units[i],deltas[i].x*fraction,deltas[i].z*fraction);
    }
    if (!first) break;
    pending = deltas.map(d => ({x:d.x*(1-fraction),z:d.z*(1-fraction)}));
    const {i,j,nx,nz} = first, a = pending[i], b = pending[j];
    if (fraction > epsilon) zeroTimePairs.clear();
    else {
      const pair = i*units.length+j;
      // Scenery can remove part of the previous normal correction. If the
      // same contact still closes at zero time, stop only that blocked pair
      // for this step so independent units can finish their safe sweeps.
      if (zeroTimePairs.has(pair)) {
        a.x = a.z = b.x = b.z = 0;
        continue;
      }
      zeroTimePairs.add(pair);
    }
    const va = a.x*nx+a.z*nz, vb = b.x*nx+b.z*nz;
    const closing = vb-va;
    const incomingA = Math.max(0,-va), incomingB = Math.max(0,vb);
    const weight = incomingA+incomingB;
    const shareA = weight > epsilon ? incomingA/weight : 0.5;
    a.x += nx*closing*shareA;
    a.z += nz*closing*shareA;
    b.x -= nx*closing*(1-shareA);
    b.z -= nz*closing*(1-shareA);
  }
  separateUnits(world,units);
  return starts;
}
