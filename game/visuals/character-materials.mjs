import {Material, MeshToonMaterial, Vector3, Vector4} from 'three';

const toonLight = `
varying vec3 vViewPosition;
struct ToonMaterial { vec3 diffuseColor; };
void RE_Direct_Toon(
  const in IncidentLight directLight, const in vec3 geometryPosition,
  const in vec3 geometryNormal, const in vec3 geometryViewDir,
  const in vec3 geometryClearcoatNormal, const in ToonMaterial material,
  inout ReflectedLight reflectedLight
) {
  float facing = dot(geometryNormal, directLight.direction);
  float width = max(fwidth(facing), .035);
  float broad = smoothstep(-.18-width, .18+width, facing);
  float crest = smoothstep(.48-width, .78+width, facing);
  float ramp = .06 + .63*broad + .31*crest;
  reflectedLight.directDiffuse +=
    .58*ramp*directLight.color*BRDF_Lambert(material.diffuseColor);
}
void RE_IndirectDiffuse_Toon(
  const in vec3 irradiance, const in vec3 geometryPosition,
  const in vec3 geometryNormal, const in vec3 geometryViewDir,
  const in vec3 geometryClearcoatNormal, const in ToonMaterial material,
  inout ReflectedLight reflectedLight
) {
  vec3 bounce = vec3(.43) + .14*clamp(irradiance, vec3(0.), vec3(1.5));
  reflectedLight.indirectDiffuse += bounce*material.diffuseColor;
}
#define RE_Direct RE_Direct_Toon
#define RE_IndirectDiffuse RE_IndirectDiffuse_Toon
`;

// Atlas pigment and painted linework remain shared with the loaded GLB.
// Only the instance material is owned by the actor.
export function createCharacterMaterial(source) {
  // glTF materials already describe the finish of each shell, ring and seal.
  // Preserve those responses when cloning a material for an individual actor.
  if (!source.isMeshBasicMaterial) return source.clone();
  const material = new MeshToonMaterial();
  Material.prototype.copy.call(material, source);
  material.color.copy(source.color);
  for (const key of ['map','alphaMap','aoMap','aoMapIntensity','lightMap',
    'lightMapIntensity','wireframe','wireframeLinewidth','fog']) {
    material[key] = source[key];
  }
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_toon_pars_fragment>', toonLight);
  };
  material.customProgramCacheKey = () => 'character-toon-light-v1';
  return material;
}

// Reuse the actor's existing contact draw. The two footprints follow the
// animated feet, lift off with them and retain a soft body contact underneath.
export function installContactShadow(model) {
  const root = model.parent;
  const shadow = root.children.find(n => n.isMesh && n.geometry.type === 'CircleGeometry');
  if (!shadow) return null;
  const bones = new Map();
  model.traverse(node => {
    if (node.isBone) bones.set(node.userData.bone || node.name,node);
  });
  const pairs = ['R','L'].map(tag => [
    bones.get('Foot.'+tag), bones.get('Toe.'+tag),
  ]);
  if (pairs.some(pair => pair.some(bone => !bone))) return null;
  const point = new Vector3(), toe = new Vector3(), origin = new Vector3(), ground = new Vector3();
  const lift = shadow.position.y;
  root.updateMatrixWorld(true);
  const rests = pairs.map(([heel,tip]) => {
    heel.getWorldPosition(point);
    tip.getWorldPosition(toe);
    return root.worldToLocal(point.lerp(toe,.5)).y;
  });
  const feet = {value:[new Vector4(),new Vector4()]};
  const body = {value:new Vector3()};
  const material = shadow.material = shadow.material.clone();
  material.name = 'Animated soft contact';
  material.color.set(0x332f2a);
  material.opacity = 1;
  material.polygonOffset = true;
  material.polygonOffsetFactor = -1;
  material.customProgramCacheKey = () => 'animated-foot-contact-v1';
  shadow.frustumCulled = false;
  shadow.onBeforeRender = () => {
    root.getWorldPosition(origin);
    shadow.getWorldPosition(ground);
    body.value.set(origin.x,origin.z,1);
    pairs.forEach(([heel,tip],i) => {
      heel.getWorldPosition(point);
      tip.getWorldPosition(toe);
      const angle = Math.atan2(toe.x-point.x,toe.z-point.z);
      point.lerp(toe,.5);
      const height = Math.max(0,point.y-ground.y+lift-rests[i]);
      feet.value[i].set(point.x,point.z,height,angle);
    });
    body.value.z = Math.exp(-Math.min(feet.value[0].z,feet.value[1].z)*2.5);
  };
  material.onBeforeCompile = shader => {
    shader.uniforms.contactFeet = feet;
    shader.uniforms.contactBody = body;
    shader.vertexShader = 'varying vec2 contactPoint;\n'+shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.xy *= 3.4;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        contactPoint = (modelMatrix*vec4(transformed,1.)).xz;`);
    shader.fragmentShader = `
      varying vec2 contactPoint;
      uniform vec4 contactFeet[2];
      uniform vec3 contactBody;
      float footprint(vec4 foot) {
        vec2 p = contactPoint-foot.xy;
        float s = sin(foot.w), c = cos(foot.w);
        p = vec2(c*p.x-s*p.y,s*p.x+c*p.y)/vec2(.115,.205);
        return exp(-dot(p,p)*1.8)*exp(-foot.z*15.);
      }
    `+shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec2 bodyOffset = (contactPoint-contactBody.xy-vec2(.055,.045))/vec2(.43,.32);
      float bodyContact = .18*exp(-dot(bodyOffset,bodyOffset)*2.)*contactBody.z;
      float footContact = .42*max(footprint(contactFeet[0]),footprint(contactFeet[1]));
      diffuseColor.a = min(.58,bodyContact+footContact);
      #include <opaque_fragment>`);
  };
  return material;
}
