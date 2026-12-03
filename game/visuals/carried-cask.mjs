import {BufferAttribute, BufferGeometry} from 'three';

const variants = new WeakMap();

function withoutCask(full,names) {
  const source=full.index?.array, vertices=full.getAttribute('position')?.count;
  if (!source || !vertices || full.groups.length || !Array.isArray(names)) return null;
  if (!names.includes('CaskStavesAndHoops') || names.filter(n=>n==='CaskHead').length!==2) return null;
  // Exporter concatenates each named part's vertices. A boundary is an index
  // across which no triangle reaches. This also recovers older hair/hat layouts.
  const ends=new Uint32Array(vertices);
  for (let i=0;i<source.length;i+=3) {
    const a=source[i],b=source[i+1],c=source[i+2],min=Math.min(a,b,c);
    ends[min]=Math.max(ends[min],a,b,c);
  }
  const hidden=new Uint8Array(vertices);
  let ordinal=0,reach=0;
  for (let i=0;i<vertices;i++) {
    reach=Math.max(reach,ends[i]);
    hidden[i]=names[ordinal]==='CaskStavesAndHoops' || names[ordinal]==='CaskHead';
    if (reach===i) ordinal++;
  }
  if (ordinal!==names.length) return null;
  const indices=source.filter(i=>!hidden[i]);
  if (!indices.length || indices.length===source.length) return null;
  const geometry = new BufferGeometry();
  for (const [name,attr] of Object.entries(full.attributes)) geometry.setAttribute(name,attr);
  geometry.morphAttributes=full.morphAttributes;
  geometry.morphTargetsRelative=full.morphTargetsRelative;
  geometry.boundingBox=full.boundingBox;
  geometry.boundingSphere=full.boundingSphere;
  geometry.setIndex(new BufferAttribute(indices,1));
  return geometry;
}

/** Attach to one cloned GLTFLoader hero. Frame is the sampled clip's authored 60 Hz frame. */
export function createCarriedCask(model, rollingTimeline) {
  const mesh=model.getObjectByName('cowboySignatureEquipment');
  if (!mesh?.isSkinnedMesh) return null;
  const full=mesh.geometry;
  const transfer=rollingTimeline?.cues?.find(c=>c.asset==='cask' && c.motion==='transfer');
  const roll=rollingTimeline?.cues?.find(c=>c.asset==='cask' && c.motion==='roll');
  if (!transfer || !roll) return null;
  let variant=variants.get(full);
  if (!variant) {
    const hidden=withoutCask(full,mesh.userData.partNames);
    if (!hidden) return null;
    variant={hidden,users:0};
    variants.set(full,variant);
  }
  variant.users++;
  let disposed=false;
  return {
    update({clip, frame, worldCaskActive=false}) {
      if (disposed) throw new Error('Carried cask disposed');
      // Authority can destroy the projectile before its nominal flight ends.
      // Once the kick occurs, the authoritative world shot owns visibility.
      const transferActive=clip==='RollingCask' && frame+1e-6>=transfer.start && frame<roll.start-1e-6;
      mesh.geometry=transferActive || worldCaskActive ? variant.hidden : full;
      return mesh.geometry===full;
    },
    dispose() {
      if (disposed) return;
      disposed=true;
      mesh.geometry=full;
      if (--variant.users===0) {
        // The hidden index is exclusive; the vertex buffers still belong to full.
        for (const name of Object.keys(variant.hidden.attributes)) variant.hidden.deleteAttribute(name);
        variant.hidden.morphAttributes={};
        variant.hidden.dispose();
        variants.delete(full);
      }
    },
  };
}
