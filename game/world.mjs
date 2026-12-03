import {RULES} from './rules.mjs';
import {along} from './targeting.mjs';
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function bounds(x, z, width, depth) {
  return { minX: x - width / 2, maxX: x + width / 2, minZ: z - depth / 2, maxZ: z + depth / 2 };
}

function contains(b, x, z) {
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
}

// Clip a segment against its XZ footprint. Entry/exit heights then suffice for
// planar ramp tops as well as horizontal box tops.
function interval(b, x, z, dx, dz, padding = 0) {
  let entry = 0;
  let exit = 1;
  for (const [start, delta, lo, hi] of [[x, dx, b.minX-padding, b.maxX+padding], [z, dz, b.minZ-padding, b.maxZ+padding]]) {
    if (delta === 0) {
      if (start < lo || start > hi) return null;
      continue;
    }
    const a = (lo - start) / delta, c = (hi - start) / delta;
    entry = Math.max(entry, Math.min(a, c));
    exit = Math.min(exit, Math.max(a, c));
    if (entry > exit) return null;
  }
  return [entry, exit];
}

export function createWorld(layout) {
  let world;
  let colliderRevision = 0;
  const limits = layout.bounds;
  const radius = layout.navigation.agentRadius;
  const step = layout.navigation.stepHeight;
  const height = layout.navigation.agentHeight;
  const floors = layout.surfaces.filter(s => s.walkable).map(s => {
    if (s.shape === 'incline') {
      const [a, b, , d] = s.topVertices;
      const vx = b[0] - a[0], vz = b[2] - a[2], wx = d[0] - a[0], wz = d[2] - a[2];
      const det = vx * wz - vz * wx;
      const gx = ((b[1] - a[1]) * wz - (d[1] - a[1]) * vz) / det;
      const gz = (vx * (d[1] - a[1]) - wx * (b[1] - a[1])) / det;
      return {
        minX: Math.min(...s.topVertices.map(v => v[0])), maxX: Math.max(...s.topVertices.map(v => v[0])),
        minZ: Math.min(...s.topVertices.map(v => v[2])), maxZ: Math.max(...s.topVertices.map(v => v[2])),
        id: s.id, yAt: (x, z) => a[1] + gx * (x - a[0]) + gz * (z - a[2]), raised: true, incline: true,
        normalY:1/Math.hypot(1,gx,gz)
      };
    }
    return { ...bounds(s.center[0], s.center[2], ...s.size), id: s.id, yAt: () => s.walkableTopY, raised: s.kind === 'raised-side-lane' };
  });
  const raised = floors.filter(f => f.raised);
  const ramps = floors.filter(f => f.incline);
  const solids = layout.colliders.filter(c => ['cover', 'overhead', 'breakable', 'objective'].includes(c.role)).map(c => ({
    ...bounds(c.center[0], c.center[2], c.size[0], c.size[2]), id: c.id, role: c.role, enabled: true,
    low: c.center[1] - c.size[1] / 2, high: c.center[1] + c.size[1] / 2
  }));
  const solidById = new Map(solids.map(box => [box.id, box]));
  const grass = layout.concealment.map(g => ({ ...bounds(g.center[0], g.center[2], ...g.footprint), id: g.id, depth: g.depth }));

  function heightAt(x, z) {
    let y = 0;
    for (const f of floors) if (contains(f, x, z)) y = Math.max(y, f.yAt(x, z));
    return y;
  }

  // Radius of a free sphere at this point, capped by the requested distance.
  // A ramp is the intersection of its footprint and its sloping half-space.
  // Distance to either bounds its volume distance from below.
  function cameraClearance(point, limit, floorHeightScale=1) {
    let free = Math.min(limit, point.x-limits.minX-.075, limits.maxX-point.x-.075,
      point.z-limits.minZ-.075, limits.maxZ-point.z-.075);
    for (const box of solids) {
      if (!box.enabled) continue;
      const dx = point.x-clamp(point.x,box.minX,box.maxX);
      const dz = point.z-clamp(point.z,box.minZ,box.maxZ);
      if (Math.abs(dx)>free+.075 || Math.abs(dz)>free+.075) continue;
      const dy = point.y-clamp(point.y,box.low,box.high);
      free = Math.min(free,Math.hypot(dx,dy,dz)-.075);
    }
    for (const floor of floors) {
      const dx = point.x-clamp(point.x,floor.minX,floor.maxX);
      const dz = point.z-clamp(point.z,floor.minZ,floor.maxZ);
      const top = (point.y-floor.yAt(point.x,point.z))*(floor.normalY ?? 1);
      free = Math.min(free,Math.max(Math.hypot(dx,dz),top*floorHeightScale)-.14);
    }
    return Math.max(0,free);
  }

  function traceSolid(from, to, padding = 0) {
    const dx = to.x-from.x, dy = to.y-from.y, dz = to.z-from.z;
    let nearest = Infinity, id;
    for (const b of solids) {
      if (!b.enabled) continue;
      const span = interval(b, from.x, from.z, dx, dz, padding);
      if (!span) continue;
      const low = b.low-padding, high = b.high+padding;
      let [enter, exit] = span;
      if (Math.abs(dy) < 1e-12) {
        if (from.y < low || from.y > high) continue;
      } else {
        const a = (low-from.y)/dy, c = (high-from.y)/dy;
        enter = Math.max(enter, Math.min(a,c));
        exit = Math.min(exit, Math.max(a,c));
      }
      if (enter <= exit && enter < nearest) { nearest = enter; id = b.id; }
    }
    for (const floor of floors) {
      const span = interval(floor, from.x, from.z, dx, dz, padding);
      if (!span || span[0] >= nearest) continue;
      const [a,b] = span;
      const clearance = t => from.y + dy*t - padding - floor.yAt(from.x+dx*t, from.z+dz*t);
      const h0 = clearance(a), h1 = clearance(b);
      if (h0 > 0 && h1 > 0) continue;
      const t = h0 <= 0 ? a : a + (b-a)*h0/(h0-h1);
      if (t < nearest) { nearest = t; id = floor.id; }
    }
    const inside = contains(limits, from.x, from.z);
    if (inside && !contains(limits, to.x, to.z)) {
      const t = interval(limits, from.x, from.z, dx, dz)[1];
      if (t < nearest) { nearest = t; id = 'boundary'; }
    }
    return Number.isFinite(nearest) ? {t: nearest, id, ...along(from,to,nearest)} : null;
  }

  // Return the actual face point for a swept projectile center or area origin.
  // An origin inside the box has zero distance to its volume and hits its nearest face.
  function closestSolidPoint(id, origin) {
    const b = solidById.get(id);
    if (!b?.enabled) return null;
    const x = clamp(origin.x, b.minX, b.maxX), y = clamp(origin.y, b.low, b.high);
    const z = clamp(origin.z, b.minZ, b.maxZ);
    const dx = origin.x-x, dy = origin.y-y, dz = origin.z-z;
    const distance = Math.hypot(dx,dy,dz);
    if (distance > 1e-10) return {id,x,y,z,distance,nx:dx/distance,ny:dy/distance,nz:dz/distance};
    const faces = [
      [x-b.minX,-1,0,0], [b.maxX-x,1,0,0], [y-b.low,0,-1,0],
      [b.high-y,0,1,0], [z-b.minZ,0,0,-1], [b.maxZ-z,0,0,1],
    ];
    const [offset,nx,ny,nz] = faces.reduce((nearest,face)=>face[0]<nearest[0]?face:nearest);
    return {id,x:x+nx*offset,y:y+ny*offset,z:z+nz*offset,distance:0,nx,ny,nz};
  }

  function bodyBlocker(x, z, r, y, bodyHeight, allowedStep, clearance) {
    for (const b of solids) {
      if (!b.enabled || b.high <= y + clearance || b.low >= y + bodyHeight - 0.00001) continue;
      const dx = x - clamp(x, b.minX, b.maxX), dz = z - clamp(z, b.minZ, b.maxZ);
      if (dx * dx + dz * dz < r * r || contains(b, x, z)) return b;
    }
    // Keep the capsule off the vertical face at the side of each terrace.
    for (const f of raised) {
      const cx = clamp(x, f.minX, f.maxX), cz = clamp(z, f.minZ, f.maxZ);
      if ((cx - x) ** 2 + (cz - z) ** 2 < r * r && f.yAt(cx, cz) - y > allowedStep) return f;
    }
    return null;
  }

  function canStand(x, z, r, y, bodyHeight = height, allowedStep = step, clearance = 0.02) {
    return x >= limits.minX + r && x <= limits.maxX - r && z >= limits.minZ + r && z <= limits.maxZ - r &&
      !bodyBlocker(x,z,r,y,bodyHeight,allowedStep,clearance);
  }

  function clearWalk(x, z, tx, tz, r = radius) {
    const dx = tx - x, dz = tz - z, n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.16));
    let y = heightAt(x, z);
    for (let i = 1; i <= n; i++) {
      const nx = x + dx * i / n, nz = z + dz * i / n, ny = heightAt(nx, nz);
      if (Math.abs(ny - y) > step || !canStand(nx, nz, r, ny)) return false;
      y = ny;
    }
    return true;
  }

  function move(x, z, dx, dz, r = radius) {
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.14));
    const sx = dx / n, sz = dz / n;
    let y = heightAt(x, z);
    function advance(nx, nz) {
      nx = clamp(nx, limits.minX + r, limits.maxX - r);
      nz = clamp(nz, limits.minZ + r, limits.maxZ - r);
      const ny = heightAt(nx, nz);
      if (Math.abs(ny - y) > step || !canStand(nx, nz, r, ny)) return false;
      x = nx; z = nz; y = ny;
      return true;
    }
    for (let i = 0; i < n; i++) {
      if (advance(x + sx, z + sz)) continue;
      if (Math.abs(sx) >= Math.abs(sz)) {
        advance(x + sx, z); advance(x, z + sz);
      } else {
        advance(x, z + sz); advance(x + sx, z);
      }
    }
    return { x, y, z };
  }

  function overlaps(b, x, z, r) {
    if (r === 0) return contains(b,x,z);
    const cx = clamp(x, b.minX, b.maxX), cz = clamp(z, b.minZ, b.maxZ);
    return (cx - x) ** 2 + (cz - z) ** 2 < r * r;
  }

  // At a continuous ramp join, follow the slope under the center. Open ledges
  // and solid tops can support the footprint until its trailing edge clears.
  function supportAt(x, z, r = radius, maxY = Infinity) {
    const centerY = world.heightAt(x, z);
    const ramp = ramps.find(f => contains(f, x, z) && f.yAt(x, z) >= centerY - 0.00001);
    let support = centerY <= maxY + 0.00001 ? centerY : 0;
    for (const f of floors) {
      if (!overlaps(f, x, z, r)) continue;
      const cx = clamp(x, f.minX, f.maxX), cz = clamp(z, f.minZ, f.maxZ);
      const y = f.yAt(cx, cz);
      if (ramp && y > centerY && contains(ramp, cx, cz) && Math.abs(ramp.yAt(cx, cz) - y) <= 0.00001) continue;
      if (y <= maxY + 0.00001) support = Math.max(support, y);
    }
    for (const b of solids) {
      if (b.enabled && b.high <= maxY + 0.00001 && overlaps(b, x, z, r)) support = Math.max(support, b.high);
    }
    return support;
  }

  function moveBody(x, y, z, dx, dz, r = radius, bodyHeight = height, grounded = false) {
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.14));
    const sx = dx / n, sz = dz / n;
    function probe(nx, nz, commit) {
      const support = supportAt(nx, nz, r, y + (grounded ? step : 0.00001));
      const supported = grounded && y - support <= step;
      const ny = supported ? support : y;
      const box = bodyBlocker(nx,nz,r,ny,bodyHeight,grounded ? step : 0.00001,0.00001);
      if (!box && commit) { x = nx; y = ny; z = nz; grounded = supported; }
      return box;
    }
    for (let i = 0; i < n; i++) {
      let rx = clamp(x+sx,limits.minX+r,limits.maxX-r)-x;
      let rz = clamp(z+sz,limits.minZ+r,limits.maxZ-r)-z;
      for (let slide = 0; slide < 3 && Math.abs(rx)+Math.abs(rz)>1e-9; slide++) {
        let box=probe(x+rx,z+rz,true);
        if (!box) break;
        // Once in contact, subsequent ticks should cost one probe and should
        // not gain another fraction of a step toward the wall.
        const nearX=x-clamp(x,box.minX,box.maxX), nearZ=z-clamp(z,box.minZ,box.maxZ);
        let free=0;
        if (Math.hypot(nearX,nearZ)>r+1e-6) {
          let blocked=1;
          for (let j=0;j<18;j++) {
            const mid=(free+blocked)*.5;
            const obstacle=probe(x+mid*rx,z+mid*rz,false);
            if (obstacle) {blocked=mid;box=obstacle;} else free=mid;
          }
          probe(x+free*rx,z+free*rz,true);
        }
        const nx=x-clamp(x,box.minX,box.maxX), nz=z-clamp(z,box.minZ,box.maxZ);
        const lengthSquared=nx*nx+nz*nz;
        if (lengthSquared<1e-16) break;
        rx*=1-free; rz*=1-free;
        const normal=(rx*nx+rz*nz)/lengthSquared;
        if (normal>=0) break;
        rx=clamp(x+rx-normal*nx,limits.minX+r,limits.maxX-r)-x;
        rz=clamp(z+rz-normal*nz,limits.minZ+r,limits.maxZ-r)-z;
      }
    }
    return {x, y, z, grounded, supportY: supportAt(x, z, r, y + 0.00001)};
  }

  function sweepVertical(x, y, z, dy, r = radius, bodyHeight = height) {
    let nextY = y + dy, grounded = false, ceiling = false;
    if (dy <= 0) {
      const support = supportAt(x, z, r, y);
      if (nextY <= support) { nextY = support; grounded = true; }
    } else {
      for (const b of solids) {
        if (!b.enabled || !overlaps(b, x, z, r) || b.low < y + bodyHeight - 0.00001) continue;
        if (nextY + bodyHeight >= b.low) {
          nextY = Math.min(nextY, b.low - bodyHeight);
          ceiling = true;
        }
      }
    }
    return {y: nextY, grounded, ceiling};
  }

  function lineOfSight(ax, az, bx, bz, ignoreId, fromY = heightAt(ax, az), toY = heightAt(bx, bz)) {
    const dx = bx - ax, dz = bz - az;
    const ay = fromY + 1.02, dy = toY + 1.02 - ay;
    for (const b of solids) {
      if (!b.enabled || b.id === ignoreId) continue;
      const span = interval(b, ax, az, dx, dz);
      if (!span) continue;
      const lo = ay + dy * span[0], hi = ay + dy * span[1];
      if (Math.min(lo, hi) <= b.high && Math.max(lo, hi) >= b.low) return false;
    }
    for (const f of raised) {
      const span = interval(f, ax, az, dx, dz);
      if (span?.some(t => f.yAt(ax + dx * t, az + dz * t) >= ay + dy * t)) return false;
    }
    return true;
  }

  const grassAt = (x, z) => grass.find(g => contains(g, x, z))?.id ?? null;
  function visible(observer, target, time = 0) {
    if (observer.team === target.team) return true;
    if (observer.alive === false || target.alive === false) return false;
    const range = Math.hypot(observer.x - target.x, observer.z - target.z);
    if (range > RULES.sightRange || !lineOfSight(observer.x, observer.z, target.x, target.z)) return false;
    const patch = grass.find(g => contains(g, target.x, target.z));
    return !patch || contains(patch, observer.x, observer.z) || range <= (patch.depth === 'deep' ? RULES.deepGrassDetection : RULES.shallowGrassDetection) ||
      target.revealUntil > time || target.revealed === true;
  }
  function teamVisible(viewer, target, players, time = 0) {
    return viewer.team === target.team || players.some(p => p.team === viewer.team && visible(p, target, time));
  }

  // One-metre lattice, with edge masks invalidated when destructibles change.
  // Search order rotates with travel direction so equal-cost mirrored routes agree.
  const x0 = Math.ceil(limits.minX + radius), z0 = Math.ceil(limits.minZ + radius);
  const width = Math.floor(limits.maxX - radius) - x0 + 1;
  const depth = Math.floor(limits.maxZ - radius) - z0 + 1;
  const size = width * depth, known = new Uint8Array(size), openEdge = new Uint8Array(size);
  const offsets = [[0,1],[1,1],[1,0],[1,-1],[0,-1],[-1,-1],[-1,0],[-1,1]];
  const point = i => ({ x: x0 + i % width, z: z0 + Math.floor(i / width) });
  const index = (x, z) => (z - z0) * width + x - x0;
  const inGrid = (x, z) => x >= x0 && z >= z0 && x < x0 + width && z < z0 + depth;
  function edge(i, j, direction, a, b) {
    const bit = 1 << direction;
    if (!(known[i] & bit)) {
      const reverse = 1 << ((direction + 4) % 8);
      known[i] |= bit; known[j] |= reverse;
      if (clearWalk(a.x, a.z, b.x, b.z) && canStand(a.x, a.z, radius, heightAt(a.x, a.z))) {
        openEdge[i] |= bit; openEdge[j] |= reverse;
      }
    }
    return !!(openEdge[i] & bit);
  }
  function path(ax, az, bx, bz) {
    if (clearWalk(ax, az, bx, bz)) return [{ x: bx, z: bz }];
    const direction = bz > az || (bz === az && bx > ax) ? 1 : -1;
    function nearNode(x, z, requireConnection) {
      const ix = clamp(direction * Math.round(direction * x), x0, x0 + width - 1);
      const iz = clamp(direction * Math.round(direction * z), z0, z0 + depth - 1);
      let best = -1, dist = Infinity;
      for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
        const nx = ix + dx * direction, nz = iz + dz * direction;
        const d = (nx - x) ** 2 + (nz - z) ** 2;
        if (d >= dist || !inGrid(nx, nz) || !canStand(nx, nz, radius, heightAt(nx, nz))) continue;
        if (requireConnection && !clearWalk(x, z, nx, nz)) continue;
        best = index(nx, nz); dist = d;
      }
      return best;
    }
    const start = nearNode(ax, az, true), canReachGoal = canStand(bx, bz, radius, heightAt(bx, bz));
    const goal = nearNode(bx, bz, canReachGoal);
    if (start < 0 || goal < 0) return [];
    const prev = new Int32Array(size).fill(-1), cost = new Float64Array(size).fill(Infinity);
    const visited = new Uint8Array(size), frontier = [{ i: start, score: 0 }], end = point(goal);
    cost[start] = 0;
    while (frontier.length) {
      const { i } = frontier.pop();
      if (i === goal) break;
      if (visited[i]) continue;
      visited[i] = 1;
      const a = point(i);
      for (let n = 0; n < 8; n++) {
        const dir = (n + (direction < 0 ? 4 : 0)) % 8, [dx, dz] = offsets[dir];
        const b = { x: a.x + dx, z: a.z + dz };
        if (!inGrid(b.x, b.z)) continue;
        const j = index(b.x, b.z), g = cost[i] + (dx && dz ? Math.SQRT2 : 1);
        if (g >= cost[j] || visited[j] || !edge(i, j, dir, a, b)) continue;
        cost[j] = g; prev[j] = i;
        const score = g + Math.hypot(b.x - end.x, b.z - end.z);
        let k = frontier.length;
        while (k && frontier[k - 1].score < score) k--;
        frontier.splice(k, 0, { i: j, score });
      }
    }
    if (goal !== start && prev[goal] < 0) return [];
    const nodes = [];
    for (let i = goal; i !== -1; i = prev[i]) nodes.push(point(i));
    nodes.reverse();
    if (canReachGoal) nodes.push({ x: bx, z: bz });
    const waypoints = [];
    for (let i = 0; i < nodes.length;) {
      let j = i;
      while (j + 1 < nodes.length && clearWalk(ax, az, nodes[j + 1].x, nodes[j + 1].z)) j++;
      const next = nodes[j];
      if (Math.hypot(next.x - ax, next.z - az) > 1e-8) waypoints.push(next);
      ax = next.x; az = next.z; i = j + 1;
    }
    return waypoints;
  }
  function setColliderEnabled(id, enabled) {
    const b = solidById.get(id);
    if (b && b.enabled !== enabled) {
      b.enabled = enabled; colliderRevision++; known.fill(0); openEdge.fill(0);
    }
  }
  return world = { bounds:limits, stepHeight:step, heightAt, cameraClearance, traceSolid, closestSolidPoint, move, moveBody, supportAt, sweepVertical,
    lineOfSight, grassAt, visible, teamVisible, path, clearWalk, setColliderEnabled,
    get colliderRevision() { return colliderRevision; } };
}
