import {Box3, Color, MeshPhysicalMaterial, PlaneGeometry, Vector3, Vector4} from 'three';

// The arena includes a water plane and raised polygons depicting painted
// highlights. Keep its original extent and level while shading the ripples.
export function installCreekWater(map, bounds, authoredSurface) {
  const creek = authoredSurface ?? map.getObjectByName('OuterCreek');
  if (!creek?.isMesh) return {update() {}, dispose() {}};
  const original = {geometry:creek.geometry, material:creek.material,
    castShadow:creek.castShadow, renderOrder:creek.renderOrder};
  const box = new Box3().setFromBufferAttribute(original.geometry.attributes.position);
  const size = box.getSize(new Vector3()), center = box.getCenter(new Vector3());
  const surface = authoredSurface ? original.geometry :
    new PlaneGeometry(size.x,size.z).rotateX(-Math.PI/2).translate(center.x,box.min.y,center.z);
  const water = new MeshPhysicalMaterial({
    color:0x386d64, roughness:.17, metalness:0, ior:1.333,
    transparent:true, depthWrite:false, envMapIntensity:.90,
  });
  water.name='Tea wharf creek';
  const time = {value:0};
  const bank = {value:new Vector4()};
  if (bounds) bank.value.set(bounds.minX,bounds.minZ,bounds.maxX,bounds.maxZ);
  else {
    const ground=new Box3().setFromObject(map.getObjectByName('ArenaGround'));
    bank.value.set(ground.min.x,ground.min.z,ground.max.x,ground.max.z);
  }
  water.customProgramCacheKey = () => 'tea-wharf-creek-v1';
  water.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,{creekTime:time,creekBank:bank,
      shallowTint:{value:new Color(0x81b8a0)}});
    shader.vertexShader = 'varying vec2 creekXZ;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', `#include <begin_vertex>
        creekXZ=(modelMatrix*vec4(position,1.)).xz;`);
    shader.fragmentShader = `
      varying vec2 creekXZ;
      uniform float creekTime;
      uniform vec4 creekBank;
      uniform vec3 shallowTint;
      vec2 waveSlope(vec2 k, float speed, float height) {
        float phase=dot(creekXZ,k)-creekTime*speed;
        float resolved=1.-smoothstep(.7,2.7,fwidth(phase));
        return k*(height*cos(phase)*resolved);
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
      vec2 outside=max(max(creekBank.xy-creekXZ,creekXZ-creekBank.zw),vec2(0.));
      float bankDistance=length(outside);
      float shallows=1.-smoothstep(.1,2.15,bankDistance);
      float rippledEdge=.11*sin(dot(creekXZ,vec2(.8,1.32))-creekTime*.64)
                        +.055*sin(dot(creekXZ,vec2(2.9,-1.8))+creekTime*.87);
      float bankWash=1.-smoothstep(.03,.18+fwidth(bankDistance),abs(bankDistance-.22-rippledEdge));
      diffuseColor.rgb=mix(diffuseColor.rgb,shallowTint,shallows*.53+bankWash*.18);
      // In shallow water the moving caustics tint the bed. Broken ripple
      // crests pick up sky light even where the quay shades the sun.
      float swell=sin(dot(creekXZ,vec2(1.15,2.35))-creekTime*1.65);
      float crossSwell=sin(dot(creekXZ,vec2(-2.95,1.05))-creekTime*1.9);
      float ripples=dot(creekXZ,vec2(2.6,10.3))-creekTime*2.8+1.8*swell+.45*crossSwell;
      float crest=smoothstep(.76,1.,cos(ripples));
      crest*=smoothstep(-.54,.83,crossSwell)*(1.-smoothstep(.7,2.6,fwidth(ripples)));
      diffuseColor.rgb*=1.+.045*swell+.028*crossSwell;
      diffuseColor.rgb=mix(diffuseColor.rgb,shallowTint,crest*(.13+.12*shallows));
      diffuseColor.a=mix(.94,.81,shallows);`)
      .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        vec2 slope=waveSlope(vec2(1.15,2.35),1.65,.041)
                  +waveSlope(vec2(-2.95,1.05),1.9,.023)
                  +waveSlope(vec2(.9,8.25),2.9,.011)
                  +waveSlope(vec2(-8.7,5.1),3.7,.003);
        normal=normalize(mat3(viewMatrix)*vec3(-slope.x,1.,-slope.y));`);
  };
  creek.geometry=surface;
  creek.material=water;
  creek.castShadow=false;
  creek.renderOrder=-3;
  return {
    update(seconds) { time.value=seconds; },
    dispose() {
      Object.assign(creek,original);
      if (!authoredSurface) surface.dispose();
      water.dispose();
    },
  };
}
