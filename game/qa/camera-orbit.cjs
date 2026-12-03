// Rotate in place at legal positions around the real arena and measure lens
// motion separately from the orientation commanded by the mouse.
const assert = require('node:assert/strict');
const path = require('node:path');
const THREE = require('../../characters/node_modules/three');
const {buildSync} = require('../../characters/node_modules/esbuild');
const layout = require('../../arena/dist/layout.json');
const {outputFiles} = buildSync({stdin:{contents:`
  export {createWorld} from './world.mjs';
  export {createChaseCamera} from './visuals/camera.mjs';`,
  resolveDir:path.resolve(__dirname,'..')},nodePaths:[path.resolve(__dirname,'../../characters/node_modules')],
  bundle:true,write:false,platform:'node',format:'cjs'});
const api = {exports:{}};
new Function('module','require',outputFiles[0].text)(api,require);
const world = api.exports.createWorld(layout);
const sites = [];
for (const c of layout.colliders.filter(c=>['cover','objective','overhead','breakable'].includes(c.role))) {
  for (const [sx,sz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1]]) {
    const x=c.center[0]+sx*(c.size[0]/2+.4), z=c.center[2]+sz*(c.size[2]/2+.4);
    if (world.clearWalk(x,z,x,z,.35)) sites.push([c.id,x,z]);
  }
}
for (const [x,z] of [[-14.6,1],[-20,-12],[14.6,1],[29.5,0],[0,-29.5],[29.5,29.5]]) {
  sites.push(['terrain-or-boundary',x,z]);
}
const camera = new THREE.PerspectiveCamera(55,16/9,.055,150);
const root = new THREE.Group(), model = new THREE.Group();
const player = {id:'local',hero:'genos',team:'north',alive:true,yaw:0};
let coverage=1;
const actor = {root,model,height:1.81,hero:player.hero,alive:true,
  readability:{setCameraCoverage(value) { coverage=value; }}};
const actors = new Map([[player.id,actor]]), players=[player];
const previous = new THREE.Vector3(), actual = new THREE.Vector3(), expected = new THREE.Vector3();
const report = {sites:sites.length,frames:0,worst:{},maxDirectionError:0,throughSolid:0,
  fadingFrames:0,maxCoverageChange:0};
// At body contact, test large mouse turns and reversals against the same
// screen-space reference. The player stays still. Any residual screen shift
// is parallax from a moving lens, above and beyond the mouse rotation.
report.contact = {};
const degrees = Math.PI/180;
for (const [name,x,z] of [
  ['wall',-2.85,19.3-.625-.36],['edge',30-.36,3],
  ['map-corner',30-.36,-30+.36],['vault',0,27-1.06-.36],
  ['opposite-vault',1.375+.36,-27],['wall-corner',-4.35-.26,19.3-.625-.26],
]) {
  const chase=api.exports.createChaseCamera(camera,world);
  camera.aspect=16/9; camera.updateProjectionMatrix();
  Object.assign(player,{x,y:world.heightAt(x,z),z});
  root.position.set(x,player.y,z);
  const eye=root.position.clone(); eye.y+=actor.height*.78;
  const metrics={maxStep:0,maxRadius:0,maxExtraScreenPx:0};
  report.contact[name]=metrics;
  chase.update(player,actors,players,1/60);
  for (let i=1;i<=360;i++) {
    const dy=Math.sin(i/19)*2, turn=i<=120?3:i<=240?-6:3;
    previous.copy(camera.position);
    chase.look(-turn*degrees/.0025,dy);
    chase.update(player,actors,players,1/60);
    const forward=camera.getWorldDirection(actual);
    const marker=previous.clone().addScaledVector(forward,2);
    const projected=marker.project(camera);
    metrics.maxExtraScreenPx=Math.max(metrics.maxExtraScreenPx,Math.hypot(640*projected.x,360*projected.y));
    metrics.maxStep=Math.max(metrics.maxStep,camera.position.distanceTo(previous));
    metrics.maxRadius=Math.max(metrics.maxRadius,camera.position.distanceTo(eye));
    assert.equal(world.traceSolid(eye,camera.position),null);
  }
}
report.approach = {};
for (const [name,contactX,contactZ,nx,nz] of [
  ['wall',-2.85,19.3-.625-.36,0,-1],
  ['edge',30-.36,20,-1,0],
  ['vault',0,27-1.06-.36,0,-1],
]) {
  const chase=api.exports.createChaseCamera(camera,world), previousShoulder=new THREE.Vector3();
  const metrics={maxStep:0,maxSlideParallax:0,startingRadius:0,endingRadius:0};
  report.approach[name]=metrics;
  for (let i=0;i<360;i++) {
    // Walk in from four metres, slide along the face while turning, then leave.
    const gap=Math.min(4,Math.max(0,(90-i)*.05,(i-240)*.05));
    const tangent=.65*Math.sin(Math.PI*Math.max(0,Math.min(i-90,150))/150);
    const x=contactX+nx*gap+nz*tangent,z=contactZ+nz*gap-nx*tangent;
    assert.ok(world.clearWalk(x,z,x,z,.35),`Invalid ${name} route`);
    Object.assign(player,{x,y:world.heightAt(x,z),z});
    root.position.set(x,player.y,z);
    previous.copy(camera.position);
    if (i) chase.look((i%80<40?1:-1)*3*degrees/.0025,Math.sin(i/19)*2);
    chase.update(player,actors,players,1/60);
    const radius=camera.position.distanceTo(actual.copy(root.position).addScaledVector(camera.up,actor.height*.78));
    if (!i) metrics.startingRadius=radius;
    if (i) metrics.maxStep=Math.max(metrics.maxStep,camera.position.distanceTo(previous));
    if (i>150 && i<240) {
      const residual=actual.subVectors(camera.position,previous).sub(root.position).add(previousShoulder);
      metrics.maxSlideParallax=Math.max(metrics.maxSlideParallax,residual.length());
    }
    metrics.endingRadius=radius;
    previousShoulder.copy(root.position);
  }
}
for (const aspect of [16/9,390/844]) for (const [id,x,z] of sites) {
  const chase=api.exports.createChaseCamera(camera,world);
  const hz=60, turn=Math.PI/180; // a steady 60 degrees per second
  camera.aspect=aspect;
  Object.assign(player,{x,y:world.heightAt(x,z),z});
  root.position.set(x,player.y,z);
  chase.update(player,actors,players,1/hz);
  let yaw=0,pitch=-.14;
  for (let i=0;i<720;i++) {
    const nextPitch=-.14+.52*Math.sin(i*2*Math.PI/360);
    const dx=i<360?-turn/.0025:turn/.0025,dy=(pitch-nextPitch)/.0024;
    previous.copy(camera.position);
    const previousCoverage=coverage;
    chase.look(dx,dy);
    yaw-=dx*.0025; pitch=nextPitch;
    chase.update(player,actors,players,1/hz);
    if (coverage>0 && coverage<1) report.fadingFrames++;
    report.maxCoverageChange=Math.max(report.maxCoverageChange,Math.abs(coverage-previousCoverage));
    expected.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
    report.maxDirectionError=Math.max(report.maxDirectionError,camera.getWorldDirection(actual).distanceTo(expected));
    report.throughSolid+=Number(Boolean(world.traceSolid(previous,camera.position)));
    const step=camera.position.distanceTo(previous), key=aspect>1?'landscape':'portrait';
    if (step>(report.worst[key]?.step??0)) report.worst[key]={step,id,x,z,i};
    report.frames++;
  }
}
// A large pointer delta repositions the shoulder on the input frame. Compare
// the lens to a fresh camera at its final heading to detect any delayed orbit.
function flicks() {
  const chase=api.exports.createChaseCamera(camera,world);
  camera.aspect=16/9;
  Object.assign(player,{x:0,y:world.heightAt(0,-12),z:-12,yaw:0});
  root.position.set(player.x,player.y,player.z);
  chase.update(player,actors,players,1/120);
  let yaw=0,pitch=-.14,peakTranslation=0,peakRayError=0,bodyDrivenShift=0;
  let settledPositionError=0,postInputShift=0;
  const pivot=root.position.clone();
  pivot.y+=actor.height*.78;
  const maxOrbitRadius=camera.position.distanceTo(pivot);
  for (const [i,turn] of [180,0,-170,178,-180,0,0,0,0,...Array(60).fill(0)].entries()) {
    previous.copy(camera.position);
    yaw+=turn*degrees;
    player.yaw=Math.sin(i)*Math.PI; root.rotation.y=player.yaw;
    const nextPitch=[.70,-1.02,-.14][Math.min(i,2)];
    chase.look(-turn*degrees/.0025,(pitch-nextPitch)/.0024);
    pitch=nextPitch;
    chase.getAim(); // Between render frames the client may submit an input.
    bodyDrivenShift=Math.max(bodyDrivenShift,previous.distanceTo(camera.position));
    chase.update(player,actors,players,1/120);
    const step=previous.distanceTo(camera.position);
    peakTranslation=Math.max(peakTranslation,step);
    if (!turn && i>=3) postInputShift=Math.max(postInputShift,step);
    const referenceCamera=new THREE.PerspectiveCamera(55,16/9,.055,150);
    const referenceChase=api.exports.createChaseCamera(referenceCamera,world);
    const facing={...player,yaw};
    referenceChase.update(facing,actors,[facing],1/120);
    referenceChase.look(0,(-.14-pitch)/.0024);
    referenceChase.update(facing,actors,[facing],1/120);
    settledPositionError=Math.max(settledPositionError,referenceCamera.position.distanceTo(camera.position));
    expected.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
    peakRayError=Math.max(peakRayError,camera.getWorldDirection(actual).distanceTo(expected));
  }
  return {peakTranslation,peakRayError,betweenRenderShift:bodyDrivenShift,maxOrbitRadius,settledPositionError,postInputShift};
}
report.flicks=flicks();
console.log(JSON.stringify(report,null,2));
if (!process.argv.includes('--measure')) {
  assert.ok(report.maxDirectionError<1e-10);
  assert.equal(report.throughSolid,0);
  assert.ok(report.flicks.maxOrbitRadius>1.5 && report.flicks.peakTranslation<=2*report.flicks.maxOrbitRadius &&
    report.flicks.peakRayError<1e-10 && report.flicks.betweenRenderShift<1e-8 &&
    report.flicks.settledPositionError<1e-8 && report.flicks.postInputShift<1e-8,
    'Shoulder movement exceeded the orbit diameter or continued after the turn');
  for (const [site,m] of Object.entries(report.contact)) {
    assert.ok(m.maxStep<1e-8 && m.maxExtraScreenPx<.01,`${site} unexpectedly shifted the view at contact`);
  }
  for (const [site,m] of Object.entries(report.approach)) {
    assert.ok(m.maxStep<.23 && m.maxSlideParallax<.003,`${site} jumped during approach or strafe`);
    assert.ok(m.startingRadius>1.5 && m.endingRadius>1.5,`${site} did not restore shoulder framing`);
  }
  assert.ok(report.fadingFrames>0 && report.maxCoverageChange<.25,'Local avatar popped across the near camera');
  for (const {step} of Object.values(report.worst)) assert.ok(step<.09,`one-degree turn moved lens ${step}m`);
}
