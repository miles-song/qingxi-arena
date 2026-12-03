import {createFireVolumeMaterial,createFireCurlMaterial,createIncinerateBands} from './incinerate-volume.mjs';
import {fireSculpt} from './incinerate-sculpt.mjs';

/**
 * Continuous, world-scaled fire shared by the workshop and match renderer.
 * The authority supplies the advancing front distance in a match.
 */
export function createIncinerateFlame({THREE}) {
  const root = new THREE.Group();
  root.name = 'incinerate-continuous-flame';
  const forward = new THREE.Vector3(0,0,1);
  const direction = new THREE.Vector3();
  const inverse = new THREE.Quaternion();
  const geometry = new THREE.BoxGeometry(2,2,1);
  geometry.translate(0,0,.5);
  const uniforms = {time:{value:0},opacity:{value:1},
    beamOrigin:{value:new THREE.Vector3()},beamAxis:{value:new THREE.Vector3()},beamReach:{value:0}};
  const materials = [];
  function volume(name, impact=false) {
    const mat = createFireVolumeMaterial(THREE,{
      ...uniforms,flameLength:{value:1},radius:{value:.62},
    },impact);
    materials.push(mat);
    const mesh = new THREE.Mesh(geometry,mat);
    mesh.name = name;
    mesh.frustumCulled = false;
    return mesh;
  }
  function size(mesh, radius, length) {
    mesh.scale.set(radius,radius,length);
    mesh.material.uniforms.radius.value = radius;
    mesh.material.uniforms.flameLength.value = length;
  }
  const jet = new THREE.Group();
  jet.name = 'rolling-fire-column';
  const body = volume('white-hot-fire-volume');
  jet.add(body);
  const curlGeometry = new THREE.BufferGeometry();
  curlGeometry.setAttribute('position',new THREE.Float32BufferAttribute(fireSculpt.positions,3));
  curlGeometry.setAttribute('uv',new THREE.Float32BufferAttribute(fireSculpt.uv,2));
  curlGeometry.setAttribute('curlStart',new THREE.Float32BufferAttribute(fireSculpt.curlStart,1));
  curlGeometry.setIndex(fireSculpt.indices);
  const textureBytes = Uint8Array.from(atob(fireSculpt.textureRGBA),c=>c.charCodeAt(0));
  const fireTexture = new THREE.DataTexture(textureBytes,fireSculpt.textureSize,fireSculpt.textureSize);
  fireTexture.magFilter = fireTexture.minFilter = THREE.LinearFilter;
  fireTexture.needsUpdate = true;
  const curlMaterial = createFireCurlMaterial(THREE,{
    ...body.material.uniforms,fireMap:{value:fireTexture},
  });
  materials.push(curlMaterial);
  const curls = new THREE.Mesh(curlGeometry,curlMaterial);
  curls.name = 'rolling-fire-tongues';
  curls.renderOrder = 1;
  curls.frustumCulled = false;
  jet.add(curls);
  const bands = createIncinerateBands(THREE,body.material.uniforms);
  materials.push(bands.material);
  jet.add(bands);
  root.add(jet);
  const feeders = ['R','L'].map(side => {
    const socket = new THREE.Object3D();
    socket.name = `palm-${side}-fire-throat`;
    root.add(socket);
    return socket;
  });
  const flare = volume('first-wall-fire-bloom',true);
  flare.renderOrder = 2;
  root.add(flare);
  return {
    root,
    update({left,right,end,time,frontDistance,opacity=1,wall=false,blockedImpact}) {
      root.position.copy(left).lerp(right,.5);
      direction.copy(end).sub(root.position);
      const distance = blockedImpact ? 0 : direction.length();
      const reach = Math.min(distance,Math.max(0,frontDistance));
      jet.visible = reach > .001;
      for (const mesh of feeders) mesh.visible = jet.visible;
      flare.visible = Boolean(blockedImpact) || (wall && jet.visible && reach >= distance-.015);
      root.visible = opacity > 0 && (jet.visible || flare.visible);
      if (!root.visible) return;
      uniforms.time.value = time;
      uniforms.opacity.value = opacity;
      if (blockedImpact) {
        root.position.copy(blockedImpact.position);
        root.quaternion.setFromUnitVectors(forward,direction.copy(blockedImpact.direction).normalize());
      } else {
        root.quaternion.setFromUnitVectors(forward,direction.multiplyScalar(1/distance));
        inverse.copy(root.quaternion).invert();
        // The adjacent apertures feed the same volume from their midpoint.
        size(body,Math.min(.62,.10+reach*.55),reach);
        feeders.forEach((socket,index) =>
          socket.position.copy(index===0?right:left).sub(root.position).applyQuaternion(inverse));
      }
      const depth = blockedImpact ? .12 : Math.min(.28,distance);
      const age = Math.max(0,time-distance/60);
      const radius = blockedImpact ? .20 : Math.min(.62,.25+age*5);
      flare.position.set(0,0,distance-depth);
      size(flare,radius,depth);
      uniforms.beamAxis.value.copy(forward).applyQuaternion(root.quaternion);
      uniforms.beamOrigin.value.copy(root.position);
      uniforms.beamReach.value = blockedImpact ? depth : reach;
      if (blockedImpact) uniforms.beamOrigin.value.addScaledVector(uniforms.beamAxis.value,-depth);
      root.userData.flame = {
        left:left.toArray(),right:right.toArray(),elapsed:time,reach,distance,wall:flare.visible,
      };
    },
    dispose() {
      root.removeFromParent();
      geometry.dispose();
      curlGeometry.dispose();
      bands.geometry.dispose();
      fireTexture.dispose();
      for (const mat of materials) mat.dispose();
    },
  };
}

/** Offline, random-access VFX preview. All times are 60 fps authored frames. */
export async function createEffectPreview({ THREE, loader, scene, baseURL = '/effects/', groundY = () => 0 }) {
  const rootURL = new URL(baseURL, globalThis.location?.href || import.meta.url);
  const response = await fetch(new URL('manifest.json', rootURL));
  if (!response.ok) throw new Error(`读取特效清单失败 (${response.status})`);
  const manifest = await response.json();
  const entries = await Promise.all(Object.entries(manifest.assets).map(async ([key, asset]) => {
    const loaded = await loader.loadAsync(new URL(asset.url, rootURL).href);
    return [key, loaded.scene];
  }));
  const templates = new Map(entries);
  const layer = new THREE.Group();
  layer.name = 'Skill effects';
  scene.add(layer);
  let timeline;
  let instances = [];
  const v = new THREE.Vector3();
  const s = new THREE.Vector3();

  function setClip(hero, id) {
    timeline = manifest.heroes[hero]?.[id];
    if (!timeline) throw new Error(`没有特效时间轴 ${hero}/${id}`);
    for (const instance of instances) instance.flame?.dispose();
    layer.clear();
    instances = timeline.cues.filter(cue =>
      !(cue.asset === 'muzzle' && cue.id.startsWith('beam_on-')) &&
      !cue.id.startsWith('beam_off-')).map(cue => {
      const flame = cue.asset === 'beam' ? createIncinerateFlame({THREE}) : null;
      const node = flame ? flame.root : templates.get(cue.asset).clone();
      node.visible = false;
      node.name = cue.id;
      layer.add(node);
      return {cue,node,flame};
    });
  }

  function update(frame, sampleSocket, enabled = true) {
    layer.visible = enabled;
    if (!enabled) return [];
    const active = [];
    const samples = new Map();
    function position(socket, atFrame) {
      const key = `${socket}@${atFrame}`;
      if (!samples.has(key)) samples.set(key, sampleSocket(socket, atFrame).clone());
      return samples.get(key);
    }
    for (const {cue, node, flame} of instances) {
      node.visible = frame >= cue.start && frame < cue.end+(flame?11:0);
      if (!node.visible) continue;
      if (flame) {
        const left = position('palm.L',frame), right = position('palm.R',frame);
        const end = left.clone().lerp(right,.5).add(v.set(0,0,15));
        flame.update({left,right,end,time:(frame-cue.start)/60,
          frontDistance:Math.max(0,frame-cue.start),
          opacity:Math.min(1,(cue.end+11-frame)/11)});
        active.push({id:cue.id,asset:cue.asset,space:cue.space,socket:cue.socket,
          position:node.position.toArray(),rotation:node.rotation.toArray().slice(0,3)});
        continue;
      }
      const atFrame = cue.space === 'attached' ? frame : cue.anchor;
      const age = frame - cue.start;
      const t = age / (cue.end - cue.start);
      const p = node.position.copy(position(cue.socket, atFrame));
      if (cue.second) p.lerp(position(cue.second, atFrame), .5);
      if (cue.ground) p.y = groundY(p.x + (cue.offset?.[0] || 0), p.z + (cue.offset?.[2] || 0));
      if (cue.offset) p.add(v.fromArray(cue.offset));
      node.rotation.set(0, (cue.yaw || 0) * Math.PI / 180, 0);
      let scale = cue.scale || 1;
      s.set(1,1,1);
      switch (cue.motion) {
        case 'arcGround': {
          const ground = groundY(p.x + cue.travel[0], p.z + cue.travel[2]);
          p.y = p.y*(1-t) + (ground+.08)*t;
          node.rotation.x = cue.spin*t;
        }
        // The grounded arc shares longitudinal travel and parabolic lift with an air shot.
        case 'flight':
          p.addScaledVector(v.fromArray(cue.travel),t);
          p.y += 4*cue.height*t*(1-t);
          if (cue.pitchEnd != null) {
            const progress = THREE.MathUtils.smoothstep(age,0,cue.pitchFrames || cue.end-cue.start);
            node.rotation.x = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(cue.pitchStart || 0,cue.pitchEnd,progress));
          }
          break;
        case 'roll':
          p.addScaledVector(v.fromArray(cue.travel),t);
          node.rotation.x = t * Math.hypot(...cue.travel) / cue.radius;
          break;
        case 'transfer':
          v.copy(position(cue.targetSocket,cue.targetFrame));
          v.y = groundY(v.x+cue.targetOffset[0],v.z+cue.targetOffset[2]);
          v.add(s.fromArray(cue.targetOffset)); s.set(1,1,1);
          p.lerp(v,t); p.y += .13*Math.sin(Math.PI*t);
          break;
        case 'burst': scale *= (.43+1.1*Math.sin(t*Math.PI*.8))*(1-Math.pow(t,4)); break;
        case 'wave': scale *= (.27+1.13*t); s.y = 1-t; break;
        case 'pool': scale *= Math.min(1,.28+age/8)*Math.min(1,(cue.end-frame)/12); break;
        case 'grow': s.y = Math.min(1,.09+age/21); scale *= Math.min(1,.35+age/16); break;
        case 'glow': s.x = s.y = .98+.045*Math.sin(age*.87); break;
        case 'coil': node.rotateZ(age*.12); break;
        case 'flame':
          s.z = Math.min(1,(age+1)/18);
          node.rotateZ(age*.065);
          break;
        case 'shrink': scale *= 1-t; break;
        case 'ringBell': node.rotation.z = .57*Math.sin(age*.73)*(1-t); break;
      }
      node.scale.copy(s).multiplyScalar(scale);
      active.push({id:cue.id, asset:cue.asset, space:cue.space, socket:cue.socket, position:p.toArray(),
        rotation:node.rotation.toArray().slice(0,3), ...(cue.tick ? {tick:cue.tick} : {})});
    }
    return active;
  }
  function dispose() {
    for (const instance of instances) instance.flame?.dispose();
    layer.removeFromParent(); layer.clear(); instances=[];
    const geometries = new Set(), materials = new Set();
    for (const scene of templates.values()) scene.traverse(node => {
      if (node.geometry) geometries.add(node.geometry);
      if (node.material) for (const m of [].concat(node.material)) materials.add(m);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    templates.clear();
  }
  return {manifest, layer, setClip, update, dispose, get timeline(){return timeline;},
    get durationFrames(){return timeline?.durationFrames || 0;}};
}

/** Adapter for the character workshop. Sample both the release pose and target pose on direct seeks. */
export async function loadEffects({stage, loader, THREE, pose, frame}) {
  const fx = await createEffectPreview({THREE,loader,scene:stage.scene});
  return {
    select(hero,clip){fx.setClip(hero.id,clip.id);},
    endFrame(){return fx.durationFrames;},
    update(clip,at,enabled){
      let sampled = at;
      try {
        return fx.update(at,(name,f)=>{
          if (sampled!==f) {pose(f,false);sampled=f;}
          return stage.socket(name);
        },enabled);
      } finally {if (sampled!==at) pose(frame(),false);}
    },
    get timeline(){return fx.timeline;},
    dispose:fx.dispose
  };
}
