import * as THREE from 'three';
import {FPS} from '../rules.mjs';

const tau = 2*Math.PI;
const {clamp, lerp, smoothstep} = THREE.MathUtils;
const ink = new THREE.Color(0x471438), juice = new THREE.Color(0xb847a3);
const sky = new THREE.Color(0xf6c9ef), ripple = new THREE.Color(0xdba5cc);
const tint = new THREE.Color(), point = new THREE.Vector3();

function seedFor(id) {
  let hash = 2166136261;
  for (const char of String(id)) hash = Math.imul(hash ^ char.charCodeAt(0),16777619);
  return 1+(hash >>> 0)%997/43;
}

// Both the individual poison pools and the batched barrel trail use this film.
// The pale reflected sky breaks into small highlights along the thicker folds.
const filmShader = `
  float wineHash(vec2 p) {
    vec3 q = fract(p.xyx * vec3(.1031,.11369,.13787));
    q += dot(q,q.yzx+19.19);
    return fract((q.x+q.y)*q.z);
  }
  float wineNoise(vec2 p) {
    vec2 cell=floor(p), f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(wineHash(cell),wineHash(cell+vec2(1,0)),f.x),
               mix(wineHash(cell+vec2(0,1)),wineHash(cell+1.),f.x),f.y);
  }
  vec4 wineFilm(vec2 p, float age, float seed) {
    float r=length(p), a=atan(p.y,p.x+.00001);
    float seam=.905+.047*sin(5.*a+seed)+.030*cos(8.*a-seed)+.018*sin(13.*a+.7*seed);
    float inside=seam-r, aa=max(.005,fwidth(inside));
    float film=smoothstep(-aa,aa,inside);
    vec2 drift=vec2(.10,-.07)*age;
    vec2 q=mat2(1.7,.53,-.76,2.45)*p+seed;
    float flow=wineNoise(q+drift);
    float folds=wineNoise(q*2.4+vec2(1.10*flow,flow)-drift*.6);
    vec3 plum=mix(vec3(.043,.006,.055), vec3(.247,.024,.190),
                  smoothstep(.18,.88,flow*.66+folds*.34));
    float crease=sin((folds*.48+flow*.52)*27.+p.y*2.3);
    float glint=smoothstep(.915,.998,crease)*smoothstep(.37,.72,flow);
    float rim=exp(-abs(inside-.026)*76.);
    float lit=smoothstep(-.75,.65,dot(p,vec2(-.75,.62)));
    plum=mix(plum,vec3(.021,.003,.034),smoothstep(.10,.80,exp(-abs(inside)*19.)));
    plum+=rim*mix(vec3(.095,.012,.102),vec3(.64,.30,.60),lit);
    float curl=wineNoise(q*vec2(3.2,6.6)+vec2(flow*3.,folds*2.)+drift*.5);
    float striation=pow(.5+.5*sin(45.*curl+6.*folds),14.)*smoothstep(.51,.84,flow);
    plum+=glint*vec3(.24,.141,.233)+striation*vec3(.113,.054,.096)+.023*folds;
    // Tiny pinprick bubbles collect in small patches between the larger vents.
    vec2 cell=p*19.+seed, cellId=floor(cell);
    vec2 bead=fract(cell)-(.27+.46*vec2(wineHash(cellId),wineHash(cellId+11.)));
    float beadR=.095+.085*wineHash(cellId+7.);
    float foam=(1.-smoothstep(.014,.060,abs(length(bead)-beadR)))*
      smoothstep(.57,.82,folds)*smoothstep(.02,.16,inside);
    plum+=foam*vec3(.28,.172,.252)*(.35+.65*smoothstep(-.09,.09,bead.y));
    // A thin soaked halo reaches the skill radius outside the deeper, lobed meniscus.
    float wet=(1.-smoothstep(.95,1.,r))*(.11+.05*folds);
    return vec4(mix(vec3(.061,.018,.043),plum,film),mix(wet,.82,film));
  }
`;

export function installWineFilm(material, batched = false) {
  const prior = material.onBeforeCompile.bind(material);
  const state = {value:new THREE.Vector4(1,0,1,1)};
  material.userData.wineState = state;
  material.onBeforeCompile = shader => {
    prior(shader);
    shader.uniforms.wineState = state;
    if (batched) {
      shader.vertexShader = `attribute vec4 wineSample; varying vec4 vWine;\n${shader.vertexShader}`
        .replace('#include <begin_vertex>','#include <begin_vertex>\nvWine=wineSample;');
    }
    shader.fragmentShader = (batched ? 'varying vec4 vWine;\n' : 'uniform vec4 wineState;\n')+
      filmShader+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
        ${batched ? 'if (vWine.w>0.) { vec4 wine=wineFilm(vWine.xy,vWine.z,vWine.w);' :
          '{ vec4 wine=wineFilm((effectGround-effectCenter)/wineState.x,wineState.y,wineState.z);'}
          diffuseColor.rgb=wine.rgb;
          diffuseColor.a*=wine.a ${batched ? '' : '*wineState.w'};
        }`);
  };
  material.customProgramCacheKey = () => batched ? 'showcase-with-wine-film' : 'clipped-wine-film';
}

// Ground the whole disk on the arena, including slopes. A named pool still uses
// the asset's original model-space diameter and independently pooled material.
export function updateBottleFilm(node, diameter, zone, age, heightAt) {
  const mesh = node.getObjectByProperty('isMesh',true);
  const segments=48, rings=9;
  let geometry = node.userData.wineGeometry;
  if (!geometry) {
    geometry = new THREE.BufferGeometry();
    const index = [];
    for (let j=1;j<=rings;j++) for (let i=0;i<segments;i++) {
      const a=(j-1)*segments+i, b=(j-1)*segments+(i+1)%segments;
      index.push(a,b,a+segments,b,b+segments,a+segments);
    }
    geometry.setIndex(index);
    geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array((rings+1)*segments*3),3));
    mesh.geometry = node.userData.wineGeometry = geometry;
    mesh.renderOrder = 0;
  }
  if (node.userData.wineScale !== node.scale.x) {
    const positions = geometry.attributes.position;
    for (let j=0;j<=rings;j++) for (let i=0;i<segments;i++) {
      const angle=tau*i/segments, r=diameter*.5*j/rings;
      const x=Math.sin(angle)*r, z=Math.cos(angle)*r;
      const h=heightAt(zone.x+x*node.scale.x,zone.z+z*node.scale.z)-zone.y;
      positions.setXYZ(j*segments+i,x,h/node.scale.y,z);
    }
    positions.needsUpdate=true;
    geometry.computeBoundingSphere();
    node.userData.wineScale=node.scale.x;
  }
  const life=zone.expiresAt-zone.born/FPS;
  const state = mesh.material.userData.wineState.value;
  state.set(zone.radius,age,seedFor(zone.id),1-.82*smoothstep(age,life-.24,life));
}

export function alignWineWave(node,heightAt) {
  if (node.userData.wineScale === node.scale.x) return;
  const mesh=node.getObjectByProperty('isMesh',true);
  if (!node.userData.wineGeometry) {
    node.userData.authoredPositions=mesh.geometry.attributes.position;
    mesh.geometry=node.userData.wineGeometry=mesh.geometry.clone();
  }
  const source=node.userData.authoredPositions, positions=mesh.geometry.attributes.position;
  for (let i=0;i<source.count;i++) {
    const x=node.position.x+source.getX(i)*node.scale.x,z=node.position.z+source.getZ(i)*node.scale.z;
    const y=heightAt(x,z)+.047+source.getY(i)*.24;
    positions.setY(i,(y-node.position.y)/node.scale.y);
  }
  positions.needsUpdate=true;
  mesh.geometry.computeBoundingSphere();
  node.userData.wineScale=node.scale.x;
}

// Leave room for each bubble and its ripple before emitting any elevated
// geometry. Distance to every polygon edge also handles narrow wall corners.
function clearance(shape,x,z) {
  let inside=false, nearest=Infinity;
  for (let i=1;i<shape.boundary.length;i++) {
    const a=shape.boundary[i-1], b=shape.boundary[i];
    const dx=b.x-a.x, dz=b.z-a.z;
    if ((a.z>z)!==(b.z>z) && x < a.x+(z-a.z)*dx/dz) inside=!inside;
    const f=clamp(((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz||1),0,1);
    nearest=Math.min(nearest,Math.hypot(x-a.x-f*dx,z-a.z-f*dz));
  }
  return inside ? nearest : 0;
}

function ventsFor(zone,shape,seed) {
  const vents=[], trail=zone.kind==='trail', count=trail ? 1 : zone.kind==='pool' ? 10 : 7;
  for (let i=0;i<(trail ? 5 : count);i++) {
    const angle=2.39996*i+seed, span=zone.radius*(.14+.64*Math.sqrt((i%count+.4)/count));
    const x=zone.x+Math.sin(angle)*span,z=zone.z+Math.cos(angle)*span;
    const room=clearance(shape,x,z);
    const radius=Math.min(room/2.65,(trail ? .06 : .115)+.095*(.5+.5*Math.sin(angle*3.2)));
    if (radius < .045) continue;
    vents.push({x,z,y:shape.heightAt(x,z)+.056,radius,angle,
      period:.72+.34*(.5+.5*Math.cos(angle*4.7)),offset:(.16+i*.273+seed*.076)%1});
    if (trail) break;
  }
  return vents;
}

const angles=Array.from({length:10},(_,i)=>[Math.cos(tau*i/9),Math.sin(tau*i/9)]);
function dome(batch,x,y,z,width,height,opacity,airborne=false) {
  const rows = airborne ? 6 : 4;
  batch.strip(rows,angles.length,(row,col)=>{
    const latitude=(airborne ? -.5+row/(rows-1) : row/(2*(rows-1)))*Math.PI;
    const [cx,cz]=angles[col];
    const nx=Math.cos(latitude)*cx, nz=Math.cos(latitude)*cz, ny=Math.sin(latitude);
    const front=clamp(-.40*nx+.70*ny-.59*nz,0,1);
    const back=clamp(.47*nx+.64*ny+.60*nz,0,1);
    const reflectedSky=.81*front**8+.76*back**12;
    tint.copy(ink).lerp(juice,.08+.61*Math.max(ny,0))
      .lerp(sky,clamp(reflectedSky+.12*Math.max(0,ny)**5,0,.92));
    batch.point(point.set(x+width*nx,y+height*ny,z+width*nz),tint,opacity);
  });
}

function rippleAt(batch,vent,phase,opacity) {
  const {x,y,z,radius,angle}=vent;
  const size=radius*lerp(.78,2.42,phase), thickness=radius*(.11-.07*phase);
  batch.strip(16,2,(row,col)=>{
    const theta=tau*row/15, r=size+(col-.5)*thickness;
    const reflect=.19+.69*(.5+.5*Math.cos(theta-angle))**2;
    batch.point(point.set(x+Math.cos(theta)*r,y+.003,z+Math.sin(theta)*r),ripple,reflect*opacity);
  });
}

export function paintWine(batch,shape,zone,age,{film=true}={}) {
  const trail=zone.kind==='trail', life=zone.expiresAt-zone.born/FPS;
  const fade=1-smoothstep(age,life-Math.min(.28,life*.25),life);
  const seed=shape.wineSeed ??= seedFor(zone.id);
  if (film) {
    batch.strip(shape.segments+1,shape.grid[0].length,(row,col)=>{
      const p=shape.grid[row][col];
      batch.winePoint(p,(p.x-zone.x)/zone.radius,(p.z-zone.z)/zone.radius,age,seed,fade*(trail ? .64 : .92));
    });
  }
  const vents=shape.wineVents ??= ventsFor(zone,shape,seed);
  for (const v of vents) {
    const phase=(age/v.period+v.offset)%1;
    const appear = smoothstep(age,.065,.24)*fade;
    if (phase<.63) {
      const growth=smoothstep(phase,0,.57), collapse=1-smoothstep(phase,.575,.63);
      dome(batch,v.x,v.y,v.z,v.radius*(.27+.73*growth),v.radius*(.09+.96*growth)*collapse,appear*.96);
      if (!trail && v.offset>.64) {
        const dx=Math.sin(v.angle), dz=Math.cos(v.angle), bud=v.radius*(.17+.30*growth);
        dome(batch,v.x+dx*v.radius*1.1,v.y,v.z+dz*v.radius*1.1,bud,bud*.73,appear*.90);
      }
    } else {
      const p=(phase-.63)/.37;
      rippleAt(batch,v,p,appear*(1-p));
      if (p<.72 && !trail) {
        const f=p/.72, r=v.radius*.25*Math.sin(Math.PI*f);
        dome(batch,v.x+.60*v.radius*f*Math.cos(v.angle),v.y+.93*v.radius*4*f*(1-f),
          v.z+.60*v.radius*f*Math.sin(v.angle),r,r*(1.28-.45*f),appear,true);
      }
    }
  }
  if (trail || age>=.29) return;
  const p=age/.29, travel=smoothstep(p,0,.88), flight=4*p*(1-p);
  // A few brief tongues of displaced wine at the actual ground contact.
  for (let i=0;i<7;i++) {
    const bearing=i/7+seed/tau+.5, reach=.48*(.27+.73*travel);
    const endpoint=(offset,frac)=>{
      const index=((bearing+offset)%1)*shape.segments;
      const a=shape.boundary[Math.floor(index)], b=shape.boundary[Math.ceil(index)];
      const x=lerp(a.x,b.x,index%1),z=lerp(a.z,b.z,index%1);
      return point.set(lerp(zone.x,x,frac),0,lerp(zone.z,z,frac));
    };
    const {x,z}=endpoint(0,reach);
    if (Math.hypot(x-zone.x,z-zone.z)<.12) continue;
    const width=(.068+.024*(i%3))*(1-p);
    if (clearance(shape,x,z)<width) continue;
    const y=shape.heightAt(x,z)+.055, rise=(.27+.095*(i%4))*flight;
    batch.strip(7,3,(row,col)=>{
      const f=row/6;
      const at=endpoint((col-1)*.042*(1-.85*f),reach*(.18+.82*f));
      at.y=shape.heightAt(at.x,at.z)+.056+rise*f*f;
      batch.point(at,col===1 ? juice : ripple,(1-p)*(.81-.25*f));
    });
    const bead=width*(.48+.33*flight);
    dome(batch,x,y+rise+bead*1.6,z,bead,bead*1.35,1-p,true);
  }
}
