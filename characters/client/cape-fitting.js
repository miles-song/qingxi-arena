// Measured on the original 971 px tall, 1.76 m Saitama turnaround.
const settings = {
  neutral: { upper: 1, lower: 1, dropPx: 0, fold: 0, stance: 0, arm: 0 },
  open: { upper: 1.12, lower: 1.11, dropPx: 11, fold: -0.12, stance: 0.017, arm: -0.035 },
  closed: { upper: 0.94, lower: 0.87, dropPx: -10, fold: 0.10, stance: -0.025, arm: 0 },
};

export function createCapeFitting(model) {
  const bones = new Map();
  let base = settings.neutral;
  model.traverse(node => {
    if (node.isBone) bones.set(node.userData.bone || node.name, node);
    if (node.userData.capeRestPose === "compact") base = settings.closed;
  });
  const capture = () => [...bones.values()].map(bone => ({
    bone,
    position: bone.position.clone(),
    rotation: bone.quaternion.clone(),
    scale: bone.scale.clone(),
  }));
  function restore(pose) {
    for (const {bone, position, rotation, scale} of pose) {
      bone.position.copy(position);
      bone.quaternion.copy(rotation);
      bone.scale.copy(scale);
    }
  }
  const rest = capture();
  let actionPose;
  return function fit(mode) {
    if (mode === "action") {
      if (!actionPose) return;
      restore(actionPose);
      actionPose = undefined;
    } else {
      const p = settings[mode];
      if (mode !== "open" && mode !== "closed") throw new Error("未知披风姿态");
      actionPose ??= capture();
      restore(rest);
      if (p === base) {
        model.updateMatrixWorld(true);
        return;
      }
      bones.get("Cape").scale.x *= p.upper / base.upper;
      const tip = bones.get("CapeTip");
      tip.scale.x *= (p.lower / p.upper) / (base.lower / base.upper);
      tip.position.y += (p.dropPx - base.dropPx) * 1.76 / 971;
      for (const [tag, sign] of [["L", 1], ["R", -1]]) {
        bones.get("CapeHem." + tag).rotateZ(sign * (p.fold - base.fold));
        bones.get("Thigh." + tag).rotateZ(sign * (p.stance - base.stance));
        bones.get("Foot." + tag).rotateZ(-sign * (p.stance - base.stance));
        bones.get("UpperArm." + tag).rotateZ(sign * (p.arm - base.arm));
      }
    }
    model.updateMatrixWorld(true);
  };
}
