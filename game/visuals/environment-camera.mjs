import {Box3} from 'three';

// The boundary is a movement limit. Its scenery can extend well beyond the
// placement origin (in particular the corners of a rotated house's roof).
export function placeBankScenery(map, village, limits) {
  const bounds = new Box3();
  function moveOutside(mesh, axis) {
    mesh.updateWorldMatrix(true,false);
    bounds.setFromObject(mesh);
    const positive = mesh.position[axis] > 0;
    const limit = axis === 'x'
      ? (positive ? limits.maxX : limits.minX)
      : (positive ? limits.maxZ : limits.minZ);
    // Includes the near plane and the thin atlas panels attached to the facade.
    const shift = positive ? Math.max(0,limit+.65-bounds.min[axis]) : Math.min(0,limit-.65-bounds.max[axis]);
    mesh.position[axis] += shift;
  }
  map.traverse(node => {
    if (node.isMesh && /^(north|south)Banner/.test(node.name)) moveOutside(node,'z');
  });
  village.traverse(node => {
    if (!node.isMesh) return;
    if (/^House[ZX]/.test(node.name)) moveOutside(node,node.name.startsWith('HouseX') ? 'x' : 'z');
    else if (node.name.startsWith('FreightLantern')) {
      moveOutside(node,Math.abs(node.position.x)>Math.abs(node.position.z) ? 'x' : 'z');
    }
  });
  village.updateMatrixWorld(true);
}

// The vault's lid, the ends of its smashed planks, and the struts between
// the stall's counter and canopy are visible beyond the gameplay colliders.
export function createSceneryCameraClearance() {
  const boundsByProp = new Map();
  return {
    setPropVisual(name, visual) {
      if (!/(Vault|TeaStall)$/.test(name)) return;
      if (!visual) { boundsByProp.delete(name); return; }
      visual.updateWorldMatrix(true,true);
      const bounds = boundsByProp.get(name) ?? new Box3();
      bounds.setFromObject(visual);
      boundsByProp.set(name,bounds);
    },
    cameraWorld(world) {
      return {...world, cameraClearance(point,limit,floorHeightScale) {
        let room = world.cameraClearance(point,limit,floorHeightScale);
        for (const bounds of boundsByProp.values()) {
          room = Math.min(room,Math.max(0,bounds.distanceToPoint(point)-.10));
        }
        return room;
      }};
    },
  };
}
