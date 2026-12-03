import { HEROES, RULES } from './rules.mjs';
import {targetCenter} from './targeting.mjs';

import {distance,health,closest,terrainPosts,laneWaypoint,clearShot,choosePost,lobReaches,
  retreatLegOccupied,retreatSidestep} from './bot-tactics.mjs';

export function createBotController(layout, seed = 1) {
  let rng = Number(seed) >>> 0;
  const random = () => (rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0) / 4294967296;
  const states = new Map();
  const vaultAlerts = new Map();
  const posts=terrainPosts(layout);
  const grass = layout.concealment.map(g => ({ x: g.center[0], z: g.center[2] }));

  function think(match, p, state) {
    const { world, time, players, bases } = match;
    const kit = HEROES[p.hero];
    const allies = players.filter(a => a.team === p.team && a.alive);
    const enemies = players.filter(a => a.team !== p.team && a.alive && world.teamVisible(p, a, allies, time));
    const own = bases.find(b => b.team === p.team), vault = bases.find(b => b.team !== p.team);
    const nearest = closest(p, enemies);
    const threat=closest(own,enemies.filter(e=>distance(e,own)<
      Math.max(11,HEROES[e.hero].primary.range+own.radius,HEROES[e.hero].q.range+own.radius)));
    const alert=vaultAlerts.get(p.team);
    const defenders=allies.filter(a=>a.bot).sort((a,b)=>distance(a,own)-distance(b,own));
    const defend=(threat || time-(alert?.time??-Infinity)<4) && defenders[0]?.id===p.id;
    const friend=closest(p,allies.filter(a=>a.id!==p.id));
    const closeFriends=allies.filter(a=>distance(p,a)<=10).length;
    const closeFoes=enemies.filter(e=>distance(p,e)<=11).length;
    const engageRange=p.hero==='saitama'?
      (p.action?.clip==='Charge' || (p.cooldowns.shift??0)<=0?kit.shift.range:kit.q.range+3):kit.primary.range+3;
    const target=defend?threat:(nearest && distance(p,nearest)<engageRange?nearest:null);
    const range=target?distance(p,target):Infinity;
    if (target) {
      const old=state.seen, elapsed=old?time-old.time:0;
      const vx=old?.id===target.id && elapsed>0 && elapsed<.5?(target.x-old.x)/elapsed:0;
      const vz=old?.id===target.id && elapsed>0 && elapsed<.5?(target.z-old.z)/elapsed:0;
      // Store a value, never a live pointer to a concealed opponent.
      state.seen={id:target.id,hero:target.hero,team:target.team,x:target.x,y:target.y,z:target.z,time,vx,vz};
    }
    const memory=state.seen && time-state.seen.time<2.3?state.seen:null;
    const can=key=>!p.action && !p.airborne && p.landUntil<=time &&
      p.stunUntil<=time && (p.cooldowns?.[key]??0)<=0;
    const vaultGap=distance(p,vault);
    const attackVault=!defend && vaultGap<=kit.primary.range && clearShot(world,p,vault) &&
      (!target || closeFriends>closeFoes || range>7 || vault.hp<vault.maxHp*.23);
    const enemy=attackVault?vault:target;
    const gap=enemy?distance(p,enemy):Infinity;
    const fighting=enemy && clearShot(world,p,enemy,kit.primary.projectileRadius??0);
    const ranged=p.hero!=='saitama';
    const ideal={genos:9.5,cowboy:7.2,sijidou:8,saitama:1.6}[p.hero];
    const reload=p.hero==='genos' && !p.action && p.cooldowns.e>1 && p.cooldowns.q>1 && p.cooldowns.primary>.15;
    const pressure=target && !attackVault && (range<(ranged?ideal*.63:3.5) || (reload && range<ideal && closeFoes>=closeFriends) || closeFoes>closeFriends || health(p)<.27);
    const defendPoint=threat??{x:own.x,y:own.y,height:0,z:own.z-Math.sign(own.z)*4};
    let destination=defend?defendPoint:laneWaypoint(layout,p,vault), aim=enemy??(defend?defendPoint:vault), skill=null, mode=defend?'defend':'lane';
    const safe={x:own.x+state.flank*3.3,z:own.z-Math.sign(own.z)*2};
    const contacts=allies.filter(a=>a!==p && distance(p,a)<p.radius+a.radius+.06);
    const occupied=point=>retreatLegOccupied(p,point,contacts);
    function maneuver(intent,opponent,fallback,teammate) {
      mode=intent;
      const retreat=intent==='retreat';
      const sameMode=state.postMode===intent;
      const blocked=retreat && sameMode && state.path[0] && occupied(state.path[0]);
      const sidestepDone=retreat && sameMode && state.retreatSidestep && distance(p,state.post)<.1;
      if(!state.post || !sameMode || time>=state.holdUntil || blocked || sidestepDone) {
        const routeOccupied=sidestepDone?pos=>retreatLegOccupied(p,pos,allies):occupied;
        let point=choosePost(world,posts,p,opponent,intent,ideal,teammate,state.flank,retreat?routeOccupied:undefined)??fallback;
        state.retreatSidestep=false;
        if(retreat) {
          const threatRange=distance(p,opponent);
          const routeLength=pos=>{
            const path=world.path(p.x,p.z,pos.x,pos.z);
            return path.length && distance(path.at(-1),pos)<.15 && !routeOccupied(path[0])?
              path.reduce((sum,t,i)=>sum+distance(i?path[i-1]:p,t),0):Infinity;
          };
          const score=(pos,travel)=>{
            if(!Number.isFinite(travel)) return -Infinity;
            const arrival=time+travel/kit.speed;
            const hidden=world.grassAt(pos.x,pos.z) && !world.visible(opponent,{...p,...pos,revealUntil:p.revealUntil},arrival);
            return (!clearShot(world,pos,opponent)?6:0)+(hidden?5:0)+Math.min(distance(pos,opponent)-threatRange,5)-
              travel*.55-(teammate?Math.max(0,distance(pos,teammate)-7)*.35:0);
          };
          let best=score({...point,y:world.heightAt(point.x,point.z)},routeLength(point));
          for(const patch of layout.concealment) {
            const [x,,z]=patch.center, [width,depth]=patch.footprint;
            const pos={x:Math.max(x-width/2+.5,Math.min(x+width/2-.5,p.x)),
              z:Math.max(z-depth/2+.5,Math.min(z+depth/2-.5,p.z)),landmark:patch.id};
            pos.y=world.heightAt(pos.x,pos.z);
            if(distance(p,pos)>8.5 || distance(pos,opponent)<threatRange+1) continue;
            const travel=routeLength(pos);
            if(travel>14) continue;
            const value=score(pos,travel);
            if(value>best) {best=value;point=pos;}
          }
          if(contacts.length && !Number.isFinite(best)) {
            const stepAside=retreatSidestep(world,p,opponent,state.flank,occupied);
            if(stepAside) {point=stepAside;state.retreatSidestep=true;}
          }
          if(blocked || sidestepDone || state.retreatSidestep) state.goal=null;
        }
        // A held waypoint stays where it was observed, including a fallback at a moving unit.
        state.post={x:point.x,z:point.z,landmark:point.landmark??null};
        state.postMode=intent;
        let hold=1.15;
        if(intent==='retreat') {
          const path=world.path(p.x,p.z,point.x,point.z);
          const length=path.reduce((sum,t,i)=>sum+distance(i?path[i-1]:p,t),0);
          const speed=kit.speed*(p.slowUntil>time?RULES.slowedSpeedMultiplier:1);
          // Finish the route around cover, allowing startup and turns, then reassess.
          hold=Math.min(5,Math.max(1.5,length/speed+.5));
        }
        state.holdUntil=time+hold;
      }
      return state.post;
    }
    if (attackVault) { mode='assault';destination=fighting?p:destination; }
    else if (pressure && (ranged || health(p)<.35 || closeFoes>closeFriends)) {
      destination=maneuver('retreat',target,safe,friend);
    } else if (memory && state.postMode==='retreat' && time<state.holdUntil && distance(p,state.post)>.4) {
      destination=maneuver('retreat',target??memory,safe,friend);
    } else if (ranged && (target || memory) && !fighting) {
      const observed=target??memory;
      destination=maneuver('peek',observed,destination,friend);
    } else if (target) {
      mode=defend?'defend':ranged?'range':'engage';
      if(!ranged && friend && distance(p,friend)>9 && closeFoes>1 && !defend) { mode='regroup';destination=friend; }
      else if(!fighting && !ranged) destination=maneuver('peek',target,target,friend);
      else if(gap>ideal) destination=target;
      else destination=p;
    }
    if(p.hero==='sijidou') {
      const wounded=allies.filter(a=>health(a)<.80).sort((a,b)=>health(a)-health(b));
      const patient=wounded.find(a=>distance(p,a)<=kit.e.range && clearShot(world,p,a));
      if(patient && can('e')) { skill='e';aim=patient; }
      else if(wounded.some(a=>distance(p,a)<kit.q.range && clearShot(world,p,a)) && can('q')) skill='q';
      else if(!target && can('shift') && memory && grass.some(g=>distance(p,g)<kit.shift.range && distance(g,memory)<4)) skill='shift';
      if(!patient && wounded.length && !pressure && !defend && !attackVault && wounded[0]!==p) {
        destination=maneuver('heal-angle',target??vault,wounded[0],wounded[0]);
      } else if(friend && !attackVault && !defend && !pressure && !skill && distance(p,friend)>5) {
        mode='backline';const heading=Math.atan2(own.x-friend.x,own.z-friend.z);
        destination={x:friend.x+3*Math.sin(heading),z:friend.z+3*Math.cos(heading)};
      }
    }
    if(p.hero==='saitama' && fighting) {
      if(pressure && can('e') && (health(p)<.55 || closeFoes>closeFriends)) skill='e';
      else if(gap<=kit.q.range-.35 && can('q')) skill='q';
      else if(gap>kit.primary.range && gap<=kit.shift.range && !['retreat','regroup'].includes(mode) &&
        world.clearWalk(p.x,p.z,enemy.x,enemy.z)) {
        // Clear the friendly capsule in the first step before spending the Charge.
        const teammateInPath=point=>retreatLegOccupied(p,point,allies);
        if (teammateInPath(enemy)) {
          destination=retreatSidestep(world,p,enemy,state.flank,teammateInPath)??destination;
        } else if (can('shift')) skill='shift';
      }
    }
    if(p.hero==='genos' && fighting) {
      if(mode==='retreat' && gap<5 && can('shift')) {
        const angle=Math.atan2(enemy.x-p.x,enemy.z-p.z), length=kit.shift.range;
        const escape=world.move(p.x,p.z,-Math.sin(angle)*length,-Math.cos(angle)*length);
        if(distance(p,escape)>length*.65 && distance(escape,enemy)>gap+1) {
          skill='shift';state.jetBack=true;
        }
      }
      else if(mode!=='retreat' && gap<kit.q.range && can('q') && clearShot(world,p,enemy,kit.q.radius)) skill='q';
      else if(mode!=='retreat' && gap<kit.e.range && can('e') && clearShot(world,p,enemy,kit.e.projectileRadius)) skill='e';
    }
    if(p.hero==='cowboy') {
      const lobTarget=enemy??memory;
      if(enemy && can('e') && match.zones.some(z=>z.source===p.id && distance(z,p)<=kit.e.range &&
        distance(z,enemy)<=z.radius+kit.e.bonusRadius && world.lineOfSight(z.x,z.z,enemy.x,enemy.z,enemy.colliderId))) skill='e';
      else if(fighting && gap<kit.q.range && can('q') && mode!=='retreat' && world.lineOfSight(p.x,p.z,enemy.x,enemy.z,enemy.colliderId)) skill='q';
      else if(mode==='retreat' && !state.retreatSidestep && can('shift') && !occupied(destination)) {
        skill='shift';aim={...p,x:destination.x,z:destination.z};
      }
      else if(lobTarget && distance(p,lobTarget)<=kit.primary.range && can('primary') && mode!=='retreat') {
        const lead=lobTarget.id===memory?.id?Math.min(.85,time-memory.time+.65):0;
        const predicted={...lobTarget,x:lobTarget.x+(memory?.vx??0)*lead,z:lobTarget.z+(memory?.vz??0)*lead};
        if(lobReaches(world,p,predicted)) {skill='primary';aim=predicted;}
      }
    }
    if(!skill && p.hero!=='cowboy' && fighting && gap<=kit.primary.range && mode!=='retreat' && can('primary')) skill='primary';
    if(mode!=='retreat' && mode!=='peek' && mode!=='heal-angle') state.postMode=null;
    state.intent=mode;
    state.landmark=destination.landmark??null;
    if (destination === p) {
      state.path = []; state.goal = null;
    } else if (!state.goal || !state.path.length || distance(state.goal, destination) > 1 ||
               time >= state.repath || (state.path[0] && !world.clearWalk(p.x, p.z, state.path[0].x, state.path[0].z))) {
      state.path = world.path(p.x, p.z, destination.x, destination.z);
      if(!state.path.length && p.y>world.heightAt(p.x,p.z)+world.stepHeight) {
        // A capsule can still stand on a ledge after its centre leaves the floor footprint.
        let best=Infinity;
        for(let i=0;i<8;i++) {
          const angle=i*Math.PI/4,dx=.75*Math.sin(angle),dz=.75*Math.cos(angle);
          const step=world.moveBody(p.x,p.y,p.z,dx,dz,RULES.radius,kit.height,true);
          if(Math.hypot(step.x-p.x-dx,step.z-p.z-dz)>.02 ||
            Math.abs(step.y-world.heightAt(step.x,step.z))>world.stepHeight) continue;
          const route=world.path(step.x,step.z,destination.x,destination.z);
          if(!route.length) continue;
          const length=route.reduce((sum,t,i)=>sum+distance(i?route[i-1]:step,t),.75);
          if(length<best) {best=length;state.path=[{x:step.x,z:step.z},...route];}
        }
      }
      state.goal = { x: destination.x, z: destination.z };
      state.repath = time + 1.1 + random() * 0.4;
    }
    state.aim = targetCenter(aim);
    state.action = skill;
    state.facePath = !enemy && !skill;
  }

  function inputsFor(match) {
    const commands = {};
    for(const base of match.bases) {
      const old=vaultAlerts.get(base.team);
      vaultAlerts.set(base.team,{hp:base.hp,time:old && base.hp<old.hp?match.time:old?.time??-Infinity});
    }
    for (const p of match.players) {
      if (!p.bot || !p.alive || match.phase !== 'playing') {
        states.delete(p.id);
        continue;
      }
      let state = states.get(p.id);
      if (!state) {
        state = { next: 0, flank: random() < 0.5 ? -1 : 1, path: [] };
        states.set(p.id, state);
      }
      if (state.colliderRevision !== match.world.colliderRevision) {
        state.colliderRevision = match.world.colliderRevision;
        state.goal = null;
        state.postMode = null;
        state.next = match.time;
      }
      if (match.time + 1e-7 >= state.next) {
        think(match, p, state);
        state.next = match.time + 0.13 + random() * 0.08;
      }
      while (state.path.length && distance(p, state.path[0]) < 0.085 &&
        (!state.path[1] || match.world.clearWalk(p.x,p.z,state.path[1].x,state.path[1].z))) state.path.shift();
      const waypoint = state.path[0], dx = waypoint ? waypoint.x - p.x : 0, dz = waypoint ? waypoint.z - p.z : 0;
      const length = Math.hypot(dx, dz), aim = state.facePath && waypoint ? waypoint : state.aim;
      const input = { mx: length ? dx / length : 0, mz: length ? dz / length : 0,
        yaw: Math.atan2(aim.x - p.x, aim.z - p.z), aimX: aim.x, aimY: aim.y ?? match.world.heightAt(aim.x,aim.z), aimZ: aim.z,
        primary: false, shift: false, e: false, q: false, jump: false };
      if (state.action) {
        if ((p.cooldowns?.[state.action] ?? 0) <= 0) {
          input[state.action]=true;
          if(state.jetBack && p.hero==='genos' && state.action==='shift') {input.mx=0;input.mz=0;}
        }
        state.jetBack=false;
        if(input[state.action]) state.lastCommand={slot:state.action,time:match.time};
        state.action = null;
      }
      commands[p.id] = input;
    }
    return commands;
  }
  inputsFor.inspect=id=>{
    const s=states.get(id);
    return s?{intent:s.intent,landmark:s.landmark,goal:s.goal?{...s.goal}:null,lastCommand:s.lastCommand?{...s.lastCommand}:null,visibleObservation:s.seen?{...s.seen}:null}:null;
  };
  return inputsFor;
}
