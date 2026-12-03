import {Group, InstancedMesh, Matrix4, Mesh, Object3D} from 'three';
import {assetURL} from '../asset-version.mjs';

export async function loadArenaDetail(loader, loaded) {
  const base = '/arena/detail-v2/';
  const [placements, kit] = await Promise.allSettled([
    fetch(assetURL(base + 'placements.json')).then(response => {
      if (!response.ok) throw new Error(`地图细节位置加载失败 (${response.status})`);
      return response.json();
    }),
    loader.loadAsync(base + 'detail-kit.glb').then(({scene}) => {
      loaded.push(scene);
      return scene;
    }),
  ]);
  if (placements.status === 'rejected') throw placements.reason;
  if (kit.status === 'rejected') throw kit.reason;
  kit.value.updateMatrixWorld(true);
  const templates = new Map();
  for (const {assetId} of placements.value.instances) {
    if (templates.has(assetId)) continue;
    const node = kit.value.getObjectByName(assetId);
    if (!node) throw new Error(`地图细节模型缺失 ${assetId}`);
    const parts = [];
    const parentInverse = new Matrix4().copy(node.parent.matrixWorld).invert();
    node.traverse(mesh => {
      if (mesh.isMesh) parts.push({mesh, local:new Matrix4().multiplyMatrices(parentInverse,mesh.matrixWorld)});
    });
    if (!parts.length) throw new Error(`地图细节模型为空 ${assetId}`);
    templates.set(assetId,parts);
  }
  return {instances:placements.value.instances, templates};
}

export function installArenaDetail(map, detail) {
  const root = new Group(), batches = new Map(), originals = new Map(), pose = new Object3D();
  root.name = '茶埠地形细节';
  let water;
  for (const instance of detail.instances) {
    for (const name of instance.hideNodes) {
      const old = map.getObjectByName(name);
      if (!old) throw new Error(`地图缺少被替换的节点 ${name}`);
      originals.set(old,old.visible);
    }
    pose.position.fromArray(instance.position);
    pose.rotation.set(0,instance.yawDegrees*Math.PI/180,0);
    pose.scale.fromArray(instance.scale);
    pose.updateMatrix();
    const [x,,z] = instance.position;
    const bank = Math.abs(x)>Math.abs(z) ? (x<0?'west':'east') : (z<0?'north':'south');
    for (const {mesh, local} of detail.templates.get(instance.assetId)) {
      const transform = new Matrix4().multiplyMatrices(pose.matrix,local);
      if (mesh.geometry.hasAttribute('_grass') || mesh.material.name === 'water') {
        // Grass fade and water flow use each patch's model matrix in the shader.
        const patch = new Mesh(mesh.geometry,mesh.material);
        patch.name = instance.id+'_'+mesh.name;
        patch.matrixAutoUpdate = false;
        patch.matrix.copy(transform);
        patch.receiveShadow = true;
        root.add(patch);
        if (mesh.material.name === 'water') water = patch;
        continue;
      }
      const key = mesh.uuid+'/'+bank;
      if (!batches.has(key)) batches.set(key,{mesh,matrices:[],assetId:instance.assetId});
      batches.get(key).matrices.push(transform);
    }
  }
  for (const {mesh,matrices,assetId} of batches.values()) {
    const batch = new InstancedMesh(mesh.geometry,mesh.material,matrices.length);
    batch.name = assetId+'/'+mesh.name;
    matrices.forEach((matrix,index) => batch.setMatrixAt(index,matrix));
    batch.computeBoundingSphere();
    batch.castShadow = assetId !== 'willow-distant' && assetId !== 'creek-waterbed';
    batch.receiveShadow = true;
    root.add(batch);
  }
  for (const old of originals.keys()) old.visible = false;
  map.add(root);
  return {water, stats:{placements:detail.instances.length,batches:batches.size},
    dispose() {
      for (const child of root.children) if (child.isInstancedMesh) child.dispose();
      root.removeFromParent();
      for (const [old,visible] of originals) old.visible=visible;
    }};
}
