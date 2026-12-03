import * as THREE from 'three';
import {FPS, HEROES} from '../rules.mjs';
import {areaShape,gardenSupport,plantPoint} from '../skill-targeting.mjs';
import {localToWorld} from '../targeting.mjs';
import {drawBeanTrellis,drawHealingField,drawRecipientGlow} from './sijidou-healing.mjs';
import {paintPunchWindup,paintSeriousPunch,punchReleaseAnchors} from './punch-wind.mjs';
import {installWineFilm,paintWine} from './cowboy-pools.mjs';

const {clamp, lerp, smoothstep} = THREE.MathUtils;
const tau = 2 * Math.PI;
const punch = HEROES.saitama.q;
const cask = HEROES.cowboy.q;
const garden = HEROES.sijidou.q;
const punchFrame = punch.markers.find(marker=>marker.name==='heavy_hit').frame;
const plantFrames = garden.markers[1].frame-garden.markers[0].frame;
const punchLife = 25 / FPS, caskBurstLife = .39, healLife = .56;
const contours = [0, .33, .62, .85, .949, .981, 1];
const swatch = {
  ivory: new THREE.Color(0xfff6d2),
  gold: new THREE.Color(0xffc458),
  amber: new THREE.Color(0xe48428),
  sage: new THREE.Color(0x569b56),
  fern: new THREE.Color(0x358652),
  mint: new THREE.Color(0xbef683),
  lime: new THREE.Color(0xe2ff9b),
  petals: new THREE.Color(0xe9df77),
  plum: new THREE.Color(0x4f194e),
  violet: new THREE.Color(0xbc55d1),
  lilac: new THREE.Color(0xe0a4ff),
  wood: new THREE.Color(0x87502d),
  bamboo: new THREE.Color(0xb68b48),
  dust: new THREE.Color(0xd4b087),
};

// Two dynamic draws cover all players. Indexed strips share their edge vertices.
function makeBatch(name, blending, renderOrder, wineSurface=false) {
  const limit = wineSurface ? 32768 : 16384;
  const vertexData = new Float32Array(limit * 3), colorData = new Float32Array(limit * 4);
  const indices = new Uint16Array(limit * 6);
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(vertexData, 3).setUsage(THREE.DynamicDrawUsage);
  const color = new THREE.BufferAttribute(colorData, 4).setUsage(THREE.DynamicDrawUsage);
  const index = new THREE.BufferAttribute(indices, 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', color);
  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, forceSinglePass: true,
    side: THREE.DoubleSide, toneMapped: false, blending,
  });
  const wine = wineSurface && new THREE.BufferAttribute(new Float32Array(limit*4),4).setUsage(THREE.DynamicDrawUsage);
  if (wine) {
    geometry.setAttribute('wineSample',wine);
    installWineFilm(material,true);
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = renderOrder;
  let vertices = 0, faces = 0;

  function point({x,y,z}, tint, opacity) {
    position.setXYZ(vertices,x,y,z);
    if (wine) wine.setW(vertices,0);
    color.setXYZW(vertices++,tint.r,tint.g,tint.b,clamp(opacity,0,1));
  }
  function winePoint({x,y,z},u,v,age,seed,opacity) {
    position.setXYZ(vertices,x,y,z);
    wine.setXYZW(vertices,u,v,age,seed);
    color.setXYZW(vertices++,1,1,1,opacity);
  }
  function strip(rows, columns, write) {
    if (vertices + rows * columns > limit) return;
    const start = vertices;
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < columns; col++) write(row,col);
    for (let row = 0; row < rows-1; row++) for (let col = 0; col < columns-1; col++) {
      const a = start + row * columns + col, b = a + columns;
      indices[faces++] = a;
      indices[faces++] = b;
      indices[faces++] = b + 1;
      indices[faces++] = a;
      indices[faces++] = b + 1;
      indices[faces++] = a + 1;
    }
  }
  function upload() {
    geometry.setDrawRange(0,faces);
    mesh.visible = faces > 0;
    if (faces) for (const [attr, size] of [[position,vertices*3],[color,vertices*4],[index,faces],[wine,vertices*4]]) {
      if (!attr) continue;
      attr.clearUpdateRanges();
      attr.addUpdateRange(0,size);
      attr.needsUpdate = true;
    }
  }
  return {mesh,point,winePoint,strip,upload,reset(){vertices=faces=0;},dispose(){geometry.dispose();material.dispose();}};
}

export function isCaskZone(zone) {
  return zone.kind === 'trail' || (zone.kind === 'slow' &&
    (zone.clip ? zone.clip === cask.clip : zone.radius === cask.spill.radius));
}

export function coverRevision(world, snapshot) {
  return world?.colliderRevision ?? [...(snapshot.bases ?? []),...(snapshot.crates ?? []),...(snapshot.woodCover ?? [])]
    .map(prop=>prop.state).join('/');
}

export function createShowcaseEffects(group, world) {
  const surface = makeBatch('Showcase surfaces', THREE.NormalBlending, 1,true);
  const light = makeBatch('Showcase light', THREE.AdditiveBlending, 2);
  const batches = [surface,light];
  const shapes = new Map();
  const point = new THREE.Vector3();
  let coverState, active = 0;
  group.add(surface.mesh,light.mesh);

  function begin(snapshot) {
    // Props update the client's colliders before effects draw.
    const nextCover = coverRevision(world,snapshot);
    if (coverState !== nextCover) shapes.clear();
    coverState = nextCover;
    active = 0;
    for (const batch of batches) batch.reset();
  }
  function finish() {
    for (const [key,shape] of shapes) {
      if (!shape.used) shapes.delete(key);
      else shape.used = false;
    }
    for (const batch of batches) batch.upload();
  }

  function radial(shape, bearing, fraction, lift) {
    const sample = shape.span === tau ? (bearing % 1 + 1) % 1 : clamp(bearing,0,1);
    const index = sample * shape.segments;
    const first = shape.boundary[Math.floor(index)], next = shape.boundary[Math.ceil(index)];
    const q = clamp(fraction,0,1);
    const x = lerp(shape.x,lerp(first.x,next.x,index % 1),q);
    const z = lerp(shape.z,lerp(first.z,next.z,index % 1),q);
    return point.set(x,shape.heightAt(x,z)+lift,z);
  }
  function footprint(key, center, radius, {yaw=0, span=tau, segments=48}={}) {
    let shape = shapes.get(key);
    if (!shape) {
      const {boundary,heightAt=world.heightAt} = areaShape(world,center,radius,yaw,span);
      if (segments<48 && boundary.some(p=>Math.hypot(p.x-center.x,p.z-center.z)<radius-.002)) segments=48;
      const outline = boundary.filter((_,index) => index % (48/segments) === 0);
      shape = {x:center.x,z:center.z,span,segments,boundary:outline,heightAt};
      shape.grid = outline.map((_,row) => contours.map(q => radial(shape,row/segments,q,.042).clone()));
      shapes.set(key,shape);
    }
    shape.used = true;
    return shape;
  }
  function ground(shape, base, edge, opacity) {
    surface.strip(shape.segments+1,contours.length,(row,col) => {
      const rim = col >= contours.length-3;
      surface.point(shape.grid[row][col],rim ? edge : base,opacity(contours[col],row/shape.segments,col));
    });
  }
  function ribbon(batch, segments, color, opacity, path) {
    batch.strip(segments+1,3,(row,col) => {
      const u = row / segments;
      batch.point(path(u,col-1),color,col === 1 ? opacity(u) : 0);
    });
  }
  function softPlume(batch, center, size, height, color, opacity, angle) {
    const {x,y,z} = center;
    for (let i = 0; i < 2; i++) {
      const yaw = angle + i*Math.PI/2, dx = Math.cos(yaw)*size, dz = Math.sin(yaw)*size;
      batch.strip(5,5,(row,col) => {
        const u = row/2-1, v = col/2-1;
        const feather = Math.max(0,1-u*u-v*v)**1.6;
        const skew = .18*(1-v*v);
        batch.point(point.set(x+dx*(u+skew),y+height*v,z+dz*(u+skew)),color,feather*opacity);
      });
    }
  }
  function leaf(center, angle, size, lift, color, edge, opacity) {
    const {x,y,z} = center;
    const dx = Math.sin(angle), dz = Math.cos(angle);
    surface.strip(3,3,(row,col) => {
      const along = (row-1)*size, across = (col-1)*size*(row === 1 ? .43 : .01);
      const crown = row === 1 && col === 1 ? .22 * size : 0;
      const t = row === 1 && col === 1 ? color : edge;
      surface.point(point.set(x+dx*along+dz*across,y+(row-1)*lift+crown,z+dz*along-dx*across),t,opacity);
    });
  }
  function punchWindup(grip, yaw, frame) {
    if (frame < punchFrame-17 || frame >= punchFrame) return;
    paintPunchWindup(light,world,grip,yaw,frame,punchFrame);
    active++;
  }
  function seriousPunch(event, age, actor) {
    if (age < 0 || age >= punchLife-1e-8) return;
    const range = event.range ?? event.radius ?? punch.range;
    const shape = footprint(`punch/${event.id}/${range}`,event,range,{yaw:event.yaw,span:Math.PI});
    const anchors = punchReleaseAnchors(actor,punch,FPS);
    const fist = localToWorld(event,event.yaw,anchors.grip);
    const outlet = localToWorld(event,event.yaw,anchors.outlet);
    paintSeriousPunch(surface,light,world,shape,fist,outlet,event,age,punchLife,range);
    active++;
  }

  function projectileTrail(shot, current) {
    if (shot.kind !== 'remedy' && shot.kind !== 'cask') return;
    const dx = current.x-shot.startX, dy = current.y-shot.startY, dz = current.z-shot.startZ;
    const distance = Math.hypot(dx,dy,dz);
    if (distance < .015) return;
    const rolling = shot.kind === 'cask';
    const trail = Math.min(distance,rolling ? .86 : 1.85);
    const yaw = Math.atan2(dx,dz), sx = Math.cos(yaw), sz = -Math.sin(yaw);
    for (let i = 0; i < 2; i++) {
      const color = rolling ? (i ? swatch.amber : swatch.violet) : (i ? swatch.gold : swatch.mint);
      ribbon(light,12,color,u => (1-u)*(.73-.26*i),(u,w) => {
        const t = u*trail/distance, angle = t*distance*8+(i ? Math.PI : 0);
        const twist = Math.sin(angle) * u * (rolling ? .22 : .15);
        const width = (rolling ? .078 : .095) * (1-.7*u);
        const x = current.x-dx*t, z = current.z-dz*t;
        const y = rolling ? world.heightAt(x,z)+.13-.05*u : current.y-dy*t;
        return point.set(x+sx*(twist+w*width),y+Math.cos(angle)*u*.10,z+sz*(twist+w*width));
      });
    }
    active++;
  }

  function remedyBurst(event, age, projectile, strength = 1) {
    const life = healLife * (.65+.35*strength);
    if (age < 0 || age >= life) return;
    const progress = age/life, fade = (1-progress)**1.35, opening = smoothstep(age,0,.13);
    const y = event.y + (event.kind === 'heal' ? .22 : 0);
    const radius = (.26+.41*opening)*strength;
    const aura = footprint(`heal/${event.id}`,{...event,kind:'garden'},.53*strength);
    drawRecipientGlow({surface,light,ground},aura,event,age,life,strength);
    for (let i = 0; i < 3; i++) {
      ribbon(light,16,i === 1 ? swatch.ivory : swatch.lime,
        u => fade*strength*(.39+.40*Math.sin(Math.PI*u)),
        (u,w) => {
          const angle = tau*(u*.73+i/3+.24*progress);
          const spiral = radius*(.57+.43*Math.sin(Math.PI*u)) + .047*w;
          return point.set(event.x+Math.sin(angle)*spiral,y+strength*(.22+.95*u+.46*progress),
            event.z+Math.cos(angle)*spiral);
        });
    }
    for (let i = 0; i < Math.ceil(11*strength); i++) {
      const angle = i*2.399963 + .96*progress;
      const radiusAtLeaf = radius * (.49 + (i%5)*.12);
      leaf(point.set(event.x+Math.sin(angle)*radiusAtLeaf,
        y+strength*(.23+.83*progress+(i%4)*.14),event.z+Math.cos(angle)*radiusAtLeaf),
        angle,.105*strength,.062,swatch.ivory,swatch.mint,fade*.92);
    }
    if (strength === 1) {
      for (let i = 0; i < 6; i++) {
        const angle = (i+.5)/6*tau+progress*.42;
        const dx = Math.sin(angle), dz = Math.cos(angle);
        const lift = .35+(i%3)*.40+.38*opening;
        const spread = .12+.34*opening;
        const size = .13+.12*opening;
        const startX = event.x+dx*.07, startZ = event.z+dz*.07;
        ribbon(light,12,swatch.petals,u => fade*.6*Math.sin(Math.PI*u), (u,w) =>
          point.set(startX+dx*spread*u*u + dz*.054*w,y+lift*u,
            startZ+dz*spread*u*u-dx*.054*w));
        leaf(point.set(startX+dx*spread,y+lift,startZ+dz*spread),angle,size,.29+size*.3,
          swatch.ivory,swatch.petals,fade*opening*.88);
      }
    }
    if (projectile && age < .22) {
      const height = event.y+.79;
      const dx = event.x-projectile.x, dy = height-projectile.y, dz = event.z-projectile.z;
      const gap = Math.hypot(dx,dy,dz);
      if (gap > .16) {
        const yaw = Math.atan2(dx,dz);
        ribbon(light,9,swatch.lime,u => fade*.73*Math.sin(Math.PI*u),(u,w) =>
          point.set(projectile.x+dx*u+Math.cos(yaw)*.052*w,
            projectile.y+dy*u+.15*Math.sin(Math.PI*u),projectile.z+dz*u-Math.sin(yaw)*.052*w));
      }
    }
    active++;
  }
  function remedyMiss(event, age) {
    if (age < 0 || age >= .22) return;
    const p = age/.22;
    for (let i = 0; i < 4; i++) {
      const angle = i/4*tau+.52, dx = Math.sin(angle), dz = Math.cos(angle);
      ribbon(light,4,swatch.mint,u => .36*(1-p)*Math.sin(Math.PI*u),
        (u,w) => {
          const r = (.06+.24*p)*u;
          return point.set(event.x+dx*r+dz*w*.018,event.y+Math.sin(Math.PI*u)*.08+.19*p*u,
            event.z+dz*r-dx*w*.018);
        });
    }
    active++;
  }

  function gardenPreparation(event, age) {
    if (age < .08 || age >= plantFrames/FPS) return;
    const growth = .055+.365*smoothstep(age,.08,plantFrames/FPS);
    const center = event.plant ? gardenSupport(world,event.plant) : plantPoint(event,event.yaw,garden,world);
    const shape = footprint(`seedling/${event.id}`,{...center,kind:'garden'},.4);
    drawBeanTrellis(surface,shape,center,growth,smoothstep(age,.08,.19));
    active++;
  }
  function vineGarden(zone, age) {
    const seconds = zone.expiresAt-zone.born/FPS;
    const period = (zone.period || garden.periodFrames) / FPS;
    const shape = footprint(zone.id,zone,zone.radius);
    drawHealingField({surface,light,ground,radial},shape,zone,age,period,seconds);
    active++;
  }

  function caskSpill(zone, age) {
    const shape = footprint(zone.id,zone,zone.radius,{segments:zone.kind === 'trail' ? 24 : 48});
    paintWine(surface,shape,zone,age);
    active++;
  }
  function bottleBubbles(zone,age) {
    paintWine(surface,footprint(zone.id,zone,zone.radius),zone,age,{film:false});
  }

  function caskBreak(event, age) {
    if (age < 0 || age >= caskBurstLife) return;
    const progress = age/caskBurstLife, fade = (1-progress)**1.6;
    const shape = footprint(event.id,event,event.radius ?? cask.radius);
    ground(shape,swatch.plum,swatch.violet,(r,u,col) =>
      fade*smoothstep(age,0,.043)*[.17,.23,.28,.22,.33,.84,.17][col]);
    if (age < .18) {
      const bright = 1-smoothstep(age,.055,.18);
      softPlume(light,point.set(event.x,event.y+.34+.46*progress,event.z),.24+.64*progress,.30+.77*progress,
        swatch.amber,.81*bright,progress*.7);
      softPlume(light,point.set(event.x,event.y+.30+.18*progress,event.z),.14+.32*progress,.20+.45*progress,
        swatch.ivory,.89*bright,progress*.7);
    }
    if (age < .16) for (let i = 0; i < 11; i++) {
      const direction = i/11+.017*Math.sin(i*2.8), life = 1-age/.16;
      ribbon(light,6,i%3 ? swatch.gold : swatch.ivory,u => life*Math.sin(Math.PI*u),
        (u,w) => {
          const lift = .22 + u*(.21+(i%4)*.12+2.9*age) - u*u*.16;
          return radial(shape,direction+w*.063*u,u*(.10+.34*progress),lift+w*.048*u);
        });
    }
    for (let i = 0; i < 7; i++) {
      const direction = i/7+.038*Math.sin(i);
      ribbon(light,12,i%3 ? swatch.violet : swatch.amber,
        u => fade*(.67+.22*(i%2))*Math.sin(Math.PI*u),
        (u,w) => {
          const range = (.12+.80*progress)*(.49+.51*u) + .064*w*Math.sin(Math.PI*u);
          const y = .105 + Math.sin(Math.PI*u)*(.28+.19*(i%3)) * (1-.65*progress);
          return radial(shape,direction+.16*u+.087*progress,range,y);
        });
      if (i%2 === 0 && age > .023) {
        const fog = radial(shape,direction,.19+.56*progress,.22+.41*progress);
        softPlume(surface,fog,.26+.35*progress,.16+.25*progress,swatch.violet,
          fade*.41,direction*tau);
      }
      const speed = .7 + .33 * (i%3);
      const spread = Math.min(.82,.13+progress*speed);
      const height = .09 + Math.max(0,(2.9+.18*i)*age-7.2*age*age);
      const {x,y,z} = radial(shape,direction,spread,height);
      const angle = tau*direction+.6+age*(11+i), dx = Math.cos(angle), dz = Math.sin(angle);
      const edge = shape.boundary[Math.round(direction*shape.segments)];
      if (Math.hypot(x-event.x,z-event.z) + .28 <= Math.hypot(edge.x-event.x,edge.z-event.z)) {
        surface.strip(5,3,(row,col) => {
          const u = row/4-.5, w = (col-1)*.071*(1-.76*u*u);
          const sway = .065*Math.cos(u*Math.PI);
          surface.point(point.set(x+dx*u*.42+dz*(w+sway),y+u*.27*Math.cos(i+age*12),
            z+dz*u*.42-dx*(w+sway)),col === 1 ? swatch.wood : swatch.amber,fade);
        });
      }
    }
    active++;
  }

  function ready() {
    // Exercise both alpha/blending variants in the same framebuffer as gameplay.
    for (const batch of batches) {
      batch.reset();
      batch.strip(2,2,(row,col) => batch.point(point.set(row*.1,1,col*.1),swatch.gold,.5));
      batch.upload();
    }
  }
  function clear() {
    shapes.clear();
    active = 0;
    for (const batch of batches) { batch.reset(); batch.upload(); }
  }
  return {
    begin,finish,punchWindup,seriousPunch,projectileTrail,remedyBurst,remedyMiss,
    gardenPreparation,vineGarden,caskSpill,caskBreak,bottleBubbles,ready,clear,
    count:()=>active,
    dispose() { clear(); for (const batch of batches) { batch.mesh.removeFromParent(); batch.dispose(); } },
  };
}
