import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createWorld} from './world.mjs';
import {createActors, TEAM_COLOR} from './visuals/actors.mjs';
import {createFootObstacles} from './visuals/foot-clearance.mjs';
import {createChaseCamera} from './visuals/camera.mjs';
import {createBattleEffects} from './visuals/effects.mjs';
import {createGroundParticles} from './visuals/ground-particles.mjs';
import {previewSkill} from './skill-targeting.mjs';
import {createSkillPreview} from './visuals/skill-preview.mjs';
import {loadEnvironment, setEnvironment} from './visuals/environment.mjs';
import {createArenaReflection} from './visuals/reflection-environment.mjs';
import {loadEnvironmentMaterialsV2} from './visuals/environment-materials-v2.mjs';
import {assetURL} from './asset-version.mjs';
import {rendererClass,renderBudget} from './graphics-profile.mjs';
import {loadArenaDetail} from './visuals/arena-detail.mjs';

async function json(url) {
  const response = await fetch(assetURL(url));
  if (!response.ok) throw new Error(`资源读取失败 ${url} (${response.status})`);
  return response.json();
}

function releaseAssets(roots) {
  const disposed = new Set();
  function dispose(item) {
    if (item && !disposed.has(item)) { disposed.add(item); item.dispose(); }
  }
  for (const root of roots) root.traverse(n => {
    dispose(n.geometry); dispose(n.skeleton);
    for (const m of [].concat(n.material || [])) {
      if (disposed.has(m)) continue;
      for (const v of Object.values(m)) if (v?.isTexture) { if (!disposed.has(v)) v.source.data?.close?.(); dispose(v); }
      dispose(m);
    }
  });
}

export function createSnapshotPlayback(delay = 0.05) {
  let snapshots = [], clock = 0, arrivedAt = 0, playhead, snapshotInterval = delay/2, jitter = 0;
  return {
    reset() { snapshots = []; clock = arrivedAt = jitter = 0; playhead = undefined; snapshotInterval = delay/2; },
    sample(snapshot, dt) {
      const step = Math.max(0, Math.min(dt || 0,0.25));
      clock += step;
      const latest = snapshots.at(-1);
      if (!latest || snapshot.time < latest.time) {
        snapshots = [snapshot];
        playhead = snapshot.time-delay;
        arrivedAt = clock;
        snapshotInterval = delay/2; jitter = 0;
      } else if (snapshot.time > latest.time) {
        const elapsed = snapshot.time-latest.time;
        snapshotInterval = THREE.MathUtils.lerp(snapshotInterval,elapsed,0.15);
        jitter = Math.max(Math.abs(clock-arrivedAt-elapsed),jitter*0.95);
        snapshots.push(snapshot);
        arrivedAt = clock;
      } else if (snapshot !== latest) {
        snapshots[snapshots.length-1] = snapshot;
      }
      // Keep a continuous server clock between SSE arrivals. Small clock-rate
      // corrections absorb arrival jitter without restarting an interpolation.
      const bufferDelay = THREE.MathUtils.clamp(2*snapshotInterval+jitter,1/30,0.75);
      const target = snapshot.time + clock-arrivedAt-bufferDelay;
      const lag = target-playhead;
      const rate = THREE.MathUtils.clamp(1+2*lag,0.95,1.05+Math.min(1,Math.max(0,lag-0.75)));
      playhead = Math.min(snapshot.time,playhead+step*rate);
      while (snapshots.length > 2 && snapshots[1].time <= playhead) snapshots.shift();
      const previous = snapshots[0], current = snapshots[1] || previous;
      const time = Math.max(previous.time,playhead);
      const interval = current.time-previous.time;
      return {previous,current,time,alpha:interval > 0 ? THREE.MathUtils.clamp((time-previous.time)/interval,0,1) : 1,
        buffered:snapshots.length,bufferDelay};
    },
  };
}

function createProps(scene, map, layout, modules, camera, renderer, world, environment) {
  const entries = layout.replaceables.map(r => ({...r,
    key:r.node.toLowerCase(),
    originals:(r.nodes ?? [r.node]).map(name=>map.getObjectByName(name)).filter(Boolean),
  }));
  let lastSnapshot, stateRecords = new Map();
  const items = new Map();
  const plane = new THREE.PlaneGeometry(1,1), backing = new THREE.MeshBasicMaterial({color:0x193832});
  const colors = Object.fromEntries(Object.entries(TEAM_COLOR).map(([team,color]) =>
    [team,new THREE.MeshBasicMaterial({color})]));
  const bars = new Map();
  const barView = new THREE.Vector3();
  const viewport = new THREE.Vector2();
  function baseBar(base) {
    let bar = bars.get(base.team);
    if (!bar) {
      const root = new THREE.Group(), border = new THREE.Mesh(plane,backing);
      const hp = new THREE.Mesh(plane,colors[base.team]);
      border.scale.set(1.65,0.13,1);
      const flag = new THREE.Mesh(plane,colors[base.team]);
      flag.scale.setScalar(0.15); flag.rotation.z = Math.PI/4; flag.position.y = 0.22;
      root.add(border,hp,flag); scene.add(root);
      bar = {root,hp}; bars.set(base.team,bar);
    }
    const ratio = THREE.MathUtils.clamp(base.hp/base.maxHp,0,1);
    bar.root.visible = ratio > 0;
    bar.root.position.set(base.x,base.y+2.39,base.z);
    bar.hp.scale.set(1.58*ratio,0.076,1);
    bar.hp.position.set(-0.79*(1-ratio),0,0.005);
  }
  function billboard() {
    const widthFraction = Math.min(.13,112/Math.max(1,renderer.getSize(viewport).x));
    for (const {root} of bars.values()) {
      if (!root.visible) continue;
      const depth = -barView.copy(root.position).applyMatrix4(camera.matrixWorldInverse).z;
      root.visible = depth>camera.near;
      root.quaternion.copy(camera.quaternion);
      const visibleWidth = 2*Math.max(0,depth)/camera.projectionMatrix.elements[0];
      root.scale.setScalar(Math.min(1,widthFraction*visibleWidth/1.65));
    }
  }
  function update(snapshot, time) {
    for (const base of snapshot.bases) baseBar(base);
    if (snapshot !== lastSnapshot) {
      stateRecords = new Map([...snapshot.bases,...(snapshot.crates ?? []),...(snapshot.woodCover ?? [])]
        .map(record=>[record.id.toLowerCase(),record]));
      lastSnapshot = snapshot;
    }
    for (const r of entries) {
      const record = stateRecords.get(r.key);
      let state = record?.state || 'intact', transition;
      if (r.state && state !== r.state) {
        // A snapshot can carry more than one hit. Walk back from its final
        // grade to the one that has reached the interpolated display clock.
        for (let i=(snapshot.events?.length ?? 0)-1; i>=0; i--) {
          const event=snapshot.events[i];
          if (event.kind!=='wood_state' || event.target!==r.node || event.to!==state) continue;
          if (event.time<=time) { transition=event; break; }
          state=event.from ?? r.state;
        }
      }
      if (state !== r.state) {
        for (const id of r.colliderIds ?? [r.colliderId]) world.setColliderEnabled(id, r.states[state].collisionEnabled);
        if (r.mixer) { r.mixer.stopAllAction(); r.mixer.uncacheRoot(r.visual); r.mixer=null; }
        r.visual?.removeFromParent(); r.visual=null;
        for (const original of r.originals) original.visible = state === 'intact';
        if (state !== 'intact') {
          r.visual = modules.get(r.states[state].assetId).clone();
          r.visual.traverse(n => { if (n.isMesh) n.castShadow = n.receiveShadow = true; });
          r.visual.position.fromArray(r.position);
          r.visual.rotation.y = r.yawDegrees * Math.PI / 180;
          scene.add(r.visual);
          const clip=r.visual.animations.find(a=>a.name==='damage.transition');
          if (clip && transition && time-transition.time<clip.duration) {
            r.mixer = new THREE.AnimationMixer(r.visual);
            const action=r.mixer.clipAction(clip);
            action.setLoop(THREE.LoopOnce,1); action.clampWhenFinished=true; action.play();
            r.animationStart=transition.time; r.animationEnd=r.animationStart+clip.duration;
          }
        }
        r.state = state;
        environment.setPropVisual(r.node,r.visual ?? r.originals[0]);
        renderer.shadowMap.needsUpdate = true;
      }
      if (r.mixer) {
        if (time>=r.animationEnd) {
          // The authored rest transform is the settled pose of every damaged variant.
          r.mixer.stopAllAction(); r.mixer.uncacheRoot(r.visual); r.mixer=null;
          renderer.shadowMap.needsUpdate = true;
        } else {
          const age=time-r.animationStart;
          if (r.mixer.time===age) continue;
          renderer.shadowMap.needsUpdate = true;
          r.mixer.setTime(age);
        }
        environment.setPropVisual(r.node,r.visual);
      }
    }
    const present = new Set();
    for (const item of snapshot.resources || []) {
      if (!item.active) continue;
      present.add(item.id);
      let n = items.get(item.id);
      if (!n) { n = modules.get(item.kind).clone(); items.set(item.id,n); scene.add(n); }
      n.position.set(item.x,item.y + 0.16 + 0.06*Math.sin(time*3),item.z); n.rotation.y = time*1.9;
    }
    for (const [id,n] of items) if (!present.has(id)) { n.removeFromParent(); items.delete(id); }
  }
  function reset() {
    lastSnapshot=undefined; stateRecords.clear();
    for (const r of entries) {
      if (r.mixer) {r.mixer.stopAllAction(); r.mixer.uncacheRoot(r.visual); r.mixer=null;}
      r.visual?.removeFromParent(); r.visual=null; r.state=undefined;
      for (const original of r.originals) original.visible=true;
      environment.setPropVisual(r.node,r.originals[0]);
      for (const id of r.colliderIds ?? [r.colliderId]) world.setColliderEnabled(id,r.states.intact.collisionEnabled);
    }
    for (const node of items.values()) node.removeFromParent();
    items.clear();
    for (const bar of bars.values()) bar.root.visible=false;
  }
  return {update,billboard,reset,dispose() { reset(); for (const m of [plane,backing,...Object.values(colors)]) m.dispose(); }};
}

export async function createScene(canvas,{onProgress,getFrameLimit=()=>120,getQuality=()=>'auto'}={}) {
  const powerPreference='high-performance';
  const renderer = new THREE.WebGLRenderer({canvas,antialias:true,powerPreference});
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(55,1,0.055,150);
  const manager = new THREE.LoadingManager().setURLModifier(assetURL);
  const loader = new GLTFLoader(manager), loaded = [], heroes = new Map(), assets = new Map(), modules = new Map();
  let layout, map, effects, scenery, environmentMaterials, detail;
  try {
    onProgress?.('读取青溪茶埠',0);
    const [l,characterData,fx] = await Promise.all([json('/arena/layout.json'),json('/models/manifest.json'),json('/effects/manifest.json')]);
    layout = l; effects = fx;
    const states = new Set(['coin','power-crystal']);
    for (const r of layout.replaceables) for (const [state,data] of Object.entries(r.states)) if (state !== 'intact') states.add(data.assetId);
    const count = 4 + characterData.characters.length + Object.keys(fx.assets).length + states.size;
    let completed = 0;
    function reportLoaded() {
      completed++;
      onProgress?.(`载入对战资源 ${completed}/${count}`,completed/count);
    }
    async function load(path) {
      const gltf = await loader.loadAsync(path);
      loaded.push(gltf.scene);
      reportLoaded();
      return gltf;
    }
    const results = await Promise.allSettled([
      load('/arena/arena.glb').then(g => {map = g.scene;}),
      loadEnvironment(loader,loaded,{includeWallDetails:false}).then(environment => {scenery = environment; reportLoaded();}),
      loadArenaDetail(loader,loaded).then(kit => {detail=kit; reportLoaded();}),
      loadEnvironmentMaterialsV2(renderer,{manager}).then(pack => {environmentMaterials = pack; reportLoaded();}),
      ...characterData.characters.map(async definition => heroes.set(definition.id,{definition,asset:await load('/'+definition.model)})),
      ...Object.entries(fx.assets).map(async ([key,a]) => assets.set(key,(await load('/effects/'+a.url)).scene)),
      ...Array.from(states,async id => {
        const gltf=await load(`/arena/modules/${id}.glb`);
        gltf.scene.animations=gltf.animations;
        modules.set(id,gltf.scene);
      }),
    ]);
    const failed = results.find(x => x.status === 'rejected');
    if (failed) throw failed.reason;
  } catch (err) {
    environmentMaterials?.dispose();
    scenery?.textures.forEach(texture => texture.dispose());
    releaseAssets(loaded); renderer.dispose(); throw err;
  }

  renderer.shadowMap.enabled = true; renderer.shadowMap.autoUpdate = false;
  map.traverse(n => { if (n.isMesh) n.castShadow = n.receiveShadow = true; });
  scene.add(map);
  const environment = setEnvironment(scene,map,scenery,renderer,loaded,THREE,layout.bounds,detail);
  const reflection = createArenaReflection(renderer,scene);
  scene.environment = reflection.texture;
  renderer.shadowMap.needsUpdate = true;
  const world = createWorld(layout);
  const props = createProps(scene,map,layout,modules,camera,renderer,world,environment);
  const participants = createActors(scene,heroes,camera,effects.heroes.cowboy?.RollingCask,createFootObstacles(world,layout));
  const warmGroup = new THREE.Group();
  warmGroup.name = 'Preloaded character and prop materials';
  scene.add(warmGroup);
  const warmActors = createActors(warmGroup,heroes,camera);
  const fx = createBattleEffects(scene,effects,assets,world.heightAt,world);
  const groundParticles = createGroundParticles(scene,world);
  const chase = createChaseCamera(camera,environment.cameraWorld(world));
  let prev, curr, latestSnapshot, displaySnapshot, playbackTime = 0, bufferedSnapshots = 0;
  const playback = createSnapshotPlayback();
  let renderedFrames = 0, lastRenderTime = 0, frameCpuMs = 0, fps = 0;
  let fpsWindowStart = 0, fpsWindowFrames = 0;
  const context = renderer.getContext();
  const debugInfo = context.getExtension('WEBGL_debug_renderer_info');
  const gpu = debugInfo ? context.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : context.getParameter(context.RENDERER);
  const deviceClass = debugInfo ? rendererClass(gpu) : 'other';
  function resetFrameRate() { fpsWindowStart=0; fpsWindowFrames=0; fps=0; }
  let preview, previewSlot=null, lastPreviewSnapshot;
  const move={mx:0,mz:0}, lastAim={};
  function setSkillPreview(slot,input) {
    if (!slot || slot!==previewSlot || move.mx!==(input?.mx||0) || move.mz!==(input?.mz||0)) lastPreviewSnapshot=null;
    previewSlot=slot; move.mx=input?.mx||0; move.mz=input?.mz||0;
    if (!slot) preview?.hide();
  }
  function updatePreview(me,time) {
    if (!me?.alive || curr.phase!=='playing') { setSkillPreview(null); return; }
    // After button release the server owns the chosen point, but the cowboy
    // can still walk. Keep the cue tied to that point through the windup.
    const cast=me.castState;
    const committed=cast?.clip==='BottleLob' && time<cast.activeAt && Number.isFinite(cast.aimX);
    const slot=previewSlot ?? (committed ? 'primary' : null);
    if (!slot) { preview?.hide(); lastPreviewSnapshot=null; return; }
    const aim=previewSlot ? chase.getAim(slot) : {yaw:me.yaw,aimX:cast.aimX,aimY:cast.aimY,aimZ:cast.aimZ};
    if (lastPreviewSnapshot===curr && lastAim.slot===slot && lastAim.yaw===aim.yaw &&
        lastAim.aimX===aim.aimX && lastAim.aimY===aim.aimY && lastAim.aimZ===aim.aimZ &&
        lastAim.x===me.x && lastAim.y===me.y && lastAim.z===me.z) return;
    lastPreviewSnapshot=curr; Object.assign(lastAim,aim,{slot,x:me.x,y:me.y,z:me.z});
    preview??=createSkillPreview(scene,world);
    preview.draw(previewSkill({hero:me.hero,slot,player:me,aim,committed:committed && !previewSlot,move,world,
      players:displaySnapshot.players,zones:displaySnapshot.zones,time}));
  }
  let prevPlayers = new Map(), prevShots = new Map();
  function reset() {
    resetFrameRate();
    prev = curr = latestSnapshot = displaySnapshot = null;
    playback.reset(); playbackTime = 0; bufferedSnapshots = 0;
    setSkillPreview(null);
    participants.clear(); props.reset(); fx.clear(); groundParticles.clear(); chase.reset();
  }
  function resize() {
    const width = Math.max(1, canvas.clientWidth), height = Math.max(1, canvas.clientHeight);
    const ratio = Math.min(globalThis.devicePixelRatio || 1,1.5,Math.sqrt(renderBudget(getQuality(),deviceClass)/(width*height)));
    renderer.setPixelRatio(ratio); renderer.setSize(width,height,false);
    camera.aspect = width/height; camera.updateProjectionMatrix();
  }
  resize();
  const culling = new Map();
  try {
    onProgress?.('预热英雄、技能与材质',1);
    environmentMaterials.apply(scene);
    for (const template of modules.values()) environmentMaterials.apply(template);
    const warmPlayers = [...heroes.keys()].map((hero,index) => ({
      id:`preload-${hero}`,hero,team:index%2 ? 'north' : 'south',
      x:(index-1.5)*1.1,y:0,z:0,yaw:0,alive:true,hp:100,maxHp:100,
      clip:'Idle',clipStart:0,locomotion:'Idle',locomotionStart:0,
    }));
    warmActors.update(warmPlayers,new Map(),1,0,warmPlayers[0].id);
    warmActors.billboard();
    for (const template of modules.values()) {
      const node = template.clone();
      node.position.set(0,0,0);
      warmGroup.add(node);
    }
    preview = createSkillPreview(scene,world);
    for (const player of warmPlayers) for (const slot of ['primary','shift','e','q']) {
      preview.draw(previewSkill({hero:player.hero,slot,player,
        aim:{yaw:0,aimX:player.x,aimY:1,aimZ:12},move:{mx:0,mz:1},world,players:warmPlayers,zones:[]}));
    }
    scene.traverse(node => {
      if (!node.isMesh) return;
      culling.set(node,node.frustumCulled);
      node.frustumCulled = false;
    });
    await fx.warmup(renderer,camera);
    preview.hide();
    warmGroup.visible = false;
    renderer.shadowMap.needsUpdate = true;
  } catch (err) {
    participants.dispose(); warmActors.dispose(); props.dispose(); fx.dispose(); groundParticles.dispose(); preview?.dispose(); scene.clear();
    environment.dispose(); reflection.dispose(); environmentMaterials.dispose(); releaseAssets(loaded); renderer.dispose();
    throw err;
  } finally {
    for (const [node,enabled] of culling) node.frustumCulled=enabled;
  }
  return {
    // Hidden tabs skip rendering while the room advances. Rejoin its current
    // clock before the first visible frame, retaining the player's look angles.
    resumePlayback() { playback.reset(); },
    update(snapshot,playerId,dt) {
      if (!snapshot) { if (curr) reset(); return; }
      const frameStart = performance.now();
      if (latestSnapshot && snapshot.time < latestSnapshot.time) reset();
      const sample = playback.sample(snapshot,dt);
      if (sample.previous !== prev) {
        prev = sample.previous;
        prevPlayers = new Map(prev.players.map(p => [p.id,p]));
        prevShots = new Map((prev.projectiles || []).map(s => [s.id,s]));
      }
      if (sample.current !== curr || snapshot !== latestSnapshot) {
        curr = sample.current; latestSnapshot = snapshot;
        // A delayed visual sample cannot restore an opponent or event that the
        // newest authority snapshot has removed from this viewer's vision.
        const visible = new Set(snapshot.players.map(player => player.id));
        const events = new Set(snapshot.events.map(event => event.id));
        displaySnapshot = curr === snapshot ? curr : {...curr,
          players:curr.players.filter(player => visible.has(player.id)),
          projectiles:(curr.projectiles || []).filter(shot => visible.has(shot.source) &&
            (!shot.target || visible.has(shot.target))),
          zones:(curr.zones || []).filter(zone => visible.has(zone.source)),
          events:curr.events.filter(event => events.has(event.id))};
      }
      const {alpha,time} = sample;
      playbackTime = time; bufferedSnapshots = sample.buffered;
      environment.update(time);
      props.update(curr,time);
      participants.update(displaySnapshot.players,prevPlayers,alpha,time,playerId,curr.time-prev.time);
      const local = displaySnapshot.players.find(p => p.id === playerId);
      environment.setGrassViewer(local,!!local && !!world.grassAt(local.x,local.z));
      const root = local && participants.actors.get(local.id)?.root;
      const renderedLocal = root ? {...local,x:root.position.x,y:root.position.y,z:root.position.z,yaw:root.rotation.y} : local;
      const me = playerId == null ? displaySnapshot.players[0] : renderedLocal;
      if (me) chase.update(me,participants.actors,displaySnapshot.players,dt);
      props.billboard();
      if (previewSlot || lastPreviewSnapshot || renderedLocal?.castState?.clip==='BottleLob') updatePreview(renderedLocal,time);
      participants.billboard();
      fx.update(displaySnapshot,prevShots,prev.time,time,participants.actors,prevPlayers);
      groundParticles.update(displaySnapshot,participants.actors,time,dt);
      renderer.render(scene,camera);
      lastRenderTime = performance.now();
      frameCpuMs = lastRenderTime-frameStart;
      renderedFrames++;
      if (!fpsWindowStart) fpsWindowStart=lastRenderTime;
      else fpsWindowFrames++;
      if (lastRenderTime-fpsWindowStart >= 1000) {
        fps = 1000*fpsWindowFrames/(lastRenderTime-fpsWindowStart);
        fpsWindowStart=lastRenderTime;
        fpsWindowFrames=0;
      }
    },
    look: chase.look, getAim: chase.getAim, setSkillPreview, resize, resetFrameRate,
    setGrassFade:environment.setGrassFade,
    stats: () => ({actors:participants.actors.size,effects:fx.count(),calls:renderer.info.render.calls,
      triangles:renderer.info.render.triangles, grass:environment.grassStats(), camera:chase.stats(), width:canvas.width, height:canvas.height,
      renderedFrames,lastRenderTime,frameCpuMs,fps,targetFps:getFrameLimit(),renderPixelRatio:renderer.getPixelRatio(),
      gpu,gpuUnmasked:Boolean(debugInfo),powerPreference,deviceClass,
      playbackTime,snapshotTime:latestSnapshot?.time,bufferedSnapshots,environmentMaterials:environmentMaterials.stats,
      environmentDetail:environment.detailStats}),
    dispose() {
      participants.dispose(); warmActors.dispose(); props.dispose(); fx.dispose(); groundParticles.dispose(); preview?.dispose(); scene.clear();
      environment.dispose(); reflection.dispose(); environmentMaterials.dispose(); releaseAssets(loaded); renderer.dispose();
    },
  };
}
