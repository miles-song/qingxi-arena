import * as THREE from 'three';

// Four nested surfaces in one draw. The muzzle and the moving charge have
// independent widths, so the full-length pulse can remain a thin aim trace.
function dischargeGeometry() {
  const vertices = [], layers = [], indices = [];
  const sides = 24;
  const profiles = [
    [[0,.014],[.09,.065],[.23,.18],[.46,.09],[1,.003]],
    [[0,.012],[.11,.062],[.30,.084],[.70,.041],[1,.001]],
    [[0,.001],[.31,.019],[.65,.046],[.86,.066],[1,.004]],
    [[.29,.001],[.56,.011],[.82,.028],[.91,.027],[1,.001]],
    [[0,.003],[.13,.043],[.40,.13],[.67,.048],[1,.002]],
  ];
  for (const [layer,rings] of profiles.entries()) {
    const first = vertices.length/3;
    for (const [z,radius] of rings) {
      for (let i=0;i<sides;i++) {
        const angle = 2*Math.PI*i/sides;
        const radiusAtAngle = layer === 0 || layer === 4 ? radius*(.34+.66*Math.cos(3*angle)**4) : radius;
        vertices.push(radiusAtAngle*Math.cos(angle),radiusAtAngle*Math.sin(angle),z);
        layers.push(layer);
      }
    }
    for (let row=1;row<rings.length;row++) for (let i=0;i<sides;i++) {
      const a = first+(row-1)*sides+i, b = first+(row-1)*sides+(i+1)%sides;
      indices.push(a,b,a+sides,b,b+sides,a+sides);
    }
  }
  for (const layer of [5,6]) {
    const first=vertices.length/3;
    vertices.push(-1,-1,0,1,-1,0,1,1,0,-1,1,0);
    layers.push(layer,layer,layer,layer);
    indices.push(first,first+1,first+2,first,first+2,first+3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('layer',new THREE.Float32BufferAttribute(layers,1));
  geometry.setIndex(indices);
  return geometry;
}

function dischargeMaterial() {
  return new THREE.ShaderMaterial({
    uniforms:{age:{value:0},span:{value:1}},
    transparent:true,depthWrite:false,toneMapped:false,blending:THREE.AdditiveBlending,
    vertexShader:`
      attribute float layer;
      uniform float age, span;
      varying float part, along, edge, axial;
      varying vec2 glareUV;
      void main() {
        part=layer;
        along=position.z;
        glareUV=position.xy;
        if(layer>4.5) {
          float center=layer<5.5 ? min(.042,span*.3) : max(0.0,span-.018);
          vec4 mv=modelViewMatrix*vec4(0.0,0.0,center,1.0);
          mv.xy+=position.xy*(layer<5.5 ? .205 : .145);
          axial=(inverse(modelViewMatrix)*mv).z;
          edge=0.0;
          gl_Position=projectionMatrix*mv;
          return;
        }
        vec3 p=position;
        if(layer<1.5) {
          float flash=1.0-smoothstep(.023,.105,age);
          p.xy*=mix(.34,1.0,flash);
          float flashLength=layer<.5 ? .43 : .28;
          p.z*=min(span,flashLength)*mix(.54,1.0,flash);
        } else if(layer<3.5) {
          float flight=max(.021,min(.097,span/157.0));
          float head=span*clamp(age/flight,0.0,1.0);
          float tail=max(0.0,head-min(1.25,.26*span+.06));
          p.z=mix(tail,head,along);
        } else {
          p.z=span-(1.0-along)*min(span,.20);
        }
        vec4 mv=modelViewMatrix*vec4(p,1.0);
        axial=p.z;
        vec3 radial=normalize(normalMatrix*vec3(position.xy,0.0));
        edge=abs(dot(normalize(-mv.xyz),radial));
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader:`
      uniform float age,span;
      varying float part,along,edge,axial;
      varying vec2 glareUV;
      void main() {
        float flash=1.0-smoothstep(.028,.105,age);
        float fade=1.0-smoothstep(.094,.15,age);
        vec3 tint;
        float alpha;
        if(part<.5) {
          tint=mix(vec3(.025,.52,1.0),vec3(.25,.95,1.0),edge);
          alpha=flash*(.10+.20*edge)*(1.0-.65*along);
        } else if(part<1.5) {
          tint=mix(vec3(.42,.92,1.0),vec3(1.0),smoothstep(.18,.66,edge));
          alpha=flash*(.70+.28*edge);
        } else if(part<2.5) {
          tint=mix(vec3(.035,.40,1.0),vec3(.25,.93,1.0),along);
          alpha=fade*along*(.32+.52*edge);
        } else if(part<3.5) {
          tint=mix(vec3(.36,.95,1.0),vec3(1.0),smoothstep(.35,.80,along));
          alpha=fade*smoothstep(.29,.62,along);
        } else if(part<4.5) {
          float arrival=max(.021,min(.097,span/157.0));
          tint=mix(vec3(.04,.55,1.0),vec3(.90,1.0,1.0),edge);
          alpha=smoothstep(arrival-.017,arrival,age)*fade*(.48+.5*edge);
        } else {
          if(axial<0.0 || axial>span) discard;
          float r=length(glareUV);
          float glow=exp(-4.7*r*r)*(1.0-smoothstep(.60,1.0,r));
          float cross=exp(-24.0*abs(glareUV.x))*exp(-4.9*abs(glareUV.y))+
            exp(-24.0*abs(glareUV.y))*exp(-4.9*abs(glareUV.x));
          float arrival=max(.021,min(.097,span/157.0));
          float strength=part<5.5 ? flash : smoothstep(arrival-.018,arrival,age)*fade;
          tint=mix(vec3(.028,.39,1.0),vec3(.76,.99,1.0),1.0-smoothstep(.06,.37,r));
          alpha=min(1.0,glow*.56+cross*.33)*strength;
        }
        gl_FragColor=vec4(tint,alpha);
        #include <colorspace_fragment>
      }`,
  });
}

export function createPalmDischarges() {
  const geometry = dischargeGeometry(), pool = [];
  return {
    update(pulse,span,age) {
      let mesh = pulse.userData.discharge;
      if (!mesh) {
        mesh = pool.pop() ?? new THREE.Mesh(geometry,dischargeMaterial());
        mesh.name = 'genos-palm-discharge';
        mesh.frustumCulled = false;
        mesh.renderOrder = 2;
        pulse.add(mesh);
        pulse.userData.discharge = mesh;
      }
      // The parent GLB stretches to the exact hit position. Keep this charge in metres.
      mesh.scale.set(1/pulse.scale.x,1/pulse.scale.y,1/pulse.scale.z);
      mesh.material.uniforms.span.value = span;
      mesh.material.uniforms.age.value = age;
    },
    release(pulse) {
      const mesh = pulse.userData.discharge;
      if (!mesh) return;
      mesh.removeFromParent();
      delete pulse.userData.discharge;
      pool.push(mesh);
    },
    dispose() {
      for (const mesh of pool) mesh.material.dispose();
      pool.length = 0;
      geometry.dispose();
    },
  };
}
