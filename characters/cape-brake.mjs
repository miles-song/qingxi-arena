// Smooth only the cloth when gameplay changes Run to a slower locomotion clip.
// Call beforePose() before choosing/mixing this frame's action and afterPose()
// after sampling it. The glTF tracks supply both endpoints, including Walk.
export function createCapeBrake(model) {
  const duration = {Cape: .30, CapeTip: .41, 'CapeHem.R': .48, 'CapeHem.L': .51};
  const cloth = [];
  model.traverse(node => {
    const name = node.userData.bone;
    if (!node.isBone || !Object.hasOwn(duration, name)) return;
    for (const value of [node.position,node.quaternion,node.scale]) {
      cloth.push({value, duration:duration[name], previous:value.clone(), source:value.clone(), sampled:value.clone()});
    }
  });
  let previousClip, previousTime, brakingAt, overridden = false;
  return {
    beforePose() {
      if (overridden) for (const c of cloth) c.value.copy(c.sampled);
      overridden = false;
    },
    afterPose(clip, time, mixerSamples) {
      const slow = ['Idle', 'Walk', 'Backpedal', 'StrafeL', 'StrafeR'].includes(clip);
      if (!slow || time < previousTime || time - previousTime > .55) brakingAt = undefined;
      else if (previousClip === 'Run' || (brakingAt !== undefined && previousClip !== clip)) {
        brakingAt = time;
        for (const c of cloth) c.source.copy(c.previous);
      }
      if (brakingAt !== undefined && time - brakingAt >= .51) brakingAt = undefined;
      for (const c of cloth) {
        c.sampled.copy(c.value);
        if (brakingAt !== undefined) {
          const t = Math.min(1, (time - brakingAt) / c.duration);
          const target = mixerSamples?.get(c.value) ?? c.sampled;
          const weight = t*t*(3-2*t);
          if (c.value.isQuaternion) c.value.slerpQuaternions(c.source,target,weight);
          else c.value.lerpVectors(c.source,target,weight);
          overridden = true;
        }
        c.previous.copy(c.value);
      }
      previousTime = time;
      previousClip = clip;
    },
  };
}
