import * as THREE from 'three';
import {installGrassWind} from './grass-wind.mjs';
import {installCreekWater} from './creek-water.mjs';
import {installArenaDetail} from './arena-detail.mjs';
import {createSceneryCameraClearance, placeBankScenery} from './environment-camera.mjs';

const base = '/play-assets/art/environment/';
const textureNames = ['flagstones','earth','timber','plaster','sky','tea-ridge','guild-atlas','vault-cedar',
  'limestone','limestone-relief','timber-relief','flagstones-relief','ceramic','ceramic-relief'];

export async function loadEnvironment(loader, loaded, {includeWallDetails = true} = {}) {
  const textures = new Map(), imageLoader = new THREE.TextureLoader(loader.manager);
  let village,wallDetails,teaStall;
  const results = await Promise.allSettled([
    ...textureNames.map(async name => {
      const texture = await imageLoader.loadAsync(base + name + '.webp');
      texture.colorSpace = name.endsWith('-relief') ? THREE.NoColorSpace : THREE.SRGBColorSpace;
      textures.set(name,texture);
    }),
    loader.loadAsync(base+'village.glb').then(gltf => {
      village = gltf.scene;
      loaded.push(village);
    }),
    includeWallDetails && loader.loadAsync(base+'wall-details.glb').then(gltf => {
      wallDetails = gltf.scene;
      loaded.push(wallDetails);
    }),
    loader.loadAsync(base+'tea-stall.glb').then(gltf => {
      teaStall = gltf.scene.getObjectByName('TeaStallJoinery');
      loaded.push(gltf.scene);
    }),
  ]);
  const failure = results.find(r => r.status === 'rejected');
  if (failure) {
    for (const texture of textures.values()) texture.dispose();
    throw failure.reason;
  }
  return {textures,village,wallDetails,teaStall};
}

// Use the existing triangles for both paving and masonry. A ramp's upper
// faces retain world-scale joints; its vertical end gets a side projection.
function surfaceUV(geometry, sx, sy) {
  if (geometry.attributes.uv) return;
  const {position,normal} = geometry.attributes;
  const uv = new Float32Array(position.count*2);
  for (let i=0; i<position.count; i++) {
    const x=position.getX(i),y=position.getY(i),z=position.getZ(i);
    const top = Math.abs(normal.getY(i)) > .6;
    uv[2*i] = (top || Math.abs(normal.getZ(i)) > .6 ? x : z)/sx;
    uv[2*i+1] = (top ? z : y)/sy;
  }
  geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));
}

// Split the instancing by bank so the chase camera can cull buildings and
// crowns behind the player separately from the visible opposite bank.
function villageBatches(village, replacedTrees) {
  village.updateMatrixWorld(true);
  const buckets = new Map(), root = new THREE.Group();
  village.traverse(n => {
    if (!n.isMesh || n.name.startsWith('VaultCraft') || (replacedTrees && n.name.startsWith('Grove'))) return;
    const {x,z} = n.position;
    const side = Math.abs(x)>Math.abs(z) ? (x<0?'west':'east') : (z<0?'north':'south');
    const key = side+n.geometry.uuid;
    if (!buckets.has(key)) buckets.set(key,[]);
    buckets.get(key).push(n);
  });
  for (const nodes of buckets.values()) {
    const first = nodes[0];
    const batch = new THREE.InstancedMesh(first.geometry,first.material,nodes.length);
    nodes.forEach((node,i) => batch.setMatrixAt(i,node.matrixWorld));
    batch.computeBoundingSphere(); batch.receiveShadow = true;
    batch.castShadow = !first.name.startsWith('Grove');
    root.add(batch);
  }
  return root;
}

function wallBatches(map,templates,finish) {
  const buckets=new Map(),finished=new Set(),root=new THREE.Group();
  const box=new THREE.Box3(),size=new THREE.Vector3(),center=new THREE.Vector3();
  const pose=new THREE.Object3D();
  map.updateMatrixWorld(true);
  map.traverse(node=>{
    const kind=node.name.match(/LaneSpine|LaneWing|InnerSpine|SpawnScreen|QuayParapet/)?.[0];
    if(!node.isMesh || !kind)return;
    const template=templates.getObjectByName('Wall'+kind);
    node.geometry.computeBoundingBox();
    box.copy(node.geometry.boundingBox);box.getSize(size);box.getCenter(center);
    pose.position.set(center.x,box.min.y,center.z);
    pose.rotation.set(0,0,0);pose.scale.copy(size);pose.updateMatrix();
    const matrix=new THREE.Matrix4().multiplyMatrices(node.matrixWorld,pose.matrix);
    const world=new THREE.Vector3().setFromMatrixPosition(matrix);
    const bank=Math.abs(world.x)>Math.abs(world.z)?(world.x<0?'west':'east'):(world.z<0?'north':'south');
    const key=kind+bank;
    if(!buckets.has(key))buckets.set(key,{template,matrices:[]});
    buckets.get(key).matrices.push(matrix);
    node.visible=false;
  });
  for(const {template,matrices} of buckets.values()) {
    if(!finished.has(template)) {
      finish(template);finished.add(template);
    }
    const batch=new THREE.InstancedMesh(template.geometry,template.material,matrices.length);
    batch.name=template.name;
    matrices.forEach((matrix,i)=>batch.setMatrixAt(i,matrix));
    batch.castShadow=batch.receiveShadow=true;
    batch.computeBoundingSphere();root.add(batch);
  }
  root.name='Rounded coursed arena walls';
  return root;
}

function paintedFronts(village,atlas) {
  const points=[],uv=[],indices=[];
  const point=new THREE.Vector3();
  function atlasUV(cell,u,v) {
    uv.push(((cell%2)*256+4.5+u*247)/512,1-(Math.floor(cell/2)*256+4.5+(1-v)*247)/1024);
  }
  // One atlas draw for two guild halls, shop windows and folded pennants.
  function panel(node,cell,width,height,x,y,z,facing,fold=0) {
    const count=fold?8:1, start=points.length/3;
    for(let j=0;j<2;j++) for(let i=0;i<=count;i++) {
      const u=i/count;
      point.set(x+(u-.5)*width+(1-j)*fold*.26,
        y+j*height+(1-j)*fold*.17*Math.cos(2*Math.PI*u),
        z+facing*fold*(Math.sin(u*3.6*Math.PI+j*.35)*.43+1-j));
      point.applyMatrix4(node.matrixWorld);points.push(point.x,point.y,point.z);
      atlasUV(cell,u,j);
    }
    for(let i=0;i<count;i++) {
      const a=start+i,b=a+1,c=a+count+1,d=c+1;
      if(facing>0) indices.push(a,b,d,a,d,c); else indices.push(a,d,b,a,c,d);
    }
  }
  village.traverse(n=>{
    if(!n.isMesh)return;
    if(n.name.startsWith('TeaGuild')) {
      const side=-Math.sign(n.position.z),color=side>0?0:1;
      panel(n,3,9.56,6.25,0,.3,side*3.75,side);
      panel(n,color,4.45,4.25,.02,1.76,side*4.12,side,.27);
      for (const x of [-4.29,4.29]) panel(n,color+4,.71,3.27,x,1.82,side*3.96,side,.17);
    } else if(n.name.startsWith('House')) {
      n.geometry.computeBoundingBox();
      const isInn=n.geometry.boundingBox.max.y>7.3, h=isInn?6.1:4.9,w=isInn?6.8:8.5,d=isInn?5.4:4.8;
      for (const side of [-1,1]) panel(n,2,w*.94,h*.38,0,h*.56,side*(d*.5+.19),side);
    } else if(n.name.startsWith('FreightLantern')) {
      panel(n,n.position.z<0?4:5,.54,1.65,-.31,2.59,-.07,-1,.12);
    }
  });
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({map:atlas,side:THREE.DoubleSide,roughness:.88,
    emissiveMap:atlas,emissive:0x6f6c66,emissiveIntensity:.08}));
  mesh.name='Painted tea guild and banners';mesh.receiveShadow=true;
  return mesh;
}

function grounding(map) {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
  const ctx=canvas.getContext('2d'),gradient=ctx.createRadialGradient(32,32,0,32,32,32);
  gradient.addColorStop(0,'rgba(54,42,33,.59)');gradient.addColorStop(.57,'rgba(61,43,27,.36)');
  gradient.addColorStop(1,'rgba(59,46,34,0)');ctx.fillStyle=gradient;ctx.fillRect(0,0,64,64);
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
  const matrices=[],box=new THREE.Box3(),size=new THREE.Vector3(),pose=new THREE.Object3D();
  map.traverse(n=>{
    if(!n.isMesh || !/TeaFreight.*Crate1$|TeaGarden|TeaStall|SpawnScreen|LaneSpine|LaneWing|InnerSpine|Vault$/.test(n.name))return;
    box.setFromObject(n);box.getSize(size);box.getCenter(pose.position);
    pose.position.y=.026;pose.position.x+=.09;pose.position.z+=.10;
    pose.rotation.x=-Math.PI/2;
    const wall=/SpawnScreen|LaneSpine|LaneWing|InnerSpine/.test(n.name);
    pose.scale.set(wall?size.x+.72:size.x*(n.name.includes('Freight')?3.9:1.55)+.25,
      wall?size.z+.72:size.z*1.8+.25,1);
    pose.updateMatrix();matrices.push(pose.matrix.clone());
  });
  const mesh=new THREE.InstancedMesh(new THREE.PlaneGeometry(),new THREE.MeshBasicMaterial({
    map:texture,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,
  }),matrices.length);
  matrices.forEach((matrix,i)=>mesh.setMatrixAt(i,matrix));
  mesh.computeBoundingSphere();mesh.name='Masonry, vault and freight ground contact';
  return mesh;
}

export function setEnvironment(scene, map, assets, renderer, loaded, THREE, bounds, detail) {
  const {textures,village,wallDetails,teaStall} = assets;
  placeBankScenery(map,village,bounds);
  const cameraClearance = createSceneryCameraClearance();
  const anisotropy = Math.min(8,renderer.capabilities.getMaxAnisotropy());
  const detailMaps=[];
  function material(name, vertexColors, bumpScale=0, roughness=.95) {
    const texture=textures.get(name);
    texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
    texture.anisotropy=anisotropy;
    const mat=new THREE.MeshStandardMaterial({map:texture,vertexColors,roughness,side:THREE.DoubleSide});
    if(bumpScale) {
      let relief=textures.get(name+'-relief');
      if(!relief) {
        relief=texture.clone();
        relief.colorSpace=THREE.NoColorSpace;
        detailMaps.push(relief);
      }
      relief.wrapS=relief.wrapT=THREE.RepeatWrapping;
      relief.anisotropy=anisotropy;
      mat.bumpMap=relief;mat.bumpScale=bumpScale;
      mat.roughnessMap=relief;mat.aoMap=relief;mat.aoMapIntensity=.32;
    }
    const paving=name==='flagstones';
    const worldStone=paving || name==='limestone';
    mat.customProgramCacheKey=()=> 'arena-surface-response-v4-'+(paving?'paving':worldStone?'masonry':'local');
    mat.onBeforeCompile=shader=>{
      shader.vertexShader='attribute vec3 surfaceMaterial;\nvarying vec3 arenaSurface;\n'+
        shader.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\narenaSurface=surfaceMaterial;');
      if(worldStone)shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`
        #include <uv_vertex>
        vec4 stoneWorld=vec4(position,1.);
        vec3 stoneNormal=normal;
        #ifdef USE_INSTANCING
          stoneWorld=instanceMatrix*stoneWorld;
          stoneNormal/=vec3(dot(instanceMatrix[0].xyz,instanceMatrix[0].xyz),
            dot(instanceMatrix[1].xyz,instanceMatrix[1].xyz),dot(instanceMatrix[2].xyz,instanceMatrix[2].xyz));
          stoneNormal=mat3(instanceMatrix)*stoneNormal;
        #endif
        stoneWorld=modelMatrix*stoneWorld;
        stoneNormal=normalize(mat3(modelMatrix)*stoneNormal);
        vec2 stoneUV=vec2(abs(stoneNormal.z)>.6?stoneWorld.x:stoneWorld.z,stoneWorld.y)/vec2(2.8,1.7);
        if(abs(stoneNormal.y)>${paving?'.35':'.60'})stoneUV=stoneWorld.xz/${paving?'vec2(1.36,1.36)':'vec2(2.8,1.7)'};
        #ifdef USE_MAP
          vMapUv=stoneUV;
        #endif
        #ifdef USE_BUMPMAP
          vBumpMapUv=stoneUV;
        #endif
        #ifdef USE_ROUGHNESSMAP
          vRoughnessMapUv=stoneUV;
        #endif
        #ifdef USE_AOMAP
          vAoMapUv=stoneUV;
        #endif`);
      shader.fragmentShader='varying vec3 arenaSurface;\n'+shader.fragmentShader
        .replace('#include <roughnessmap_fragment>',`
          float roughnessFactor=roughness;
          #ifdef USE_ROUGHNESSMAP
            float surfaceDetail=texture2D(roughnessMap,vRoughnessMapUv).g;
            roughnessFactor*=${paving ? 'surfaceDetail' : 'mix(1.,.84,smoothstep(.40,.90,surfaceDetail))'};
          #endif
          roughnessFactor=mix(roughnessFactor,arenaSurface.x,step(0.,arenaSurface.x));`)
        .replace('#include <metalnessmap_fragment>',`
          #include <metalnessmap_fragment>
          metalnessFactor=max(metalnessFactor,arenaSurface.y);`)
        .replace('#include <normal_fragment_maps>',`
          #ifdef USE_BUMPMAP
            normal=perturbNormalArb(-vViewPosition,normal,dHdxy_fwd()*arenaSurface.z,faceDirection);
          #endif`);
    };
    return mat;
  }
  const stone=material('flagstones',true,.032,.98), ground=material('earth',true,.018,1);
  const wood=material('timber',true,.028,.93), wall=material('plaster',true,.016,1);
  const glazedWall = wall.clone();
  const ceramic = textures.get('ceramic'), ceramicRelief = textures.get('ceramic-relief');
  for (const texture of [ceramic,ceramicRelief]) {
    texture.flipY = false;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = anisotropy;
  }
  glazedWall.customProgramCacheKey = () => 'arena-plaster-ceramic-v1';
  glazedWall.onBeforeCompile = shader => {
    wall.onBeforeCompile(shader);
    shader.uniforms.ceramicColor = {value:ceramic};
    shader.uniforms.ceramicRelief = {value:ceramicRelief};
    shader.vertexShader = `
      attribute vec2 _ceramic_uv;
      varying vec2 ceramicUv;
    ` + shader.vertexShader.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      ceramicUv = _ceramic_uv;
    `);
    shader.fragmentShader = `
      uniform sampler2D ceramicColor;
      uniform sampler2D ceramicRelief;
      varying vec2 ceramicUv;
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      bool isTile = ceramicUv.x > .5;
      vec2 ceramicDx = dFdx(ceramicUv);
      vec2 ceramicDy = dFdy(ceramicUv);
      vec2 tileSurface = vec2(0.);
      if (isTile) {
        diffuseColor.rgb = textureGrad(ceramicColor,ceramicUv,ceramicDx,ceramicDy).rgb;
        tileSurface = textureGrad(ceramicRelief,ceramicUv,ceramicDx,ceramicDy).rg;
      }
    `).replace('#include <metalnessmap_fragment>', `
      if (isTile) roughnessFactor = tileSurface.g;
      #include <metalnessmap_fragment>
    `).replace('normal=perturbNormalArb(-vViewPosition,normal,dHdxy_fwd()*arenaSurface.z,faceDirection);', `
      if (isTile) {
        float dx = textureGrad(ceramicRelief,ceramicUv + ceramicDx,ceramicDx,ceramicDy).r;
        float dy = textureGrad(ceramicRelief,ceramicUv + ceramicDy,ceramicDx,ceramicDy).r;
        vec2 slope = (vec2(dx,dy) - tileSurface.rr) * .030;
        normal = perturbNormalArb(-vViewPosition,normal,slope,faceDirection);
      } else {
        normal = perturbNormalArb(-vViewPosition,normal,dHdxy_fwd()*arenaSurface.z,faceDirection);
      }
    `);
  };
  const masonry=material('limestone',true,.035,.98);
  masonry.color.set(0xe9eded);
  const cedar=material('vault-cedar',true,.012,.87);
  const oldMaterials = new Set();
  function coat(n, mat, width, height) {
    surfaceUV(n.geometry,width,height); oldMaterials.add(n.material); n.material=mat;
    const surface=new Float32Array(n.geometry.attributes.position.count*3);
    for(let i=0;i<surface.length;i+=3) { surface[i]=-1;surface[i+2]=1; }
    n.geometry.setAttribute('surfaceMaterial',new THREE.BufferAttribute(surface,3));
  }
  const pigment=new THREE.Color();
  function hardware(geometry,i) {
    const {color,surfaceMaterial}=geometry.attributes;
    pigment.fromBufferAttribute(color,i).convertLinearToSRGB();
    const {r,g,b}=pigment;
    const iron=Math.max(r,g,b)-Math.min(r,g,b)<.15 && r<.57;
    const brass=r>.50 && g>r*.74 && b<g*.78;
    if(iron || brass)surfaceMaterial.setXYZ(i,iron?.48:.38,iron?.72:.68,.08);
    else surfaceMaterial.setXYZ(i,.91,0,.10);
  }
  function finishVault(n) {
    coat(n,cedar,1.86,.66);
    const {uv,color}=n.geometry.attributes;
    // Give brass, strap iron and cloth the smooth area of the cedar tile.
    for(let i=0;i<uv.count;i++) {
      if(color.getY(i)>color.getX(i)*.50) {
        uv.setXY(i,.016,.97);hardware(n.geometry,i);
      }
    }
  }
  function finishTimber(n) {
    coat(n,wood,.95,.82);
    const {uv,color}=n.geometry.attributes;
    for(let i=0;i<uv.count;i++) {
      // Retain the smooth paint of straps and the stall's colored canopy.
      const r=color.getX(i),g=color.getY(i),b=color.getZ(i);
      if(r<g*1.75 || g<b*1.2) {
        uv.setXY(i,.008,.985);hardware(n.geometry,i);
      }
    }
  }
  finishTimber(teaStall);
  const craftBase=village.getObjectByName('VaultCraftBase'), craftLid=village.getObjectByName('VaultCraftLid');
  finishVault(craftBase); finishVault(craftLid);
  function addCraft(n,open) {
    const lid=craftLid.clone(), base=craftBase.clone();
    if(open) {
      // Same 20-degree hinge and pivot as arena/src/modules.py damaged_vault.
      const pivot=new THREE.Vector3(0,1.43,.96);
      lid.rotation.x=Math.PI/9;
      lid.position.copy(pivot).applyQuaternion(lid.quaternion).negate().add(pivot);
    }
    for(const detail of [base,lid]) { detail.castShadow=detail.receiveShadow=true; n.add(detail); }
  }
  map.updateMatrixWorld(true);
  map.traverse(n => {
    if (!n.isMesh) return;
    if (/^(RiversideStorehouse|BankWillow)/.test(n.name)) { n.visible=false; return; }
    if (/^(CentralFlagstone|MarketSquare|PavedApproachBedding|LaidFlagstones)$/.test(n.name) ||
        /^(East|West)(Terrace|(North|South)Ramp)$/.test(n.name)) coat(n,stone,1.36,1.36);
    else if (n.name==='ArenaGround' || n.name.endsWith('GrassLane')) coat(n,ground,4.2,4.2);
    else if (/QuayParapet|SpawnScreen|LaneSpine|LaneWing|InnerSpine|DockFoundations|Orchard|Wharf/.test(n.name)) coat(n,masonry,2.8,1.7);
    else if (/^(North|South)Vault$/.test(n.name)) { finishVault(n); addCraft(n,false); }
    else if (/TeaStall$/.test(n.name)) {
      n.geometry = teaStall.geometry;
      oldMaterials.add(n.material);
      n.material = teaStall.material;
    }
    else if (/Crate|TeaFreight/.test(n.name)) finishTimber(n);

  });
  village.traverse(n => {
    if (!n.isMesh || /^(Grove|VaultCraft)/.test(n.name)) return;
    coat(n,n.geometry.hasAttribute('_ceramic_uv') ? glazedWall : wall,1.5,1.4);
  });
  // Damaged modules are cloned by the ordinary state transition. Their trim
  // inherits that lifetime; the destroyed variant contains only debris/coins.
  for(const root of loaded) {
    if(!root.getObjectByName('vault-north-damaged') && !root.getObjectByName('vault-south-damaged'))continue;
    root.traverse(n=>{
      if(n.isMesh && n.name.startsWith('DamagedTeaVault')) { finishVault(n); addCraft(n,true); }
    });
  }
  const sceneryDetail=detail && installArenaDetail(map,detail);
  const grass=installGrassWind(map,THREE);
  const creek=installCreekWater(map,bounds,sceneryDetail?.water);
  const banks = villageBatches(village,Boolean(sceneryDetail));
  const walls=sceneryDetail ? new THREE.Group() : wallBatches(map,wallDetails,n=>coat(n,masonry,2.8,1.7));
  const fronts=paintedFronts(village,textures.get('guild-atlas')),shadows=grounding(map);
  const hillMap = textures.get('tea-ridge');
  hillMap.wrapS = THREE.RepeatWrapping;
  const hillside = new THREE.Mesh(new THREE.CylinderGeometry(102,102,37.2,128,1,true),
    new THREE.MeshBasicMaterial({map:hillMap,fog:false,side:THREE.BackSide,
      transparent:true,depthWrite:false}));
  hillside.position.y = 15.6;
  hillside.rotation.y = .36;
  const sky=textures.get('sky');
  sky.mapping=THREE.EquirectangularReflectionMapping;
  scene.background=sky;
  scene.fog = new THREE.Fog(0xc7d8cb,37,97);
  scene.add(banks,walls,hillside,fronts,shadows);
  loaded.push(banks,walls,hillside,fronts,shadows);
  const light = new THREE.HemisphereLight(0xfff8e6,0xa1afa2,1.34);
  const sun = new THREE.DirectionalLight(0xffecd2,2.39);
  sun.position.set(-27,39,-23); sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-45,right:45,top:45,bottom:-45,near:1,far:120});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(2048,2048); sun.shadow.bias=-.00020; sun.shadow.normalBias=.024;
  scene.add(light,sun);
  return {...cameraClearance,detailStats:sceneryDetail?.stats,update(seconds){grass.update(seconds);creek.update(seconds);},
    grassStats:grass.stats,setGrassFade:grass.setCameraFade,
    setGrassViewer:grass.setViewer,dispose() {
    sun.shadow.dispose(); grass.dispose(); creek.dispose(); sceneryDetail?.dispose(); shadows.dispose();
    for(const group of [banks,walls])group.children.forEach(b=>b.dispose());
    ceramic.dispose(); ceramicRelief.dispose();
    for(const texture of detailMaps)texture.dispose();
    for (const m of oldMaterials) m.dispose();
  }};
}
