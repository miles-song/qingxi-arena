import data from './hit-region-data.json' with {type:'json'};
import {FPS,HEROES,SIMULATION_HZ} from './rules.mjs';
import {localTransforms,multiply,phase,rotate,sampleBones,slerp} from './rig-pose.mjs';

const sides=['R','L'];
const stepLength=gait=>gait==='Idle'?.46:.34;
const setups=new Map(Object.entries(data.heroes).map(([hero,asset])=>{
  const index=name=>asset.bones.findIndex(b=>b.name===name);
  const legs=sides.map(side=>{
    const names=['Thigh','Shin','Foot','Toe'].map(name=>`${name}.${side}`);
    const [thigh,shin,foot,toe]=names.map(index);
    return {thigh,shin,foot,toe,names,shoe:[asset.shoeContacts?.[names[2]]??[],asset.shoeContacts?.[names[3]]??[]]};
  });
  const skills=new Set(Object.values(HEROES[hero]).filter(s=>s?.mobile).map(s=>s.clip));
  const upper=asset.bones.flatMap((b,i)=>/^(Spine|Chest|Neck|Head|Clavicle\.|UpperArm\.|Forearm\.|Hand\.)/.test(b.name)?[i]:[]);
  return [hero,{asset,hips:index('Hips'),legs,skills,upper}];
}));
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const scale=(a,n)=>a.map(v=>v*n);
const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
const norm=a=>scale(a,1/Math.max(1e-12,Math.hypot(...a)));
const mix=(a,b,u)=>a.map((v,i)=>v+(b[i]-v)*u);
const yawQ=yaw=>[0,Math.sin(yaw/2),0,Math.cos(yaw/2)];
const inverse=q=>[-q[0],-q[1],-q[2],q[3]];
const smooth=u=>{u=Math.max(0,Math.min(1,u));return u*u*(3-2*u);};
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const heading=q=>Math.atan2(2*(q[0]*q[2]+q[3]*q[1]),1-2*(q[0]*q[0]+q[1]*q[1]));
const stancePivot=(turn,gait)=>turn*(gait==='Idle'
  ? smooth((Math.abs(turn)-.20)/.60) : smooth((Math.abs(turn)-.16)/.48));
const decodedSteps=new WeakMap();

// Two world contacts, their shoe vertex indices, and nine unit quaternions.
// A self-contained step needs 110 little-endian bytes for a late joiner.
function encodeStep(start,gait,distance,hips,hipRotation,feet) {
  const bytes=new Uint8Array(110),view=new DataView(bytes.buffer);
  let offset=0;
  function small(v,k){view.setInt16(offset,Math.round(v*k),true);offset+=2;}
  hips.forEach(v=>small(v,1e4));hipRotation.forEach(v=>small(v,32767));
  for(const foot of feet){
    for(const v of foot.anchor){view.setInt32(offset,Math.round(v*1e4),true);offset+=4;}
    small(foot.pointIndex*2+foot.joint,1);small(foot.height,1e4);
    for(const q of foot.orientations)q.forEach(v=>small(v,32767));
  }
  return {start,gait,distance:Math.round(distance*1e4)/1e4,contacts:btoa(String.fromCharCode(...bytes))};
}

export function gaitStepContacts(hero,step) {
  const known=decodedSteps.get(step);
  if(known)return known;
  const setup=setups.get(hero), bytes=Uint8Array.from(atob(step.contacts),c=>c.charCodeAt(0));
  const view=new DataView(bytes.buffer);let offset=0;
  function small(k){const n=view.getInt16(offset,true)/k;offset+=2;return n;}
  const readQ=()=>norm(Array.from({length:4},()=>small(32767)));
  const hips=Array.from({length:3},()=>small(1e4)),hipRotation=readQ();
  const feet=setup.legs.map(leg=>{
    const anchor=Array.from({length:3},()=>{const v=view.getInt32(offset,true)/1e4;offset+=4;return v;});
    const id=small(1),joint=id%2,point=leg.shoe[joint][Math.floor(id/2)],height=small(1e4);
    return {anchor,joint,point,height,orientations:Array.from({length:4},readQ)};
  });
  const result={...step,hips,hipRotation,feet};
  decodedSteps.set(step,result);
  return result;
}

function reference(setup,p,time) {
  const name=p.locomotion==='Idle' && setup.skills.has(p.clip)?p.clip:p.locomotion;
  const clip=setup.asset.clips[name],start=name===p.clip?p.clipStart:p.locomotionStart;
  return sampleBones(setup.asset,clip,phase(clip,time-start,p),false,true);
}

function grounded(setup,p) {
  return p.alive && !p.airborne && (p.clip===p.locomotion || setup.skills.has(p.clip));
}

export function upperBoneNames(hero) {
  const {asset,upper}=setups.get(hero);
  return upper.map(i=>asset.bones[i].name);
}

const upperSources=new WeakMap();
function upperDuration(hero,clip) {
  const skill=Object.values(HEROES[hero]).find(s=>s?.mobile && s.clip===clip);
  return Math.min(.20,skill?skill.markers[0].frame/FPS*(clip==='Guard'?.5:1):Infinity);
}

export function upperTransitionPose(p,time) {
  const entry=p?.upperEntry;
  if(!entry || entry.clip!==p.clip || entry.start!==p.clipStart) return null;
  const weight=smooth((time-entry.start)/upperDuration(p.hero,p.clip));
  if(weight>=1)return null;
  const {asset,upper}=setups.get(p.hero),clip=asset.clips[p.clip];
  const current=localTransforms(asset,clip,phase(clip,time-p.clipStart,p)).rotations;
  let source=upperSources.get(entry);
  if(!source){
    const raw=Uint8Array.from(atob(entry.pose),c=>c.charCodeAt(0)),view=new DataView(raw.buffer);
    source=upper.map((_,j)=>norm(Array.from({length:4},(_,k)=>view.getInt16(8*j+2*k,true)/32767)));
    upperSources.set(entry,source);
  }
  const zero=p.clip==='PalmFire' && localTransforms(asset,clip,0).rotations;
  return upper.map((i,j)=>[i,zero?multiply(slerp(multiply(source[j],inverse(zero[i])),[0,0,0,1],weight),current[i]):
    slerp(source[j],current[i],weight)]);
}

// Store only the twelve upper-body rotations for the short crossfade. This
// captures an already blended source even when the next turn interrupts it.
export function updateUpperTransition(previous,p,time) {
  const setup=setups.get(p.hero),changed=p.clip!==previous.clip || p.clipStart!==previous.clipStart;
  if(!changed){
    if(p.upperEntry && time-p.clipStart>upperDuration(p.hero,p.clip)+1e-6)delete p.upperEntry;
    return;
  }
  if(p.upperEntry?.clip===p.clip && p.upperEntry.start===p.clipStart)return;
  delete p.upperEntry;
  if(!grounded(setup,p) || !grounded(setup,previous))return;
  const {asset,upper}=setup,clip=asset.clips[previous.clip];
  const outgoing=localTransforms(asset,clip,phase(clip,p.clipStart-previous.clipStart,previous)).rotations;
  for(const [i,q] of upperTransitionPose(previous,p.clipStart)??[])outgoing[i]=q;
  const bytes=new Uint8Array(upper.length*8),view=new DataView(bytes.buffer);
  upper.forEach((i,j)=>outgoing[i].forEach((v,k)=>view.setInt16(8*j+2*k,Math.round(v*32767),true)));
  p.upperEntry={clip:p.clip,start:p.clipStart,pose:btoa(String.fromCharCode(...bytes))};
}

function shoeSurface(setup,leg,footQ,toeQ) {
  const toeOffset=rotate(footQ,setup.asset.bones[leg.toe].position);
  let height=Infinity,joint=0,point;
  for(let j=0;j<2;j++){
    const [x,y,z,w]=j?toeQ:footQ;
    const a=2*(x*y+w*z), b=1-2*(x*x+z*z), c=2*(y*z-w*x), offset=j?toeOffset[1]:0;
    for(const v of leg.shoe[j]){
      const h=a*v[0]+b*v[1]+c*v[2]+offset;
      if(h<height){height=h;joint=j;point=v;}
    }
  }
  return {height,joint,point};
}

function pivotOffset(setup,leg,joint,point,footQ,toeQ) {
  return joint?add(rotate(footQ,setup.asset.bones[leg.toe].position),rotate(toeQ,point)):rotate(footQ,point);
}

// Snapshot anchors contain actual world-space shoe contacts and orientations at
// the outgoing tick. A second change captures the already solved pose.
export function captureGaitStep(previous,p,time) {
  const setup=setups.get(p.hero);
  if(!setup || !grounded(setup,p) || !grounded(setup,previous) ||
    setup.legs.some(leg=>!leg.shoe[0].length&&!leg.shoe[1].length)) return null;
  const source=sampleGaitStep(previous,previous.time)??reference(setup,previous,previous.time);
  const turn=wrap((p.bodyYaw??p.yaw)-previous.yaw);
  // The turn happens at this tick. Seed a pivoting foot at its new contact
  // before publishing it, so a stationary stance has a fixed world anchor.
  const yaw=yawQ(previous.yaw+stancePivot(turn,p.locomotion)),origin=[previous.x,previous.y,previous.z],{positions,rotations}=source;
  const feet=setup.legs.map(leg=>{
    const surface=shoeSurface(setup,leg,rotations[leg.foot],rotations[leg.toe]);
    const contact=add(positions[leg.foot],pivotOffset(setup,leg,surface.joint,surface.point,rotations[leg.foot],rotations[leg.toe]));
    const orientations=[leg.thigh,leg.shin,leg.foot,leg.toe].map(i=>multiply(yaw,rotations[i]));
    return {anchor:add(origin,rotate(yaw,contact)),joint:surface.joint,
      pointIndex:leg.shoe[surface.joint].indexOf(surface.point),height:contact[1],orientations};
  });
  const step=encodeStep(time,p.locomotion,p.locomotionDistance,positions[setup.hips],multiply(yaw,rotations[setup.hips]),feet);
  if(p.locomotion!=='Idle' && (Math.abs(turn)>.03 || Math.abs(wrap(p.yaw-(p.bodyYaw??p.yaw)))>.15 ||
    previous.gaitStep?.pivotYaw!==undefined)) step.pivotYaw=previous.yaw+stancePivot(turn,p.locomotion);
  return step;
}

function turnSegment(from,to) {
  const a=norm(from),b=norm(to),cos=dot(a,b);
  if(cos<-.999999) return norm(Math.abs(a[0])>.8?[a[1],-a[0],0,0]:[0,a[2],-a[1],0]);
  return norm([a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0],1+cos]);
}

// A moving pivot carries the feet with the pelvis. Blend the actual local
// joint orientations rather than stretching a leg toward a pre-turn footprint.
function movingPivot(setup,step,rig,elapsed) {
  const weight=smooth(elapsed/.16);
  if(weight>=1)return rig;
  const {positions,rotations}=rig,toLocal=yawQ(-step.pivotYaw),hips=setup.hips;
  const floors=setup.legs.map((leg,i)=>step.feet[i].height*(1-weight)+weight*(
    positions[leg.foot][1]+shoeSurface(setup,leg,rotations[leg.foot],rotations[leg.toe]).height));
  const oldHip=multiply(toLocal,step.hipRotation),nativeHip=rotations[hips];
  rotations[hips]=slerp(oldHip,nativeHip,weight);
  positions[hips]=mix(step.hips,positions[hips],weight);
  let floorCorrection=Infinity;
  for(const [i,leg] of setup.legs.entries()){
    let oldParent=oldHip,nativeParent=nativeHip,parent=hips;
    for(const [j,id] of [leg.thigh,leg.shin,leg.foot,leg.toe].entries()){
      const native=rotations[id],old=multiply(toLocal,step.feet[i].orientations[j]);
      const local=slerp(multiply(inverse(oldParent),old),multiply(inverse(nativeParent),native),weight);
      rotations[id]=multiply(rotations[parent],local);
      positions[id]=add(positions[parent],rotate(rotations[parent],setup.asset.bones[id].position));
      parent=id;oldParent=old;nativeParent=native;
    }
    const lowest=positions[leg.foot][1]+shoeSurface(setup,leg,rotations[leg.foot],rotations[leg.toe]).height;
    floorCorrection=Math.min(floorCorrection,lowest-floors[i]);
  }
  for(const id of [hips,...setup.legs.flatMap(l=>[l.thigh,l.shin,l.foot,l.toe])])positions[id][1]-=floorCorrection;
  return rig;
}

// Time and the actor's transform are the only inputs after capture. Stance,
// release and swing can therefore be evaluated at arbitrary render rates.
export function sampleGaitStep(p,time) {
  const setup=setups.get(p.hero);
  if(!p.gaitStep || !setup || p.gaitStep.gait!==p.locomotion || time<p.gaitStep.start || !grounded(setup,p)) return null;
  const step=gaitStepContacts(p.hero,p.gaitStep);
  const elapsed=time-step.start, duration=stepLength(step.gait);
  if(elapsed>=duration) return null;
  const rig=reference(setup,p,time),{positions,rotations}=rig;
  if(step.pivotYaw!==undefined)return movingPivot(setup,step,rig,elapsed);
  const gait=setup.asset.clips[p.locomotion],meta=gait.locomotion;
  const movement=meta?.strideMeters>0?(p.locomotionDistance-step.distance)/meta.strideMeters:0;
  const origin=[p.x,p.y,p.z];
  // For small changes the sole stays planted in world space. A turning
  // fighter pivots the stance with the body once the hips can no longer
  // absorb the turn. Rotate the anchors and all four leg bones together.
  const facing=p.bodyYaw??p.yaw;
  const turn=wrap(facing+heading(rotations[setup.hips])-heading(step.hipRotation));
  const toModel=yawQ(stancePivot(turn,p.locomotion)-facing);
  const firstSwing=step.feet[0].height>step.feet[1].height?0:1;
  const hipBlend=smooth(elapsed/.20);
  const hipPosition=mix(step.hips,positions[setup.hips],hipBlend);
  const hipRotation=slerp(multiply(toModel,step.hipRotation),rotations[setup.hips],hipBlend);
  const desired=setup.legs.map((leg,i)=>{
    const old=step.feet[i],order=firstSwing===i?0:1;
    const stance=order===1;
    const leave=p.locomotion==='Idle'? .19*order : .10*order;
    const arrive=p.locomotion==='Idle'? .25+.21*order : duration-.08*(1-order);
    const timed=smooth((elapsed-leave)/(arrive-leave));
    let progress=timed;
    if(meta?.strideMeters>0){
      const contact=(i?meta.leftContact:meta.rightContact)/meta.cycleFrames;
      const initial=(step.distance/meta.strideMeters+1-contact)%1;
      const release=Math.max(0,meta.supportFrames/meta.cycleFrames-initial);
      progress=Math.max(timed,smooth((movement-release)/Math.max(.01,1-initial-release)));
    }
    const thighOffset=rotate(hipRotation,setup.asset.bones[leg.thigh].position);
    const upper=setup.asset.bones[leg.shin].position,lower=setup.asset.bones[leg.foot].position;
    const a=Math.hypot(...upper),b=Math.hypot(...lower);
    const native=add(positions[leg.foot],pivotOffset(setup,leg,old.joint,old.point,rotations[leg.foot],rotations[leg.toe]));
    // The lighter foot follows the pelvis through the transition. Only the
    // loaded shoe can stay at a world contact; release it when the hip turns
    // or has travelled beyond a comfortable step.
    const carried=rotate(toModel,sub(old.anchor,origin));
    if (stance) {
      const separation=Math.hypot(carried[0]-native[0],carried[2]-native[2]);
      const release=Math.max(smooth((separation-.10)/.19),smooth((Math.abs(turn)-.18)/.40));
      progress=Math.max(progress,release*smooth(elapsed/.12));
    }
    const pivot=mix(carried,native,progress);
    const ids=[leg.thigh,leg.shin,leg.foot,leg.toe];
    const qs=ids.map((id,j)=>slerp(multiply(toModel,old.orientations[j]),rotations[id],progress));
    if (!stance) {
      // Interpolate this leg in joint-local space to keep the native knee
      // bend even if its previous world footprint is now behind the player.
      const weight=smooth(elapsed/.16);
      let sourceParent=step.hipRotation,targetParent=rotations[setup.hips],parent=hipRotation;
      for (const [j,id] of ids.entries()) {
        const source=old.orientations[j],target=rotations[id];
        const local=slerp(multiply(inverse(sourceParent),source),multiply(inverse(targetParent),target),weight);
        qs[j]=multiply(parent,local);
        parent=qs[j];sourceParent=source;targetParent=target;
      }
      return {leg,qs,stance,thighOffset,upper,lower,a,b,drop:0,progress:weight};
    }
    const floor=positions[leg.foot][1]+shoeSurface(setup,leg,rotations[leg.foot],rotations[leg.toe]).height;
    const nativeFloor=shoeSurface(setup,leg,qs[2],qs[3]).height;
    const lift=p.locomotion==='Idle'?.055*Math.sin(Math.PI*progress):0;
    const ankle=sub(pivot,pivotOffset(setup,leg,old.joint,old.point,qs[2],qs[3]));
    ankle[1]=old.height+(floor-old.height)*progress+lift-nativeFloor;
    const hip=add(hipPosition,thighOffset);
    const dx=hip[0]-ankle[0],dz=hip[2]-ankle[2];
    const warm=smooth(elapsed/.10)*Math.min(1,4*(1-progress));
    const reach=Math.sqrt(a*a+b*b+2*a*b*Math.cos(.43*warm))-1e-6;
    const rawDrop=hip[1]-ankle[1]-Math.sqrt(Math.max(0,reach*reach-dx*dx-dz*dz));
    const comfort=.020*warm;
    const drop=comfort>0&&Math.abs(rawDrop)<comfort?(rawDrop+comfort)**2/(4*comfort):Math.max(0,rawDrop);
    return {leg,qs,stance,ankle,thighOffset,upper,lower,a,b,drop:Math.min(.035,drop),progress};
  });
  if(desired.every(l=>l.progress>=1)) return rig;
  hipPosition[1]-=Math.max(0,...desired.map(l=>l.drop));
  positions[setup.hips]=hipPosition;
  rotations[setup.hips]=hipRotation;
  for(const {leg,qs,stance,ankle:target,thighOffset,upper,lower,a,b} of desired){
    const hip=add(hipPosition,thighOffset);
    let ankle=target;
    if (!stance) {
      const knee=add(hip,rotate(qs[0],upper));
      ankle=add(knee,rotate(qs[1],lower));
      const floorY=-shoeSurface(setup,leg,qs[2],qs[3]).height;
      if (ankle[1]>=floorY) {
        positions[leg.thigh]=hip; positions[leg.shin]=knee; positions[leg.foot]=ankle;
        positions[leg.toe]=add(ankle,rotate(qs[2],setup.asset.bones[leg.toe].position));
        rotations[leg.thigh]=qs[0]; rotations[leg.shin]=qs[1];
        rotations[leg.foot]=qs[2]; rotations[leg.toe]=qs[3];
        continue;
      }
      ankle[1]=floorY;
    }
    const direction=sub(ankle,hip),axis=norm(direction);
    const distance=Math.max(Math.abs(a-b)+1e-6,Math.min(a+b-1e-6,Math.hypot(...direction)));
    const along=(a*a+distance*distance-b*b)/(2*distance),bend=Math.sqrt(Math.max(0,a*a-along*along));
    const upperRef=rotate(qs[0],upper),lowerRef=rotate(qs[1],lower);
    const pole=sub(upperRef,scale(axis,dot(upperRef,axis)));
    const facing=rotate(hipRotation,[0,0,1]);
    const forward=norm(sub(facing,scale(axis,dot(facing,axis))));
    const forwardAgreement=smooth((dot(norm(pole),forward)+.05)/.6);
    const confidence=smooth((Math.hypot(...pole)-.00001)/.01)*
      (1-smooth(elapsed/.12)*(1-forwardAgreement));
    const normal=norm(mix(forward,norm(pole),confidence));
    const upperSolved=add(scale(axis,along),scale(normal,bend)),lowerSolved=sub(scale(axis,distance),upperSolved);
    positions[leg.thigh]=hip;
    positions[leg.shin]=add(hip,upperSolved);
    positions[leg.foot]=add(positions[leg.shin],lowerSolved);
    positions[leg.toe]=add(positions[leg.foot],rotate(qs[2],setup.asset.bones[leg.toe].position));
    rotations[leg.thigh]=multiply(turnSegment(upperRef,upperSolved),qs[0]);
    rotations[leg.shin]=multiply(turnSegment(lowerRef,lowerSolved),qs[1]);
    rotations[leg.foot]=qs[2];
    rotations[leg.toe]=qs[3];
  }
  return rig;
}

export function supportJointIndices(hero) {
  const {hips,legs}=setups.get(hero);
  return [hips,...legs.flatMap(l=>[l.thigh,l.shin,l.foot,l.toe])];
}

// Marker origins are authored in the skill's model space. Carry the point
// through the same pelvis change as the rendered spine, hands and equipment.
export function gaitAttachedPoint(player,clipName,frame,origin,time) {
  const setup=setups.get(player.hero);
  if (!setup?.skills.has(clipName) || !Number.isFinite(time) || !player.locomotion ||
      player.airborne || (player.locomotion==='Idle' && !player.gaitStep)) return origin;
  const asset=setup.asset,gait=asset.clips[player.locomotion];
  const support=sampleGaitStep(player,time) ?? (player.locomotion!=='Idle' &&
    sampleBones(asset,gait,phase(gait,time-player.locomotionStart,player),false,true));
  if (!support) return origin;
  const source=sampleBones(asset,asset.clips[clipName],frame/FPS,false,true),id=setup.hips;
  const local=rotate(inverse(source.rotations[id]),sub(origin,source.positions[id]));
  return add(support.positions[id],rotate(support.rotations[id],local));
}

export function gaitStepFinished(p,time) {
  return p.gaitStep && (time-p.gaitStep.start>=stepLength(p.gaitStep.gait) || !grounded(setups.get(p.hero),p));
}

const history=new WeakMap();
const samePose=(a,b)=>a.clip===b.clip && a.clipStart===b.clipStart && a.locomotion===b.locomotion &&
  a.locomotionStart===b.locomotionStart && a.gaitStep===b.gaitStep && a.upperEntry===b.upperEntry;

export function rememberGaitTick(p,time,visibleToEnemy) {
  let track=history.get(p);
  if(!track){track={frames:[]};history.set(p,track);}
  const previous={time,visibleToEnemy,hero:p.hero,x:p.x,y:p.y,z:p.z,yaw:p.bodyYaw??p.yaw,locomotion:p.locomotion,
    locomotionStart:p.locomotionStart,locomotionDistance:p.locomotionDistance,
    clip:p.clip,clipStart:p.clipStart,alive:p.alive,airborne:p.airborne,gaitStep:p.gaitStep,upperEntry:p.upperEntry};
  // Eight 120 Hz substeps span one 15 Hz snapshot. Older gaps keep the normal
  // snapshot interpolation, with the full current step available at its endpoint.
  if(track.frames.length===8)track.frames.shift();
  track.frames.push(previous);
  track.packets=[];
  return previous;
}

// Body facing exists during locked casts and in the air as well as on foot.
// A full gait packet already contains these headings. Otherwise send only
// the turning points of the visible actor's recent heading trajectory.
export function bodyTurnHistory(p,time,enemyView,gaitTrail) {
  const frames=history.get(p)?.frames;
  if(!frames?.length || !p.alive)return null;
  const first=frames.findLastIndex(f=>!f.alive || (enemyView && !f.visibleToEnemy))+1;
  if(first===frames.length)return null;
  const tick=Math.round(time*SIMULATION_HZ);
  const firstTick=Math.round(frames[first].time*SIMULATION_HZ);
  if(gaitTrail?.samples[0][0]===tick-firstTick)return null;
  const facing=p.bodyYaw??p.yaw, samples=[];
  for(let i=first;i<=frames.length;i++){
    const frame=frames[i];
    const age=frame ? tick-Math.round(frame.time*SIMULATION_HZ) : 0;
    const offset=frame ? Math.round(wrap(frame.yaw-facing)*1e5) : 0;
    const a=samples.at(-2),b=samples.at(-1);
    if(a && Math.abs(b[1]-a[1]-(offset-a[1])*(a[0]-b[0])/(a[0]-age))<=.51)samples.pop();
    samples.push([age,offset]);
  }
  return samples.some(row=>row[1]!==0) ? {tick,samples} : null;
}

export function displayedBodyYaw(p,previous,alpha,time,interval,historicalPose) {
  const facing=p.bodyYaw??p.yaw;
  if(historicalPose)return historicalPose.yaw;
  const packet=p.bodyTurnTrail??p.gaitTrail;
  if(packet){
    const rows=packet.samples, column=p.bodyTurnTrail ? 1 : 5;
    const lag=packet.tick-time*SIMULATION_HZ;
    const oldest=rows[0], firstYaw=facing+oldest[column]/1e5;
    if(lag>oldest[0]){
      // A lost snapshot or a legacy partial gait trail may begin mid-interval.
      // Interpolate into its first sample, never past it and back again.
      const span=interval*SIMULATION_HZ-oldest[0];
      if(previous && span>0){
        const old=previous.bodyYaw??previous.yaw;
        return firstYaw-wrap(firstYaw-old)*Math.min(1,(lag-oldest[0])/span);
      }
      return firstYaw;
    }
    if(lag>=0){
      let i=0;
      while(i+1<rows.length && lag<=rows[i+1][0])i++;
      const a=rows[i],b=rows[i+1];
      const u=b ? (a[0]-lag)/(a[0]-b[0]) : 0;
      return facing+a[column]/1e5+(b ? wrap((b[column]-a[column])/1e5)*u : 0);
    }
  }
  const old=previous?.bodyYaw??previous?.yaw;
  return previous ? facing-(1-alpha)*wrap(facing-old) : facing;
}

export function gaitHistoryFor(p,time,enemyView) {
  const track=history.get(p);
  if(!track?.frames.length || !grounded(setups.get(p.hero),p))return null;
  const cache=enemyView?1:0;
  if(track.packets[cache]!==undefined)return track.packets[cache];
  const lastHidden=track.frames.findLastIndex(f=>!grounded(setups.get(p.hero),f) || (enemyView&&!f.visibleToEnemy));
  const frames=lastHidden<0?track.frames:track.frames.slice(lastHidden+1);
  const first=frames[0];
  const facing=p.bodyYaw??p.yaw;
  const linear=first && frames.every(f=>{
    const u=(f.time-first.time)/(time-first.time);
    return samePose(f,p) && Math.abs(wrap(f.yaw-first.yaw)-u*wrap(facing-first.yaw))<1e-5 &&
      ['x','y','z','locomotionDistance'].every(k=>Math.abs(f[k]-(first[k]+u*(p[k]-first[k])))<1e-4);
  });
  if(!frames.length || linear){
    track.packets[cache]=null;return null;
  }
  const sources=[], ids=new Map(), samples=[];
  for(const f of [...frames,p]){
    let id=-1;
    if(!samePose(f,p)){
      const key=[f.clip,f.clipStart,f.locomotion,f.locomotionStart,f.gaitStep?.start,!!f.upperEntry].join('/');
      if(!ids.has(key)){
        ids.set(key,sources.length);
        sources.push([f.clip,Math.round(f.clipStart*SIMULATION_HZ),f.locomotion,
          Math.round(f.locomotionStart*SIMULATION_HZ),f.gaitStep,f.upperEntry]);
      }
      id=ids.get(key);
    }
    const row=[Math.round((time-(f.time??time))*SIMULATION_HZ),id,
      Math.round((f.x-p.x)*1e4),Math.round((f.y-p.y)*1e4),Math.round((f.z-p.z)*1e4),
      Math.round(wrap((f.bodyYaw??f.yaw)-facing)*1e5),Math.round((f.locomotionDistance-p.locomotionDistance)*1e4)];
    // Remove an interior point only if every fixed-point field reconstructs
    // within its quantization unit and the same authored pose spans all three.
    if(samples.length>=2){
      const a=samples.at(-2),b=samples.at(-1),u=(a[0]-b[0])/(a[0]-row[0]);
      if(a[1]===id && b[1]===id && b.slice(2).every((v,k)=>Math.abs(a[k+2]+(row[k+2]-a[k+2])*u-v)<=.51))
        samples.pop();
    }
    samples.push(row);
  }
  track.packets[cache]={tick:Math.round(time*SIMULATION_HZ),sources,samples};
  return track.packets[cache];
}

export function gaitHistoryPose(p,time) {
  const packet=p.gaitTrail;
  if(!packet)return null;
  const lag=packet.tick-time*SIMULATION_HZ,rows=packet.samples;
  if(lag<-.0001 || lag>rows[0][0]+.0001)return null;
  let i=0;
  while(i+1<rows.length && lag<=rows[i+1][0]+1e-6)i++;
  const a=rows[i],b=rows[i+1]??a;
  const u=a===b?0:Math.max(0,Math.min(1,(a[0]-lag)/(a[0]-b[0])));
  const v=k=>a[k]+(b[k]-a[k])*u;
  const source=a[1]===-1?null:packet.sources[a[1]];
  const arc=wrap((b[5]-a[5])/1e5);
  const facing=(p.bodyYaw??p.yaw)+a[5]/1e5+arc*u;
  return {...p,x:p.x+v(2)/1e4,y:p.y+v(3)/1e4,z:p.z+v(4)/1e4,yaw:facing,bodyYaw:facing,
    locomotionDistance:p.locomotionDistance+(a[1]===b[1]?v(6):a[6])/1e4,
    ...(source && {clip:source[0],clipStart:source[1]/SIMULATION_HZ,locomotion:source[2],
      locomotionStart:source[3]/SIMULATION_HZ,gaitStep:source[4],upperEntry:source[5]})};
}

export function displayedGaitSupport(latest,display,time,exact=gaitHistoryPose(latest,time)) {
  const p=exact??display,setup=setups.get(p.hero);
  if(!grounded(setup,p))return null;
  // Recovery is part of the Jump clip. Its terminal marker supplies the
  // outgoing pose for the entire entry blend, even when the new gait is known.
  if(p.clip===p.locomotion && p.landUntil>0 && p.clipStart>=p.landUntil &&
    p.clipStart-p.landUntil<1/SIMULATION_HZ+1e-6 && time<p.clipStart+.20)return null;
  if(exact && !exact.gaitStep && exact.locomotion===display.locomotion && exact.clip===display.clip &&
    Math.hypot(exact.x-display.x,exact.y-display.y,exact.z-display.z)<.0001 &&
    Math.abs(wrap(exact.yaw-display.yaw))<.00001 &&
    Math.abs(exact.locomotionDistance-display.locomotionDistance)<.0001)return null;
  const rig=sampleGaitStep(p,time)??(exact&&reference(setup,p,time));
  if(!rig || !exact)return rig;
  // The displayed player root already turns the whole skeleton. Preserve
  // substep translation without rotating just the pelvis away from the chest.
  const delta=rotate(yawQ(-display.yaw),[exact.x-display.x,exact.y-display.y,exact.z-display.z]);
  for(const id of supportJointIndices(p.hero)){
    rig.positions[id]=add(rig.positions[id],delta);
  }
  return rig;
}
