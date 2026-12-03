import effects from '../effects/manifest.json' with {type: 'json'};

// Distances in metres, movement in metres/second, cooldowns and status durations in seconds.
export const FPS = effects.fps;
export const SIMULATION_HZ = 120;
export function inputHeading(angle,fallback=0) {
  if (!Number.isFinite(angle)) return fallback;
  return Math.abs(angle)<=Math.PI ? angle : Math.atan2(Math.sin(angle),Math.cos(angle));
}
export const RULES = Object.freeze({
  baseHp: 1200, crateHp: 80, woodCoverHp: 100, crateRadius: 0.7, radius: 0.35, respawn: 5, spawnProtection: 3,
  regenDelay: 4, regenPeriod: 1, regenFraction: 0.08,
  movementAcceleration: 18, movementBraking: 24,
  // Feet clear market cargo and quay parapets (1.32–1.35 m above their lane).
  gravity: 22, jumpVelocity: 8.65, jumpTakeoffFrame: 12, airControl: 0.65,
  landingRecovery: 7 / 60, landingRecoveryMax: 0.22, landingSpeedMultiplier: 0.35,
  hitRegionMultipliers: Object.freeze({head:2, torso:1, arms:0.75, legs:0.70}),
  sightRange: 24, deepGrassDetection: 2, shallowGrassDetection: 4,
  lifetime: 300, overtimeVaultLossPerSecond: 20, combatRevealSeconds: 0.8, slowedSpeedMultiplier: 0.55,
  coinValue: 2, crystalValue: 4, crystalPickupRadius: 0.95, killCoins: 3, assistCoins: 1,
  assistWindow: 6, coinRespawn: 16, maxLevel: 5, coinsPerLevel: 4, hpGrowth: 0.12, attackGrowth: 0.10,
});

export function woodDamageState(hp, maxHp) {
  if (hp <= 0) return 'destroyed';
  const remaining = hp * 5;
  if (remaining <= maxHp) return 'critical';
  if (remaining <= 2 * maxHp) return 'damaged';
  if (remaining <= 3 * maxHp) return 'cracked';
  if (remaining <= 4 * maxHp) return 'chipped';
  return 'intact';
}

function skill(clip, cooldown, range, details) {
  return {clip, cooldown, range, ...details};
}

const boltRadius = 0.17;
const spillSlowSeconds = 0.45;
export const HEROES = {
  saitama: {
    hp: 300, speed: 3.15, height: 1.76,
    primary: skill('PunchFlurry', 0.90, 2.35, {mobile: true, damage: 20}),
    shift: skill('Charge', 6, 12, {damage: 45, radius: 0.9}),
    e: skill('Guard', 7, 0, {mobile: true, damageMultiplier: 0.22}),
    q: skill('SeriousPunch', 11, 4.6, {damage: 93, stunSeconds: 0.5}),
  },
  genos: {
    hp: 175, speed: 3.40, height: 1.81,
    // Five pulses span 0.4 s, then the next volley's first pulse follows 0.8 s later.
    primary: skill('PalmFire', 1.2, 16.5, {mobile: true, pulseRadius: 0.035, damage: 16}),
    shift: skill('JetBack', 4, 3.6, {sideThreshold: 0.25}),
    e: skill('HeatShot', 5, 15, {projectile: 'heat-bolt', damage: 48, flightFrames: 27, projectileRadius: boltRadius}),
    q: skill('Incinerate', 12, 15, {damage: 15, radius: 0.62, periodFrames: 10, socket: 'palms.center'}),
  },
  cowboy: {
    hp: 215, speed: 2.55, height: 1.81,
    primary: skill('BottleLob', 1.5, 12.75, {
      mobile: true, projectile: 'bottle', damage: 16, flightFrames: 42, radius: 2.65, arcHeight: 2.1,
      pool: {radius: 2.65, lifeFrames: 180, periodFrames: 30, damage: 9, slowSeconds: 0.55},
    }),
    shift: skill('DrunkenStep', 5, 5, {
      moveStart: 5, moveEnd: 33, spill: {radius: 1.7, lifeFrames: 74, slowSeconds: spillSlowSeconds},
    }),
    e: skill('CellarSnap', 5, 13, {damage: 35, bonusRadius: 0.5, slowSeconds: 1.2}),
    q: skill('RollingCask', 11, 11, {
      projectile: 'cask', damage: 68, flightFrames: 72, projectileRadius: 0.48, radius: 2.5, stunSeconds: 0.4,
      trailPeriodFrames: 9, trail: {radius: 0.95, lifeFrames: 60, slowSeconds: spillSlowSeconds},
      spill: {radius: 2, lifeFrames: 100, slowSeconds: spillSlowSeconds},
    }),
  },
  sijidou: {
    hp: 165, speed: 2.72, height: 1.60,
    primary: skill('SeedFlick', 0.70, 13.5, {mobile:true, projectile: 'seed', damage: 21, flightFrames: 20, projectileRadius: boltRadius}),
    shift: skill('ScoutBell', 6, 13, {revealSeconds: 3}),
    e: skill('GreenRemedy', 5, 10, {projectile: 'remedy', healing: 58, flightFrames: 31, radius: 2.2}),
    q: skill('VineGarden', 12, 4, {
      damage: 8, healing: 19, lifeFrames: 180, periodFrames: 45, slowSeconds: 0.75, plantOffset: 0.49,
    }),
  },
};

// Animation markers and recovery come from the same asset data used by the workshop.
export function clipTiming(hero, clip) {
  return effects.heroes[hero][clip];
}
for (const [hero, kit] of Object.entries(HEROES)) {
  for (const slot of ['primary', 'shift', 'e', 'q']) {
    const spec = kit[slot];
    const timing = clipTiming(hero, spec.clip);
    spec.markers = timing.markers;
    spec.endFrame = timing.authoredEnd;
  }
}
function frameOf(spec, name) {
  return spec.markers.find(marker => marker.name === name).frame;
}
const charge = HEROES.saitama.shift, jet = HEROES.genos.shift, beam = HEROES.genos.q;
// Move/damage windows use inclusive starts and exclusive ends. Cast frame zero is stationary.
charge.moveStart = frameOf(charge, 'travel_start');
charge.moveEnd = frameOf(charge, 'travel_end');
jet.moveStart = frameOf(jet, 'jet_start') + 1;
jet.moveEnd = frameOf(jet, 'jet_end') + 1;
beam.damageStart = frameOf(beam, 'beam_on');
beam.damageEnd = frameOf(beam, 'beam_off');

// A single impact's active follow-through lasts six clip frames. Multihit, block,
// beam and movement windows end at their own authored boundary.
jet.anticipationFrames = 6;
function activeInterval(spec, start, end = start + 6) {
  Object.assign(spec, {activeFrame:start, recoveryFrame:end, unlockLevel:1});
}
for (const [hero,kit] of Object.entries(HEROES)) {
  for (const slot of ['primary','shift','e','q']) {
    const spec = kit[slot];
    const relevant = spec.markers.filter(m=>['hit','fire','heavy_hit','heat_shot','kick_cask','seed_fire',
      'release_bottle','pool_pulse','reveal_ping','heal_seed','garden_on'].includes(m.name));
    if (relevant.length) {
      const first = relevant[0].frame;
      const end = clipTiming(hero,spec.clip).recoveryFrame
        ?? (relevant.length > 1 ? relevant.at(-1).frame + 1 : first + 6);
      activeInterval(spec,first,end);
    }
  }
}
activeInterval(charge,charge.moveStart,charge.moveEnd);
activeInterval(jet,frameOf(jet,'jet_start'),jet.moveEnd);
activeInterval(beam,beam.damageStart,beam.damageEnd);
const guard = HEROES.saitama.e, drunkStep = HEROES.cowboy.shift;
activeInterval(guard,frameOf(guard,'block_on'),frameOf(guard,'block_off'));
activeInterval(drunkStep,drunkStep.moveStart,drunkStep.moveEnd);
