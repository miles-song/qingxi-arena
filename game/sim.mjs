import {createWorld} from './world.mjs';
import {aimPoint, projectileEnds, projectileStep, skillClip, moveHeading, healTarget, pulseZones, plantPoint,
  gardenLineOfSight, gardenSupport} from './skill-targeting.mjs';
import {actorEntry, rangedEndpoint, releasePoint, targetCenter, tracePulse, pulseEnd} from './targeting.mjs';
import {FPS, SIMULATION_HZ, HEROES, RULES, clipTiming, woodDamageState} from './rules.mjs';
import {JUMP_FRAMES} from './jump-phase.mjs';
import {bodyTurnHistory,captureGaitStep,gaitStepFinished,gaitHistoryFor,rememberGaitTick,updateUpperTransition} from './gait-support.mjs';
import {moveUnits, separateUnits, unitSupportAt, sweepUnitVertical} from './unit-collision.mjs';

const keys = ['q', 'e', 'shift', 'primary'];
const dt = 1 / SIMULATION_HZ;
const bodyTurnPerTick = 6*Math.PI*dt; // 1080°/s, a half-turn in 1/6 second.
const framesPerTick = FPS / SIMULATION_HZ;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const cooldowns = () => ({primary: 0, shift: 0, e: 0, q: 0});
const xy = ([x, y, z]) => ({x, y, z});

export function createMatch({layout, players, seed = 1}) {
  const count = {north: 0, south: 0};
  const m = {
    layout, seed, frame: 0, time: 0, accumulator: 0, phase: 'playing', winner: null, overtime: false,
    world: createWorld(layout), nextId: 1, nextEvent: 1,
    players: [], zones: [], projectiles: [], events: [], eventAudience: new Map(),
    resources: layout.resources.map(r => ({
      id: r.id, kind: 'coin', ...xy(r.position), radius: r.interactionRadius, active: true, readyAt: 0, value: RULES.coinValue,
    })),
    bases: layout.objectives.map(o => ({
      kind: 'base', id: o.id, team: o.team, ...xy(o.position), hp: RULES.baseHp, maxHp: RULES.baseHp, height: o.height,
      radius: Math.min(...o.footprint) / 2, colliderId: o.id + 'Collision', state: 'intact',
    })),
    crates: layout.replaceables.filter(r => r.node.includes('PowerCrate')).map(r => ({
      kind: 'crate', id: r.node, ...xy(r.position), colliderId: r.colliderId, radius: RULES.crateRadius,
      hp: RULES.crateHp, maxHp: RULES.crateHp, state: 'intact',
    })),
    woodCover: layout.replaceables.filter(r => r.kind === 'wood-cover').map(r => ({
      kind: 'wood-cover', id: r.node, colliderIds: r.colliderIds ?? [r.colliderId],
      hp: RULES.woodCoverHp, maxHp: RULES.woodCoverHp, state: 'intact',
    })),
  };
  m.woodByCollider = new Map();
  for (const target of [...m.crates, ...m.woodCover]) {
    for (const id of target.colliderIds ?? [target.colliderId]) m.woodByCollider.set(id, target);
  }
  m.players = players.map(({id, name, hero, team, bot}) => {
    const slot = layout.spawns.filter(s => s.team === team)[count[team]++];
    const spawn = {...slot, yaw:slot.facingYaw * Math.PI / 180};
    const hp = HEROES[hero].hp;
    return {
      id, name, hero, team, bot: Boolean(bot), spawn, ...xy(spawn.position), yaw: spawn.yaw,
      hp, maxHp: hp, level: 1, coins: 0, kills: 0, deaths: 0, assists: 0, baseDamage: 0,
      alive: true, respawnIn: 0, protectionUntil: RULES.spawnProtection, revealUntil: 0,
      regenAtFrame: RULES.regenDelay * FPS,
      vx: 0, vz: 0,
      vy: 0, airborne: false, fall: false, jumpStart: null, airStart: null, jumpApexY: spawn.position[1],
      groundY: spawn.position[1],
      landStart: null, landUntil: 0, landImpactSpeed: 0, defeatedBy: null,
      slowUntil: 0, stunUntil: 0, guard: false, cooldowns: cooldowns(), ready: cooldowns(),
      clip: 'Idle', clipStart: 0, locomotion: 'Idle', locomotionStart: 0, locomotionDistance: 0, gaitStep:null,
      beam: null, action: null, damagedBy: new Map(), radius: RULES.radius,
    };
  });
  m.byId = new Map(m.players.map(p => [p.id, p]));
  separateUnits(m.world,m.players);
  return m;
}

function visible(m, team, target) {
  return target.team === team || m.players.some(p => p.team === team && p.alive &&
    m.world.visible(p, target, m.time));
}

function emit(m, kind, owner, pos, extra = {}) {
  const e = {id: m.nextEvent++, time: m.time, kind, source: owner?.id ?? null,
    x: pos.x, y: pos.y, z: pos.z, ...extra};
  const target = m.byId.get(e.target);
  const audience = ['north', 'south'].filter(team =>
    (kind === 'kill' && (owner?.team === team || target?.team === team)) ||
    ((!owner || visible(m, team, owner)) && (!target || visible(m, team, target))));
  m.eventAudience.set(e.id, audience);
  m.events.push(e);
}

function setClip(m, p, clip, restart = false) {
  if (p.clip !== clip || restart) {
    p.clip = clip;
    p.clipStart = m.time;
  }
}

function setLocomotion(m, p, clip) {
  if (p.locomotion !== clip) {
    p.locomotion = clip;
    p.locomotionStart = m.time;
    p.locomotionDistance = 0;
  }
}

function grant(p, coins) {
  p.coins += coins;
  const level = Math.min(RULES.maxLevel, 1 + Math.floor(p.coins / RULES.coinsPerLevel));
  if (level > p.level) {
    const nextHp = Math.round(HEROES[p.hero].hp * (1 + RULES.hpGrowth * (level - 1)));
    if (p.alive) p.hp += nextHp - p.maxHp;
    p.maxHp = nextHp;
    p.level = level;
  }
}

function finish(m, winner, reason) {
  m.phase = 'ended';
  m.winner = winner;
  m.reason = reason;
  emit(m, 'end', null, {x: 0, y: 0, z: 0}, {winner, reason});
}

function updateVaultState(m, base) {
  base.state = base.hp === 0 ? 'destroyed' : base.hp <= base.maxHp / 2 ? 'damaged' : 'intact';
  if (!base.hp) m.world.setColliderEnabled?.(base.colliderId, false);
}

function resolveVaults(m) {
  const overtimeFrame = m.frame - RULES.lifetime * FPS;
  if (m.overtime && overtimeFrame > 0 && overtimeFrame % FPS === 0) {
    for (const base of m.bases) {
      if (!base.hp) continue;
      const loss = Math.min(base.hp, RULES.overtimeVaultLossPerSecond);
      base.hp -= loss;
      updateVaultState(m, base);
      emit(m, 'vault_decay', null, base, {target: base.id, value: loss});
    }
  }
  // Resolve both vaults after all hits and the shared overtime pulse for this tick.
  const [a, b] = m.bases;
  if (!a.hp || !b.hp) {
    const winner = a.hp ? a.team : b.hp ? b.team : null;
    finish(m, winner, winner ? 'vault' : 'double_vault');
  } else if (!m.overtime && overtimeFrame === 0) {
    m.overtime = true;
    emit(m, 'overtime', null, {x: 0, y: 0, z: 0});
  }
}

function collapseWood(m, target) {
  const standing = m.players.filter(p => p.alive && !p.airborne &&
    Math.abs(p.y-m.world.supportAt(p.x,p.z,p.radius,p.y+.00001)) < .0001);
  for (const id of target.colliderIds ?? [target.colliderId]) m.world.setColliderEnabled(id, false);
  for (const p of standing) {
    p.groundY = Math.max(m.world.supportAt(p.x,p.z,p.radius,p.y+.00001), unitSupportAt(p,m.players,p.y+.00001));
    if (p.y-p.groundY > m.world.stepHeight) startAir(m,p);
    else if (p.groundY < p.y) p.y = p.groundY;
  }
}

function hurt(m, p, target, raw, origin = p, direct = true, regionHit = null, clip = p.action?.clip ?? null, impact = null) {
  if (m.phase !== 'playing' || target.hp <= 0 || target.team === p.team || raw <= 0) return;
  if (target.alive && target.protectionUntil > m.time) return;
  const precise = !target.kind && regionHit;
  let damage = raw * (1 + RULES.attackGrowth * (p.level - 1)) * (precise ? precise.multiplier : 1);
  if (target.guard) {
    const towardsAttack = Math.sin(target.yaw) * (origin.x - target.x) + Math.cos(target.yaw) * (origin.z - target.z);
    if (towardsAttack >= 0) damage *= HEROES.saitama.e.damageMultiplier;
  }
  damage = Math.min(target.hp, Math.max(1, Math.round(damage)));
  target.hp -= damage;
  p.regenAtFrame = m.frame + RULES.regenDelay * FPS;
  if (target.alive) target.regenAtFrame = p.regenAtFrame;
  if (target.kind === 'base') {
    p.baseDamage += damage;
    updateVaultState(m, target);
    emit(m, 'base_hit', p, target, {target: target.id, value: damage, ...(direct && {direct:true})});
  } else if (target.kind === 'crate' || target.kind === 'wood-cover') {
    const from = target.state, to = woodDamageState(target.hp, target.maxHp);
    if (to !== from) {
      target.state = to;
      emit(m, 'wood_state', p, impact, {target:target.id, from, to, clip,
        tick:Math.round(m.frame/framesPerTick), colliderId:impact.id,
        nx:impact.nx, ny:impact.ny, nz:impact.nz});
    }
    if (!target.hp) collapseWood(m, target);
    if (!target.hp && target.kind === 'crate') {
      m.resources.push({id: target.id + '-drop', kind: 'power-crystal', x: target.x, y: target.y + 0.29,
        z: target.z, radius: RULES.crystalPickupRadius, active: true, value: RULES.crystalValue});
      emit(m, 'crate_break', p, target, {target: target.id});
    }
  } else {
    target.damagedBy.set(p.id, m.time);
    target.revealUntil = Math.max(target.revealUntil, m.time + RULES.combatRevealSeconds);
    emit(m, 'hit', p, precise ?? target, {target: target.id, value: damage, ...(direct && {direct:true}),
      ...(precise && {region:precise.region,multiplier:precise.multiplier,headshot:precise.headshot,
        impactX:precise.x,impactY:precise.y,impactZ:precise.z})});
    if (target.hp) return;
    // Capture the audience while witnesses can still see the fallen fighter.
    target.defeatedBy = {id:p.id, name:p.name, hero:p.hero, team:p.team, clip, at:m.time};
    emit(m, 'kill', p, target, {target: target.id, sourceName:p.name, sourceHero:p.hero, sourceTeam:p.team,
      targetName:target.name, targetHero:target.hero, targetTeam:target.team, clip, value:damage,
      knockdown:true, direct, ...(precise && {region:precise.region,headshot:precise.headshot})});
    target.alive = false;
    target.gaitStep = null;
    target.action = null;
    target.beam = null;
    target.vx = target.vz = 0;
    target.guard = false;
    target.deaths++;
    target.respawnAt = m.frame + RULES.respawn * FPS;
    target.respawnIn = RULES.respawn;
    setClip(m, target, 'Down', true);
    p.kills++;
    grant(p, RULES.killCoins);
    for (const [id, time] of target.damagedBy) {
      if (id === p.id || m.time - time > RULES.assistWindow) continue;
      const ally = m.byId.get(id);
      ally.assists++;
      grant(ally, RULES.assistCoins);
    }
    target.damagedBy.clear();
  }
}

function heal(m, p, target, amount, direct = false) {
  if (!target?.alive || target.team !== p.team || target.hp >= target.maxHp || amount <= 0) return;
  const value = Math.min(target.maxHp - target.hp, Math.round(amount * (1 + RULES.attackGrowth * (p.level - 1))));
  if (value <= 0) return;
  target.hp += value;
  emit(m, 'heal', p, target, {target: target.id, value, ...(direct && {direct:true})});
}

function enemies(m, p) {
  return [...m.players.filter(t => t.alive && t.team !== p.team),
    ...m.bases.filter(t => t.hp && t.team !== p.team)];
}

function clearLine(m, from, target) {
  if (from.kind === 'garden') return gardenLineOfSight(m.world, from, target);
  return m.world.lineOfSight(from.x, from.z, target.x, target.z, target.colliderId);
}

function woodAreaImpact(m, target, center, radius, facing) {
  let nearest = null;
  for (const id of target.colliderIds ?? [target.colliderId]) {
    const face = m.world.closestSolidPoint(id, center);
    if (!face || face.distance > radius || (nearest && face.distance >= nearest.distance)) continue;
    if (facing !== undefined && (face.x-center.x)*Math.sin(facing)+(face.z-center.z)*Math.cos(facing) < -.1) continue;
    const first = m.world.traceSolid(center, face);
    if (first && m.woodByCollider.get(first.id) !== target) continue;
    nearest = face;
  }
  return nearest;
}

function area(m, p, pos, radius, damage, {facing, slow = 0, once, stun = 0, direct = false, clip = p.action?.clip ?? null} = {}) {
  // Resolve all wooden volumes against the same collision state for this one strike.
  const woodHits = [];
  if (damage) {
    const center = {x:pos.x, y:pos.y + (pos === p ? HEROES[p.hero].height*.5 : .015), z:pos.z};
    for (const target of [...m.crates, ...m.woodCover]) {
      if (!target.hp || once?.has(target.id)) continue;
      const impact = woodAreaImpact(m, target, center, radius, facing);
      if (impact) woodHits.push({target,impact});
    }
  }
  for (const t of enemies(m, p)) {
    if (distance(t, pos) > radius + t.radius || once?.has(t.id) || !clearLine(m, pos, t)) continue;
    if (facing !== undefined && (t.x - pos.x) * Math.sin(facing) + (t.z - pos.z) * Math.cos(facing) < -0.1) continue;
    if (t.alive && t.protectionUntil > m.time) continue;
    if (damage) hurt(m, p, t, damage, pos, direct, null, clip);
    once?.add(t.id);
    if (t.alive) {
      if (slow) t.slowUntil = Math.max(t.slowUntil, m.time + slow);
      if (stun) {
        t.stunUntil = Math.max(t.stunUntil, m.time + stun);
        t.guard = false;
        t.action = null;
        t.beam = null;
        t.vx = t.vz = 0;
        setClip(m, t, 'Hit', true);
      }
    }
  }
  for (const {target,impact} of woodHits) {
    hurt(m,p,target,damage,pos,direct,null,clip,impact);
    once?.add(target.id);
  }
}

function zone(m, p, kind, pos, spec, radius = spec.radius) {
  const {lifeFrames: life, periodFrames: period = 0, damage = 0, healing = 0, slowSeconds} = spec;
  const z = {id: 'z' + m.nextId++, source: p.id, team: p.team, kind, x: pos.x, z: pos.z,
    y: kind === 'garden' ? gardenSupport(m.world,pos).y : m.world.heightAt(pos.x, pos.z),
    radius, born: m.frame, expiresAt: (m.frame + life) / FPS, life, period, damage, healing, slowSeconds};
  m.zones.push(z);
  emit(m, 'zone', p, z, {zoneId: z.id, zoneKind: kind});
  return z;
}

function updateZones(m) {
  for (const z of m.zones) {
    const age = m.frame - z.born;
    if (age > z.life) continue;
    const p = m.byId.get(z.source);
    if (z.kind === 'slow' || z.kind === 'trail') area(m, p, z, z.radius, 0, {slow: z.slowSeconds});
    if (z.kind === 'garden' && age % z.period === 0 && age < z.life) {
      z.y = gardenSupport(m.world,z).y;
      for (const t of m.players) if (distance(t, z) <= z.radius && clearLine(m, z, t)) heal(m, p, t, z.healing);
      area(m, p, z, z.radius, z.damage, {slow: z.slowSeconds, clip:'VineGarden'});
    }
    if (z.kind === 'pool' && age > 0 && age % z.period === 0) {
      area(m, p, z, z.radius, z.damage, {slow: z.slowSeconds, clip:'BottleLob'});
      emit(m, 'pool_tick', p, z, {value: age / z.period, zoneId: z.id, radius:z.radius});
    }
  }
  m.zones = m.zones.filter(z => m.frame - z.born < z.life);
  // A zone pulse can break its own support after resolving its area.
  for (const z of m.zones) if (z.kind === 'garden') z.y = gardenSupport(m.world,z).y;
}

function move(m, p, dx, dz) {
  const motion = m.unitMoves.get(p.id);
  motion.dx += dx;
  motion.dz += dz;
}

function startAir(m, p, jumping = false) {
  p.airborne = true;
  p.fall = !jumping;
  p.airStart = m.time;
  p.jumpApexY = p.y;
  p.vy = jumping ? RULES.jumpVelocity : 0;
  p.landStart = null;
  p.landUntil = 0;
  if (!jumping && p.action?.key !== 'jump') p.jumpStart = null;
  if (p.alive && (!p.action || p.action.key === 'jump')) setClip(m, p, 'Jump', !jumping);
  emit(m, jumping ? 'takeoff' : 'fall', p, p, {clip:'Jump', vy:p.vy});
}

function updateVertical(m, p) {
  const maxY = p.y + (p.airborne ? 0 : m.world.stepHeight);
  p.groundY = Math.max(m.world.supportAt(p.x,p.z,p.radius,maxY),unitSupportAt(p,m.players,maxY));
  if (!p.airborne) {
    const support = p.groundY;
    if (p.y - support > m.world.stepHeight) startAir(m, p);
    else if (support > p.y) p.y = support;
  }
  if (!p.airborne || p.airStart === m.time) return;
  const dy = p.vy * dt - RULES.gravity * dt * dt / 2;
  const next = sweepUnitVertical(p,m.players,dy,
    m.world.sweepVertical(p.x,p.y,p.z,dy,p.radius,HEROES[p.hero].height));
  const impactSpeed = Math.sqrt(Math.max(0, p.vy * p.vy + 2 * RULES.gravity * (p.y - next.y)));
  p.vy -= RULES.gravity * dt;
  p.y = next.y;
  p.jumpApexY = Math.max(p.jumpApexY, p.y);
  if (next.ceiling) p.vy = 0;
  if (!p.fall && p.vy <= 0) {
    p.fall = true;
    emit(m, 'fall', p, p, {clip:'Jump', vy:p.vy});
    emit(m, 'marker', p, p, {name:'apex', frame:JUMP_FRAMES.apex, clip:'Jump'});
  }
  if (!next.grounded) {
    if (p.alive && !p.action && p.stunUntil <= m.time) setClip(m, p, 'Jump');
    return;
  }
  p.airborne = p.fall = false;
  p.vy = 0;
  p.landStart = m.time;
  p.landImpactSpeed = impactSpeed;
  const recovery = Math.min(RULES.landingRecoveryMax,
    RULES.landingRecovery + Math.max(0, impactSpeed - RULES.jumpVelocity) * 0.012);
  const recoveryTicks = Math.min(Math.floor(RULES.landingRecoveryMax * SIMULATION_HZ),
    Math.ceil(recovery * SIMULATION_HZ - 1e-9));
  p.landUntil = (m.frame + recoveryTicks * framesPerTick) / FPS;
  if (p.action?.key === 'jump') p.action = null;
  if (p.alive && !p.action && p.stunUntil <= m.time) setClip(m, p, 'Jump');
  emit(m, 'land', p, p, {clip:'Jump', impactSpeed, recovery:p.landUntil-p.landStart, landUntil:p.landUntil});
  emit(m, 'marker', p, p, {name:'land', frame:JUMP_FRAMES.land, clip:'Jump'});
}

function projectile(m, p, a, spec, target) {
  const {projectile: kind, flightFrames: frames} = spec;
  const {start,endpoint} = projectileEnds(m.world,p,a,spec,target,m.time);
  const dx=endpoint.x-p.x, dz=endpoint.z-p.z;
  const yaw=kind==='bottle' && Math.hypot(dx,dz)>1e-8 ? Math.atan2(dx,dz) : a.yaw;
  const shot = {id: 'p' + m.nextId++, kind, source: p.id, team: p.team, ...start,
    startX: start.x, startZ: start.z, startY: start.y, aimX: endpoint.x, aimY: endpoint.y, aimZ: endpoint.z,
    yaw, born: m.frame, slot: a.key, frames, damage: spec.damage ?? spec.healing, target: target?.id, clip: a.clip};
  m.projectiles.push(shot);
  emit(m, 'launch', p, shot, {projectileId: shot.id, projectileKind: kind, clip: a.clip,
    yaw, aimX: shot.aimX, aimY: shot.aimY, aimZ: shot.aimZ, ...(target && {target: target.id})});
}

function struckStructure(m, p, id) {
  return m.bases.find(t => t.colliderId === id && t.team !== p.team && t.hp) ??
    m.woodByCollider.get(id);
}

function updateProjectile(m, s) {
  const age = m.frame - s.born;
  if (!age) return true;
  const p = m.byId.get(s.source), spec = HEROES[p.hero][s.slot];
  const f = Math.min(1, age / s.frames);
  const start = {x:s.startX,y:s.startY,z:s.startZ}, endpoint = {x:s.aimX,y:s.aimY,z:s.aimZ};
  const {position,hit,actor,colliderId,regionHit} = projectileStep({world:m.world, players:m.players, team:p.team,
    spec,start,endpoint,from:s,f,time:m.time,motionSeconds:dt});
  const struck = actor ?? (colliderId && struckStructure(m,p,colliderId));
  const bottle = s.kind==='bottle', cask = s.kind==='cask', remedy = s.kind==='remedy';
  Object.assign(s, position);
  if (cask && (age - 1) % spec.trailPeriodFrames === 0) zone(m, p, 'trail', s, spec.trail);
  if (!hit && f < 1) return true;
  if (bottle || cask) {
    area(m, p, s, spec.radius, s.damage, {stun: spec.stunSeconds, direct:true, clip:s.clip});
    if (bottle) zone(m, p, 'pool', s, spec.pool);
    else zone(m, p, 'slow', s, spec.spill);
  } else if (remedy && !hit) {
    const ally = m.byId.get(s.target);
    if (ally?.alive) {
      const center = targetCenter(ally);
      if (Math.hypot(center.x-s.x,center.y-s.y,center.z-s.z) < spec.radius && !m.world.traceSolid(s, center)) heal(m,p,ally,s.damage,true);
    }
  } else if (struck && !remedy) hurt(m, p, struck, s.damage, {x:s.startX,z:s.startZ},true,regionHit,s.clip,
    colliderId && m.world.closestSolidPoint(colliderId,s));
  emit(m, 'impact', p, s, {projectileId: s.id, projectileKind: s.kind, clip: s.clip,
    ...(s.target && {target: s.target})});
  return false;
}

function cast(m, p, input, key) {
  const kit = HEROES[p.hero], spec = key === 'jump' ? {clip: 'Jump', range: 0} : kit[key];
  const heading = input.castYaw ?? p.yaw;
  const clip = skillClip(spec,heading,input);
  const aim = aimPoint(p, spec.range, input);
  const a = {clip, key, issued: m.frame, frame: m.frame + (spec.anticipationFrames ?? 0), yaw: heading, aim, hits: new Set()};
  if (!spec.mobile) setLocomotion(m,p,'Idle');
  if (!spec.mobile && key !== 'jump') p.vx = p.vz = 0;
  if (spec.mobile && spec.projectile !== 'bottle' && Number.isFinite(input.aimX) && Number.isFinite(input.aimZ)) {
    a.focus = {x:input.aimX,y:input.aimY,z:input.aimZ};
  }
  if (key !== 'jump') {
    p.ready[key] = m.frame + Math.round(spec.cooldown * FPS);
    p.cooldowns[key] = spec.cooldown;
    p.protectionUntil = 0;
    p.revealUntil = Math.max(p.revealUntil, m.time + RULES.combatRevealSeconds);
  }
  p.action = a;
  if (key === 'jump') {
    p.jumpStart = m.time;
    p.airStart = p.landStart = null;
    p.landUntil = 0;
  }
  if (a.frame === m.frame) beginClip(m,p,a);
  else setClip(m,p,'Idle');
}

function beginClip(m,p,a) {
  const {clip,aim} = a;
  setClip(m, p, clip, true);
  emit(m, 'cast', p, p, {clip, yaw: a.yaw, aimX: aim.x, aimY: aim.y, aimZ: aim.z});
  markers(m, p, a, 0);
}

function markers(m, p, a, frame) {
  const meta = clipTiming(p.hero, a.clip), spec = HEROES[p.hero][a.key];
  for (const marker of meta.markers) {
    if (marker.frame !== frame) continue;
    const name = marker.name;
    if (name === 'plant') a.plant = plantPoint(p,a.yaw,spec,m.world);
    emit(m, 'marker', p, p, {name, frame, clip: a.clip, yaw: a.yaw, aimX: a.aim.x, aimY: a.aim.y, aimZ: a.aim.z,
      ...(name === 'plant' && {plant:a.plant})});
    switch (name) {
      case 'hit': area(m, p, p, spec.range, spec.damage, {facing: a.yaw, direct:true}); break;
      case 'heavy_hit': area(m, p, p, spec.range, spec.damage, {facing: a.yaw, stun: spec.stunSeconds, direct:true}); break;
      case 'block_on': p.guard = true; break;
      case 'block_off': p.guard = false; break;
      case 'fire': {
        const {start,end,contact,actor,colliderId,regionHit} =
          tracePulse(m.world,m.players,p,spec,a.aim,marker.socket,m.time,marker.origin,marker.frame);
        const struck = actor ?? (colliderId && struckStructure(m,p,colliderId));
        emit(m,'pulse_laser',p,start,{clip:a.clip,frame,socket:marker.socket,yaw:a.yaw,
          heading:Math.atan2(end.x-start.x,end.z-start.z),
          startX:start.x,startY:start.y,startZ:start.z,endX:end.x,endY:end.y,endZ:end.z,
          contact,radius:spec.pulseRadius,range:spec.range,...(struck&&{target:struck.id})});
        if (struck) hurt(m,p,struck,spec.damage,start,true,regionHit,a.clip,
          colliderId && m.world.closestSolidPoint(colliderId,end));
        break;
      }
      case 'heat_shot':
      case 'release_bottle':
      case 'kick_cask':
      case 'seed_fire': projectile(m, p, a, spec); break;
      case 'slow_spill': zone(m, p, 'slow', p, spec.spill); break;
      case 'pool_pulse': {
        for (const z of pulseZones(p,spec,m.zones)) {
          area(m, p, z, z.radius + spec.bonusRadius, spec.damage, {slow: spec.slowSeconds, once: a.hits});
          emit(m, 'pulse', p, z, {zoneId: z.id, radius:z.radius+spec.bonusRadius});
        }
        break;
      }
      case 'reveal_ping': {
        for (const t of m.players) if (t.team !== p.team && t.alive && distance(p, t) <= spec.range) {
          t.revealUntil = Math.max(t.revealUntil, m.time + spec.revealSeconds);
        }
        break;
      }
      case 'heal_seed': {
        projectile(m,p,a,spec,healTarget(p,a.aim,spec,m.world,m.players) ?? p);
        break;
      }
      case 'garden_on': zone(m, p, 'garden', a.plant, spec, spec.range); break;
    }
  }
}

function updateAction(m, p, input) {
  const a = p.action, f = m.frame - a.frame, spec = HEROES[p.hero][a.key];
  if (f < 0) return;
  if (f === 0) { beginClip(m,p,a); return; }
  if (a.key === 'jump') {
    if (Number.isFinite(input.yaw)) p.yaw = input.yaw;
    walk(m, p, input, true);
    if (!p.airborne && p.airStart === null && f >= RULES.jumpTakeoffFrame) {
      startAir(m, p, true);
      emit(m, 'marker', p, p, {name:'takeoff', frame:RULES.jumpTakeoffFrame, clip:'Jump'});
    }
    return;
  }
  if (spec?.mobile) {
    // The ground point selected on release governs BottleLob until the bottle leaves the hand.
    if (spec.projectile === 'bottle') {
      if (f > spec.activeFrame && Number.isFinite(input.yaw)) p.yaw = input.yaw;
    } else {
      if (Number.isFinite(input.yaw)) {
        p.yaw = input.yaw;
        a.yaw = input.castYaw ?? input.yaw;
      }
      if (Number.isFinite(input.aimX) && Number.isFinite(input.aimZ)) a.focus = {x:input.aimX,y:input.aimY,z:input.aimZ};
    }
    walk(m,p,input,true);
  }
  if (a.clip === 'Charge' && f <= spec.moveStart && Number.isFinite(input.yaw)) a.yaw = p.yaw = input.yaw;
  const heading = moveHeading(a.clip,a.yaw);
  const speed = spec?.moveStart !== undefined && f >= spec.moveStart && f < spec.moveEnd ? spec.range * FPS / (spec.moveEnd - spec.moveStart) : 0;
  if (speed) {
    move(m, p, Math.sin(heading) * speed * dt, Math.cos(heading) * speed * dt);
  } else if (!spec?.mobile && a.clip!=='Jump') p.vx=p.vz=0;
}

function finishAction(m,p,input) {
  const a = p.action;
  if (!a || a.key === 'jump') return;
  const f = m.frame-a.frame, spec = HEROES[p.hero][a.key];
  if (f <= 0) return;
  if (spec?.mobile && spec.projectile !== 'bottle') {
    // BottleLob already captured its throw heading and ground point on release.
    a.aim = a.focus ?? aimPoint(p,spec.range,input);
  }
  markers(m,p,a,f);
  if (a.clip === 'Charge' && f >= spec.moveStart && f < spec.moveEnd) {
    area(m,p,p,spec.radius,spec.damage,{once:a.hits,direct:true});
  }
  if (a.clip === 'Incinerate' && f >= spec.damageStart && f < spec.damageEnd) {
    const pulse = pulseEnd(m.world,p,spec,a.aim,spec.socket);
    const {start,end,contact,colliderId}=pulse;
    const speed = 60;
    const length = Math.hypot(end.x-start.x,end.y-start.y,end.z-start.z);
    const reach = Math.min(length,(f-spec.damageStart)*speed/FPS);
    const fraction = length > 0 ? reach/length : 0;
    const front = {x:start.x+(end.x-start.x)*fraction,y:start.y+(end.y-start.y)*fraction,
      z:start.z+(end.z-start.z)*fraction};
    p.beam = {startX:start.x,startY:start.y,startZ:start.z,endX:end.x,endY:end.y,endZ:end.z,
      socket:pulse.socket,sockets:pulse.sockets,radius:pulse.radius,contact,speed,reach,
      startedAt:(a.frame+spec.damageStart)/FPS};
    a.beamHits ??= new Map();
    if (reach > 0) {
      for (const actor of m.players) {
        if (actor.team === p.team || !actor.alive || (a.beamHits.get(actor.id) ?? -1) > f) continue;
        if (actorEntry(start,front,actor,spec.radius) <= 1) {
          hurt(m,p,actor,spec.damage,start);
          a.beamHits.set(actor.id,f+spec.periodFrames);
        }
      }
    }
    // A point-blank obstruction has no column, but still receives the impact.
    const structure = colliderId && struckStructure(m,p,colliderId);
    if (structure && reach >= length && (a.beamHits.get(structure.id) ?? -1) <= f) {
      hurt(m,p,structure,spec.damage,start,true,null,a.clip,m.world.closestSolidPoint(colliderId,end));
      a.beamHits.set(structure.id,f+spec.periodFrames);
    }
  }
  if (f >= clipTiming(p.hero, a.clip).authoredEnd) {
    p.action = null;
    setClip(m, p, p.airborne || p.landUntil > m.time ? 'Jump' : spec?.mobile ? p.locomotion : 'Idle');
  }
}

function walk(m, p, input, preserveClip = false) {
  let mx = Number.isFinite(input.mx) ? clamp(input.mx, -1, 1) : 0;
  let mz = Number.isFinite(input.mz) ? clamp(input.mz, -1, 1) : 0;
  const len = Math.hypot(mx, mz);
  if (len > 1) { mx /= len; mz /= len; }
  const speed = HEROES[p.hero].speed * (p.slowUntil > m.time ? RULES.slowedSpeedMultiplier : 1) *
    (p.landUntil > m.time ? RULES.landingSpeedMultiplier : 1) *
    Math.min(1,len);
  const currentSpeed = Math.hypot(p.vx,p.vz);
  const targetX = len > 0.01 ? mx * speed : 0;
  const targetZ = len > 0.01 ? mz * speed : 0;
  const deltaX = targetX-p.vx, deltaZ = targetZ-p.vz;
  const delta = Math.hypot(deltaX,deltaZ);
  const targetSpeed = Math.hypot(targetX,targetZ);
  const limit = (targetSpeed < currentSpeed ? RULES.movementBraking : RULES.movementAcceleration) *
    (p.airborne ? RULES.airControl : 1) * dt;
  const scale = delta > limit ? limit/delta : 1;
  p.vx += deltaX*scale;
  p.vz += deltaZ*scale;
  if (Math.hypot(p.vx,p.vz) > 1e-5) {
    move(m, p, p.vx * dt, p.vz * dt);
  } else p.vx = p.vz = 0;
  m.unitMoves.get(p.id).walk = {len,preserveClip};
}

function finishWalk(m,p,start,{len,preserveClip}) {
  const {x,z} = start;
  const dx = p.x-x, dz = p.z-z, moved = Math.hypot(dx,dz);
  const forward = dx * Math.sin(p.bodyYaw) + dz * Math.cos(p.bodyYaw);
  const side = dx * Math.cos(p.bodyYaw) - dz * Math.sin(p.bodyYaw);
  let clip = 'Idle';
  if (moved > 1e-5) {
    clip = forward < -0.45 * moved ? 'Backpedal' : Math.abs(side) > 0.80 * moved ?
      (side > 0 ? 'StrafeR' : 'StrafeL') :
      len > 0.01 && len < 0.5 ? 'Walk' : len > 0.01 ? 'Run' : p.locomotion;
  }
  setLocomotion(m,p,clip);
  p.locomotionDistance += moved;
  if (!preserveClip && !p.airborne && p.landUntil <= m.time) setClip(m, p, clip);
}

function respawn(m, p) {
  p.respawnIn = 0;
  p.alive = true;
  p.gaitStep = null;
  p.hp = p.maxHp;
  p.regenAtFrame = m.frame + RULES.regenDelay * FPS;
  p.protectionUntil = m.time + RULES.spawnProtection;
  p.slowUntil = p.stunUntil = p.revealUntil = 0;
  p.vx = p.vz = 0;
  p.vy = 0;
  p.airborne = p.fall = false;
  p.jumpStart = p.airStart = p.landStart = null;
  p.landUntil = p.landImpactSpeed = 0;
  p.defeatedBy = null;
  p.yaw = p.spawn.yaw;
  p.bodyYaw = p.yaw;
  Object.assign(p, xy(p.spawn.position));
  p.groundY = p.jumpApexY = p.y;
  setLocomotion(m,p,'Idle');
  setClip(m, p, 'Idle');
  emit(m, 'respawn', p, p);
}

function updateResources(m) {
  for (const r of m.resources) {
    if (!r.active && r.readyAt && m.time >= r.readyAt) r.active = true;
    if (!r.active) continue;
    const p = m.players.find(p => p.alive && distance(p, r) <= r.radius && clearLine(m, p, r));
    if (!p) continue;
    grant(p, r.value);
    r.active = false;
    r.readyAt = r.kind === 'coin' ? m.time + RULES.coinRespawn : 0;
    emit(m, 'pickup', p, r, {target: r.id, value: r.value});
  }
}

function skillAvailable(m,p,key) {
  return m.phase === 'playing' && p.alive && !p.action && !p.airborne && p.landUntil <= m.time &&
    p.stunUntil <= m.time && p.level >= HEROES[p.hero][key].unlockLevel && m.frame >= p.ready[key];
}

function tick(m, inputs) {
  const previousGaits=new Map();
  for (const p of m.players) {
    p.bodyYaw ??= p.yaw;
    previousGaits.set(p.id,rememberGaitTick(p,m.time,visible(m,p.team==='north'?'south':'north',p)));
    if (!p.alive || p.action || p.stunUntil > m.time) continue;
    const input = inputs[p.id] ?? {};
    if (Number.isFinite(input.yaw)) p.yaw = input.yaw;
    if (p.airborne || p.landUntil > m.time) continue;
    const key = keys.find(k => input[k] && skillAvailable(m,p,k));
    if (key || input.jump) cast(m, p, input, key ?? 'jump');
  }
  // Authored animation frames remain at FPS while movement and collision substep.
  m.frame += framesPerTick;
  m.time = m.frame / FPS;
  m.unitMoves = new Map(m.players.map(p => [p.id,{dx:0,dz:0,walk:null}]));
  for (const p of m.players) {
    p.beam = null;
    for (const k of keys) p.cooldowns[k] = Math.max(0, (p.ready[k] - m.frame) / FPS);
    if (!p.alive) {
      updateVertical(m, p);
      p.respawnIn = Math.max(0, (p.respawnAt - m.frame) / FPS);
      if (p.respawnIn <= 0) respawn(m, p);
      continue;
    }
    const input = inputs[p.id] ?? {};
    if (p.action) {
      if (HEROES[p.hero][p.action.key]?.damage) p.regenAtFrame = m.frame + RULES.regenDelay * FPS;
      updateAction(m, p, input);
    }
    else if (p.stunUntil <= m.time) walk(m, p, input, p.airborne || p.landUntil > m.time);
    else p.vx = p.vz = 0;
  }
  const starts = moveUnits(m.world,m.players,m.unitMoves);
  const verticalOrder = m.players.slice().sort((a,b) => a.y-b.y ||
    (String(a.id)<String(b.id) ? -1 : String(a.id)>String(b.id) ? 1 : 0));
  for (const p of verticalOrder) {
    if (!p.alive) continue;
    const motion = m.unitMoves.get(p.id), start = starts.get(p.id);
    p.vx = (p.x-start.x)/dt;
    p.vz = (p.z-start.z)/dt;
    const remaining=Math.atan2(Math.sin(p.yaw-p.bodyYaw),Math.cos(p.yaw-p.bodyYaw));
    p.bodyYaw=Math.abs(remaining)<=bodyTurnPerTick ? p.yaw : p.bodyYaw+Math.sign(remaining)*bodyTurnPerTick;
    if (motion.walk) finishWalk(m,p,start,motion.walk);
    updateVertical(m,p);
    const previous=previousGaits.get(p.id);
    updateUpperTransition(previous,p,m.time);
    if (previous.locomotion!==p.locomotion || (p.gaitStep && p.locomotion==='Idle' && previous.clip!==p.clip)) {
      p.gaitStep=captureGaitStep(previous,p,m.time);
    } else if (gaitStepFinished(p,m.time)) p.gaitStep=null;
  }
  // Apply defensive transitions for both teams before any same-tick impacts.
  for (const p of m.players) {
    if (!p.alive) continue;
    if (p.action?.clip === 'Guard') finishAction(m,p,inputs[p.id] ?? {});
    if (p.protectionUntil > m.time) {
      const z = m.layout.spawnZones.find(z => z.team === p.team);
      if (Math.abs(p.x - z.center[0]) > z.size[0] / 2 || Math.abs(p.z - z.center[2]) > z.size[1] / 2) p.protectionUntil = 0;
    }
  }
  for (const p of m.players) {
    const clipBeforeRecovery=p.clip;
    if (p.alive && p.action?.clip !== 'Guard') finishAction(m,p,inputs[p.id] ?? {});
    const previous=previousGaits.get(p.id);
    if(p.clip!==previous.clip)updateUpperTransition(previous,p,m.time);
    // A mobile attack can finish after movement was resolved. A stationary
    // fighter's legs then switch from the cast pose to the idle pose too.
    if (p.clip!==clipBeforeRecovery && p.gaitStep && p.locomotion==='Idle')
      p.gaitStep=captureGaitStep(previous,p,m.time);
  }
  delete m.unitMoves;
  m.projectiles = m.projectiles.filter(s => updateProjectile(m, s));
  updateZones(m);
  // Resolve hits before regeneration so a poison tick or bullet on the boundary interrupts it.
  for (const player of m.players) {
    if (!player.alive || player.hp >= player.maxHp || m.frame < player.regenAtFrame) continue;
    player.hp = Math.min(player.maxHp, player.hp + Math.max(1,Math.round(player.maxHp * RULES.regenFraction)));
    player.regenAtFrame = m.frame + RULES.regenPeriod * FPS;
  }
  updateResources(m);
  resolveVaults(m);
  while (m.events.length && m.events[0].time < m.time - 5) m.eventAudience.delete(m.events.shift().id);
}

export function stepMatch(m, inputs = {}, seconds = dt) {
  if (!Number.isFinite(seconds) || seconds <= 0 || m.phase === 'ended') return;
  m.accumulator += seconds;
  while (m.accumulator >= dt - 1e-10 && m.phase === 'playing') {
    m.accumulator -= dt;
    tick(m, inputs);
  }
}

function publicPlayer(m,p,viewerTeam) {
  const {spawn, ready, action, damagedBy, radius, respawnAt, regenAtFrame, ...fields} = p;
  const spec = action && HEROES[p.hero][action.key];
  const castState = {phase:'ready',slot:null,clip:null,issuedAt:null,clipStart:null,activeAt:null,recoveryAt:null,readyAt:null};
  if (spec) {
    const f=m.frame-action.frame;
    Object.assign(castState,{phase:f<spec.activeFrame?'windup':f<spec.recoveryFrame?'active':'recovery',slot:action.key,clip:action.clip,
      issuedAt:action.issued/FPS,clipStart:action.frame/FPS,activeAt:(action.frame+spec.activeFrame)/FPS,
      recoveryAt:(action.frame+spec.recoveryFrame)/FPS,readyAt:(action.frame+spec.endFrame)/FPS});
    if (spec.projectile === 'bottle') Object.assign(castState,{aimX:action.aim.x,aimY:action.aim.y,aimZ:action.aim.z});
  }
  const enemyView=viewerTeam && viewerTeam!==p.team;
  const gaitTrail=gaitHistoryFor(p,m.time,enemyView);
  const bodyTurnTrail=bodyTurnHistory(p,m.time,enemyView,gaitTrail);
  return {...fields, ...(gaitTrail && {gaitTrail}), ...(bodyTurnTrail && {bodyTurnTrail}), cooldowns: {...p.cooldowns}, castState,
    availableSkills:Object.fromEntries(keys.map(key=>[key,skillAvailable(m,p,key)]))};
}

export function snapshotFor(m, viewerId) {
  const team = m.byId.get(viewerId)?.team;
  const observer = viewerId == null || m.phase === 'ended';
  const players = m.players.filter(p => observer || (team && visible(m, team, p)));
  const ids = new Set(players.map(p => p.id));
  const known = o => observer || ids.has(o.source);
  return {
    time: m.time, timeRemaining: Math.max(0, RULES.lifetime - m.time),
    phase: m.phase, winner: m.winner, reason: m.reason ?? null, overtime: m.overtime,
    players: players.map(p=>publicPlayer(m,p,observer?null:team)), bases: m.bases.map(b => ({...b})),
    zones: m.zones.filter(known).map(z => ({...z})),
    projectiles: m.projectiles.filter(s => known(s) && (observer || !s.target || ids.has(s.target))).map(s => ({...s})),
    events: m.events.filter(e => observer || (m.eventAudience.get(e.id)?.includes(team) &&
      (e.kind === 'kill' || (e.kind === 'hit' && (e.source === viewerId || e.target === viewerId)) ||
        ((!e.source || ids.has(e.source)) &&
        (!m.byId.has(e.target) || ids.has(e.target)))))).map(e => ({...e})),
    resources: m.resources.map(r => ({...r})),
    crates: m.crates.map(({id,state})=>({id,state})), woodCover: m.woodCover.map(({id,state})=>({id,state})),
  };
}
