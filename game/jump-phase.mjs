import {FPS, RULES} from './rules.mjs';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export const JUMP_FRAMES = Object.freeze({
  takeoff:RULES.jumpTakeoffFrame, apex:24, fall:31, land:37, recover:44,
});

export function hasJumpState(player) {
  return [player.jumpStart, player.airStart, player.landStart].some(Number.isFinite);
}

// Both visual sampling and anatomical collision use the actual contact time.
export function jumpSampleTime(player, time) {
  const clipStart = Number.isFinite(player.clipStart) ? player.clipStart : 0;
  if (!hasJumpState(player)) return Math.max(0, time - clipStart);
  if (Number.isFinite(player.landStart) && time >= player.landStart) {
    const landUntil = Number.isFinite(player.landUntil) ? player.landUntil : player.landStart + RULES.landingRecovery;
    const recovery = Math.max(1 / 120, landUntil - player.landStart);
    const fraction = clamp((time - player.landStart) / recovery, 0, 1);
    return (JUMP_FRAMES.land + (JUMP_FRAMES.recover - JUMP_FRAMES.land) * fraction) / FPS;
  }
  if (!Number.isFinite(player.airStart) || time < player.airStart) {
    const jumpStart = Number.isFinite(player.jumpStart) ? player.jumpStart : clipStart;
    return clamp(time - jumpStart, 0, JUMP_FRAMES.takeoff / FPS);
  }
  if (player.airborne && !player.fall) {
    const fraction = clamp((time - player.airStart) / (RULES.jumpVelocity / RULES.gravity), 0, 1);
    return (JUMP_FRAMES.takeoff + (JUMP_FRAMES.apex - JUMP_FRAMES.takeoff) * fraction) / FPS;
  }
  if (player.airborne) {
    const y = Number.isFinite(player.y) ? player.y : 0;
    const apex = Number.isFinite(player.jumpApexY) ? player.jumpApexY : y;
    const ground = Number.isFinite(player.groundY) ? player.groundY : 0;
    const drop = Math.max(0.00001, apex - ground);
    const fraction = Math.sqrt(clamp((apex - y) / drop, 0, 1));
    return (JUMP_FRAMES.apex + (JUMP_FRAMES.land - JUMP_FRAMES.apex) * fraction) / FPS;
  }
  return JUMP_FRAMES.land / FPS;
}
