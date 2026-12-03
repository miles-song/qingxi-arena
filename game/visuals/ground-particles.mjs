import * as THREE from 'three';
import {RULES} from '../rules.mjs';

const capacity = 96;
const perActor = 20;
const dust = 0, grit = 1, leaf = 2;
const initialSeed = 0xb71f4c26;
const feet = ['R','L'];

function createBatch() {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -1,-1,0, 1,-1,0, 1,1,0, -1,1,0,
  ], 3));
  geometry.setIndex([0,1,2,0,2,3]);
  const centers = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const styles = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('particleCenter', centers);
  geometry.setAttribute('particleStyle', styles);
  geometry.instanceCount = 0;

  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      dustShade: {value: new THREE.Color(0xb49977)},
      dustLight: {value: new THREE.Color(0xeacfa7)},
      stone: {value: new THREE.Color(0x94754e)},
      foliage: {value: new THREE.Color(0x78863d)},
    }]),
    vertexShader: `
      #include <fog_pars_vertex>
      attribute vec3 particleCenter;
      attribute vec4 particleStyle;
      varying vec2 vPatch;
      varying vec2 vAppearance;
      void main() {
        vPatch = position.xy;
        vAppearance = particleStyle.zw;
        float angle = particleStyle.y;
        float c = cos(angle), s = sin(angle);
        vec2 offset = vPatch;
        if (vAppearance.y < 0.5) offset.y *= 0.57;
        if (vAppearance.y > 1.5) offset.y *= 0.68 + 0.22 * cos(2.0 * angle);
        vec4 mvPosition = viewMatrix * vec4(particleCenter, 1.0);
        mvPosition.xy += particleStyle.x * mat2(c,s,-s,c) * offset;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: `
      #include <fog_pars_fragment>
      uniform vec3 dustShade, dustLight, stone, foliage;
      varying vec2 vPatch;
      varying vec2 vAppearance;
      float cloud(vec2 center, vec2 stretch) {
        vec2 wisps = 0.045 * vec2(sin(11.0*vPatch.y+5.0*vPatch.x),cos(12.0*vPatch.x-4.0*vPatch.y));
        vec2 p = (vPatch + wisps - center) / stretch;
        return 1.0 - smoothstep(0.08, 1.0, dot(p,p));
      }
      void main() {
        vec3 color;
        float coverage;
        if (vAppearance.y < 0.5) {
          float lower = cloud(vec2(-0.29,-0.21),vec2(0.70,0.52));
          float middle = cloud(vec2(0.29,-0.02),vec2(0.68,0.66));
          float top = cloud(vec2(-0.06,0.27),vec2(0.56,0.64));
          coverage = 1.0 - (1.0-0.58*lower)*(1.0-0.68*middle)*(1.0-0.44*top);
          color = mix(dustShade,dustLight,smoothstep(-0.65,0.70,vPatch.y));
        } else if (vAppearance.y < 1.5) {
          float edge = max(abs(vPatch.x)+0.57*abs(vPatch.y),abs(vPatch.y-0.24*vPatch.x));
          coverage = 1.0 - smoothstep(0.60,0.90,edge);
          color = stone * (0.66 + 0.44 * smoothstep(-0.35,0.42,vPatch.y));
        } else {
          float bend = vPatch.y - 0.23 * vPatch.x * vPatch.x;
          float width = 0.45 * (1.0-vPatch.x*vPatch.x);
          coverage = (1.0-smoothstep(width-0.10,width,abs(bend))) *
            (1.0-smoothstep(0.84,0.99,abs(vPatch.x)));
          float vein = 1.0-smoothstep(0.03,0.10,abs(bend));
          color = foliage * (0.74 + 0.28*smoothstep(-0.45,0.35,bend) + 0.23*vein);
        }
        float opacity = vAppearance.x * coverage;
        if (opacity < 0.004) discard;
        gl_FragColor = vec4(color,opacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'GroundContactParticles';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return {mesh, geometry, material, centers, styles};
}

function crossed(previous, current, contact) {
  return previous > current ? previous < contact || contact <= current : previous < contact && contact <= current;
}

export function createGroundParticles(scene, world) {
  const {mesh, geometry, material, centers, styles} = createBatch();
  scene.add(mesh);
  const attributes = [centers,styles];
  const states = new Map();
  const pool = Array.from({length: capacity}, () => ({}));
  const foot = new THREE.Vector3();
  let clock = 0, active = 0, lastLandId = 0, seed = initialSeed, lastTime = -Infinity;

  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  function burst(owner, x, y, z, dx, dz, impact = 0, age = 0) {
    const landing = impact > 0;
    const grass = Boolean(world.grassAt(x,z));
    const clouds = landing ? (grass ? 3 : 6) : (grass ? 1 : 3);
    const fragments = landing ? (grass ? 4 : 5) : 2;
    const force = landing ? THREE.MathUtils.clamp(impact / RULES.jumpVelocity, 0.55, 1.35) : 1;
    for (let i = 0; i < clouds + fragments && active < capacity && owner.count < perActor; i++) {
      const p = pool[active++];
      const kind = i < clouds ? dust : grass ? leaf : grit;
      const angle = random() * Math.PI * 2;
      const rx = Math.cos(angle), rz = Math.sin(angle);
      const scatter = kind === dust ? 0.12 + 0.37 * random() : 0.58 + 0.98 * random();
      const offset = (0.013 + 0.040 * random()) * (landing ? 1.4 : 1);
      const trail = landing ? 0 : 0.50 + random() * 0.52;
      p.owner = owner;
      p.kind = kind;
      p.x = x + rx * offset;
      p.y = y + (kind === dust ? 0.026 : 0.014);
      p.z = z + rz * offset;
      p.vx = (rx * scatter - dx * trail) * force;
      p.vz = (rz * scatter - dz * trail) * force;
      p.vy = (kind === dust ? 0.17 + 0.12 * random() : 0.58 + 0.9 * random()) * force;
      p.size = (kind === dust ? 0.063 + 0.052 * random() :
        kind === leaf ? 0.025 + 0.032 * random() : 0.005 + 0.011 * random()) * force * (landing ? 1.25 : 1);
      p.opacity = kind === dust ? (landing ? 0.68 : 0.56) : 0.91;
      p.birth = clock - age;
      p.life = (kind === dust ? 0.24 + 0.13 * random() :
        kind === leaf ? 0.28 + 0.17 * random() : 0.17 + 0.13 * random()) * (landing ? 1.18 : 1);
      p.angle = (kind === dust ? random() - 0.5 : angle);
      p.spin = (random() - 0.5) * (kind === dust ? 1.2 : 17);
      owner.count++;
    }
  }

  function runningContact(owner, actor, player, time) {
    const {x,y,z} = actor.root.position;
    const run = actor.clips.get('Run');
    const gait = run?.userData?.locomotion;
    // The actor blends authority distances into this rendered run phase.
    const phase = !player.airborne && actor.gait === 'Run' && gait?.cycleFrames > 0 ? actor.runTime : null;
    const previousPhase = owner.phase;
    const dx = x - owner.x, dz = z - owner.z, distance = Math.hypot(dx,dz);
    const continuous = owner.actor === actor && owner.gaitStart === actor.gaitStart &&
      time - owner.time <= 0.20 && distance > 0.0001 && distance < 1.4;
    owner.x = x;
    owner.z = z;
    owner.actor = actor;
    owner.gaitStart = actor.gaitStart;
    owner.phase = phase;
    owner.time = time;
    if (!continuous || !Number.isFinite(phase) || !Number.isFinite(previousPhase)) return;
    const advance = (phase - previousPhase + run.duration) % run.duration;
    if (advance > run.duration * 0.5) return;
    for (const tag of feet) {
      const contact = (tag === 'R' ? gait.rightContact : gait.leftContact) * run.duration / gait.cycleFrames;
      if (!crossed(previousPhase,phase,contact)) continue;
      foot.copy(actor.socket(`Foot.${tag}`)).lerp(actor.socket(`Toe.${tag}`),0.38);
      const floor = world.supportAt(foot.x,foot.z,0.04,y+0.16);
      if (Math.abs(floor-y) <= 0.16) burst(owner,foot.x,floor,foot.z,dx/distance,dz/distance);
    }
  }

  function upload() {
    for (let i = 0; i < active;) {
      const p = pool[i], age = clock - p.birth, progress = age / p.life;
      if (!p.owner.visible || progress >= 1) {
        p.owner.count--;
        pool[i] = pool[--active];
        pool[active] = p;
        p.owner = null;
        continue;
      }
      const drift = age * (1 - 0.43 * progress);
      const cloud = p.kind === dust;
      const rise = cloud ? p.vy * age : Math.max(0,p.vy * age - 3.9 * age * age);
      const radius = p.size * (cloud ? 0.52 + 1.4 * progress : 1);
      const opacity = p.opacity * (1-progress) ** 1.65 * (cloud ? Math.min(1,0.46 + 6 * progress) : 1);
      centers.setXYZ(i,p.x + p.vx * drift,p.y + rise,p.z + p.vz * drift);
      styles.setXYZW(i,radius,p.angle + p.spin * age,opacity,p.kind);
      i++;
    }
    geometry.instanceCount = active;
    mesh.visible = active > 0;
    if (active) for (const attribute of attributes) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0,active * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }

  function clear() {
    for (let i = 0; i < active; i++) pool[i].owner = null;
    states.clear();
    active = clock = lastLandId = 0;
    seed = initialSeed;
    lastTime = -Infinity;
    geometry.instanceCount = 0;
    mesh.visible = false;
  }

  function update(snapshot, actors, time, dt) {
    if (time < lastTime) clear();
    lastTime = time;
    clock += Math.max(0,dt || 0);
    for (const state of states.values()) state.visible = false;
    for (const player of snapshot.players) {
      const actor = actors.get(player.id);
      if (!player.alive || !actor?.root.visible) continue;
      let state = states.get(player.id);
      if (!state) {
        state = {count: 0};
        states.set(player.id,state);
      }
      state.visible = true;
      if (snapshot.phase === 'playing') runningContact(state,actor,player,time);
    }
    if (snapshot.phase === 'playing') {
      const events = snapshot.events, previousLandId = lastLandId;
      for (let i = events.length-1; i >= 0; i--) {
        const event = events[i], age = time - event.time;
        if (age > 0.16 || event.id <= previousLandId) break;
        if (age < 0 || event.kind !== 'land') continue;
        lastLandId = Math.max(lastLandId,event.id);
        const owner = states.get(event.source);
        if (!owner?.visible || !(event.impactSpeed > 0)) continue;
        const floor = world.supportAt(event.x,event.z,0.12,event.y+0.04);
        if (Math.abs(floor-event.y) <= 0.12) burst(owner,event.x,floor,event.z,0,0,event.impactSpeed,age);
      }
    }
    upload();
    for (const [id,state] of states) if (!state.visible) states.delete(id);
  }

  return {
    update, clear, count: () => active,
    dispose() {
      clear();
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
