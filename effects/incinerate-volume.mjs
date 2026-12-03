// The box bounds a world-space density field. Rays integrate that field from
// any camera direction, including cameras inside the flame.
export function createFireVolumeMaterial(THREE, uniforms, impact = false) {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...uniforms,
      impact: {value: impact ? 1 : 0},
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.BackSide,
    toneMapped: false,
    vertexShader: `
      uniform vec3 beamOrigin, beamAxis;
      varying vec3 rayOrigin, rayForward, surface;
      varying vec4 beamClip;
      void main() {
        mat4 viewToLocal = inverse(modelViewMatrix);
        rayOrigin = (viewToLocal * vec4(0.0,0.0,0.0,1.0)).xyz;
        rayForward = (viewToLocal * vec4(0.0,0.0,-1.0,0.0)).xyz;
        surface = position;
        beamClip = vec4(dot(modelMatrix[0].xyz,beamAxis),
          dot(modelMatrix[1].xyz,beamAxis),dot(modelMatrix[2].xyz,beamAxis),
          dot(modelMatrix[3].xyz-beamOrigin,beamAxis));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
      }`,
    fragmentShader: `
      uniform float time, flameLength, radius, opacity, impact, beamReach;
      uniform mat4 projectionMatrix, modelViewMatrix;
      varying vec3 rayOrigin, rayForward, surface;
      varying vec4 beamClip;

      float hash(vec3 p) {
        p = fract(p * .3183099 + vec3(.1,.2,.3));
        p *= 17.0;
        return fract(p.x*p.y*p.z*(p.x+p.y+p.z));
      }
      float noise3(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        f = f*f*(3.0-2.0*f);
        return mix(
          mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),
              mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
          mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),
              mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
      }
      vec2 fire(vec3 p) {
        float r = length(p.xy);
        if (r>.985) return vec2(0.0);
        float z = p.z * flameLength;
        vec3 q = vec3(p.xy * radius * 4.4,z * 3.6-time * 14.0);
        q.xy += vec2(sin(z*4.5-time*18.0),cos(z*3.7-time*15.0))*.38;
        float n = (noise3(q)+.48*noise3(q*2.13)+.20*noise3(q*4.31))/1.68;
        if (impact > .5) {
          vec3 burst = vec3(p.xy,(p.z-.57)*2.2);
          r = length(burst);
          float folds = sin(atan(p.y,p.x)*5.0 + r*11.0 - time*28.0+n*6.0);
          float boundary = .73 + n*.16 + folds*.06;
          float density = (1.0-smoothstep(boundary-.17,boundary+.025,r));
          float heat = clamp(1.15-r*.80+n*.22,0.0,1.0);
          float rim = smoothstep(.26,.65,r);
          return vec2(density*mix(3.0,16.0,heat),clamp(heat+rim*(folds*.18-.14),0.0,1.0));
        }
        float angle = atan(p.y,p.x);
        float roll = sin(z*7.3-time*29.0+angle*3.0+n*14.0);
        float throat = mix(.14,1.0,smoothstep(.0,min(1.05,flameLength*.64),z));
        float tip = sqrt(smoothstep(.0,min(.27,flameLength*.25),flameLength-z));
        float boundary = min(.985,throat*tip*(.67+n*.30+roll*.14));
        float skin = 1.0-smoothstep(boundary-.10,boundary+.012,r);
        float core = 1.0-smoothstep(.20,.56,r/max(.04,throat*tip));
        float tongues = smoothstep(.37,.72,n+roll*.35);
        // Two white-hot streams feed the column. They merge inside the existing
        // density field and leave a folded amber layer around the moving core.
        float radial = r/max(.04,throat*tip);
        float coil = .5+.5*cos(2.0*angle+z*4.4-time*21.0+.7*roll);
        float ridge = smoothstep(.50,.92,coil)*(1.0-smoothstep(.39,.84,radial));
        float mantle = smoothstep(.16,.42,radial)*(1.0-smoothstep(.68,.92,radial));
        float heat = clamp(.12+n*.30+core*.84+roll*.16+
          ridge*.39-mantle*(1.0-ridge)*.24,0.0,1.0);
        float ignition = smoothstep(.0,min(.045,flameLength*.15),z);
        return vec2(skin*(tongues*1.6+core*55.0)*ignition,heat);
      }
      vec3 fireColor(float heat) {
        vec3 color = mix(vec3(1.0,.042,.002),vec3(1.0,.34,.012),
          smoothstep(.13,.55,heat));
        color = mix(color,vec3(1.0,.86,.24),smoothstep(.43,.78,heat));
        return mix(color,vec3(1.0,.998,.95),smoothstep(.72,.98,heat));
      }
      void main() {
        vec3 ray = normalize(isOrthographic ? rayForward : surface-rayOrigin);
        vec3 origin = isOrthographic ?
          surface + ray*dot(rayOrigin-surface,ray) : rayOrigin;
        vec3 safeRay = sign(ray+vec3(.0000001))*max(abs(ray),vec3(.000001));
        vec3 a = (vec3(-1.0,-1.0,0.0)-origin)/safeRay;
        vec3 b = (vec3(1.0,1.0,1.0)-origin)/safeRay;
        vec3 nearPoint = min(a,b), farPoint = max(a,b);
        float start = max(0.0,max(max(nearPoint.x,nearPoint.y),nearPoint.z));
        float end = min(min(farPoint.x,farPoint.y),farPoint.z);
        float axialOrigin = dot(origin,beamClip.xyz)+beamClip.w;
        float axialRay = dot(ray,beamClip.xyz);
        if (abs(axialRay)<.00001) {
          if (axialOrigin<0.0 || axialOrigin>beamReach) discard;
        } else {
          float planeA = -axialOrigin/axialRay;
          float planeB = (beamReach-axialOrigin)/axialRay;
          start = max(start,min(planeA,planeB));
          end = min(end,max(planeA,planeB));
        }
        if (end <= start) discard;
        float stepLength = (end-start)/48.0;
        float metres = length(ray*vec3(radius,radius,flameLength))*stepLength;
        float jitter = fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);
        vec4 accumulated = vec4(0.0);
        float firstFire = -1.0;
        for (int i=0;i<48;i++) {
          float distance = start+(float(i)+jitter)*stepLength;
          vec3 point = origin+ray*distance;
          vec2 field = fire(point);
          float alpha = 1.0-exp(-field.x*metres);
          if (alpha>.012 && firstFire<0.0) firstFire=distance;
          accumulated.rgb += (1.0-accumulated.a)*fireColor(field.y)*alpha;
          accumulated.a += (1.0-accumulated.a)*alpha;
          if (accumulated.a>.985) break;
        }
        if (accumulated.a<.003 || firstFire<0.0) discard;
        vec4 depth = projectionMatrix*modelViewMatrix*vec4(origin+ray*firstFire,1.0);
        gl_FragDepth = (depth.z/depth.w)*.5+.5;
        float cameraInside = (1.0-smoothstep(.55,.95,length(rayOrigin.xy)))*
          step(0.0,rayOrigin.z)*step(rayOrigin.z,1.0);
        gl_FragColor = vec4(accumulated.rgb/max(.001,accumulated.a),
          accumulated.a*opacity*mix(1.0,.28,cameraInside));
        #include <colorspace_fragment>
      }`,
  });
}

// The main jet keeps its physical width. The luminous ribbons turn within its
// envelope and clip at the exact same advancing front or first wall.
export function createIncinerateBands(THREE,uniforms) {
  const geometry = new THREE.BufferGeometry(), coordinates=[],indices=[];
  const steps=192, across=5;
  for (let band=0;band<3;band++) {
    const first=coordinates.length/3;
    for (let z=0;z<=steps;z++) {
      for (let w=0;w<across;w++) coordinates.push(w/(across-1)*2-1,band,z/steps);
    }
    for (let z=0;z<steps;z++) for(let w=0;w<across-1;w++) {
      const a=first+z*across+w;
      indices.push(a,a+1,a+across,a+1,a+across+1,a+across);
    }
  }
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(coordinates,3));
  geometry.setIndex(indices);
  const material=new THREE.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,depthTest:true,side:THREE.DoubleSide,
    forceSinglePass:true,toneMapped:false,
    vertexShader:`
      uniform float time,beamReach,radius;
      varying float acrossBand,axial,band,cameraFade;
      void main() {
        acrossBand=position.x;
        band=position.y;
        axial=position.z*beamReach;
        float phase=band<.5 ? 0.0 : band<1.5 ? 3.63 : .32;
        float angularWidth=band<.5 ? .54 : band<1.5 ? .23 : .050;
        angularWidth*=.83+.17*sin(axial*2.3-time*8.1+phase);
        float twist=axial*4.35-time*15.5+.16*sin(axial*2.3-time*8.1);
        float a=twist+phase+acrossBand*angularWidth;
        float throat=mix(.16,1.0,smoothstep(0.0,.90,axial));
        float taper=mix(.67,1.0,smoothstep(0.0,.21,beamReach-axial));
        float shell=radius*throat*taper*(.80+.065*sin(axial*2.8-time*7.4+phase)+.022*(1.0-acrossBand*acrossBand));
        vec3 p=vec3(cos(a)*shell,sin(a)*shell,axial);
        vec3 eye=(inverse(modelViewMatrix)*vec4(0.0,0.0,0.0,1.0)).xyz;
        float inside=(1.0-smoothstep(radius*.5,radius*.95,length(eye.xy)))*step(0.0,eye.z)*step(eye.z,beamReach);
        cameraFade=mix(1.0,.18,inside);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);
      }`,
    fragmentShader:`
      uniform float time,beamReach,opacity;
      varying float acrossBand,axial,band,cameraFade;
      void main() {
        float rim=abs(acrossBand);
        float hot=1.0-smoothstep(.08,.79,rim);
        float flow=.84+.16*cos(axial*8.1-time*30.0+band*1.4);
        vec3 gold=mix(vec3(1.,.27,.012),vec3(1.,.91,.38),hot*flow);
        gold=mix(gold,vec3(1.,.985,.79),hot*hot*(band<.5?.72:.20));
        float ends=smoothstep(0.0,.045,axial)*smoothstep(0.0,.055,beamReach-axial);
        float alpha=(1.0-smoothstep(.66,1.0,rim))*flow*ends*opacity*cameraFade*(band<.5?.94:.77);
        gl_FragColor=vec4(gold,alpha);
        #include <colorspace_fragment>
      }`,
  });
  const mesh=new THREE.Mesh(geometry,material);
  mesh.name='incinerate-spiral-bands';
  mesh.frustumCulled=false;
  mesh.renderOrder=2;
  return mesh;
}

export function createFireCurlMaterial(THREE, uniforms) {
  return new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
    vertexShader: `
      uniform float time, radius, beamReach;
      attribute float curlStart;
      varying vec3 point;
      varying vec2 fireUV;
      varying float cameraFade;
      void main() {
        float start = mod(curlStart*15.0+time*3.9,16.5)-.75;
        float z = start+(position.z-curlStart)*15.0;
        float angle = time*3.7 + .12*sin(z*3.2-time*15.0);
        mat2 rotation = mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
        float throat = mix(.14,1.0,smoothstep(0.0,1.05,z));
        point = vec3(rotation*position.xy*radius*throat,z);
        fireUV = uv;
        vec3 cameraLocal = (inverse(modelViewMatrix)*vec4(0.0,0.0,0.0,1.0)).xyz;
        float inside = (1.0-smoothstep(radius*.55,radius*.95,length(cameraLocal.xy)))*
          step(0.0,cameraLocal.z)*step(cameraLocal.z,beamReach);
        cameraFade = mix(1.0,.14,inside);
        gl_Position = projectionMatrix*modelViewMatrix*vec4(point,1.0);
      }`,
    fragmentShader: `
      uniform float time, beamReach, opacity;
      uniform sampler2D fireMap;
      varying vec3 point;
      varying vec2 fireUV;
      varying float cameraFade;
      void main() {
        if (point.z<0.0 || point.z>beamReach) discard;
        vec3 color = texture2D(fireMap,fireUV).rgb;
        float edge = pow(sin(fireUV.x*3.141593),.35)*
          smoothstep(0.0,.18,fireUV.y)*(1.0-smoothstep(.82,1.0,fireUV.y));
        float flow = .75+.25*sin(point.z*14.0-time*39.0);
        float fray = .5+.5*sin(point.z*21.0+atan(point.y,point.x)*7.0-time*47.0);
        float breakup = smoothstep(.07,.60,color.g)*pow(fray,2.0);
        float hotFold = smoothstep(.48,.88,color.g)*flow;
        color = mix(color*vec3(1.0,.75,.49),vec3(1.0,.90,.47),hotFold*.62);
        float ends = smoothstep(0.0,.08,point.z)*
          smoothstep(0.0,.16,beamReach-point.z);
        gl_FragColor = vec4(color,edge*flow*breakup*ends*opacity*cameraFade*.18);
        #include <colorspace_fragment>
      }`,
  });
}
