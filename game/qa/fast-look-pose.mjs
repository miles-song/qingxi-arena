import fs from 'node:fs';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {Scene,PerspectiveCamera,Vector3,Quaternion,Texture} from '../../characters/node_modules/three/build/three.module.js';
import {GLTFLoader} from '../../characters/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
import layout from '../../arena/dist/layout.json' with {type:'json'};
import manifest from '../../characters/public/models/manifest.json' with {type:'json'};
import {createMatch,stepMatch,snapshotFor} from '../sim.mjs';
import {gaitHistoryPose} from '../gait-support.mjs';
import {HEROES} from '../rules.mjs';
const parentURL=new URL('../../characters/package.json',import.meta.url).href;
const hook=registerHooks({resolve(s,c,n){return n(s,s==='three'||s.startsWith('three/')?{...c,parentURL}:c);}});
const {createActors}=await import('../visuals/actors.mjs');hook.deregister();
const loader=new GLTFLoader();globalThis.self=globalThis;
loader.register(()=>({name:'geometry-only',loadTexture:()=>Promise.resolve(new Texture())}));
const deg=180/Math.PI,wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
const output=[];
const sweep=process.argv[2]==='--120hz-sweep';
const recorded=!sweep && process.argv[2] && JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const tickCount=recorded ? 8*Math.ceil((recorded.at(-1)[0]*.12+54)/8) : 208;
// Encoded yaw is relative to the final snapshot. Two earlier rows can
// straddle its antipode even when they are only two degrees apart.
for(const sign of [1,-1]){
  const angle=Math.round(sign*179/deg*1e5);
  const packet={tick:8,sources:[],samples:[[8,-1,0,0,0,angle,0],[7,-1,0,0,0,-angle,0],[0,-1,0,0,0,0,0]]};
  const mid=gaitHistoryPose({yaw:0,x:0,y:0,z:0,locomotionDistance:0,gaitTrail:packet},.5/120).yaw;
  assert.ok(Math.abs(Math.abs(wrap(mid))-Math.PI)<.0001,'Historical heading crossed through the front on a two-degree turn');
}
const boneList=['Hips','Spine','Chest','Thigh.R','Thigh.L','Shin.R','Shin.L','Foot.R','Foot.L','Toe.R','Toe.L'];
function checkCastRecovery(hero,assets) {
  const heavy=hero==='cowboy', slot=heavy?'e':'primary';
  const m=createMatch({layout,players:[{id:'p',hero,team:'north'}]});
  const p=m.players[0], x=heavy?-2.85:-20,z=heavy?18.29:-8;
  Object.assign(p,{x,z,y:m.world.heightAt(x,z),yaw:0,level:4,protectionUntil:0});
  const snaps=[snapshotFor(m,null)];
  for(let tick=1;tick<=344;tick++){
    const t=tick/2;
    const yaw=tick<60?0:tick<100?(tick-60)*Math.PI/36:tick<140?(140-tick)*Math.PI/36:
      tick<210?(tick-140)*Math.PI/50:tick<270?(270-tick)*Math.PI/42:0;
    const input=heavy?{yaw,mx:Math.sin(yaw),mz:Math.cos(yaw),[slot]:tick===77||tick===212}:
      t<53?{yaw:0,mz:1,[slot]:tick===81}:t<62?{mx:1,yaw:-1.5}:t<85?{yaw:-1.5}:{yaw:.45,mz:-1};
    stepMatch(m,{p:input},1/120);
    if(tick%8===0)snaps.push(snapshotFor(m,null));
  }
  const view=createActors(new Scene(),assets,new PerspectiveCamera());
  let beforeYaw,oldFoot,foot,atRecovery=false,castSeen=false;
  for(let frame=1;frame<688;frame++){
    const t=frame/2,i=Math.ceil(t/8),prev=snaps[i-1].players[0],next=snaps[i].players[0];
    view.update([next],new Map([['p',prev]]),(t-(i-1)*8)/8,t/120,'p',1/15);
    const actor=view.actors.get('p');
    if(!foot)actor.model.traverse(n=>{if(n.isBone&&n.userData.bone==='Foot.R')foot=n;});
    const casting=actor.action.getClip().name===HEROES[hero][slot].clip;
    if(castSeen && !casting)atRecovery=true;
    castSeen ||= casting;
    if(beforeYaw!==undefined)assert.ok(Math.abs(wrap(actor.root.rotation.y-beforeYaw))*deg<4.51,`${hero} snapped on tick ${t}`);
    if(!heavy && oldFoot && t>=162 && t<=170)
      assert.ok(foot.quaternion.angleTo(oldFoot)*deg<12,`Foot snapped during punch recovery on tick ${t}`);
    beforeYaw=actor.root.rotation.y;
    oldFoot=foot.quaternion.clone();
  }
  assert.ok(atRecovery,`${hero} did not exit ${slot}`);
  view.dispose();
}
for(const definition of manifest.characters){
  const hero=definition.id,buf=fs.readFileSync(new URL('../../characters/public/'+definition.model,import.meta.url));
  const gltf=await loader.parseAsync(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.byteLength),'');
  const assets=new Map([[hero,{asset:gltf,definition}]]);
  if(hero==='saitama'||hero==='cowboy')checkCastRecovery(hero,assets);
  const rests=new Map();gltf.scene.traverse(b=>{
    if(b.isBone && /^(Spine|Chest|Neck|Head|Clavicle\.|UpperArm\.|Forearm\.|Hand\.|Thigh\.|Shin\.|Foot\.|Toe\.)/.test(b.userData.bone))
      rests.set(b.userData.bone,b.position.clone());
  });
  for(const mode of ['idle','run','run-primary']){
    const m=createMatch({layout,players:[{id:'p',hero,team:'north'}]});
    Object.assign(m.players[0],{x:6,y:0,z:0,yaw:0,protectionUntil:0});
    const snaps=[snapshotFor(m,null)],gaits=new Set(),clips=new Set();let trails=0;
    let cursor=0;
    for(let tick=1;tick<=tickCount;tick++){
      if(recorded)while(cursor+1<recorded.length && recorded[cursor+1][0]<=tick*1000/120)cursor++;
      const angles=[0,180,0,-179,179,-178,178,-90,90,-45,45,0];
      const yaw=sweep ? (tick<48||tick>162?0:wrap(Math.PI*Math.sin((tick-48)*Math.PI/24))) : recorded ? recorded[cursor][1] : (tick<48?0:angles[Math.min(angles.length-1,Math.floor((tick-48)/9))])/deg;
      stepMatch(m,{p:{yaw,mz:mode==='idle'?0:1,primary:mode==='run-primary'&&(recorded?tick%148===55:tick===55)}},1/120);
      if(tick%8===0){const snap=snapshotFor(m,null);snaps.push(snap);if(snap.players[0].gaitTrail)trails++;}
    }
    const renderer=createActors(new Scene(),assets,new PerspectiveCamera());
    const r={hero,mode,trails,frames:0,hipChest:0,hipsRoot:0,footHips:0,footRoot:0,localJointStep:0,stanceWidth:Infinity,ankleStep:0,rootStep:0,spineLocalDrift:0,boneLocalDrift:0};
    let nodes,old;
    for(let frame=0;frame<2*tickCount;frame++){
      const tick=frame/2,b=Math.max(1,Math.ceil(tick/8)),prev=snaps[b-1].players[0],next=snaps[b].players[0];
      renderer.update([next],new Map([['p',prev]]),(tick-(b-1)*8)/8,tick/120,'p',1/15);
      const a=renderer.actors.get('p');gaits.add(a.gait);clips.add(a.action.getClip().name);
      if(!nodes){nodes={};a.model.traverse(n=>{if(n.isBone)nodes[n.userData.bone]=n;});}
      function position(name){return nodes[name].getWorldPosition(new Vector3());}
      function heading(name){const v=new Vector3(0,0,1).applyQuaternion(nodes[name].getWorldQuaternion(new Quaternion()));return Math.atan2(v.x,v.z);}
      const hip=heading('Hips'),chest=heading('Chest');
      const feet=['R','L'].map(s=>position('Foot.'+s)),q=boneList.map(n=>nodes[n].quaternion.clone());
      if(tick>=40){r.frames++;r.spineLocalDrift=Math.max(r.spineLocalDrift,nodes.Spine.position.distanceTo(rests.get('Spine')));r.hipChest=Math.max(r.hipChest,Math.abs(wrap(hip-chest))*deg);r.hipsRoot=Math.max(r.hipsRoot,Math.abs(wrap(hip-a.root.rotation.y))*deg);
        for(const [name,rest] of rests)r.boneLocalDrift=Math.max(r.boneLocalDrift,nodes[name].position.distanceTo(rest));
        const across=feet[1].clone().sub(feet[0]),modelRight=new Vector3(1,0,0).applyQuaternion(a.root.quaternion);r.stanceWidth=Math.min(r.stanceWidth,across.dot(modelRight));
        for(let i=0;i<2;i++){const end=position('Toe.'+(i?'L':'R')).sub(feet[i]);const h=Math.atan2(end.x,end.z);r.footHips=Math.max(r.footHips,Math.abs(wrap(h-hip))*deg);r.footRoot=Math.max(r.footRoot,Math.abs(wrap(h-a.root.rotation.y))*deg);if(old)r.ankleStep=Math.max(r.ankleStep,feet[i].distanceTo(old.feet[i]));}
        if(old)r.rootStep=Math.max(r.rootStep,Math.abs(wrap(a.root.rotation.y-old.facing))*deg);
        if(old)q.forEach((v,i)=>{const delta=v.angleTo(old.q[i])*deg;if(delta>r.localJointStep){r.localJointStep=delta;r.worst=[frame,boneList[i],a.gait,a.action.getClip().name];}});
      }
      old={q,feet,facing:a.root.rotation.y};
    }
    renderer.dispose();
    assert.ok(trails>0 && r.frames>300);
    assert.ok(r.boneLocalDrift<.00001,`${hero} ${mode} local joint drift ${r.boneLocalDrift}m`);
    assert.ok(r.rootStep<4.51,`${hero} ${mode} full body snapped ${r.rootStep}° in one 240Hz frame`);
    assert.ok(r.hipChest<(mode==='idle'?12:mode==='run'?20:25),`${hero} ${mode} pelvis/chest twist ${r.hipChest}°`);
    assert.ok(r.footRoot<60 && r.stanceWidth>0,`${hero} ${mode} feet crossed or faced backwards`);
    assert.ok(r.localJointStep<25,`${hero} ${mode} frame-to-frame jump ${r.localJointStep}° on ${r.worst}`);
    if(mode!=='idle')assert.ok(gaits.has('Run'));
    if(mode==='run-primary')assert.ok(clips.has(HEROES[hero].primary.clip));
    output.push({...r,gaits:[...gaits],clips:[...clips]});
  }
}
// Exercise the instant aim heading and the independent model orientation on the actual firing marker.
const definition=manifest.characters.find(p=>p.id==='genos'),buffer=fs.readFileSync(new URL('../../characters/public/'+definition.model,import.meta.url));
const asset=await loader.parseAsync(buffer.buffer.slice(buffer.byteOffset,buffer.byteOffset+buffer.byteLength),'');
const view=createActors(new Scene(),new Map([['genos',{definition,asset}]]),new PerspectiveCamera());
const match=createMatch({layout,players:[{id:'p',hero:'genos',team:'north'}]});
const p=match.players[0];Object.assign(p,{x:6,y:0,z:0,yaw:0});
const previous=new Map(),muzzle={count:0,maxOffsetM:0,turningShots:0,maxAimErrorDeg:0};
for(let tick=1;tick<=88;tick++){
  const firingYaw=tick<32?0:Math.PI;
  stepMatch(match,{p:{yaw:firingYaw,primary:tick===21,castYaw:firingYaw,aimX:6,aimZ:firingYaw===0?14:-14,aimY:1.5}},1/120);
  const snap=snapshotFor(match,null);view.update(snap.players,previous,1,snap.time,'p',1/120);previous.set('p',snap.players[0]);
  for(const e of snap.events.filter(e=>e.kind==='pulse_laser'&&Math.abs(e.time-snap.time)<1e-7)){
    const hand=view.actors.get('p').socket(e.socket),start=new Vector3(e.startX,e.startY,e.startZ);muzzle.count++;
    muzzle.maxOffsetM=Math.max(muzzle.maxOffsetM,hand.distanceTo(start));
    muzzle.maxAimErrorDeg=Math.max(muzzle.maxAimErrorDeg,Math.abs(wrap(e.heading-Math.atan2(6-e.startX,(firingYaw===0?14:-14)-e.startZ)))*deg);
    if(Math.abs(wrap(p.bodyYaw-p.yaw))>.5)muzzle.turningShots++;
  }
}
view.dispose();assert.equal(muzzle.count,5);assert.ok(muzzle.turningShots>=1);assert.ok(muzzle.maxOffsetM<.002 && muzzle.maxAimErrorDeg<.001,JSON.stringify(muzzle));
const still=createMatch({layout,players:[{id:'p',hero:'saitama',team:'north'}]}),halfTurn={degrees:[],settleTicks:0,overshootDeg:0};
stepMatch(still,{p:{yaw:0}},1/120);
for(let i=1;i<=50;i++){
  stepMatch(still,{p:{yaw:Math.PI}},1/120);const current=still.players[0].bodyYaw*deg;
  assert.ok(current>=(halfTurn.degrees.at(-1)??0)-1e-9);assert.ok(current<=180+1e-8);halfTurn.degrees.push(current);
  if(!halfTurn.settleTicks&&Math.abs(current-180)<1e-7)halfTurn.settleTicks=i;
}
assert.equal(halfTurn.settleTicks,20);console.log(JSON.stringify({cases:output,muzzle,halfTurn},null,2));
