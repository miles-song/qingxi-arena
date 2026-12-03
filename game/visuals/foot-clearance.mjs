import * as THREE from 'three';
import {HEROES, RULES} from '../rules.mjs';

const skinGap = .001;
const sides = ['R', 'L'];
const clamp = THREE.MathUtils.clamp;

// A character outside a convex solid can safely keep its entire shoe on the
// near side of any supporting plane. At box corners use the radial normal.
export function createFootObstacles(world, layout) {
  const boxes = layout.colliders.filter(c => ['cover', 'overhead', 'breakable', 'objective', 'walkablePlatform'].includes(c.role))
    .map(c => ({id:c.id, platform:c.role === 'walkablePlatform',
      minX:c.center[0]-c.size[0]/2, maxX:c.center[0]+c.size[0]/2,
      minZ:c.center[2]-c.size[2]/2, maxZ:c.center[2]+c.size[2]/2,
      low:c.center[1]-c.size[1]/2, high:c.center[1]+c.size[1]/2, enabled:true}));
  const bounds = world.bounds, near = [];
  let revision = -1;
  return (actor, actors) => {
    const {x,y,z} = actor.root.position;
    if (revision !== world.colliderRevision) {
      for (const box of boxes) box.enabled = box.platform || !!world.closestSolidPoint(box.id, actor.root.position);
      revision = world.colliderRevision;
    }
    near.length = 0;
    const reach = actor.height;
    function plane(nx,nz,gap,low=-Infinity,high=Infinity) {
      // Authored soles can dip through the lane floor. A shoe grazing that
      // floor is still beside this wall, even for its lowest few vertices.
      if (gap <= reach) near.push({nx,nz,gap,low:low<=y+.035 ? -Infinity : low,high});
    }
    plane(1,0,x-bounds.minX); plane(-1,0,bounds.maxX-x);
    plane(0,1,z-bounds.minZ); plane(0,-1,bounds.maxZ-z);
    for (const b of boxes) {
      if (!b.enabled || b.high <= y+skinGap || b.low >= y+reach) continue;
      const dx=x-clamp(x,b.minX,b.maxX), dz=z-clamp(z,b.minZ,b.maxZ);
      if (Math.abs(dx)>reach || Math.abs(dz)>reach) continue;
      const length=Math.hypot(dx,dz);
      if (length>1e-7) plane(dx/length,dz/length,length,b.low,b.high);
    }
    for (const other of actors.values()) {
      if (other === actor || !other.alive) continue;
      const pos=other.root.position, top=pos.y+HEROES[other.hero].height;
      if (top<=y+skinGap || pos.y>=y+reach) continue;
      const dx=x-pos.x, dz=z-pos.z, distance=Math.hypot(dx,dz);
      if (distance>1e-7) plane(dx/distance,dz/distance,distance-RULES.radius,pos.y,top);
    }
    return near;
  };
}

// Identically weighted vertices share one affine skin transform. Cache the
// bindings once, including the shoe upper's blend with the shin.
function shoeGroups(model, side) {
  const groups=[];
  model.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const {skinWeight,skinIndex,position}=mesh.geometry.attributes;
    const byWeights=new Map();
    for (let i=0;i<position.count;i++) {
      let best=0;
      for (let k=1;k<4;k++) if (skinWeight.getComponent(i,k)>skinWeight.getComponent(i,best)) best=k;
      const dominant=mesh.skeleton.bones[skinIndex.getComponent(i,best)].userData.bone;
      if (dominant!==`Foot.${side}` && dominant!==`Toe.${side}`) continue;
      const binding=[];
      for (let k=0;k<4;k++) {
        const weight=skinWeight.getComponent(i,k);
        if (weight>0) binding.push([skinIndex.getComponent(i,k),weight]);
      }
      const key=binding.join('/');
      let group=byWeights.get(key);
      if (!group) {
        group={points:[],bounds:new THREE.Box3(),matrix:new THREE.Matrix4(),bindings:binding.map(([index,weight])=>({
          weight, bone:mesh.skeleton.bones[index], inverse:mesh.skeleton.boneInverses[index]}))};
        byWeights.set(key,group); groups.push(group);
      }
      const point=new THREE.Vector3().fromBufferAttribute(position,i).applyMatrix4(mesh.bindMatrix);
      group.bounds.expandByPoint(point);
      group.points.push(point.x,point.y,point.z);
    }
  });
  return groups;
}

export function createFootClearance(model, bones) {
  const limbs=sides.map(side=>({joints:['Thigh','Shin','Foot'].map(n=>bones.get(`${n}.${side}`)),
    groups:shoeGroups(model,side),saved:[0,1,2].map(()=>new THREE.Quaternion()),changed:false}));
  const matrix=new THREE.Matrix4(), transform=new THREE.Matrix4();
  const hip=new THREE.Vector3(), knee=new THREE.Vector3(), ankle=new THREE.Vector3(), axis=new THREE.Vector3();
  const upper=new THREE.Vector3(), lower=new THREE.Vector3(), pole=new THREE.Vector3(), wanted=new THREE.Vector3();
  const originalAxis=new THREE.Vector3(), forward=new THREE.Vector3(), correction=new THREE.Quaternion();
  const qHip=new THREE.Quaternion(),qUpper=new THREE.Quaternion(),qLower=new THREE.Quaternion(),qFoot=new THREE.Quaternion();
  const push=new THREE.Vector3();
  const worldRotation=(joint,q)=>q.setFromRotationMatrix(matrix.extractRotation(joint.matrixWorld)).normalize();

  function skin(limb) {
    for (const group of limb.groups) {
      const a=group.matrix.elements;
      a.fill(0);
      for (const b of group.bindings) {
        const t=transform.multiplyMatrices(b.bone.matrixWorld,b.inverse).elements;
        for (let k=0;k<16;k++) a[k]+=b.weight*t[k];
      }
    }
  }
  function penetration(limb,plane,origin) {
    let depth=0;
    for (const {matrix:{elements:m},points,bounds:{min,max}} of limb.groups) {
      const dx=plane.nx*m[0]+plane.nz*m[2], dy=plane.nx*m[4]+plane.nz*m[6], dz=plane.nx*m[8]+plane.nz*m[10];
      const offset=plane.gap+plane.nx*(m[12]-origin.x)+plane.nz*(m[14]-origin.z);
      const nearest=offset+dx*(dx>=0?min.x:max.x)+dy*(dy>=0?min.y:max.y)+dz*(dz>=0?min.z:max.z);
      if (skinGap-nearest<=depth) continue;
      for (let i=0;i<points.length;i+=3) {
        const x=points[i], y=points[i+1], z=points[i+2];
        const overlap=skinGap-offset-dx*x-dy*y-dz*z;
        if (overlap<=depth) continue;
        const height=m[1]*x+m[5]*y+m[9]*z+m[13];
        if (height>=plane.low-skinGap && height<plane.high-skinGap) depth=overlap;
      }
    }
    return depth;
  }
  function retract(limb, offset) {
    const [thigh,shin,foot]=limb.joints;
    hip.setFromMatrixPosition(thigh.matrixWorld); knee.setFromMatrixPosition(shin.matrixWorld);
    ankle.setFromMatrixPosition(foot.matrixWorld);
    upper.subVectors(knee,hip); lower.subVectors(ankle,knee);
    const a=upper.length(), b=lower.length();
    originalAxis.subVectors(ankle,hip).normalize();
    axis.subVectors(ankle,hip).add(offset);
    // Keep the horizontal contact correction if a nearly straight limb has to
    // lift slightly to reach it. Neither the pelvis nor any bone is translated.
    const maxReach=a+b-1e-7;
    const verticalReach=Math.sqrt(Math.max(0,maxReach*maxReach-axis.x*axis.x-axis.z*axis.z));
    axis.y=clamp(axis.y,-verticalReach,verticalReach);
    const distance=clamp(axis.length(),Math.abs(a-b)+1e-7,maxReach);
    axis.normalize();
    const along=(a*a+distance*distance-b*b)/(2*distance);
    const bend=Math.sqrt(Math.max(0,a*a-along*along));
    pole.copy(upper).addScaledVector(originalAxis,-upper.dot(originalAxis));
    // At extension the measured knee plane becomes ill-conditioned. Fade to
    // the hero's forward knee pole while it still has a well-defined sign.
    worldRotation(thigh.parent,qHip);
    forward.set(0,0,1).applyQuaternion(qHip);
    forward.addScaledVector(originalAxis,-forward.dot(originalAxis)).normalize();
    const confidence=THREE.MathUtils.smoothstep(pole.length(),.012,.075);
    pole.normalize().lerp(forward,1-confidence).normalize();
    pole.applyQuaternion(correction.setFromUnitVectors(originalAxis,axis));
    wanted.copy(axis).multiplyScalar(along).addScaledVector(pole,bend);
    worldRotation(thigh,qUpper).premultiply(correction.setFromUnitVectors(upper.normalize(),forward.copy(wanted).normalize()));
    wanted.negate().addScaledVector(axis,distance);
    worldRotation(shin,qLower).premultiply(correction.setFromUnitVectors(lower.normalize(),wanted.normalize()));
    worldRotation(foot,qFoot);
    thigh.quaternion.copy(qHip).invert().multiply(qUpper).normalize();
    shin.quaternion.copy(qUpper).invert().multiply(qLower).normalize();
    foot.quaternion.copy(qLower).invert().multiply(qFoot).normalize();
    thigh.updateMatrixWorld(true);
  }
  return {
    restore() {
      for (const limb of limbs) if (limb.changed) {
        limb.joints.forEach((j,i)=>j.quaternion.copy(limb.saved[i]));
        limb.changed=false;
      }
    },
    apply(planes,origin) {
      if (!planes.length) return;
      for (const limb of limbs) {
        for (let pass=0;pass<4;pass++) {
          skin(limb); push.set(0,0,0);
          for (const plane of planes) {
            const depth=penetration(limb,plane,origin)-push.x*plane.nx-push.z*plane.nz;
            if (depth>0) {push.x+=plane.nx*depth;push.z+=plane.nz*depth;}
          }
          if (push.lengthSq()<1e-10) break;
          if (!limb.changed) limb.joints.forEach((j,i)=>limb.saved[i].copy(j.quaternion));
          limb.changed=true;
          retract(limb,push);
        }
      }
    }
  };
}
