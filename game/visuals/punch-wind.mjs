import {AnimationMixer, Color, LoopOnce, Vector3, MathUtils} from 'three';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {punchWindAnchors, punchWindShapes} from './punch-wind-data.mjs';

const {clamp, lerp, smoothstep} = MathUtils;
const tau = 2*Math.PI;
const ivory = new Color(0xfff6e7);
const gold = new Color(0xffd47f), amber = new Color(0xc58a40);
const point = new Vector3();
const coverProfiles = new WeakMap();
const forms = new Map(punchWindShapes.map(shape=>[shape.name,shape]));
const calibratedClips = new WeakMap();
const authoredTints = new Map(punchWindShapes.map(shape=>[
  shape.name,Array.from({length:shape.rgba.length/4},(_,index)=>
    new Color().setRGB(shape.rgba[index*4],shape.rgba[index*4+1],shape.rgba[index*4+2])),
]));

// Late snapshots may already show recovery or a new aim. Sample the marker
// once on an independent pose and retain only its actor-local coordinates.
export function punchReleaseAnchors(actor, skill, fps) {
  const clip = actor?.clips?.get(skill.clip);
  if (!clip || !actor.model) return punchWindAnchors;
  const cached = calibratedClips.get(clip);
  if (cached) return cached;
  const marker = skill.markers.find(cue=>cue.name==='heavy_hit');
  const probe = clone(actor.model), skins = [];
  let socket;
  probe.traverse(node=>{
    if (node.userData.socket===marker.socket) socket = node;
    if (node.isSkinnedMesh) {
      skins.push(node);
      node.skeleton.pose();
    }
  });
  const mixer = new AnimationMixer(probe);
  mixer.clipAction(clip).setLoop(LoopOnce,1).play();
  mixer.setTime(marker.frame/fps);
  probe.updateMatrixWorld(true);
  let anchors = punchWindAnchors;
  if (socket) {
    const grip = socket.getWorldPosition(new Vector3()).toArray();
    const candidates = [], position = new Vector3();
    let forward = -Infinity;
    for (const mesh of skins) {
      const hand = mesh.skeleton.bones.indexOf(socket.parent);
      if (hand<0) continue;
      const indices = mesh.geometry.getAttribute('skinIndex'), weights = mesh.geometry.getAttribute('skinWeight');
      for (let i=0;i<indices.count;i++) {
        let handWeight = 0;
        for (let slot=0;slot<4;slot++)
          if (indices.getComponent(i,slot)===hand) handWeight+=weights.getComponent(i,slot);
        if (handWeight<.85) continue;
        mesh.localToWorld(mesh.getVertexPosition(i,position));
        forward = Math.max(forward,position.z);
        candidates.push(position.x,position.y,position.z);
      }
    }
    const outlet = new Vector3();
    let count = 0;
    for (let i=0;i<candidates.length;i+=3) if (candidates[i+2]>=forward-.004) {
      outlet.add(position.fromArray(candidates,i));
      count++;
    }
    anchors = {grip,outlet:count ? outlet.multiplyScalar(1/count).toArray() : grip};
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(probe);
  for (const mesh of skins) mesh.skeleton.dispose();
  calibratedClips.set(clip,anchors);
  return anchors;
}

function sampleForm(name, frame) {
  const {frames,positions} = forms.get(`WP_SeriousPunch_${name}`);
  let end = 1;
  while (end < frames.length-1 && frames[end] < frame) end++;
  const start = end-1, weight = clamp((frame-frames[start])/(frames[end]-frames[start]),0,1);
  const a = positions[start], b = positions[end];
  return index => {
    const i = index*3;
    return point.set(lerp(a[i],b[i],weight),lerp(a[i+1],b[i+1],weight),lerp(a[i+2],b[i+2],weight));
  };
}

function coverProfile(world, shape, event, range) {
  let profile = coverProfiles.get(shape);
  if (profile) return profile;
  const segments = 384, radii = [];
  for (let i = 0; i <= segments; i++) {
    const angle = event.yaw-Math.PI/2+Math.PI*i/segments;
    const dx = Math.sin(angle)*range, dz = Math.cos(angle)*range;
    let lo = 0, hi = 1;
    if (world.lineOfSight(event.x,event.z,event.x+dx,event.z+dz)) lo = 1;
    else for (let j = 0; j < 11; j++) {
      const m = (lo+hi)*.5;
      if (world.lineOfSight(event.x,event.z,event.x+dx*m,event.z+dz*m)) lo = m;
      else hi = m;
    }
    radii.push(lo*range);
  }
  profile = {segments,radii,covered:radii.some(radius=>radius<range-.012)};
  coverProfiles.set(shape,profile);
  return profile;
}

function stroke(batch, segments, color, opacity, path) {
  batch.strip(segments+1,3,(row,col) => {
    const u = row/segments;
    batch.point(path(u,col-1),color,col === 1 ? opacity(u) : 0);
  });
}

function coverClippedBatch(batch, visible) {
  let samples;
  const midpoint = (a,b) => ({
    x:(a.x+b.x)*.5,y:(a.y+b.y)*.5,z:(a.z+b.z)*.5,
    a:(a.a+b.a)*.5,color:a.color,
  });
  function cellState(a,b,c,d) {
    if (Math.max(a.a,b.a,c.a,d.a)<.003) return 0;
    const ab = midpoint(a,b), ac = midpoint(a,c), bd = midpoint(b,d), cd = midpoint(c,d);
    const center = midpoint(ab,cd);
    const diagonal = midpoint(a,d);
    const centroid = (p,q,r) => ({x:(p.x+q.x+r.x)/3,z:(p.z+q.z+r.z)/3});
    return [a,b,c,d,ab,ac,bd,cd,center,diagonal,centroid(a,c,d),centroid(a,d,b)].every(visible) ? 1 : -1;
  }
  function emit(firstRow, rowCount, firstColumn, columnCount, stride) {
    batch.strip(rowCount,columnCount,(row,column)=>{
      const p = samples[(firstRow+row)*stride+firstColumn+column];
      batch.point(p,p.color,p.a);
    });
  }
  return {
    point(p,color,a) { samples.push({x:p.x,y:p.y,z:p.z,color,a}); },
    strip(rows,columns,write) {
      samples = [];
      for (let row = 0; row < rows; row++)
        for (let col = 0; col < columns; col++) write(row,col);
      const cells = new Int8Array((rows-1)*(columns-1));
      let anyVisible = false, anyBlocked = false;
      for (let row = 0; row < rows-1; row++) for (let col = 0; col < columns-1; col++) {
        const i = row*columns+col;
        const state = cellState(samples[i],samples[i+1],samples[i+columns],samples[i+columns+1]);
        cells[row*(columns-1)+col] = state;
        if (state > 0) anyVisible = true;
        if (state < 0) anyBlocked = true;
      }
      if (!anyVisible) return;
      if (!anyBlocked) {
        emit(0,rows,0,columns,columns);
        return;
      }
      let previous = [], firstRow = 0;
      for (let row = 0; row <= rows-1; row++) {
        const runs = [];
        let start = -1;
        for (let col = 0; col < columns; col++) {
          const keep = row < rows-1 && col < columns-1 && cells[row*(columns-1)+col] > 0;
          if (keep && start < 0) start = col;
          if (!keep && start >= 0) {
            runs.push(start,col-start+1);
            start = -1;
          }
        }
        if (runs.length===previous.length && runs.every((value,index)=>value===previous[index])) continue;
        for (let i=0;i<previous.length;i+=2)
          emit(firstRow,row-firstRow+1,previous[i],previous[i+1],columns);
        previous = runs;
        firstRow = row;
      }
    },
  };
}

export function paintPunchWindup(light, world, grip, yaw, frame, hitFrame) {
  if (!grip || frame < hitFrame-17 || frame >= hitFrame || world.traceSolid(grip,grip)) return;
  const sx = Math.cos(yaw), sz = -Math.sin(yaw);
  const pose = sampleForm('CompressionCoils',frame-hitFrame+39);
  const shape = forms.get('WP_SeriousPunch_CompressionCoils');
  const tints = authoredTints.get(shape.name);
  for (let side = 0; side < 2; side++) {
    light.strip(21,3,(row,col) => {
      pose(side*63+row*3+col);
      const x = point.x-punchWindAnchors.grip[0], y = point.y-punchWindAnchors.grip[1], z = point.z-punchWindAnchors.grip[2];
      point.set(grip.x+sx*x-sz*z,grip.y+y,grip.z+sz*x+sx*z);
      const hit = world.traceSolid(grip,point);
      if (hit) point.lerp(grip,1-Math.max(0,hit.t-.015/(point.distanceTo(grip)||1)));
      const index = side*63+row*3+col;
      light.point(point,tints[index],shape.rgba[index*4+3]);
    });
  }
}

export function paintSeriousPunch(surface, light, world, shape, fist, outlet, event, age, life, range) {
  const p = age/life, fade = (1-smoothstep(p,.30,1))**1.15;
  const frame = 39+age*60;
  const forwardX = Math.sin(event.yaw), forwardZ = Math.cos(event.yaw);
  const sideX = forwardZ, sideZ = -forwardX;
  const scale = range/punchWindAnchors.sourceRangeM;
  const heightAt = shape.heightAt ?? world.heightAt;
  const profile = coverProfile(world,shape,event,range);
  const {segments,radii,covered} = profile;
  function visible(p) {
    const dx = p.x-event.x, dz = p.z-event.z;
    const forward = dx*forwardX+dz*forwardZ;
    const bearing = clamp(.5+Math.atan2(dx*sideX+dz*sideZ,forward)/Math.PI,0,1);
    const cell = Math.min(segments-1,Math.floor(bearing*segments));
    const limit = Math.min(radii[cell],radii[cell+1]);
    return forward >= -.000001 &&
      Math.hypot(dx,dz) <= limit-(limit<range-.012 ? .014 : -.000001);
  }
  if (covered) {
    surface = coverClippedBatch(surface,visible);
    light = coverClippedBatch(light,visible);
  }

  // Intersect the same sampled authority polygon used by the skill preview.
  // The small inset keeps transparent shell edges on the incident side of cover.
  function confine(x, y, z) {
    let dx = x-event.x, dz = z-event.z;
    const forward = dx*forwardX+dz*forwardZ;
    if (forward < .001) {
      dx += forwardX*(.001-forward);
      dz += forwardZ*(.001-forward);
    }
    const radius = Math.hypot(dx,dz);
    const bearing = clamp(.5+Math.atan2(dx*sideX+dz*sideZ,dx*forwardX+dz*forwardZ)/Math.PI,0,1);
    const cell = Math.min(shape.segments-1,Math.floor(bearing*shape.segments));
    const a = shape.boundary[cell], b = shape.boundary[cell+1];
    const ax = a.x-event.x, az = a.z-event.z, bx = b.x-event.x, bz = b.z-event.z;
    const denominator = dx*(bz-az)-dz*(bx-ax);
    const edge = Math.abs(denominator) > 1e-10 ? (ax*bz-az*bx)/denominator : 0;
    const ray = Math.min(segments-1,Math.floor(bearing*segments));
    const limit = Math.min(radii[ray],radii[ray+1]);
    const inset = limit < range-.012 ? .018 : .006;
    const scale = Math.min(1,(limit-inset)/(radius || 1),Math.max(0,edge-.006/(radius || 1)));
    const px = event.x+dx*scale, pz = event.z+dz*scale;
    return point.set(px,Math.max(heightAt(px,pz)+.055,y),pz);
  }
  function local(lateral, y, along, toOutlet) {
    return confine(lerp(fist.x,outlet.x,toOutlet)+sideX*lateral+forwardX*along,y,
      lerp(fist.z,outlet.z,toOutlet)+sideZ*lateral+forwardZ*along);
  }
  function project(p) {
    const x = (p.x-punchWindAnchors.outlet[0])*scale;
    const y = (p.y-punchWindAnchors.outlet[1])*scale;
    const z = (p.z-punchWindAnchors.outlet[2])*scale;
    return confine(outlet.x+sideX*x+forwardX*z,outlet.y+y,outlet.z+sideZ*x+forwardZ*z);
  }

  // A fine contact star precedes the shell and stays tied to the released glove.
  if (age < .11) for (let i = 0; i < 7; i++) {
    const angle = i/7*tau, flash = 1-age/.11;
    stroke(light,5,i%3 ? ivory : gold,u => flash*Math.sin(Math.PI*u),
      (u,w) => {
        const ray = u*(.10+.05*(i%3)+.6*age);
        const toOutlet = smoothstep(u,0,.2);
        return local(Math.sin(angle)*ray+w*.019*Math.sin(Math.PI*u),
          lerp(fist.y,outlet.y,toOutlet)+Math.cos(angle)*ray,ray*.36,toOutlet);
      });
  }

  // The native GLB and production batches share the authored positions,
  // vertex RGBA, strip topology and geometry-driven retirement.
  for (const shape of punchWindShapes) {
    if (shape.name.endsWith('_CompressionCoils') || frame < shape.frames[0] || frame >= shape.frames.at(-1)) continue;
    const pose = sampleForm(shape.name.slice('WP_SeriousPunch_'.length),frame);
    const batch = shape.batch === 'additive' ? light : surface;
    const tints = authoredTints.get(shape.name);
    for (const [offset,rows,columns] of shape.strips)
      batch.strip(rows,columns,(row,col) => {
        const index = offset+row*columns+col;
        batch.point(project(pose(index)),tints[index],shape.rgba[index*4+3]);
      });
  }

  // A subdued ground wake carries the exact covered sector. Its feathered
  // advancing rim fades while the upper crescent unfolds.
  surface.strip(shape.segments+1,6,(row,col) => {
    const r = [0,.60,.90,.975,.992,1][col], bearing = row/shape.segments;
    const a = shape.boundary[row], x = lerp(event.x,a.x,r), z = lerp(event.z,a.z,r);
    const edge = [0,.012,.032,.12,.035,0][col];
    const openingFade = smoothstep(age,0,.065);
    surface.point(point.set(x,heightAt(x,z)+.042,z),col > 2 ? gold : amber,
      fade*openingFade*edge*(.48+.52*Math.sin(Math.PI*bearing)));
  });
}
