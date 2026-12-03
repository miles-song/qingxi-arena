import {Color} from 'three';
import {createCharacterMaterial, installContactShadow} from './character-materials.mjs';

const ally = new Color(0x59d6bf), enemy = new Color(0xad372e);

// The three atlas draws already evaluate animated normals. Shade their grazing
// surfaces in the same depth-tested fragment, including obstructed foliage.
export function styleActor(model, background, fill) {
  const tint = {value: ally.clone()}, relation = {value: 1};
  const cameraCoverage = {value: 1};
  const materials = [];
  model.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const material = mesh.material = createCharacterMaterial(mesh.material);
    materials.push(material);
    const shade = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => key + '-actor-edge-v3';
    material.onBeforeCompile = shader => {
      shade.call(material,shader);
      shader.uniforms.actorTint = tint;
      shader.uniforms.cameraCoverage = cameraCoverage;
      shader.vertexShader = 'varying float actorFacing;\n' + shader.vertexShader.replace(
        '#include <project_vertex>', `#include <project_vertex>
        actorFacing = dot(normalize(transformedNormal), normalize(-mvPosition.xyz));`);
      shader.fragmentShader = 'varying float actorFacing;\nuniform vec3 actorTint;\nuniform float cameraCoverage;\n' +
        shader.fragmentShader.replace('#include <opaque_fragment>', `
        if (cameraCoverage < 1.) {
          float threshold = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(.06711056,.00583715))));
          if (threshold >= cameraCoverage) discard;
        }
        float facing = abs(actorFacing);
        float w = clamp(fwidth(actorFacing), .016, .18);
        float rim = 1.0 - smoothstep(.12, .32 + w, facing);
        float lightPaint = smoothstep(.15,.30,dot(outgoingLight,vec3(.2126,.7152,.0722)));
        vec3 edgePaint = mix(outgoingLight*.72 + actorTint*.010,
          outgoingLight*1.08+vec3(.008),lightPaint);
        outgoingLight = mix(outgoingLight, edgePaint, rim * .42);
        #include <opaque_fragment>`);
    };
  });
  const contact = installContactShadow(model);
  if (contact) materials.push(contact);
  const badge = background.material = background.material.clone();
  const health = fill.material = fill.material.clone();
  background.scale.x = 1.04;
  background.position.x = -.11;
  badge.onBeforeCompile = shader => {
    shader.uniforms.allyBadge = relation;
    shader.uniforms.actorTint = tint;
    shader.vertexShader = 'varying vec2 badgeUV;\n'+shader.vertexShader.replace(
      '#include <uv_vertex>', '#include <uv_vertex>\n badgeUV = uv;');
    shader.fragmentShader = 'varying vec2 badgeUV;\nuniform float allyBadge;\nuniform vec3 actorTint;\n'+
      shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec2 p = vec2((badgeUV.x-.102)*9.9,badgeUV.y-.5);
      float crossMark = min(max(abs(p.x)-.11,abs(p.y)-.35),max(abs(p.x)-.34,abs(p.y)-.12));
      float triangle = max(-p.y-.30, abs(p.x)*1.74 + p.y-.33);
      float d = mix(triangle,crossMark,allyBadge);
      outgoingLight = mix(outgoingLight,vec3(.92),1.-smoothstep(-.012,max(fwidth(d),.012),d));
      if(badgeUV.x>.195 && badgeUV.x<.211) outgoingLight = actorTint;
      #include <opaque_fragment>`);
  };
  return {
    setCameraCoverage(value) { cameraCoverage.value = value; },
    setAlly(friendly) {
      relation.value = friendly ? 1 : 0;
      tint.value.copy(friendly ? ally : enemy);
      health.color.copy(tint.value);
    },
    dispose() { for (const m of [...materials,badge,health]) m.dispose(); },
  };
}
