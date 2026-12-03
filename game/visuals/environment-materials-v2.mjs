import * as THREE from 'three';

const roles = {
  paving: {metres: [2.4, 2.4], size: 1024},
  masonry: {metres: [2.8, 1.6], size: 1024},
  timber: {metres: [1.6, 1.6], size: 1024},
  plaster: {metres: [2, 2], size: 512},
  ceramic: {metres: [.8, .8], size: 512},
  cutstone: {metres: [1.56, 1.56], size: 1024},
};

const files = {base: 'basecolor.webp', normal: 'normal.png', orm: 'orm.png'};
const coatingByFilename = {
  'flagstones.webp': 'paving', 'limestone.webp': 'masonry',
  'timber.webp': 'timber', 'vault-cedar.webp': 'timber',
  'plaster.webp': 'plaster', 'ceramic.webp': 'ceramic',
};
const laidStone = /^(LaidFlagstones|CentralFlagstone|MarketSquare|PavedApproachBedding|(East|West)(Terrace|(North|South)Ramp)|Wall(LaneSpine|LaneWing|InnerSpine|SpawnScreen|QuayParapet))$/;

// Source props duplicate the vertices of each authored polygon. Triangles of
// one board face share indices. Its longest principal axis is the grain axis,
// including on diagonal braces and vertical posts.
function timberGeometry(geometry) {
  const p = geometry.attributes.position, index = geometry.index, n = p.count;
  const parent = Int32Array.from({length: n}, (_, i) => i);
  function root(i) {
    while (i !== parent[i]) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  }
  const count = index ? index.count : n;
  const at = i => index ? index.getX(i) : i;
  for (let i = 0; i + 2 < count; i += 3) {
    const a = root(at(i));
    parent[root(at(i + 1))] = a; parent[root(at(i + 2))] = a;
  }
  const faces = new Map(), axis = new THREE.Vector3(), point = new THREE.Vector3();
  const grains = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const key = root(i);
    if (!faces.has(key)) faces.set(key, []);
    faces.get(key).push(i);
  }
  for (const vertices of faces.values()) {
    const center = new THREE.Vector3();
    for (const i of vertices) center.add(point.fromBufferAttribute(p, i));
    center.multiplyScalar(1 / vertices.length);
    let xx = 0, yy = 0, zz = 0, xy = 0, yz = 0, zx = 0;
    for (const i of vertices) {
      const {x, y, z} = point.fromBufferAttribute(p, i).sub(center);
      xx += x*x; yy += y*y; zz += z*z; xy += x*y; yz += y*z; zx += z*x;
    }
    axis.set(xx >= yy && xx >= zz ? 1 : 0, yy > xx && yy >= zz ? 1 : 0, zz > xx && zz > yy ? 1 : 0);
    for (let i = 0; i < 7; i++) {
      const {x, y, z} = axis;
      axis.set(x*xx + y*xy + z*zx, x*xy + y*yy + z*yz, x*zx + y*yz + z*zz).normalize();
    }
    for (const i of vertices) axis.toArray(grains, i * 3);
  }
  const result = geometry.clone();
  result.setAttribute('envGrainAxis', new THREE.BufferAttribute(grains, 3));
  return result;
}

function projectionSource(role, projection, faced, grain, roof) {
  if (projection === 'uv') return 'vec2 envUv = vMapUv;';
  const threshold = role === 'paving' ? '.35' : '.60';
  return `
    vec3 plane = normalize(cross(dFdx(envWorld), dFdy(envWorld)));
    vec3 dominant = abs(plane);
    vec2 metres = dominant.y > ${threshold} ? envWorld.xz :
      dominant.z > dominant.x ? envWorld.xy : vec2(envWorld.z, envWorld.y);
    ${grain ? `
      vec3 along = envGrain - dot(envGrain, plane) * plane;
      if (dot(along, along) > .001) {
        along = normalize(along);
        metres = vec2(dot(envWorld, along), dot(envWorld, normalize(cross(plane, along))));
      }` : ''}
    vec2 envUv = metres / ${roof ? '(envIsTile ? vec2(.8) : envTileMetres)' : 'envTileMetres'};
    ${faced ? `
      // Masons laid the joints in geometry. The finish contains only mineral, at metre scale.
      envUv = metres / 1.56;
      #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
        envUv += fract(vec2(dot(vColor.rgb,vec3(13.3,71.9,37.2)),dot(vColor.rgb,vec3(51.5,7.1,69.3))));
      #endif` : ''}`;
}

function program(mat, role, maps, options) {
  const {projection, hardware, roof, faced, grain} = options;
  const world = projection === 'world';
  mat.onBeforeCompile = shader => {
    shader.uniforms.envTileMetres = {value: new THREE.Vector2(...roles[role].metres)};
    if (roof) {
      shader.uniforms.envRoofBase = {value: maps.ceramic.base};
      shader.uniforms.envRoofNormal = {value: maps.ceramic.normal};
      shader.uniforms.envRoofOrm = {value: maps.ceramic.orm};
    }
    const varyings = [
      world && 'varying vec3 envWorld;', grain && 'varying vec3 envGrain;',
      hardware && 'varying vec3 envFinish;', roof && 'varying float envTileTag;',
    ].filter(Boolean).join('\n');
    shader.vertexShader = `${varyings}
      ${grain ? 'attribute vec3 envGrainAxis;' : ''}
      ${hardware ? 'attribute vec3 surfaceMaterial;' : ''}
      ${roof ? 'attribute vec2 _ceramic_uv;' : ''}
      ${shader.vertexShader}`.replace('#include <project_vertex>', `
        #include <project_vertex>
        ${world ? `vec4 envPoint = vec4(transformed, 1.);
          ${grain ? 'vec4 envAxis = vec4(envGrainAxis, 0.);' : ''}
          #ifdef USE_INSTANCING
            envPoint = instanceMatrix * envPoint;
            ${grain ? 'envAxis = instanceMatrix * envAxis;' : ''}
          #endif
          envWorld = (modelMatrix * envPoint).xyz;
          ${grain ? 'envGrain = normalize((modelMatrix * envAxis).xyz);' : ''}` : ''}
        ${hardware ? 'envFinish = surfaceMaterial;' : ''}
        ${roof ? 'envTileTag = _ceramic_uv.x;' : ''}`);

    const tints = {
      plaster: 'envBase.rgb *= vColor.rgb / vec3(.578, .515, .357);',
      timber: 'envBase.rgb *= clamp(vec3(.68) + vColor.rgb * vec3(1.12, 1.54, 2.32), .54, 1.35);',
      paving: 'envBase.rgb *= clamp(vColor.rgb / vec3(.78, .74, .66), .12, 1.36);',
      masonry: 'envBase.rgb *= clamp(vColor.rgb / vec3(.50, .44, .38), .12, 1.40);',
      ceramic: 'envBase.rgb *= clamp(vec3(.59) + vColor.rgb * .82, .55, 1.27);',
    };
    const normalBegin = THREE.ShaderChunk.normal_fragment_begin
      .replace('#ifdef USE_TANGENT', '#if 0')
      .replace(/\bvNormalMapUv\b/g, 'envUv');
    const ao = THREE.ShaderChunk.aomap_fragment.replace(/texture2D\(\s*aoMap\s*,\s*vAoMapUv\s*\)\.r/g, 'envOrm.r');
    shader.fragmentShader = `${varyings}
      uniform vec2 envTileMetres;
      ${roof ? `uniform sampler2D envRoofBase;
        uniform sampler2D envRoofNormal;
        uniform sampler2D envRoofOrm;` : ''}
      ${shader.fragmentShader}`
      .replace('#include <normalmap_pars_fragment>', THREE.ShaderChunk.normalmap_pars_fragment
        .replace('! defined ( USE_TANGENT ) && ', ''))
      .replace('#include <map_fragment>', `
        bool envIsTile = ${roof ? 'envTileTag > .5' : 'false'};
        ${projectionSource(role, projection, faced, grain, roof)}
        vec2 envDx = dFdx(envUv), envDy = dFdy(envUv);
        vec4 envBase;
        vec3 envOrm;
        vec3 envN;
        ${roof ? `if (envIsTile) {
          envBase = textureGrad(envRoofBase, envUv, envDx, envDy);
          envOrm = textureGrad(envRoofOrm, envUv, envDx, envDy).rgb;
          envN = textureGrad(envRoofNormal, envUv, envDx, envDy).rgb;
        } else` : ''}
        {
          envBase = textureGrad(map, envUv, envDx, envDy);
          envOrm = textureGrad(roughnessMap, envUv, envDx, envDy).rgb;
          envN = textureGrad(normalMap, envUv, envDx, envDy).rgb;
        }
        #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
          if (!envIsTile) { ${tints[role]} }
          ${hardware ? 'if (envFinish.x >= 0.) { envBase.rgb = vColor.rgb; envOrm.r = 1.; }' : ''}
        #endif
        diffuseColor *= envBase;`)
      .replace('#include <color_fragment>', '')
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = roughness * envOrm.g;
        ${hardware ? 'if (envFinish.x >= 0.) roughnessFactor = envFinish.x;' : ''}`)
      .replace('#include <metalnessmap_fragment>', `float metalnessFactor = metalness * envOrm.b;
        ${hardware ? 'if (envFinish.x >= 0.) metalnessFactor = envFinish.y;' : ''}`)
      .replace('#include <normal_fragment_begin>', normalBegin)
      .replace('#include <normal_fragment_maps>', `
        vec3 envMapNormal = envN * 2. - 1.;
        envMapNormal.xy *= normalScale;
        ${hardware ? 'if (envFinish.x >= 0.) envMapNormal = vec3(0., 0., 1.);' : ''}
        normal = normalize(tbn * envMapNormal);`)
      .replace('#include <aomap_fragment>', ao);
  };
}

export async function loadEnvironmentMaterialsV2(renderer, {
  baseUrl = '/play-assets/art/environment/materials-v2/',
  manager,
} = {}) {
  const directory = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const loader = new THREE.TextureLoader(manager), textures = [], maps = {};
  const loads = [];
  for (const role of Object.keys(roles)) {
    maps[role] = {};
    for (const [channel, filename] of Object.entries(files)) {
      loads.push(loader.loadAsync(`${directory}runtime/${role}/${filename}`).then(texture => {
        texture.name = `environment-v2/${role}/${channel}`;
        texture.colorSpace = channel === 'base' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        texture.anisotropy = anisotropy;
        maps[role][channel] = texture;
        textures.push(texture);
      }));
    }
  }
  const failure = (await Promise.allSettled(loads)).find(item => item.status === 'rejected');
  if (failure) { for (const texture of textures) texture.dispose(); throw failure.reason; }

  const cache = new Map(), originals = new Map(), timberMeshes = new Map();
  let released = false;
  function cachedMaterial(role, options, flags) {
    if (released) throw new Error('Environment material pack is disposed.');
    if (!Object.hasOwn(roles, role)) throw new RangeError(`Unknown environment material ${role}`);
    const {projection = 'world', normalScale = 1, vertexColors = false} = options;
    if (!['world', 'uv'].includes(projection)) throw new RangeError(`Unknown texture projection ${projection}`);
    if (!Number.isFinite(normalScale)) throw new RangeError('Expected finite normalScale.');
    const key = [role, projection, vertexColors, normalScale, flags.hardware, flags.roof, flags.faced, flags.grain].join('/');
    if (cache.has(key)) return cache.get(key);
    const {base, normal, orm} = maps[flags.faced ? 'cutstone' : role];
    const mat = new THREE.MeshStandardMaterial({
      map: base, normalMap: normal, normalScale: new THREE.Vector2(normalScale, normalScale),
      aoMap: orm, aoMapIntensity: .76, roughnessMap: orm, metalnessMap: orm,
      roughness: 1, metalness: 1, vertexColors, side: THREE.DoubleSide,
    });
    mat.name = `Tea village / ${role}`;
    mat.userData.environmentMaterialV2 = role;
    mat.customProgramCacheKey = () => `environment-v2/${key}`;
    program(mat, role, maps, {projection, ...flags});
    cache.set(key, mat);
    return mat;
  }
  function material(role, options = {}) {
    return cachedMaterial(role, options, {});
  }
  function coat(mesh, role, options = {}) {
    if (!mesh?.isMesh) throw new TypeError('coat expects a Three.js Mesh.');
    const original = originals.get(mesh) || {material: mesh.material, geometry: mesh.geometry};
    const geometry = original.geometry, world = options.projection !== 'uv';
    if (!world && !geometry.hasAttribute('uv')) throw new TypeError('UV projection requires uv on the mesh.');
    const grain = world && role === 'timber';
    const flags = {
      hardware: role === 'timber' && geometry.hasAttribute('surfaceMaterial'),
      roof: role === 'plaster' && geometry.hasAttribute('_ceramic_uv'),
      faced: options.quarried || world && (role === 'paving' || role === 'masonry') && laidStone.test(mesh.name),
      grain,
    };
    const mat = cachedMaterial(role, {vertexColors: geometry.hasAttribute('color'), ...options}, flags);
    if (grain && !timberMeshes.has(geometry)) timberMeshes.set(geometry, timberGeometry(geometry));
    mesh.geometry = grain ? timberMeshes.get(geometry) : geometry;
    mesh.material = mat;
    originals.set(mesh, original);
    return mat;
  }
  function apply(root) {
    const counts = Object.fromEntries(Object.keys(roles).map(role => [role, 0]));
    root.traverse(mesh => {
      if (!mesh.isMesh || originals.has(mesh) || Array.isArray(mesh.material)) return;
      if (mesh.isInstancedMesh && mesh.material.name === 'masonry' && /^(wall-|ramp-|terrace-)/.test(mesh.name)) {
        const role=mesh.name.startsWith('wall-') ? 'masonry' : 'paving';
        coat(mesh,role,{projection:'uv',quarried:true});
        counts[role]++;
        return;
      }
      const src = mesh.material?.map?.source?.data?.src;
      if (typeof src !== 'string') return;
      const role = coatingByFilename[src.split(/[?#]/)[0].split('/').pop()];
      if (role) { coat(mesh, role); counts[role]++; }
    });
    return counts;
  }
  const bytes = Object.values(roles).reduce((total, role) => total + 3 * 4 * ((4*role.size*role.size - 1) / 3), 0);
  return {
    material, coat, apply,
    get stats() {
      return {textures: released ? 0 : textures.length, materials: cache.size, coatedMeshes: originals.size,
        geometryVariants: timberMeshes.size, estimatedRgba8MipBytes: released ? 0 : bytes, anisotropy};
    },
    dispose() {
      if (released) return;
      for (const [mesh, original] of originals) {
        if (mesh.material?.userData.environmentMaterialV2) mesh.material = original.material;
        if (mesh.geometry === timberMeshes.get(original.geometry)) mesh.geometry = original.geometry;
      }
      for (const geometry of timberMeshes.values()) geometry.dispose();
      for (const mat of cache.values()) mat.dispose();
      for (const texture of textures) texture.dispose();
      originals.clear(); timberMeshes.clear(); cache.clear(); released = true;
    },
  };
}
