import layout from '../arena/dist/layout.json' with {type:'json'};
import {createBotController} from './bots.mjs';
import {createMatch, snapshotFor, stepMatch} from './sim.mjs';
import {HEROES, SIMULATION_HZ, inputHeading} from './rules.mjs';

export const LOCAL_PLAYER_ID = 'local-player';
export const LOCAL_SNAPSHOT_HZ = 60;
export const LOCAL_TICK_SECONDS = 1 / SIMULATION_HZ;
const actions = ['shift', 'e', 'q', 'jump'];

export function createLocalRoster(hero, name) {
  if (!Object.hasOwn(HEROES, hero)) throw new Error('请选择已有英雄');
  const roster = [];
  for (const team of ['south', 'north']) {
    const seats = team === 'south' ? [{
      id:LOCAL_PLAYER_ID, name:String(name || '').trim().slice(0,18) || '茶客',
      hero, team, bot:false,
    }] : [];
    const used = new Set(seats.map(player => player.hero));
    const preference = team === 'south'
      ? ['saitama','sijidou','genos','cowboy'] : ['cowboy','genos','saitama','sijidou'];
    while (seats.length < 3) {
      const hero = preference.find(choice => !used.has(choice));
      const index = seats.length;
      seats.push({id:`bot-${team}-${index}`,
        name:(team === 'south' ? ['春山','青芽','渡舟'] : ['秋水','松风','白露'])[index],
        hero, team, bot:true});
      used.add(hero);
    }
    roster.push(...seats);
  }
  return roster;
}

// The timer and transport live in local-worker. This core also runs under Node QA.
export function createLocalMatch({hero = 'saitama', name, seed = 1} = {}) {
  const match = createMatch({layout, players:createLocalRoster(hero,name), seed});
  const bots = createBotController(layout,seed);
  let held = {}, taps = {}, sequence = -1, inputAt = -Infinity;
  let inputPackets = 0, rejectedInputs = 0, consumedTaps = 0;

  function clearInput() {
    held = {};
    taps = {};
    inputAt = -Infinity;
  }
  function input(packet) {
    if (packet == null || packet.clear === true) {
      clearInput();
      return true;
    }
    if (match.phase !== 'playing' || typeof packet !== 'object' || Array.isArray(packet)) return false;
    if (Number.isSafeInteger(packet.seq) && packet.seq <= sequence) {
      rejectedInputs++;
      return false;
    }
    if (Number.isSafeInteger(packet.seq)) sequence = packet.seq;
    const number = (value,fallback) => Number.isFinite(value)
      ? Math.max(-1000,Math.min(1000,value)) : fallback;
    const yaw = inputHeading(packet.yaw);
    const aim = {castYaw:inputHeading(packet.castYaw,yaw), aimX:number(packet.aimX,0),
      aimY:number(packet.aimY,undefined), aimZ:number(packet.aimZ,0)};
    held = {mx:number(packet.mx,0), mz:number(packet.mz,0), yaw,...aim, primary:packet.primary === true};
    for (const key of actions) if (packet[key] === true) taps[key] = true;
    if (packet.primary === true) taps.primary = true;
    if (packet.primary === true || actions.some(key => packet[key] === true)) Object.assign(taps,aim);
    inputAt = match.time;
    inputPackets++;
    return true;
  }
  function step() {
    if (match.phase !== 'playing') return false;
    const commands = bots(match);
    const fresh = match.time - inputAt < 0.7;
    commands[LOCAL_PLAYER_ID] = fresh ? {...held,...taps} : {};
    consumedTaps += [...actions,'primary'].filter(key => taps[key]).length;
    taps = {};
    stepMatch(match,commands,LOCAL_TICK_SECONDS);
    return true;
  }
  function state() {
    const players = match.players.map(({id,name,hero,team,bot}) => ({id,name,hero,team,bot}));
    return {room:{code:'LOCAL', host:LOCAL_PLAYER_ID, mode:'local', phase:match.phase,
      players, tickRate:SIMULATION_HZ, snapshotRate:LOCAL_SNAPSHOT_HZ},
    match:snapshotFor(match,LOCAL_PLAYER_ID)};
  }
  function stats() {
    return {seed, phase:match.phase, currentTick:Math.round(match.time * SIMULATION_HZ),
      simulationTime:match.time, inputPackets, rejectedInputs, consumedTaps};
  }
  return {match, input, clearInput, step, state, stats};
}
