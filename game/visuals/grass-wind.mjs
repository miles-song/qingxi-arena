// Inputs are metres in world space, the blade's root-to-tip fraction, and its
// tuft phase. Both ends of the arena therefore see the same moving wind front.
export const grassDeformation = `
vec3 grassOffset(vec3 world, float growth, float phase, float time, float bladeY) {
  float band = dot(world.xz,vec2(.78,.42)) - time*2.65;
  float gust = .5+.5*sin(band);
  float ripple = sin(2.1*band + phase*1.35);
  float flutter = sin(time*5.8 + dot(world.xz,vec2(1.87,-1.12)) + 6.283185*phase);
  float lever = growth*growth*clamp(bladeY,.16,1.8);
  float downwind = (.025 + .17*gust + .056*ripple + .038*flutter)*lever;
  return vec3(.91*downwind-.022*flutter*lever, -.14*abs(downwind),
              .42*downwind+.052*flutter*lever);
}`;

export const grassCameraFade = `
uniform float grassCameraFadeStrength;
uniform float grassViewerConfigured;
uniform vec3 grassViewerPosition;
float bladeVisibility(vec4 viewPosition) {
  if (viewPosition.z>=-.03) return 1.;
  vec4 clipPosition=projectionMatrix*viewPosition;
  vec2 screen=clipPosition.xy/clipPosition.w;
  float inView=1.-smoothstep(.65,1.,max(abs(screen.x)/.78,abs(screen.y)/1.05));
  float reach=mix(2.50,distance(cameraPosition,grassViewerPosition)+2.25,grassViewerConfigured);
  float nearCamera=1.-smoothstep(reach-.85,reach,length(viewPosition.xyz));
  return 1.-.965*inView*nearCamera*grassCameraFadeStrength;
}`;

export function installGrassWind(root, THREE) {
  const time = {value:0}, fadeStrength={value:1};
  const viewerConfigured={value:0},viewerPosition={value:new THREE.Vector3()};
  let cameraFadeEnabled=true,viewerInGrass=false;
  const meshes=[];
  const material = new THREE.MeshStandardMaterial({
    vertexColors:true, roughness:.92, side:THREE.FrontSide,
    transparent:true, depthWrite:false, alphaTest:.01,
  });
  material.name='Wind grass';
  material.onBeforeCompile = shader => {
    shader.uniforms.grassSeconds=time;
    shader.uniforms.grassCameraFadeStrength=fadeStrength;
    shader.uniforms.grassViewerConfigured=viewerConfigured;
    shader.uniforms.grassViewerPosition=viewerPosition;
    shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
      uniform float grassSeconds;
      attribute vec2 _grass;
      varying float grassLeafVisibility;
      ${grassDeformation}
      ${grassCameraFade}`).replace('#include <begin_vertex>',`#include <begin_vertex>
      vec3 grassWorld=(modelMatrix*vec4(position,1.)).xyz;
      vec3 shift=grassOffset(grassWorld,_grass.x,_grass.y,grassSeconds,
                             position.y*length(modelMatrix[1].xyz));
      transformed+=vec3(dot(modelMatrix[0].xyz,shift)/dot(modelMatrix[0].xyz,modelMatrix[0].xyz),
                        dot(modelMatrix[1].xyz,shift)/dot(modelMatrix[1].xyz,modelMatrix[1].xyz),
                        dot(modelMatrix[2].xyz,shift)/dot(modelMatrix[2].xyz,modelMatrix[2].xyz));
      grassLeafVisibility=bladeVisibility(modelViewMatrix*vec4(transformed,1.));`)
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
      varying float grassLeafVisibility;`);
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
      diffuseColor.a*=grassLeafVisibility;`);
  };
  root.traverse(node=>{
    if (!node.visible || !node.geometry?.getAttribute('_grass')) return;
    meshes.push(node);
    node.material=material;
    // Contact shading handles the vegetation floor. The static directional
    // shadow map must not bake a second, motionless silhouette for every tip.
    node.castShadow=false;
    const g=node.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (!g.userData.grassWindBounds) {
      g.boundingSphere.radius+=.65;
      g.userData.grassWindBounds=true;
    }
  });
  function updateFade() {
    fadeStrength.value=cameraFadeEnabled && (!viewerConfigured.value || viewerInGrass)?1:0;
  }
  return {
    update(seconds){time.value=seconds;},
    setViewer(player,inGrass) {
      viewerConfigured.value=1;
      viewerInGrass=Boolean(player&&inGrass);
      if(player)viewerPosition.value.set(player.x,player.y??0,player.z);
      updateFade();
    },
    setCameraFade(enabled){cameraFadeEnabled=Boolean(enabled);updateFade();},
    stats(){return {meshes:meshes.length,vertices:meshes.reduce((n,m)=>n+m.geometry.attributes.position.count,0),
      triangles:meshes.reduce((n,m)=>n+m.geometry.index.count/3,0),time:time.value,fade:fadeStrength.value,
      viewerConfigured:Boolean(viewerConfigured.value),viewerInGrass};},
    dispose(){material.dispose();},
  };
}
