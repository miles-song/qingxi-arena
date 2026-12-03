import {HEROES,RULES} from './rules.mjs';
import {releasePoint,targetCenter} from './targeting.mjs';
import {aimPoint,projectileEnds,projectileStep} from './skill-targeting.mjs';

export const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
export const health=p=>p.hp/p.maxHp;
export const closest=(p,items)=>items.reduce((best,t)=>!best||distance(p,t)<distance(p,best)?t:best,null);
export const fromLayout=([x,y,z])=>({x,y,z});

// These are positions around the actual solid walls, not nodes inside decorative meshes.
export function terrainPosts(layout) {
  const posts=[];
  for(const c of layout.colliders.filter(c=>c.role==='cover')) {
    const [x,,z]=c.center,[w,,d]=c.size;
    const dx=w/2+RULES.radius+.24, dz=d/2+RULES.radius+.24;
    for(const [ox,oz] of [[-dx,0],[dx,0],[0,-dz],[0,dz],[-dx,-dz],[-dx,dz],[dx,-dz],[dx,dz]])
      posts.push({x:x+ox,z:z+oz,landmark:c.id});
  }
  for(const g of [...layout.concealment,...layout.crosscuts,...layout.encounters]) posts.push({...fromLayout(g.center),landmark:g.id});
  return posts;
}

export function laneWaypoint(layout,p,vault) {
  const lane=p.hero==='cowboy'?'west-side':p.hero==='genos'?'east-side':'central';
  const route=layout.routes.find(r=>r.id===lane);
  const sign=Math.sign(vault.z), progress=p.z*sign;
  const next=route?.centerline.map(fromLayout).sort((a,b)=>sign*(a.z-b.z)).find(t=>t.z*sign>progress+1.1);
  // Once near the enemy half, use its authored transfer into the vault lane.
  const cut=layout.crosscuts.find(c=>c.fromLane===lane && Math.sign(c.center[2])===sign);
  if(cut && progress>1 && progress<Math.abs(cut.center[2])-1 && Math.abs(p.x)>Math.abs(cut.center[0])+1)
    return {...fromLayout(cut.center),landmark:cut.id};
  if(next && progress<8) return {...next,landmark:lane};
  return {x:vault.x+(p.x<0?-1:1)*1.95,z:vault.z-sign*.8,landmark:vault.id};
}

export function clearShot(world,p,target,radius=0) {
  const block=world.traceSolid(releasePoint(p),targetCenter(target),radius);
  return !block || block.id===target.colliderId;
}

export function retreatLegOccupied(p,to,allies,lookAhead=1.2) {
  const dx=to.x-p.x,dz=to.z-p.z,length=Math.hypot(dx,dz);
  if(length<1e-8) return false;
  const nx=dx/length,nz=dz/length,reach=Math.min(length,lookAhead);
  return allies.some(a=>{
    if(a===p || a.y>=p.y+HEROES[p.hero].height || p.y>=a.y+HEROES[a.hero].height) return false;
    const ax=a.x-p.x,az=a.z-p.z,along=ax*nx+az*nz;
    if(along<=1e-8) return false; // Contact behind or beside the actor does not prevent separation.
    const t=Math.min(along,reach),radius=(p.radius??RULES.radius)+(a.radius??RULES.radius);
    return Math.hypot(ax-t*nx,az-t*nz)<radius-1e-8;
  });
}

export function retreatSidestep(world,p,enemy,flank,occupied) {
  const away=Math.atan2(p.x-enemy.x,p.z-enemy.z);
  // Check lateral openings first. Finer angles handle contact beside a wall.
  const turns=[4,-4,2,-2,6,-6,8,3,-3,5,-5,7,-7,1,-1];
  for(const turn of turns) {
    const angle=away+flank*turn*Math.PI/8;
    const point={x:p.x+1.1*Math.sin(angle),z:p.z+1.1*Math.cos(angle)};
    if(world.clearWalk(p.x,p.z,point.x,point.z) && !occupied(point)) return point;
  }
  return null;
}

// Score a small disc of candidate positions. Check navigability for the best few only.
export function choosePost(world,posts,p,enemy,mode,ideal,friend,flank,occupied) {
  const range=distance(p,enemy), away=Math.atan2(p.x-enemy.x,p.z-enemy.z);
  const candidates=posts.filter(t=>distance(p,t)<=8.5);
  for(const turn of [0,flank*.75,-flank*.75,flank*1.57,-flank*1.57,Math.PI]) {
    const a=away+turn, length=mode==='peek'?3.6:4.2;
    candidates.push({x:p.x+length*Math.sin(a),z:p.z+length*Math.cos(a),landmark:null});
  }
  const ranked=[];
  for(const t of candidates) {
    const walk=distance(p,t), gap=distance(enemy,t);
    if(walk<.25 || (mode==='retreat' && gap<range+1)) continue;
    const pos={...t,y:world.heightAt(t.x,t.z)};
    const open=clearShot(world,pos,enemy,.14);
    if(mode==='peek' && (!open || gap>HEROES[p.hero].primary.range)) continue;
    if(mode==='heal-angle' && (!friend || distance(pos,friend)>HEROES.sijidou.e.range || !clearShot(world,pos,friend))) continue;
    const wantsCover=mode==='retreat'||mode==='heal-angle';
    let score=(wantsCover && !open?6:0) + (world.grassAt(t.x,t.z)?1:0) - walk*.35;
    score+=mode==='retreat'?Math.min(gap-range,5): -Math.abs(gap-ideal)*.8;
    if(friend) score-=Math.max(0,distance(pos,friend)-7)*.35;
    ranked.push({pos,score});
  }
  ranked.sort((a,b)=>b.score-a.score);
  for(const {pos} of ranked.slice(0,5)) {
    if(world.clearWalk(p.x,p.z,pos.x,pos.z)) {
      if(!occupied?.(pos)) return pos;
      continue;
    }
    const path=world.path(p.x,p.z,pos.x,pos.z);
    if(path.length && distance(path.at(-1),pos)<.15 && !occupied?.(path[0]) &&
      path.reduce((sum,t,i)=>sum+distance(i?path[i-1]:p,t),0)<11) return pos;
  }
  return null;
}

export function lobReaches(world,p,target) {
  const spec=HEROES.cowboy.primary, aim=aimPoint(p,spec.range,{aimX:target.x,aimZ:target.z});
  const {start,endpoint}=projectileEnds(world,p,{yaw:p.yaw,aim},spec);
  let from=start;
  for(let frame=1;frame<=spec.flightFrames;frame++) {
    const step=projectileStep({world,players:[],team:p.team,spec,start,endpoint,from,f:frame/spec.flightFrames});
    from=step.position;
    if(step.hit) break;
  }
  return distance(from,target)<=spec.radius && world.lineOfSight(from.x,from.z,target.x,target.z,target.colliderId);
}
