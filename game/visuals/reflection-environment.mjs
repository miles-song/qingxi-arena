import * as THREE from 'three';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';

export function createStudioReflection(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const source = new RoomEnvironment();
  const target = pmrem.fromScene(source, 0.04);
  source.dispose();
  pmrem.dispose();
  return target;
}

export function createArenaReflection(renderer, scene) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromEquirectangular(scene.background);
  pmrem.dispose();
  return target;
}
