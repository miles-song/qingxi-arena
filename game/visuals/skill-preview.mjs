import * as THREE from 'three';

const teal = new THREE.Color(0xa6fff0), gold = new THREE.Color(0xffde91);
const jade = new THREE.Color(0x82ed9c), plum = new THREE.Color(0xe4b3f5);
const dark = new THREE.Color(0x184847);
const tau = 2*Math.PI;

// One streamed triangle batch. Line widths are measured in metres and both
// outlines and washes share the same depth-tested material. No screen overlay.
export function createSkillPreview(scene,world) {
  const geometry = new THREE.BufferGeometry();
  const material = new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,
    depthTest:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,toneMapped:false});
  const mesh = new THREE.Mesh(geometry,material);
  mesh.name='SkillPreview'; mesh.frustumCulled=false; mesh.visible=false; mesh.renderOrder=2;
  scene.add(mesh);
  let count=0, positions, colors, capacity=0;
  const a=new THREE.Vector3(), b=new THREE.Vector3(), c=new THREE.Vector3(), d=new THREE.Vector3();
  const wing=new THREE.Vector3(), tip=new THREE.Vector3(), mid=new THREE.Vector3();
  const sample=new THREE.Vector3(), previous=new THREE.Vector3();
  const forward=new THREE.Vector3(), right=new THREE.Vector3(), up=new THREE.Vector3();
  const side=new THREE.Vector3(), normal=new THREE.Vector3();
  function reserve(n) {
    capacity=n;
    const xyz=new THREE.BufferAttribute(new Float32Array(n*3),3).setUsage(THREE.DynamicDrawUsage);
    const rgba=new THREE.BufferAttribute(new Float32Array(n*4),4).setUsage(THREE.DynamicDrawUsage);
    // Release previous GPU storage before growing a batch to its new high water mark.
    if (positions) geometry.dispose();
    if (count) { xyz.array.set(positions.array.subarray(0,count*3)); rgba.array.set(colors.array.subarray(0,count*4)); }
    positions=xyz; colors=rgba;
    geometry.setAttribute('position',xyz); geometry.setAttribute('color',rgba);
  }
  function vertex(v,color,opacity) {
    if (count===capacity) reserve(Math.max(8192,capacity*2));
    positions.setXYZ(count,v.x,v.y,v.z);
    colors.setXYZW(count,color.r,color.g,color.b,opacity); count++;
  }
  function quad(p,q,r,s,color,opacity) {
    vertex(p,color,opacity); vertex(q,color,opacity); vertex(r,color,opacity);
    vertex(r,color,opacity); vertex(q,color,opacity); vertex(s,color,opacity);
  }
  function ground(out,x,z,heightAt=world.heightAt) { return out.set(x,heightAt(x,z)+.055,z); }
  function stroke3D(p,q,width,normal,color,opacity) {
    side.subVectors(q,p).normalize();
    side.crossVectors(normal,side).normalize().multiplyScalar(width*.5);
    a.copy(p).add(side); b.copy(p).sub(side); c.copy(q).add(side); d.copy(q).sub(side);
    quad(a,b,c,d,color,opacity);
  }
  function collisionMark(center,direction,color) {
    forward.set(direction.x,direction.y,direction.z).normalize();
    if (forward.lengthSq()<.5) forward.set(0,0,1);
    right.crossVectors(up.set(0,1,0),forward).normalize();
    if (right.lengthSq()<.5) right.set(1,0,0);
    up.crossVectors(forward,right).normalize();
    const face=new THREE.Vector3(center.x,center.y,center.z).addScaledVector(forward,-.018);
    const radius=.145, points=[];
    for (let i=0;i<16;i++) {
      const angle=tau*i/16;
      points.push(face.clone().addScaledVector(right,Math.cos(angle)*radius)
        .addScaledVector(up,Math.sin(angle)*radius));
    }
    for (let i=0;i<points.length;i++) {
      const p=points[i], q=points[(i+1)%points.length];
      stroke3D(p,q,.034,forward,dark,.82);
      stroke3D(p,q,.017,forward,color,.98);
    }
    const tickStart=.168, tickEnd=.215;
    for (let i=0;i<8;i++) {
      const angle=tau*i/8, axis=right.clone().multiplyScalar(Math.cos(angle))
        .addScaledVector(up,Math.sin(angle));
      const p=face.clone().addScaledVector(axis,tickStart);
      const q=face.clone().addScaledVector(axis,tickEnd);
      stroke3D(p,q,.018,forward,color,.98);
    }
    const dot=.026;
    const top=face.clone().addScaledVector(up,dot), bottom=face.clone().addScaledVector(up,-dot);
    const left=face.clone().addScaledVector(right,-dot), r=face.clone().addScaledVector(right,dot);
    vertex(top,color,.98); vertex(left,color,.98); vertex(bottom,color,.98);
    vertex(top,color,.98); vertex(r,color,.98); vertex(bottom,color,.98);
  }
  function stroke(p,q,width,color,opacity,grounded=true,heightAt=world.heightAt) {
    const dx=q.x-p.x, dz=q.z-p.z, length=Math.hypot(dx,dz);
    if (length<.0001) return;
    const nx=dz/length*width/2, nz=-dx/length*width/2;
    if (grounded) {
      ground(a,p.x+nx,p.z+nz,heightAt); ground(b,p.x-nx,p.z-nz,heightAt);
      ground(c,q.x+nx,q.z+nz,heightAt); ground(d,q.x-nx,q.z-nz,heightAt);
      if (Math.max(a.y,b.y,c.y,d.y)-Math.min(a.y,b.y,c.y,d.y)>.48) return;
    } else {
      a.set(p.x+nx,p.y,p.z+nz); b.set(p.x-nx,p.y,p.z-nz);
      c.set(q.x+nx,q.y,q.z+nz); d.set(q.x-nx,q.y,q.z-nz);
    }
    quad(a,b,c,d,color,opacity);
  }
  function groundLine(p,q,width,color,opacity,heightAt) {
    const steps=Math.max(1,Math.ceil(Math.hypot(q.x-p.x,q.z-p.z)/.32));
    previous.copy(p);
    for (let i=1;i<=steps;i++) {
      sample.lerpVectors(p,q,i/steps);
      stroke(previous,sample,width,color,opacity,true,heightAt); previous.copy(sample);
    }
  }
  function circle(center,radius,color,width) {
    const n=32;
    let px=center.x, pz=center.z+radius;
    for (let i=1;i<=n;i++) {
      const theta=i*tau/n;
      previous.set(px,0,pz); px=center.x+radius*Math.sin(theta); pz=center.z+radius*Math.cos(theta);
      sample.set(px,0,pz); stroke(previous,sample,width,color,.88);
    }
  }
  function area(shape,edge) {
    const {center,boundary,heightAt}=shape;
    const guide=shape.guide || shape.effect==='slow';
    if (!boundary?.length) return;
    const width=Math.min(.115,Math.max(.045,shape.radius*.027));
    for (let i=1;i<boundary.length;i++) {
      const p=boundary[i-1], q=boundary[i];
      if (guide && i%3===0) continue;
      groundLine(p,q,width*1.8,dark,guide ? .22 : .55,heightAt);
      groundLine(p,q,width,edge,guide ? .52 : .9,heightAt);
      // A shallow inner band leaves stone, actors and targets readable.
      if (!guide) {
        const ratio=1-Math.min(.17,.35/Math.max(.1,shape.radius));
        ground(a,p.x,p.z,heightAt); ground(b,q.x,q.z,heightAt);
        ground(c,center.x+(p.x-center.x)*ratio,center.z+(p.z-center.z)*ratio,heightAt);
        ground(d,center.x+(q.x-center.x)*ratio,center.z+(q.z-center.z)*ratio,heightAt);
        if (Math.max(a.y,b.y,c.y,d.y)-Math.min(a.y,b.y,c.y,d.y)<.48) quad(a,b,c,d,edge,.22);
      }
    }
    if (shape.kind==='sector') {
      groundLine(center,boundary[0],width,edge,.82,heightAt);
      groundLine(center,boundary.at(-1),width,edge,.82,heightAt);
    }
  }
  function path(shape,clip,color) {
    const pts=shape.points;
    if (pts.length<2) return;
    const first=pts[0], last=pts.at(-1);
    if (clip==='PalmFire' || clip==='SeedFlick') {
      // Both travel straight from their firing socket, including when pitched up or down.
      normal.set(0,1,0);
      if (Math.hypot(last.x-first.x,last.z-first.z)<.001) normal.set(1,0,0);
      stroke3D(first,last,.048,normal,dark,.74);
      stroke3D(first,last,.028,normal,color,.86);
      return;
    }
    if (clip==='BottleLob') {
      for (let i=1;i<pts.length;i++) {
        const p=pts[i-1], q=pts[i];
        if (i%5===0 && i<pts.length-1) continue;
        normal.set(0,1,0);
        if (Math.hypot(q.x-p.x,q.z-p.z)<.001) normal.set(1,0,0);
        stroke3D(p,q,.052,normal,dark,.74);
        stroke3D(p,q,.030,normal,color,.86);
      }
      if (Math.abs(last.y-world.heightAt(last.x,last.z))<.02) circle(last,.18,color,.070);
      else {
        const penultimate=pts.at(-2);
        collisionMark(last,{x:last.x-penultimate.x,y:last.y-penultimate.y,z:last.z-penultimate.z},color);
      }
      return;
    }
    const isAir=['GreenRemedy','Incinerate','HeatShot'].includes(clip);
    const pathLength=Math.hypot(last.x-first.x,last.y-first.y,last.z-first.z);
    if (clip==='Incinerate' && pathLength<.001) {
      collisionMark(last,shape.direction,color);
      return;
    }
    let travelled=0, nextChevron=1.5;
    for (let i=1;i<pts.length;i++) {
      const p=pts[i-1], q=pts[i], dx=q.x-p.x, dz=q.z-p.z, len=Math.hypot(dx,dz);
      if (len<.001) continue;
      if (isAir) {
        stroke(p,q,.030,color,.78,false);
        if (clip==='HeatShot'||clip==='Incinerate') {
          // The beam has an actual contact radius. Parallel ground traces
          // show that width without drawing a solid wall over the crosshair.
          for (const side of [-1,1]) {
            const nx=dz/len*shape.radius*side, nz=-dx/len*shape.radius*side;
            wing.set(p.x+nx,0,p.z+nz);tip.set(q.x+nx,0,q.z+nz);
            groundLine(wing,tip,.030,gold,.66);
          }
        }
      } else {
        const r=Math.max(.12,shape.radius), nx=dz/len, nz=-dx/len;
        ground(a,p.x+nx*r,p.z+nz*r); ground(b,p.x-nx*r,p.z-nz*r);
        ground(c,q.x+nx*r,q.z+nz*r); ground(d,q.x-nx*r,q.z-nz*r);
        if (Math.max(a.y,b.y,c.y,d.y)-Math.min(a.y,b.y,c.y,d.y)<.48) quad(a,b,c,d,color,.095);
        for (const side of [-1,1]) {
          wing.set(p.x+side*nx*r,0,p.z+side*nz*r); tip.set(q.x+side*nx*r,0,q.z+side*nz*r);
          groundLine(wing,tip,.035,gold,.87);
        }
        travelled+=len;
        if (travelled>=nextChevron) {
          nextChevron=travelled+3.1;
          tip.set(q.x,0,q.z);
          for (const side of [-1,1]) {
            wing.set(q.x-dx/len*.21+side*nx*r*.62,0,q.z-dz/len*.21+side*nz*r*.62);
            groundLine(wing,tip,.057,teal,.91);
          }
        }
      }
    }
    if (!isAir) circle(first,Math.max(.14,shape.radius),color,.043);
    if (!isAir) circle(last,Math.max(.18,shape.radius),teal,.070);
    else if (clip==='GreenRemedy') {
      mid.set(last.x,0,last.z);circle(mid,.48,jade,.065);
    }
  }
  return {
    hide() {mesh.visible=false;},
    draw(result) {
      count=0;
      if (result) {
        const healing=result.clip==='GreenRemedy'||result.clip==='VineGarden';
        const zoneColor=healing ? jade : result.clip==='BottleLob'||result.clip==='CellarSnap' ? plum : gold;
        for (const shape of result.shapes) {
          if (shape.kind==='path') path(shape,result.clip,healing?jade:teal);
          else area(shape,shape.effect==='slow'?plum:shape.guide||result.clip==='RollingCask'?teal:zoneColor);
        }
      }
      mesh.visible=count>0;
      if (!count) return;
      geometry.setDrawRange(0,count);
      for (const attr of [positions,colors]) {
        attr.clearUpdateRanges(); attr.addUpdateRange(0,count*attr.itemSize); attr.needsUpdate=true;
      }
    },
    dispose() {mesh.removeFromParent(); geometry.dispose(); material.dispose();},
  };
}
