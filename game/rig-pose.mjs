import {HEROES} from './rules.mjs';

const identity = [0,0,0,1];
const gaitSupportBone = /^(Root$|Hips$|(?:Thigh|Shin|Foot|Toe)\.)/;

export function rotate(q, v) {
  const [x,y,z,w] = q, [vx,vy,vz] = v;
  const tx = 2*(y*vz-z*vy), ty = 2*(z*vx-x*vz), tz = 2*(x*vy-y*vx);
  return [vx+w*tx+y*tz-z*ty, vy+w*ty+z*tx-x*tz, vz+w*tz+x*ty-y*tx];
}

export function multiply(a, b) {
  return [
    a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],
    a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
    a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],
    a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2],
  ];
}

export function slerp(a,b,u) {
  let dot = a.reduce((sum,v,i) => sum+v*b[i],0);
  const sign = dot < 0 ? -1 : 1;
  dot = Math.min(1,Math.abs(dot));
  const angle = Math.acos(dot), sine = Math.sin(angle);
  const first = sine > 1e-5 ? Math.sin((1-u)*angle)/sine : 1-u;
  const last = sine > 1e-5 ? Math.sin(u*angle)/sine : u;
  const q = a.map((v,i) => first*v+last*b[i]*sign);
  const length = Math.hypot(...q);
  return q.map(v => v/length);
}

function interpolate(track, time) {
  const [,path,times,values] = track;
  if (time <= times[0] || times.length === 1) return values[0];
  if (time >= times.at(-1)) return values.at(-1);
  let lo = 0, hi = times.length-1;
  while (hi-lo > 1) {
    const middle = (lo+hi) >> 1;
    if (times[middle] > time) hi = middle;
    else lo = middle;
  }
  const u = (time-times[lo])/(times[hi]-times[lo]), a = values[lo], b = values[hi];
  return path === 'rotation' ? slerp(a,b,u) : a.map((v,i) => v+(b[i]-v)*u);
}

export function phase(clip, elapsed, player, distance = player.locomotionDistance) {
  let time = Math.max(0,elapsed);
  if (clip.locomotion?.speedMetersPerSecond > 0) {
    const speed = clip.locomotion.speedMetersPerSecond;
    if (!Number.isFinite(distance)) distance = time*Math.min(HEROES[player.hero].speed, Math.hypot(player.vx??0,player.vz??0));
    time = clip.locomotion.strideMeters > 0 && clip.loop ?
      distance % clip.locomotion.strideMeters / clip.locomotion.strideMeters * clip.duration : distance/speed;
  }
  return clip.loop && clip.duration > 0 ? time % clip.duration : Math.min(time,clip.duration);
}

export function localTransforms(asset, clip, sample, supportOnly) {
  const positions = asset.bones.map(b => b.position), rotations = asset.bones.map(b => b.rotation);
  for (const track of clip.tracks) {
    if (supportOnly && !gaitSupportBone.test(asset.bones[track[0]].name)) continue;
    (track[1] === 'rotation' ? rotations : positions)[track[0]] = interpolate(track,sample);
  }
  return {positions,rotations};
}

export function sampleBones(asset, clip, sample, authorityJump, supportOnly, entry, support, upper) {
  const {positions,rotations}=localTransforms(asset,clip,sample,supportOnly);
  if (entry) {
    const previous=localTransforms(asset,entry.gait,entry.phase,false);
    const zero=entry.additive && localTransforms(asset,clip,0,false);
    const u=entry.weight;
    for (let i=0;i<asset.bones.length;i++) {
      if (zero) {
        const q=zero.rotations[i], inverse=[-q[0],-q[1],-q[2],q[3]];
        const offset=multiply(previous.rotations[i],inverse);
        rotations[i]=multiply(slerp(offset,identity,u),rotations[i]);
        positions[i]=positions[i].map((v,k)=>v+(previous.positions[i][k]-zero.positions[i][k])*(1-u));
      } else {
        rotations[i]=slerp(previous.rotations[i],rotations[i],u);
        positions[i]=positions[i].map((v,k)=>previous.positions[i][k]+(v-previous.positions[i][k])*u);
      }
    }
  }
  if (authorityJump && !clip.authorityHeight) {
    const root = asset.bones.findIndex(b => b.name === 'Root');
    if (root >= 0) positions[root] = [positions[root][0],asset.bones[root].position[1],positions[root][2]];
  }
  if(upper) for(const [index,q] of upper) rotations[index]=q;
  const worldPositions = [], worldRotations = [];
  for (let i=0;i<asset.bones.length;i++) {
    if (supportOnly && !gaitSupportBone.test(asset.bones[i].name)) continue;
    if (support && support.positions[i] && asset.bones[i].parent>=0) {
      worldPositions[i]=support.positions[i];
      worldRotations[i]=support.rotations[i];
      continue;
    }
    const parent = asset.bones[i].parent, q = parent < 0 ? identity : worldRotations[parent];
    const origin = parent < 0 ? [0,0,0] : worldPositions[parent];
    worldPositions[i] = rotate(q,positions[i]).map((v,k) => v+origin[k]);
    worldRotations[i] = multiply(q,rotations[i]);
  }
  return {positions:worldPositions,rotations:worldRotations};
}
