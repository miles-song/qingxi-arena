import {assetURL} from './asset-version.mjs';

const artRoot = '/play-assets/art/';
const images = new Map();
let ready;

export const artURL = file => images.get(file) ?? assetURL(artRoot + file);
export const iconURL = name => images.size ? `#qingxi-icon-${name}` : assetURL(`${artRoot}icons.svg#${name}`);

async function loadFile(file) {
  // These two backgrounds also appear in the stylesheet before the art loader runs.
  const url = artRoot + file;
  const response = await fetch(file==='wharf.webp' || file==='fallen-vault.webp' ? url : assetURL(url));
  if (!response.ok) throw new Error(`界面素材加载失败 (${file})`);
  return response;
}

async function prepare() {
  const files = ['wharf.webp', 'map.webp', 'fallen-vault.webp'];
  for (const hero of ['saitama', 'genos', 'cowboy', 'sijidou']) {
    files.push(`${hero}-select.webp`, `${hero}-face.webp`);
    for (let slot = 0; slot < 4; slot++) files.push(`${hero}-skill-${slot}.webp`);
  }
  const staged = new Map();
  const bitmapLoads = files.map(async file => {
    const response = await loadFile(file);
    const url = URL.createObjectURL(await response.blob());
    staged.set(file, url);
    const image = new Image();
    image.src = url;
    await image.decode();
  });
  const readSprite = async () => {
    const response = await loadFile('icons.svg');
    const doc = new DOMParser().parseFromString(await response.text(), 'image/svg+xml');
    const svg = doc.documentElement;
    if (svg.localName !== 'svg' || !svg.querySelector('symbol')) throw new Error('界面图标读取失败');
    for (const symbol of svg.querySelectorAll('symbol[id]')) symbol.id = `qingxi-icon-${symbol.id}`;
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.position = 'absolute';
    return document.importNode(svg, true);
  };
  const [sprite, ...bitmaps] = await Promise.allSettled([readSprite(), ...bitmapLoads]);
  const failure = [sprite, ...bitmaps].find(result => result.status === 'rejected');
  if (failure) {
    for (const url of staged.values()) URL.revokeObjectURL(url);
    throw failure.reason;
  }
  // Keep object URLs with this document, including across backgrounding and bfcache.
  document.body.prepend(sprite.value);
  for (const [file, url] of staged) images.set(file, url);
  const favicon = document.querySelector('link[rel="icon"]');
  if (favicon) favicon.href = artURL('saitama-face.webp');
  for (const name of ['wharf', 'fallen-vault']) {
    document.documentElement.style.setProperty(`--art-${name}`, `url("${artURL(`${name}.webp`)}")`);
  }
}

export function preloadArt() {
  ready ??= prepare().catch(error => {ready = undefined; throw error;});
  return ready;
}
