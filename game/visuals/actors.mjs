import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import {createCapeBrake} from '../../characters/cape-brake.mjs';
import {createCarriedCask} from './carried-cask.mjs';
import {styleActor} from './actor-readability.mjs';
import {createFootClearance} from './foot-clearance.mjs';
import {hasJumpState, jumpSampleTime} from '../jump-phase.mjs';
import {displayedBodyYaw,displayedGaitSupport,gaitHistoryPose,supportJointIndices,upperBoneNames,upperTransitionPose} from '../gait-support.mjs';
import {HEROES} from '../rules.mjs';

export const TEAM_COLOR = {north: 0xda624c, south: 0x27b7a0};
const locomotion = new Set(['Idle', 'Walk', 'Run', 'Backpedal', 'StrafeL', 'StrafeR']);
const transitionSeconds = 0.20;
const identityRotation = new THREE.Quaternion();

function verticalBlend(previous, current, alpha, time, snapshotInterval) {
  if (!(snapshotInterval > 0) || previous.airborne === current.airborne) return alpha;
  const boundary = current.airborne ? current.airStart : current.landStart;
  if (!Number.isFinite(boundary)) return alpha;
  const split = alpha + (boundary - time) / snapshotInterval;
  if (split <= 0 || split >= 1) return alpha;
  // Flight covers only the portion of the snapshot interval past takeoff or before contact.
  return current.airborne ? Math.max(0, alpha - split) / (1 - split) : Math.min(1, alpha / split);
}

function shoulderCorrectives(model, bones) {
  const channels = [];
  model.traverse(mesh => {
    if (!mesh.morphTargetDictionary) return;
    for (const side of ['R', 'L']) {
      const index = mesh.morphTargetDictionary[`ShoulderCloth.${side}`];
      const bone = bones.get(`UpperArm.${side}`);
      if (index === undefined || !bone) continue;
      channels.push({values:mesh.morphTargetInfluences, index, bone,
        rest:bone.quaternion.clone().normalize(), source:mesh.morphTargetInfluences[index]});
    }
  });
  const sample = (clip, fade) => {
    for (const channel of channels) {
      const dot = channel.bone.quaternion.dot(channel.rest) / channel.bone.quaternion.length();
      const target = clip === 'Idle' ? 0 : THREE.MathUtils.clamp(2.5 * (1 - dot * dot), 0, 1);
      channel.values[channel.index] = THREE.MathUtils.lerp(channel.source, target, fade);
    }
  };
  sample.capture = () => {
    for (const channel of channels) channel.source = channel.values[channel.index];
  };
  return sample;
}

function punchLegSupport(bones, clips, model) {
  const root = bones.get('Root'), hips = bones.get('Hips');
  const sourceTracks = new Map([...clips].map(([name, clip]) => [name, new Map(
    clip.tracks.filter(t => t.name === `${root.name}.position` || t.name === `${hips.name}.quaternion` ||
      /^(Thigh|Shin|Foot)/.test(t.name))
      .map(t => [t.name, t.createInterpolant()]))]));
  const rootRest = root.position.clone(), hipsRest = hips.quaternion.clone();
  const feet = ['R', 'L'].map(side => {
    const thigh = bones.get(`Thigh.${side}`), shin = bones.get(`Shin.${side}`), foot = bones.get(`Foot.${side}`);
    return {thigh, shin, foot, upper:shin.position.clone(), lower:foot.position.clone(),
      upperLength:shin.position.length(), lowerLength:foot.position.length(), sole:[],
      rest:new Map([thigh,shin,foot].map(bone => [bone.name,bone.quaternion.clone()])),
      previousTarget:new THREE.Vector3(), previousKnee:new THREE.Vector3(), previousFoot:new THREE.Quaternion(),
      previousUpper:new THREE.Quaternion(), previousLower:new THREE.Quaternion(),
      fromTarget:new THREE.Vector3(), fromKnee:new THREE.Vector3(), fromFoot:new THREE.Quaternion(),
      fromUpper:new THREE.Quaternion(), fromLower:new THREE.Quaternion()};
  });
  model.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const {position, skinIndex, skinWeight} = mesh.geometry.attributes;
    for (const leg of feet) {
      const index = mesh.skeleton.bones.indexOf(leg.foot), toe = mesh.skeleton.bones.indexOf(bones.get(`Toe.${leg.foot.userData.bone.at(-1)}`));
      for (let i=0; i<position.count; i++) {
        if (skinWeight.getX(i) < .9999 || ![index,toe].includes(skinIndex.getX(i))) continue;
        const point = new THREE.Vector3().fromBufferAttribute(position,i).applyMatrix4(mesh.skeleton.boneInverses[index]);
        if (point.y < -.025) leg.sole.push(point);
      }
    }
  });
  const rootTarget = new THREE.Vector3(), hipTarget = new THREE.Vector3(), actualHip = new THREE.Vector3();
  const upper = new THREE.Vector3(), lower = new THREE.Vector3(), target = new THREE.Vector3();
  const axis = new THREE.Vector3(), pole = new THREE.Vector3(), solvedUpper = new THREE.Vector3(), solvedLower = new THREE.Vector3();
  const direction = new THREE.Vector3(), solePoint = new THREE.Vector3();
  const hipOrientation = new THREE.Quaternion(), upperOrientation = new THREE.Quaternion();
  const lowerOrientation = new THREE.Quaternion(), footOrientation = new THREE.Quaternion(), correction = new THREE.Quaternion();
  const localRotation = new THREE.Quaternion(), kneeTarget = new THREE.Vector3();
  let previousTransition;
  const support = (gait, phase, attackPhase, transitionAt, blend) => {
    const planted = gait === 'Idle' && attackPhase !== undefined;
    const tracks = sourceTracks.get(planted ? 'PunchFlurry' : gait);
    if (planted) phase = attackPhase;
    const rootTrack = tracks?.get(`${root.name}.position`), hipTrack = tracks?.get(`${hips.name}.quaternion`);
    if (rootTrack) rootTarget.fromArray(rootTrack.evaluate(phase));
    else rootTarget.copy(rootRest);
    if (hipTrack) hipOrientation.fromArray(hipTrack.evaluate(phase)).normalize();
    else hipOrientation.copy(hipsRest);
    for (const leg of feet) {
      if (transitionAt !== previousTransition) {
        leg.fromTarget.copy(leg.previousTarget);
        leg.fromKnee.copy(leg.previousKnee);
        leg.fromFoot.copy(leg.previousFoot);
        leg.fromUpper.copy(leg.previousUpper);
        leg.fromLower.copy(leg.previousLower);
      }
      const rotation = bone => {
        const track = tracks?.get(`${bone.name}.quaternion`);
        return track ? localRotation.fromArray(track.evaluate(phase)).normalize() : leg.rest.get(bone.name);
      };
      hipTarget.copy(leg.thigh.position).applyQuaternion(hipOrientation).add(hips.position).add(rootTarget);
      upperOrientation.copy(hipOrientation).multiply(rotation(leg.thigh)).normalize();
      lowerOrientation.copy(upperOrientation).multiply(rotation(leg.shin)).normalize();
      footOrientation.copy(lowerOrientation).multiply(rotation(leg.foot)).normalize();
      upper.copy(leg.upper).applyQuaternion(upperOrientation);
      lower.copy(leg.lower).applyQuaternion(lowerOrientation);
      target.copy(hipTarget).add(upper).add(lower);
      kneeTarget.copy(hipTarget).add(upper);
      if (blend < 1) {
        target.lerpVectors(leg.fromTarget,target,blend);
        kneeTarget.lerpVectors(leg.fromKnee,kneeTarget,blend);
        correction.copy(footOrientation);
        footOrientation.slerpQuaternions(leg.fromFoot,correction,blend);
        correction.copy(upperOrientation);
        upperOrientation.slerpQuaternions(leg.fromUpper,correction,blend);
        correction.copy(lowerOrientation);
        lowerOrientation.slerpQuaternions(leg.fromLower,correction,blend);
      }
      let floor = Infinity;
      for (const point of leg.sole) {
        floor = Math.min(floor, solePoint.copy(point).applyQuaternion(footOrientation).y+target.y);
      }
      target.y -= Math.min(0,floor);
      actualHip.copy(leg.thigh.position).applyQuaternion(hips.quaternion).add(hips.position).add(root.position);
      axis.subVectors(target, actualHip);
      const distance = Math.min(axis.length(), leg.upperLength + leg.lowerLength - 1e-7);
      axis.normalize();
      const along = (leg.upperLength ** 2 + distance ** 2 - leg.lowerLength ** 2) / (2 * distance);
      const bend = Math.sqrt(Math.max(0, leg.upperLength ** 2 - along ** 2));
      pole.copy(kneeTarget).sub(actualHip);
      pole.addScaledVector(axis, -pole.dot(axis)).normalize();
      solvedUpper.copy(axis).multiplyScalar(along).addScaledVector(pole, bend);
      solvedLower.copy(axis).multiplyScalar(distance).sub(solvedUpper);
      upper.copy(leg.upper).applyQuaternion(upperOrientation);
      lower.copy(leg.lower).applyQuaternion(lowerOrientation);
      correction.setFromUnitVectors(upper.normalize(), direction.copy(solvedUpper).normalize());
      upperOrientation.premultiply(correction);
      correction.setFromUnitVectors(lower.normalize(), direction.copy(solvedLower).normalize());
      lowerOrientation.premultiply(correction);
      leg.thigh.quaternion.copy(hips.quaternion).invert().multiply(upperOrientation);
      leg.shin.quaternion.copy(upperOrientation).invert().multiply(lowerOrientation);
      leg.foot.quaternion.copy(lowerOrientation).invert().multiply(footOrientation);
    }
    previousTransition = transitionAt;
  };
  support.beforePose = () => {
    for (const leg of feet) {
      actualHip.copy(leg.thigh.position).applyQuaternion(hips.quaternion).add(hips.position).add(root.position);
      upperOrientation.copy(hips.quaternion).multiply(leg.thigh.quaternion).normalize();
      lowerOrientation.copy(upperOrientation).multiply(leg.shin.quaternion).normalize();
      leg.previousKnee.copy(leg.upper).applyQuaternion(upperOrientation).add(actualHip);
      leg.previousTarget.copy(leg.lower).applyQuaternion(lowerOrientation).add(leg.previousKnee);
      leg.previousFoot.copy(lowerOrientation).multiply(leg.foot.quaternion).normalize();
      leg.previousUpper.copy(upperOrientation);
      leg.previousLower.copy(lowerOrientation);
    }
  };
  return support;
}

function gaitContacts(bones, clips, model, mobileClips, playerRoot) {
  const names = ['Root','Hips',...['R','L'].flatMap(side =>
    ['Thigh','Shin','Foot','Toe'].map(name => `${name}.${side}`))];
  if (names.some(name => !bones.has(name))) return null;
  const joints = new Map();
  for (const name of names) {
    const bone = bones.get(name);
    joints.set(bone.name,{bone,parent:joints.get(bone.parent.name),position:bone.position.clone(),
      rotation:bone.quaternion.clone(),scale:bone.scale.clone(),actual:new THREE.Matrix4(),reference:new THREE.Matrix4(),
      soles:[]});
  }
  const tracks = new Map([...clips].filter(([name]) => locomotion.has(name) ||
    mobileClips.has(name) || name === 'SeriousPunch' || name === 'Incinerate').map(([name,clip]) => [name,new Map(clip.tracks
    .filter(t => joints.has(t.name.slice(0,t.name.lastIndexOf('.')))).map(t => [t.name,t.createInterpolant()]))]));
  const point = new THREE.Vector3();
  model.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const {position,skinIndex,skinWeight} = mesh.geometry.attributes;
    for (let i=0; i<position.count; i++) {
      const index = skinIndex.getX(i), bone = mesh.skeleton.bones[index];
      if (skinWeight.getX(i) < .999 || !/^(Foot|Toe)\./.test(bone?.userData.bone)) continue;
      const joint = joints.get(bone.name);
      const local = point.fromBufferAttribute(position,i).applyMatrix4(mesh.bindMatrix)
        .applyMatrix4(mesh.skeleton.boneInverses[index]);
      joint.soles.push(local.clone());
    }
  });
  const root = joints.get(bones.get('Root').name), pelvis = joints.get(bones.get('Hips').name);
  const hips = pelvis.bone;
  const originalHip = new THREE.Matrix4();
  const nextHip = new THREE.Matrix4(), inverse = new THREE.Matrix4();
  const position = new THREE.Vector3(), rotation = new THREE.Quaternion(), scale = new THREE.Vector3();
  const fromPosition = new THREE.Vector3(), fromRotation = new THREE.Quaternion(), fromScale = new THREE.Vector3();
  const soleJoints = [...joints.values()].filter(joint => joint.soles.length);
  const limbs = ['R','L'].map(side => {
    const [thigh,shin,foot,toe] = ['Thigh','Shin','Foot','Toe'].map(n => joints.get(bones.get(`${n}.${side}`).name));
    return {side,thigh,shin,foot,sole:[foot,toe],start:new THREE.Vector3(),offset:new THREE.Vector3(),
      ankle:new THREE.Vector3(),goal:new THREE.Vector3(),desiredPivot:new THREE.Vector3(),
      links:[thigh,shin,foot],oldRotations:[thigh,shin,foot].map(j=>j.bone.quaternion.clone()),
      lastRotations:[thigh,shin,foot].map(j=>j.bone.quaternion.clone())};
  });
  const axis=new THREE.Vector3(), pole=new THREE.Vector3(), desired=new THREE.Vector3();
  const hip=new THREE.Vector3(), knee=new THREE.Vector3(), upperSegment=new THREE.Vector3(), lowerSegment=new THREE.Vector3();
  const upperRotation=new THREE.Quaternion(), lowerRotation=new THREE.Quaternion(), footRotation=new THREE.Quaternion();
  const decomposeRotation=m=>{m.decompose(position,rotation,scale);return rotation;};
  let step, solved=false;
  let modified = false, fromFloor = 0;
  const stepBones=limbs.flatMap(l=>[l.thigh,l.shin,l.foot,l.sole[1]].map(j=>j.bone));
  const savedLegs=stepBones.map(b=>b.quaternion.clone());
  let appliedStep=false;
  function actualPose() {
    for (const joint of joints.values()) {
      joint.bone.updateMatrix();
      joint.actual.copy(joint.bone.matrix);
      if (joint.parent) joint.actual.premultiply(joint.parent.actual);
    }
  }
  function minimum(pose, set=soleJoints, remember=null) {
    let height = Infinity;
    for (const joint of set) {
      const e = joint[pose].elements;
      for (const p of joint.soles) {
        const heightAt=e[1]*p.x+e[5]*p.y+e[9]*p.z+e[13];
        if (heightAt >= height) continue;
        height=heightAt;
        if (remember) {remember.pivot=p;remember.pivotJoint=joint;}
      }
    }
    return height;
  }
  function solve(limb) {
    const {thigh,shin,foot,goal}=limb;
    hip.setFromMatrixPosition(thigh.actual);knee.setFromMatrixPosition(shin.actual);
    upperSegment.subVectors(knee,hip);lowerSegment.subVectors(point.setFromMatrixPosition(foot.actual),knee);
    const a=upperSegment.length(), b=lowerSegment.length();
    axis.subVectors(goal,hip);
    const distance=THREE.MathUtils.clamp(axis.length(),Math.abs(a-b)+1e-7,a+b-1e-7);
    axis.normalize();
    const along=(a*a+distance*distance-b*b)/(2*distance);
    const bend=Math.sqrt(Math.max(0,a*a-along*along));
    pole.copy(upperSegment).addScaledVector(axis,-upperSegment.dot(axis));
    const nativeBend=pole.length();
    point.set(0,0,1).addScaledVector(axis,-axis.z).normalize();
    pole.normalize();
    const confidence=THREE.MathUtils.smoothstep(nativeBend,.005,.05)*
      THREE.MathUtils.smoothstep(point.dot(pole),.05,.55);
    pole.lerp(point,1-confidence).normalize();
    desired.copy(axis).multiplyScalar(along).addScaledVector(pole,bend);
    upperRotation.copy(decomposeRotation(thigh.actual));
    upperRotation.premultiply(rotation.setFromUnitVectors(upperSegment.normalize(),point.copy(desired).normalize()));
    desired.multiplyScalar(-1).addScaledVector(axis,distance);
    lowerRotation.copy(decomposeRotation(shin.actual));
    lowerRotation.premultiply(rotation.setFromUnitVectors(lowerSegment.normalize(),desired.normalize()));
    footRotation.copy(decomposeRotation(foot.actual));
    thigh.bone.quaternion.copy(decomposeRotation(pelvis.actual)).invert().multiply(upperRotation);
    shin.bone.quaternion.copy(upperRotation).invert().multiply(lowerRotation);
    foot.bone.quaternion.copy(lowerRotation).invert().multiply(footRotation);
  }
  function stepTargets(name,phase,time,deltaTime) {
    actualPose();
    playerRoot.updateMatrix();
    const meta=clips.get(name)?.userData.locomotion,frame=phase*60;
    const elapsed=Math.max(0,time-step.start);
    if (meta && step.frame!==undefined) step.travel+=(frame-step.frame+meta.cycleFrames)%meta.cycleFrames;
    step.frame=frame;
    let lowerBy=0,finished=true;
    for (const limb of limbs) {
      const referencePoint=position.copy(limb.pivot).applyMatrix4(limb.pivotJoint.reference).applyMatrix4(playerRoot.matrix);
      if (!step.initialized) {
        limb.offset.subVectors(limb.start,referencePoint);
        if (meta) {
          const contact=meta[limb.side==='R'?'rightContact':'leftContact'];
          const at=(frame-contact+meta.cycleFrames)%meta.cycleFrames;
          limb.release=Math.max(0,meta.supportFrames-at);
          limb.plant=meta.cycleFrames-at;
        }
      }
      const order=limb.side===step.first?0:1;
      const u=meta?THREE.MathUtils.smoothstep(step.travel,limb.release,limb.plant):
        THREE.MathUtils.clamp((elapsed-order*.23)/.23,0,1);
      const progress=meta?u:THREE.MathUtils.smoothstep(u,0,1);
      finished &&= progress>=1;
      const goalPoint=limb.goal.copy(referencePoint).addScaledVector(limb.offset,1-progress);
      goalPoint.applyMatrix4(inverse.copy(playerRoot.matrix).invert());
      limb.desiredPivot.copy(goalPoint);
      const actualPoint=point.copy(limb.pivot).applyMatrix4(limb.pivotJoint.actual);
      limb.ankle.setFromMatrixPosition(limb.foot.actual);
      const goalFloor=minimum('reference',limb.sole);
      const clearance=meta?0:Math.max(0,Math.min(.085,.26*Math.hypot(limb.offset.x,limb.offset.z))-
        Math.max(0,limb.startHeight))*Math.sin(Math.PI*u);
      const arrive=THREE.MathUtils.smoothstep(elapsed,0,meta ? .30 : .23);
      let height=THREE.MathUtils.lerp(limb.startHeight,goalFloor,arrive)+clearance;
      if(meta){
        // Keep the outgoing support shoe down until its incoming partner
        // actually reaches the floor. An asymmetric idle may start on the left.
        const other=limb===limbs[0]?limbs[1]:limbs[0];
        if(limb.startHeight<.003 && other.startHeight>.006 && minimum('reference',other.sole)<.003){
          height=THREE.MathUtils.lerp(limb.startHeight,height,THREE.MathUtils.smoothstep(elapsed,.10,.22));
        }else if(limb.startHeight>.006 && goalFloor<.003){
          height=THREE.MathUtils.lerp(limb.startHeight,goalFloor,THREE.MathUtils.smoothstep(elapsed,0,.10));
        }
      }
      limb.height=height;
      goalPoint.sub(actualPoint).add(limb.ankle);
      goalPoint.y=limb.ankle.y+height-minimum('actual',limb.sole);
      hip.setFromMatrixPosition(limb.thigh.actual); knee.setFromMatrixPosition(limb.shin.actual);
      const lengthA=hip.distanceTo(knee),lengthB=knee.distanceTo(limb.ankle);
      const warm=THREE.MathUtils.smoothstep(elapsed,0,.10)*Math.min(1,4*(1-progress));
      const reach=Math.sqrt(lengthA*lengthA+lengthB*lengthB+2*lengthA*lengthB*Math.cos(.43*warm))-1e-7;
      const x=goalPoint.x-hip.x,z=goalPoint.z-hip.z;
      const drop=hip.y-goalPoint.y-Math.sqrt(Math.max(0,reach*reach-x*x-z*z)),comfort=.020*warm;
      const softened=comfort>0 && Math.abs(drop)<comfort?(drop+comfort)**2/(4*comfort):Math.max(0,drop);
      lowerBy=Math.max(lowerBy,softened);
    }
    step.initialized=true;
    if (lowerBy>0) {
      nextHip.elements[13]-=lowerBy;
      inverse.copy(root.actual).invert().multiply(nextHip).decompose(hips.position,hips.quaternion,hips.scale);
      actualPose();
    }
    let limited=false;
    for (const limb of limbs) {
      limb.links.forEach((j,i)=>limb.oldRotations[i].copy(j.bone.quaternion));
      solve(limb);
      limb.links.forEach((j,i)=>{
        const q=j.bone.quaternion,old=limb.lastRotations[i],angle=old.angleTo(q),limit=18*deltaTime;
        if(angle>limit+1e-5){
          q.slerp(old,1-limit/angle);
          limited=true;
        }
      });
    }
    if(limited){
      actualPose();
      const support=limbs[0].height<limbs[1].height?limbs[0]:limbs[1];
      const pivot=point.copy(support.pivot).applyMatrix4(support.pivotJoint.actual);
      nextHip.elements[12]+=support.desiredPivot.x-pivot.x;
      nextHip.elements[14]+=support.desiredPivot.z-pivot.z;
      nextHip.elements[13]+=support.height-minimum('actual',support.sole);
      inverse.copy(root.actual).invert().multiply(nextHip).decompose(hips.position,hips.quaternion,hips.scale);
    }
    if(finished&&!limited)step=null;
    solved=true;
  }
  function sample(name, phase, followGait, hipBlend, floorBlend,time,deltaTime) {
    const clipTracks = tracks.get(name);
    if (!clipTracks) return;
    actualPose();
    originalHip.copy(hips.matrix);
    for (const [key,joint] of joints) {
      const p=clipTracks.get(`${key}.position`), q=clipTracks.get(`${key}.quaternion`), s=clipTracks.get(`${key}.scale`);
      joint.reference.compose(p ? position.fromArray(p.evaluate(phase)) : joint.position,
        q ? rotation.fromArray(q.evaluate(phase)).normalize() : joint.rotation,
        s ? scale.fromArray(s.evaluate(phase)) : joint.scale);
      if (joint.parent) joint.reference.premultiply(joint.parent.reference);
    }
    nextHip.copy(followGait ? pelvis.reference : pelvis.actual);
    if (followGait && hipBlend < 1) {
      nextHip.decompose(position,rotation,scale);
      position.lerp(fromPosition,1-hipBlend); rotation.slerp(fromRotation,1-hipBlend); scale.lerp(fromScale,1-hipBlend);
      nextHip.compose(position,rotation,scale);
    }
    inverse.copy(root.actual).invert().multiply(nextHip).decompose(hips.position,hips.quaternion,hips.scale);
    if (step?.name===name) stepTargets(name,phase,time,deltaTime);
    else if (floorBlend < 1 && soleJoints.length) {
      actualPose();
      const target = THREE.MathUtils.lerp(fromFloor,minimum('reference'),floorBlend);
      nextHip.elements[13] += target-minimum('actual');
      inverse.copy(root.actual).invert().multiply(nextHip).decompose(hips.position,hips.quaternion,hips.scale);
    }
    modified = true;
  }
  sample.begin = (capture, newStep, start, previousMatrix) => {
    if (capture) {
      actualPose();
      pelvis.actual.decompose(fromPosition,fromRotation,fromScale);
      if (soleJoints.length) fromFloor = minimum('actual');
    }
    if(newStep!==undefined){
      step=null;
      if(newStep && limbs.every(l=>l.sole.some(j=>j.soles.length))){
        for(const limb of limbs){
          limb.startHeight=minimum('actual',limb.sole,limb);
          limb.start.copy(limb.pivot).applyMatrix4(limb.pivotJoint.actual).applyMatrix4(previousMatrix);
        }
        step={name:newStep,start,first:limbs[0].startHeight>limbs[1].startHeight?'R':'L',travel:0,initialized:false};
      }
    }
    if(step)for(const limb of limbs)limb.links.forEach((j,i)=>limb.lastRotations[i].copy(j.bone.quaternion));
    if(solved){
      for(const limb of limbs)limb.links.forEach((j,i)=>j.bone.quaternion.copy(limb.oldRotations[i]));
      solved=false;
    }
    if(appliedStep){
      stepBones.forEach((bone,i)=>bone.quaternion.copy(savedLegs[i]));
      appliedStep=false;
    }
    if (modified) {
      originalHip.decompose(hips.position,hips.quaternion,hips.scale);
      modified = false;
    }
  };
  sample.authoritative=(pose,indices)=>{
    actualPose();
    originalHip.copy(hips.matrix);
    nextHip.compose(position.fromArray(pose.positions[indices[0]]),rotation.fromArray(pose.rotations[indices[0]]),
      scale.set(1,1,1));
    inverse.copy(root.actual).invert().multiply(nextHip).decompose(hips.position,hips.quaternion,hips.scale);
    stepBones.forEach((bone,i)=>{
      savedLegs[i].copy(bone.quaternion);
      const joint=indices[i+1],parent=i%4===0?indices[0]:indices[i];
      bone.quaternion.fromArray(pose.rotations[parent]).invert().multiply(rotation.fromArray(pose.rotations[joint]));
    });
    modified=appliedStep=true;
  };
  sample.stepping=()=>!!step||appliedStep;
  return sample;
}

function samplePose(a, clip, clipStart, time, continuous, distance, move, moveStart, gaitDistance, jump, landUntil, supportPlayer, latestPlayer, historicalPose) {
  const previous = a.action?.getClip();
  const changed = previous !== clip || a.clipStart !== clipStart || !continuous;
  const previousStart = a.clipStart;
  const terminalTime = previous?.name === 'Jump' && landUntil > 0 ? landUntil : previousStart + previous?.duration;
  const atTerminal = changed && a.terminalEvents.has(previous?.name) && Math.abs(clipStart-terminalTime)<1e-5 &&
    Math.abs(time-terminalTime)<1e-5;
  const mobile = a.mobileClips.has(clip.name);
  const overlay = a.legGaits && (mobile || clip.name === move) && a.clips.has(move);
  const gait = overlay ? move : clip.name;
  const gaitStart = overlay ? moveStart ?? clipStart : clipStart;
  const gaitChanged = a.gait !== gait || a.gaitStart !== gaitStart || !continuous;
  const gaitSpeed = a.gaitSpeeds.get(gait);
  const stationaryPunch = move === 'Idle' || !a.clips.has(move);
  if (stationaryPunch && (clip.name === 'PunchFlurry' || previous?.name === 'PunchFlurry' || time < a.punchExitEnd)) {
    a.punchSupport?.beforePose();
  }
  if (previous && (changed || gaitChanged)) for (const leg of a.legs) leg.from.copy(leg.value);
  if (previous && gaitChanged) for (const cloth of a.guardCape) cloth.from.copy(cloth.value);
  const startStep=supportPlayer?.gaitStep===undefined && continuous && overlay && locomotion.has(a.gait) &&
    (gait==='Idle' || a.clips.get(gait)?.userData.locomotion);
  a.gaitContacts?.begin(!!previous && (changed || gaitChanged),
    gaitChanged ? startStep ? gait : null : undefined,gaitStart,a.previousPlayerMatrix);
  if (gaitChanged) {
    a.gait = gait; a.gaitStart = gaitStart; a.runTime = 0;
    a.legTransitionAt = overlay && continuous && previous ? Math.max(gaitStart,clipStart) : -Infinity;
  }
  if (gaitSpeed > 0) {
    const duration = a.clips.get(gait).duration;
    if (Number.isFinite(gaitDistance)) a.runTime = gaitDistance / gaitSpeed % duration;
    else if (continuous) a.runTime = (a.runTime + distance / gaitSpeed) % duration;
  }
  if (changed) {
    a.movingCastExit = a.mobileClips.has(previous?.name) && locomotion.has(clip.name);
    a.correctives.capture();
    const window = a.entryWindows.get(clip.name) ?? 0;
    const deadline = clipStart + window;
    const blend = continuous && previous && deadline > time && a.entryWindows.has(previous.name) &&
      !(jump && previous === clip);
    a.transitionAt = blend ? Math.min(time,clipStart) : -Infinity;
    a.transitionEnd = deadline;
    if (clip.name === 'PunchFlurry' && previous?.name !== clip.name) a.punchEntryAt = a.transitionAt;
    if (a.punchSupport && previous?.name === 'PunchFlurry' && locomotion.has(clip.name)) {
      a.punchExitAt = a.transitionAt;
      a.punchExitEnd = blend ? deadline : -Infinity;
    }
    if (a.punchSupport && locomotion.has(clip.name) &&
        (previous?.name === 'PunchFlurry' || time < a.punchCapeEnd)) {
      a.punchCapeAt = a.transitionAt;
      a.punchCapeEnd = blend ? clipStart + .32 : -Infinity;
    }
    if (!locomotion.has(clip.name)) {
      a.punchExitEnd = -Infinity;
      a.punchCapeEnd = -Infinity;
    }
    if (blend) for (const b of a.channels) b.source.copy(b.leg?.from ?? b.value);
    a.clipStart = clipStart;
  }
  a.brake?.beforePose();
  if (!continuous && previous && a.brake) a.brake = createCapeBrake(a.model);
  // Undo the last visual blend before the mixer evaluates constant tracks.
  if (a.blended || a.layered) for (const b of a.channels) b.value.copy(b.sample);
  if (changed) {
    // The authority can switch clips on the very tick of a recovery marker.
    // Use the outgoing marker pose as the source on that boundary.
    if (a.transitionAt !== -Infinity && a.terminalEvents.has(previous?.name) &&
        Math.abs(clipStart-terminalTime) < 1e-5) {
      a.action.time = previous.duration;
      a.mixer.update(0);
      for (const b of a.channels) b.source.copy(b.value);
      if (gaitChanged) for (const leg of a.legs) leg.from.copy(leg.value);
      a.gaitContacts?.begin(true);
    }
    a.action?.stop();
    a.action = a.mixer.clipAction(clip).reset().setLoop(THREE.LoopOnce, 1).play();
    a.action.paused = true;
    if (clip.name === 'PalmFire' && a.transitionAt !== -Infinity) {
      // Fade the difference at frame zero. The authored arms already accelerate
      // toward the first shot; blending toward that moving target doubles the ease.
      a.mixer.update(0);
      for (const b of a.channels) {
        if (b.value.isQuaternion) b.source.multiply(b.sample.copy(b.value).normalize().invert()).normalize();
        else b.source.sub(b.value);
      }
    }
  }
  let sample = Math.max(0,time-clipStart);
  if (jump) sample = jumpSampleTime(jump,time);
  if (clip.name === gait && gaitSpeed > 0) sample = a.runTime;
  a.action.time = a.loops.has(clip.name) ? sample % clip.duration : Math.min(clip.duration, sample);
  a.mixer.update(0);
  if (jump && !clip.userData?.authorityHeight && a.rootBone) a.rootBone.position.y = a.rootRestY;
  const fade = a.transitionAt === -Infinity ? 1 : clipStart > time
    ? THREE.MathUtils.clamp((time-a.transitionAt)/(a.transitionEnd-a.transitionAt),0,1)
    : THREE.MathUtils.smoothstep(time,a.transitionAt,a.transitionEnd);
  const capeFade = time < a.punchCapeEnd
    ? THREE.MathUtils.smoothstep(time,a.punchCapeAt,a.punchCapeEnd) : fade;
  a.blended = fade < 1 || capeFade < 1;
  const legBlend = overlay && a.legTransitionAt !== -Infinity
    ? THREE.MathUtils.smoothstep(time,a.legTransitionAt,a.legTransitionAt+transitionSeconds) : 1;
  a.layered = overlay && (move !== 'Idle' || legBlend < 1);
  if (a.blended || a.layered) for (const b of a.channels) b.sample.copy(b.value);
  if (a.blended) for (const b of a.channels) {
    const weight = b.cape ? capeFade : fade;
    if (clip.name === 'PalmFire') {
      if (b.value.isQuaternion) b.value.copy(b.source).slerp(identityRotation, weight).multiply(b.sample);
      else b.value.copy(b.source).multiplyScalar(1-weight).add(b.sample);
    } else if (b.value.isQuaternion) b.value.slerpQuaternions(b.source, b.sample, weight);
    else b.value.lerpVectors(b.source, b.sample, weight);
  }
  if (a.layered) {
    const tracks = a.legGaits.get(move);
    const phase = gaitSpeed > 0 ? a.runTime : Math.max(0,time-moveStart) % a.clips.get(move).duration;
    for (const leg of a.legs) {
      if (move !== 'Idle') {
        const track = tracks?.get(leg.name);
        if (track) leg.value.fromArray(track.evaluate(phase));
        else leg.value.copy(leg.rest);
      }
      if (legBlend < 1) leg.value.slerp(leg.from,1-legBlend);
    }
    if (mobile && clip.name==='Guard') for (const cloth of a.guardCape) {
      if (move!=='Idle') {
        const track=tracks?.get(cloth.name);
        if (track) cloth.value.fromArray(track.evaluate(phase));
        else cloth.value.copy(cloth.rest);
      }
      if (legBlend<1) {
        if (cloth.value.isQuaternion) cloth.value.slerp(cloth.from,1-legBlend);
        else cloth.value.lerp(cloth.from,1-legBlend);
      }
    }
  }
  if (a.punchSupport && stationaryPunch && (clip.name === 'PunchFlurry' || time < a.punchExitEnd)) {
    const supportMove = a.clips.has(move) ? move : locomotion.has(clip.name) ? clip.name : 'Idle';
    const phase = clip.name !== 'PunchFlurry' ? a.action.time : gaitSpeed > 0 ? a.runTime
      : Math.max(0,time-(moveStart ?? clipStart)) % a.clips.get(supportMove).duration;
    const entryAt = clip.name === 'PunchFlurry' ? a.punchEntryAt ?? -Infinity : a.punchExitAt;
    const entryBlend = entryAt === -Infinity ? 1 : THREE.MathUtils.smoothstep(time,entryAt,entryAt+transitionSeconds);
    a.punchSupport(supportMove,phase,clip.name === 'PunchFlurry' ? a.action.time : undefined,
      Math.max(entryAt,a.legTransitionAt),Math.min(entryBlend,legBlend));
  }
  const support=!atTerminal && overlay && (latestPlayer?.gaitTrail||supportPlayer?.gaitStep) && displayedGaitSupport(latestPlayer,supportPlayer,time,historicalPose);
  if(support) {
    a.gaitContacts?.authoritative(support,a.supportIndices);
  } else if (!atTerminal && (overlay || fade < 1 && ['SeriousPunch','Incinerate'].includes(clip.name))) {
    const moving = move !== 'Idle';
    const followGait = overlay && (moving || legBlend < 1) && (mobile || a.movingCastExit && fade < 1);
    const floorBlend = followGait && moving ? legBlend : Math.min(fade,legBlend);
    if (followGait || floorBlend < 1 || a.gaitContacts?.stepping()) {
      const phase = !overlay ? a.action.time : gaitSpeed > 0 ? a.runTime : Math.max(0,time-gaitStart) % a.clips.get(gait).duration;
      a.gaitContacts?.(mobile && !moving ? clip.name : gait,
        mobile && !moving ? a.action.time : phase,followGait,legBlend,floorBlend,time,Math.max(0,time-a.lastTime));
    }
  }
  const upperPlayer=historicalPose??supportPlayer;
  const upper=!atTerminal && upperPlayer?.clip===clip.name && upperTransitionPose(upperPlayer,time);
  if(upper)upper.forEach(([,q],i)=>a.upperBones[i].quaternion.fromArray(q));
  const guarding=mobile && clip.name==='Guard' && overlay;
  a.brake?.afterPose(guarding ? move : clip.name,time,a.blended && !guarding ? a.mixerSamples : null);
  a.correctives(clip.name, fade);
}

export function createActors(scene, heroes, camera, rollingCaskTimeline, footObstacles) {
  const actors = new Map();
  const plane = new THREE.PlaneGeometry(1, 1);
  const barBack = new THREE.MeshBasicMaterial({color: 0x1b3834});
  const colors = Object.fromEntries(Object.entries(TEAM_COLOR).map(([team, color]) =>
    [team, new THREE.MeshBasicMaterial({color})]));
  const shadowMaterial = new THREE.MeshBasicMaterial({color: 0x574434, transparent: true, opacity: 0.27, depthWrite: false});
  const circle = new THREE.CircleGeometry(1, 22);
  const nodePos = new THREE.Vector3();

  function create(player) {
    const {asset, definition} = heroes.get(player.hero);
    const root = new THREE.Group(), model = clone(asset.scene);
    root.name = `player-${player.id}`;
    root.add(model); scene.add(root);
    const shadow = new THREE.Mesh(circle, shadowMaterial);
    shadow.rotation.x = -Math.PI / 2;
    shadow.scale.set(0.38, 0.27, 1);
    shadow.position.y = 0.032; root.add(shadow);
    const bar = new THREE.Group(), fill = new THREE.Mesh(plane, colors[player.team]);
    const background = new THREE.Mesh(plane, barBack);
    background.scale.set(0.82, 0.105, 1);
    bar.add(background, fill); scene.add(bar);
    const readability = styleActor(model,background,fill);
    const bones = new Map(), mixer = new THREE.AnimationMixer(model);
    let sockets;
    model.traverse(n => {
      bones.set(n.isBone ? n.userData.bone || n.name : n.name, n);
      if (n.userData.sockets) sockets = n.userData.sockets;
      if (n.isSkinnedMesh) { n.frustumCulled = false; n.receiveShadow = true; }
    });
    const clips = new Map(asset.animations.map(c => [c.name, c]));
    const loops = new Set(definition.clips.filter(c => c.loop).map(c => c.id));
    const entryWindows = new Map(), terminalEvents = new Set(), gaitSpeeds = new Map();
    for (const c of asset.animations) {
      const data = c.userData?.input ? c.userData : definition.clips.find(d=>d.id===c.name);
      if (data?.locomotion?.strideMeters > 0) gaitSpeeds.set(c.name,data.locomotion.strideMeters/c.duration);
      const skill = ['LMB','Shift','E','Q'].includes(data?.input);
      if (!skill && !locomotion.has(c.name) && c.name !== 'Jump') continue;
      const firstEvent = skill || c.name === 'Jump' ? Math.min(...(data.events || []).map(e=>e.frame/60)) : Infinity;
      // Finish the incoming gait blend before the authored forearms cross.
      const lead=c.name==='Guard'?firstEvent*.5:firstEvent;
      entryWindows.set(c.name,Math.min(transitionSeconds,lead));
      if ((skill || c.name === 'Jump') && data.events?.some(e=>Math.abs(e.frame/60-c.duration)<1e-5)) terminalEvents.add(c.name);
    }
    const tracks = new Set(asset.animations.flatMap(clip=>clip.tracks.map(track=>track.name)));
    const channels = [], mixerSamples = new Map(), legs = [], guardCape=[];
    const mobileClips = new Set(Object.values(HEROES[player.hero] ?? {})
      .filter(skill => skill?.mobile && clips.has(skill.clip)).map(skill => skill.clip));
    for (const bone of bones.values()) {
      if (!bone.isBone) continue;
      for (const property of ['position','quaternion','scale']) {
        if (!tracks.has(`${bone.name}.${property}`)) continue;
        const value = bone[property], sample = value.clone();
        const cape = player.hero === 'saitama' && /^Cape/.test(bone.userData.bone);
        const channel={value, source:value.clone(), sample, cape};
        channels.push(channel);
        mixerSamples.set(value,sample);
        if (mobileClips.size && property === 'quaternion' && /^(Thigh|Shin|Foot|Toe)\./.test(bone.userData.bone)) {
          channel.leg={name:`${bone.name}.${property}`,value,rest:value.clone(),from:value.clone()};
          legs.push(channel.leg);
        }
        if (cape && mobileClips.has('Guard')) guardCape.push({
          name:`${bone.name}.${property}`,value,rest:value.clone(),from:value.clone()});
      }
    }
    // The legs keep their own gait phase through successive attacks.
    const legGaits = mobileClips.size ? new Map() : null;
    const gaitChannels=new Set([...legs,...guardCape].map(c=>c.name));
    if (legGaits) for (const gait of clips.values()) {
      if (!locomotion.has(gait.name)) continue;
      legGaits.set(gait.name,new Map(gait.tracks.filter(t=>gaitChannels.has(t.name))
        .map(t=>[t.name,t.createInterpolant()])));
    }
    const punchSupport = player.hero === 'saitama' ? punchLegSupport(bones,
      new Map([...clips].filter(([name]) => locomotion.has(name) || name === 'PunchFlurry')), model) : null;
    const actor = {
      carriedCask:player.hero==='cowboy' ? createCarriedCask(model,rollingCaskTimeline) : null,
      root, bar, model, mixer, fill, shadow, clips, loops, readability, hero: player.hero, height: definition.scaleHeightM,
      rootBone:bones.get('Root'),rootRestY:bones.get('Root')?.position.y,
      brake: player.hero === 'saitama' ? createCapeBrake(model) : null,
      correctives:shoulderCorrectives(model,bones),
      footClearance:footObstacles && createFootClearance(model,bones),
      gaitSpeeds, runSpeed:gaitSpeeds.get('Run'),
      channels, mixerSamples, entryWindows, terminalEvents, mobileClips, legs, legGaits, guardCape, punchSupport,
      gaitContacts:legGaits && gaitContacts(bones,clips,model,mobileClips,root),
      supportIndices:legGaits && supportJointIndices(player.hero),
      upperBones:upperBoneNames(player.hero).map(name=>bones.get(name)),
      previousPlayerMatrix:new THREE.Matrix4(), runTime: 0,
      socket(name) {
        const attachment = sockets?.[name];
        const bone = bones.get(attachment?.bone || name);
        if (!bone) return root.getWorldPosition(nodePos);
        return bone.localToWorld(nodePos.fromArray(attachment?.translation || [0,0,0]));
      },
    };
    actors.set(player.id, actor);
    return actor;
  }

  function remove(id) {
    const a = actors.get(id);
    a.carriedCask?.dispose();
    a.mixer.stopAllAction(); a.mixer.uncacheRoot(a.model);
    a.readability.dispose();
    a.model.traverse(n => { if (n.isSkinnedMesh) n.skeleton.dispose(); });
    a.root.removeFromParent(); a.bar.removeFromParent(); actors.delete(id);
  }
  function update(players, previous, alpha, time, localId, snapshotInterval = 0) {
    if (!Number.isFinite(alpha) || !Number.isFinite(time)) return;
    const present = new Set();
    const localTeam = players.find(p => p.id === localId)?.team;
    for (const p of players) {
      if (![p.x,p.y,p.z,p.yaw].every(Number.isFinite)) continue;
      present.add(p.id);
      if (actors.has(p.id) && actors.get(p.id).hero !== p.hero) remove(p.id);
      const a = actors.get(p.id) || create(p), prev = previous.get(p.id);
      a.readability.setAlly(p.team === localTeam);
      // A charge can travel further than five metres between sparse snapshots.
      // The death counter also detects a respawn entirely between two samples.
      const sameLife = prev && prev.alive===p.alive && prev.deaths===p.deaths;
      const blend = sameLife && (Number.isInteger(p.deaths) ||
        Math.hypot(prev.x-p.x,prev.z-p.z)<5);
      const lastX = a.root.position.x, lastZ = a.root.position.z;
      a.root.position.set(p.x, p.y, p.z);
      if (blend) {
        a.root.position.lerp(nodePos.set(prev.x,prev.y,prev.z), 1-alpha);
        a.root.position.y = THREE.MathUtils.lerp(prev.y, p.y, verticalBlend(prev, p, alpha, time, snapshotInterval));
      }
      const groundY = blend && Number.isFinite(prev.groundY) && Number.isFinite(p.groundY)
        ? THREE.MathUtils.lerp(prev.groundY,p.groundY,alpha)
        : Number.isFinite(p.groundY) ? p.groundY : a.root.position.y;
      a.shadow.position.y = groundY-a.root.position.y+0.032;
      const historicalPose=gaitHistoryPose(p,time);
      a.root.rotation.y = displayedBodyYaw(p,blend ? prev : null,alpha,time,snapshotInterval,historicalPose);
      // An interpolated snapshot can announce frame-zero ignition while the
      // previous movement is still being displayed. Pose toward it in that
      // available interval; the actual jet and its effects start on frame zero.
      const prepare = blend && locomotion.has(prev.clip) && a.entryWindows.get(p.clip) === 0 &&
        time >= p.clipStart-transitionSeconds;
      const pose = historicalPose ?? (blend && time < p.clipStart && !prepare ? prev : p);
      const cast = p.castState;
      const preparingJet = p.hero === 'genos' && p.alive && cast?.slot === 'shift' &&
        time >= cast.issuedAt && time < cast.clipStart;
      // The three jet clips share a frame-zero pose. An older snapshot may
      // announce ignition time before it names the chosen jet direction.
      const clip = a.clips.get(preparingJet ? cast.clip ?? 'JetBack' : pose.clip) || a.clips.get('Idle');
      const distance = Math.hypot(a.root.position.x - lastX, a.root.position.z - lastZ);
      const continuous = a.alive === p.alive && time >= a.lastTime && time - a.lastTime <= 0.5 && distance < 5;
      const gaitPose = historicalPose ?? (blend && time < p.locomotionStart ? prev : p);
      const sameGait = blend && prev.locomotion === p.locomotion && prev.locomotionStart === p.locomotionStart;
      let gaitDistance = gaitPose.locomotionDistance;
      if (blend && Number.isFinite(gaitDistance)) {
        if (sameGait && Number.isFinite(prev.locomotionDistance)) {
          gaitDistance = THREE.MathUtils.lerp(prev.locomotionDistance,p.locomotionDistance,alpha);
        } else {
          // The counter resets when the gait changes inside a network interval.
          // Anchor to its own endpoint and measure along the displayed segment.
          const offset = Math.hypot(a.root.position.x-gaitPose.x,a.root.position.z-gaitPose.z);
          gaitDistance = Math.max(0,gaitDistance + (gaitPose === prev ? offset : -offset));
        }
      }
      if(historicalPose)gaitDistance=historicalPose.locomotionDistance;
      let jump;
      if (clip.name === 'Jump' && hasJumpState(pose)) {
        jump = {...pose,y:a.root.position.y};
        if (blend) for (const key of ['vy','groundY','jumpApexY']) {
          if (Number.isFinite(prev[key]) && Number.isFinite(p[key])) jump[key] = THREE.MathUtils.lerp(prev[key],p[key],alpha);
        }
        jump.airborne = Number.isFinite(jump.airStart) && time >= jump.airStart &&
          (!Number.isFinite(jump.landStart) || time < jump.landStart);
        jump.fall = jump.vy <= 0;
      }
      const step=gaitPose.gaitStep ?? (sameGait ? prev.gaitStep : undefined) ?? gaitPose.gaitStep;
      const supportPlayer=step||p.gaitTrail ? {...gaitPose,clip:clip.name,clipStart:pose.clipStart,gaitStep:step,
        x:a.root.position.x,y:a.root.position.y,z:a.root.position.z,yaw:a.root.rotation.y,bodyYaw:a.root.rotation.y,
        locomotionDistance:gaitDistance} : gaitPose;
      a.footClearance?.restore();
      samplePose(a, clip, preparingJet ? cast.clipStart : pose.clipStart, time, continuous, distance,
        gaitPose.locomotion, gaitPose.locomotionStart,gaitDistance,jump,pose.landUntil,supportPlayer,p,historicalPose);
      a.alive = p.alive; a.lastTime = time;
      a.root.visible = p.alive || (p.clip === 'Down' && time - p.clipStart <= clip.duration + 0.3);
      a.model.visible = true;
      if (p.id !== localId) a.readability.setCameraCoverage(1);
      a.root.updateMatrixWorld(true);
      a.previousPlayerMatrix.copy(a.root.matrixWorld);
      a.bar.visible = a.root.visible && p.alive && p.id !== localId;
      if (!a.bar.visible) continue;
      a.bar.position.copy(a.root.position).y += a.height + 0.20;
      const ratio = THREE.MathUtils.clamp(p.hp / p.maxHp, 0, 1);
      a.fill.scale.set(0.77 * ratio, 0.057, 1);
      a.fill.position.set(-0.385*(1-ratio), 0, 0.005);
    }
    for (const id of actors.keys()) if (!present.has(id)) remove(id);
    // Both endpoints of player contact must use the same interpolated instant.
    if (footObstacles) for (const a of actors.values()) {
      if (a.alive) a.footClearance.apply(footObstacles(a,actors),a.root.position);
    }
  }
  return {
    actors, update, billboard() { for (const a of actors.values()) a.bar.quaternion.copy(camera.quaternion); },
    clear() { for (const id of actors.keys()) remove(id); },
    dispose() {
      this.clear();
      for (const r of [plane, circle, barBack, shadowMaterial, ...Object.values(colors)]) r.dispose();
    },
  };
}
