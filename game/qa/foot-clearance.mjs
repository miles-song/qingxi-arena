import assert from 'node:assert/strict';
import fs from 'node:fs';
import {registerHooks} from 'node:module';
import {GLTFLoader} from '../../characters/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
import {Scene,PerspectiveCamera,Texture,Vector3,Quaternion} from '../../characters/node_modules/three/build/three.module.js';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import manifest from '../../characters/public/models/manifest.json' with {type:'json'};
import {createMatch,stepMatch,snapshotFor} from '../sim.mjs';
import {createWorld} from '../world.mjs';
import {HEROES,RULES} from '../rules.mjs';
const hook=registerHooks({resolve(s,ctx,next){
  if(s==='three'||s.startsWith('three/'))ctx={...ctx,parentURL:new URL('../../characters/package.json',import.meta.url).href};
  return next(s,ctx);
}});
const {createActors}=await import('../visuals/actors.mjs');
const {createFootObstacles}=await import('../visuals/foot-clearance.mjs');
hook.deregister();
globalThis.self=globalThis;
const loader=new GLTFLoader();
loader.register(()=>({name:'geometry-only',loadTexture:()=>Promise.resolve(new Texture())}));
const assets=new Map();
for(const definition of manifest.characters){
  const bytes=fs.readFileSync(new URL('../../characters/public/'+definition.model,import.meta.url));
  const asset=await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  assets.set(definition.id,{asset,definition});
}
const wall=layout.colliders.find(c=>c.id==='WestSouthSpawnScreenCollision');
const vault=layout.colliders.find(c=>c.id==='southVaultCollision');
const crate=layout.colliders.find(c=>c.id==='WestSouthPowerCrateCollision');
const scenarios=[['wall-forward',wall,0],['wall-sideways',wall,Math.PI/2],['unit-forward',null,0],
  ['unit-sideways',null,Math.PI/2],['vault-skills',vault,0],['arena-limit',null,0],['disabled-crate',crate,0]];
const v=new Vector3(), w=new Vector3(), q=new Quaternion();
{
  const world=createWorld(layout), query=createFootObstacles(world,layout);
  const [x,y,z]=crate.center, actor={root:{position:new Vector3(x,0,z-crate.size[2]/2-RULES.radius)},height:1.8};
  const hasCrate=()=>query(actor,new Map()).some(p=>p.nz===-1&&Math.abs(p.gap-RULES.radius)<1e-7&&p.high===y+crate.size[1]/2);
  assert(hasCrate()); world.setColliderEnabled(crate.id,false); assert(!hasCrate());
  world.setColliderEnabled(crate.id,true); assert(hasCrate());
  actor.root.position.y=crate.center[1]+crate.size[1]/2; assert(!hasCrate());
}
function inspect(actor){
  const bones={}, shoes=[];
  actor.model.traverse(mesh=>{
    if(mesh.isBone) bones[mesh.userData.bone]=mesh;
    if(!mesh.isSkinnedMesh) return;
    const {position,skinIndex,skinWeight}=mesh.geometry.attributes;
    for(let i=0;i<position.count;i++){
      let best=0;
      for(let k=1;k<4;k++) if(skinWeight.getComponent(i,k)>skinWeight.getComponent(i,best))best=k;
      if(/^(Foot|Toe)\./.test(mesh.skeleton.bones[skinIndex.getComponent(i,best)].userData.bone))shoes.push([mesh,i]);
    }
  });
  return {bones,shoes};
}
function maxDepth(parts,box,other,site){
  let depth=0;
  for(const [mesh,i] of parts.shoes){
    mesh.getVertexPosition(i,v).applyMatrix4(mesh.matrixWorld);
    if(box){
      const [x,y,z]=box.center,[sx,sy,sz]=box.size;
      if(v.y>=y-sy/2&&v.y<=y+sy/2)depth=Math.max(depth,Math.min(sx/2-Math.abs(v.x-x),sz/2-Math.abs(v.z-z)));
    } else if(other){
      const p=other.root.position;
      if(v.y>=p.y&&v.y<p.y+HEROES[other.hero].height)depth=Math.max(depth,RULES.radius-Math.hypot(v.x-p.x,v.z-p.z));
    } else if(site==='arena-limit')depth=Math.max(depth,v.z-layout.bounds.maxZ);
  }
  return depth*1000;
}
const results=[];
for(const hero of assets.keys())for(const [site,box,yaw] of scenarios){
  const unit=site.startsWith('unit'), limit=site==='arena-limit', disabled=site==='disabled-crate';
  const players=[{id:'p',hero,team:'north'}];
  if(unit)players.push({id:'b',hero:'saitama',team:'south'});
  const match=createMatch({layout,players}), p=match.players[0];
  if(disabled)match.world.setColliderEnabled(box.id,false);
  const x=box?.center[0]??6;
  const face=box?box.center[2]-box.size[2]/2:limit?layout.bounds.maxZ:2;
  const skills=site==='vault-skills';
  const z=face-(unit||skills||disabled?1.55:1.8);
  Object.assign(p,{x,z,y:0,groundY:0,bodyYaw:yaw,yaw});
  if(unit)Object.assign(match.players[1],{x,z:face,y:0,groundY:0,yaw:Math.PI,bodyYaw:Math.PI});
  const groups=[null,createFootObstacles(match.world,layout)].map(getObstacles=>createActors(new Scene(),assets,new PerspectiveCamera(),undefined,getObstacles));
  let before=snapshotFor(match,null),parts,raw=0,after=0,boneLength=0,rootError=0,angle=0,angleTime=0,speed=0,previous=[],clips=new Set();
  let baselineStep=0,correctedStep=0;
  const ticks=skills?1360:176;
  for(let i=1;i<=ticks;i++){
    const input={mz:1,yaw,aimX:x,aimY:.8,aimZ:face+2,primary:skills&&i===110,q:skills&&i===358,
      shift:skills&&i===710,e:skills&&i===1040};
    stepMatch(match,{p:input,b:{yaw:Math.PI}},1/120);
    if(i%8)continue;
    const next=snapshotFor(match,null),prevPlayers=new Map(before.players.map(j=>[j.id,j]));
    for(let j=1;j<=8;j+=1){
      const time=(i-8+j)/120;
      for(const group of groups)group.update(next.players,prevPlayers,j/8,time,'p',1/15);
      const actors=groups.map(g=>g.actors.get('p'));
      parts??=actors.map(inspect);
      clips.add(actors[1].action.getClip().name);
      raw=Math.max(raw,maxDepth(parts[0],box,groups[0].actors.get('b'),site));
      after=Math.max(after,maxDepth(parts[1],box,groups[1].actors.get('b'),site));
      for(const bone of ['Root','Hips'])rootError=Math.max(rootError,parts[0].bones[bone].getWorldPosition(v).distanceTo(parts[1].bones[bone].getWorldPosition(w)));
      rootError=Math.max(rootError,actors[0].root.position.distanceTo(actors[1].root.position));
      const changes=[];
      for(const side of ['R','L'])for(const label of ['Thigh','Shin','Foot']){
        const name=`${label}.${side}`,a=parts[0].bones[name],b=parts[1].bones[name];
        const lengths=[a,b].map(j=>j.getWorldPosition(v).distanceTo(j.parent.getWorldPosition(w)));
        boneLength=Math.max(boneLength,Math.abs(lengths[0]-lengths[1]));
        const diff=q.copy(a.quaternion).normalize().invert().multiply(b.quaternion.clone().normalize());
        const deg=diff.angleTo(new Quaternion())*180/Math.PI;
        if(deg>angle){angle=deg;angleTime=time;}
        const prev=previous[changes.length],qa=a.quaternion.clone().normalize(),qb=b.quaternion.clone().normalize();
        if(prev) {
          speed=Math.max(speed,diff.angleTo(prev.diff)*180/Math.PI);
          baselineStep=Math.max(baselineStep,qa.angleTo(prev.qa)*180/Math.PI);
          correctedStep=Math.max(correctedStep,qb.angleTo(prev.qb)*180/Math.PI);
        }
        changes.push({diff:diff.clone(),qa,qb});
      }
      previous=changes;
    }
    before=next;
  }
  if(skills)for(const slot of ['primary','q','e','shift']){
    const clip=HEROES[hero][slot].clip;
    assert(clips.has(clip) || hero==='genos'&&slot==='shift'&&[...clips].some(c=>c.startsWith('Jet')),
      `${hero} never cast ${slot}: ${[...clips]}`);
  }
  groups.forEach(g=>g.dispose());
  const row={hero,site,vertices:parts[0].shoes.length,baselineMM:+raw.toFixed(3),correctedMM:+after.toFixed(3),
    pelvisAndRootMM:+(rootError*1000).toFixed(5),linkChangeMM:+(boneLength*1000).toFixed(5),peakCorrectionDeg:+angle.toFixed(2),at:+angleTime.toFixed(3),peakCorrectionStepDeg:+speed.toFixed(3),
    nativeStepDeg:+baselineStep.toFixed(3),correctedStepDeg:+correctedStep.toFixed(3)};
  results.push(row);
}
console.table(results);
for(const r of results){
  assert(r.vertices>1000 && r.linkChangeMM<.001 && r.pelvisAndRootMM<.001,JSON.stringify(r));
  if(r.site==='disabled-crate')assert(r.baselineMM>10 && r.peakCorrectionDeg<.001,JSON.stringify(r));
  else assert(r.correctedMM<.1,JSON.stringify(r));
  assert(r.peakCorrectionDeg<85 && r.peakCorrectionStepDeg<25,JSON.stringify(r));
  assert(r.correctedStepDeg<=r.nativeStepDeg+1,JSON.stringify(r));
}
assert(results.some(r=>r.site==='wall-forward' && r.baselineMM>10));
assert(results.some(r=>r.site==='unit-forward' && r.baselineMM>10));
