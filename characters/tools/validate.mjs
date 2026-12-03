import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import validator from "gltf-validator";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const json = async path => JSON.parse(await readFile(resolve(root, path), "utf8"));
const models = await json("characters/public/models/manifest.json");
const modules = await json("arena/dist/modules/manifest.json");
const fx = await json("effects/manifest.json");
const pathFor = (base, path) => {
  const folder = resolve(root, base);
  const dest = resolve(folder, path);
  const rel = relative(folder, dest).replaceAll("\\", "/");
  assert(rel && !rel.split("/").includes("..") && !rel.includes(":"), `Asset outside ${base}: ${path}`);
  return relative(root, dest).replaceAll("\\", "/");
};
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const files = new Map();
function register(path, group, hero = null, binding = {}) {
  assert(!files.has(path), `Duplicate GLB ${path}`);
  files.set(path, { group, hero, binding });
}
const pub = "characters/public";
const ids = ["cowboy", "genos", "saitama", "sijidou"];
assert.deepEqual(models.characters.map(h => h.id).sort(), ids);
assert.deepEqual(Object.keys(fx.heroes).sort(), ids);
assert.equal(fx.fps, 60);
for (const hero of models.characters) register(pathFor(pub, hero.model), "hero", hero);
register("arena/dist/arena.glb", "arena");
register("game/art/environment/village.glb", "scenery");
register("game/art/environment/wall-details.glb", "scenery");
register("game/art/environment/tea-stall.glb", "scenery");
for (const item of modules.assets) register(pathFor("arena/dist/modules", item.file), "module", null, item);
for (const asset of Object.values(fx.assets)) register(pathFor("effects", asset.url), "effect");

const detailDir = "arena/dist/detail-v2";
const detail = await json(`${detailDir}/manifest.json`);
assert.equal(detail.sourceLayout, "arena/dist/layout.json");
assert.equal(detail.placementFile, "placements.json");
assert.equal(detail.runtime.file, "detail-kit.glb");
const placement = await json(`${detailDir}/${detail.placementFile}`);
assert.equal(placement.physicsSource, detail.sourceLayout);
const layoutHash = digest(await readFile(resolve(root, detail.sourceLayout)));
assert.equal(detail.sourceLayoutSha256, layoutHash, "Detail library layout");
assert.equal(placement.sourceLayoutSha256, layoutHash, "Detail placements layout");
const assets = new Set(detail.assets.map(item => item.id));
const instances = placement.instances;
assert(instances.length && new Set(instances.map(item => item.id)).size === instances.length, "Duplicate or empty detail placements");
const placed = new Set(instances.map(item => item.assetId));
assert.equal(assets.size, detail.assets.length, "Duplicate detail asset IDs");
assert.equal(placed.size, detail.runtime.templates, "Runtime detail template count");
for (const id of placed) assert(assets.has(id), `Unknown placed asset ${id}`);
for (const item of detail.assets) register(pathFor(detailDir, item.file), "detail", null, item);
register(pathFor(detailDir, detail.runtime.file), "detail-kit", null, detail.runtime);

const wood = await json("arena/dist/modules/wood-cover-catalog.json");
assert(wood.assets.length, "Missing wood-cover modules");
for (const entry of wood.assets) {
  const binding = modules.assets.find(item => item.id === entry.id);
  assert(binding && entry.sha256 && binding.file === entry.file &&
    binding.sha256 === entry.sha256 && binding.bytes === entry.bytes, `Wood-cover catalog: ${entry.id}`);
}
const marker = ({ frame, name, label, socket }) => [frame, name, label, socket ?? null];
const report = { validator: validator.version(), total: files.size, clips: 0, errors: 0, warnings: 0, files: [] };
for (const [path, { group, hero, binding }] of files) {
  const bytes = await readFile(resolve(root, path));
  const sha256 = digest(bytes);
  if (binding.sha256) assert.equal(sha256, binding.sha256, `Catalog digest: ${path}`);
  if (binding.bytes != null) assert.equal(bytes.length, binding.bytes, `Catalog byte length: ${path}`);
  const result = await validator.validateBytes(new Uint8Array(bytes), { uri: path, format: "glb" });
  const { numErrors: errors, numWarnings: warnings, numInfos: infos, messages } = result.issues;
  report.errors += errors;
  report.warnings += warnings;
  report.files.push({ path, group, bytes: bytes.length, sha256, errors, warnings, infos });
  for (const issue of messages.filter(m => m.severity <= 1)) {
    console.error(`${path} ${issue.pointer || "/"} ${issue.code} ${issue.message}`);
  }
  if (errors || (!hero && group !== "detail-kit" && group !== "arena")) continue;
  const doc = JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
  if (group === "detail-kit") {
    const templates = doc.scenes[doc.scene ?? 0].nodes.map(index => doc.nodes[index].name);
    assert.deepEqual(templates.sort(), [...placed].sort(), "Packed detail kit must contain every placed template");
    continue;
  }
  if (group === "arena") {
    const nodes = new Set(doc.nodes.map(node => node.name));
    for (const item of instances) {
      for (const name of item.hideNodes) assert(nodes.has(name), `Missing base geometry for ${item.id}: ${name}`);
    }
    continue;
  }
  const timelines = fx.heroes[hero.id];
  const clipIds = hero.clips.map(clip => clip.id);
  assert.deepEqual(doc.animations.map(clip => clip.name).sort(), [...clipIds].sort(), path);
  assert.deepEqual(Object.keys(timelines).sort(), [...clipIds].sort(), hero.id);
  for (const clip of hero.clips) {
    const tag = `${hero.id}/${clip.id}`;
    const embedded = doc.animations.find(a => a.name === clip.id).extras;
    assert.deepEqual(embedded.events, clip.events, `${tag} events`);
    assert.deepEqual(embedded.keyframes, clip.keyframes, `${tag} keys`);
    const t = timelines[clip.id];
    assert.deepEqual(t.markers.map(marker), clip.events.map(marker), `${tag} effects`);
    const markerCues = t.cues.filter(cue => !cue.beforeMarker);
    assert.deepEqual(t.markers.flatMap(m => m.cues).sort(), markerCues.map(c => c.id).sort(), `${tag} cue references`);
    for (const cue of t.cues) {
      assert(Object.hasOwn(fx.assets, cue.asset), `${tag} unknown asset ${cue.asset}`);
      assert(0 <= cue.start && cue.start < cue.end && cue.end <= t.durationFrames, `${tag} cue time`);
      if (cue.beforeMarker) {
        const release = t.markers.find(m => m.name === cue.beforeMarker);
        assert(release && cue.end <= release.frame, `${tag}/${cue.id} preparation overlaps or lacks its release marker`);
      }
    }
  }
  report.clips += hero.clips.length;
}
const args = process.argv.slice(2);
const output = JSON.stringify(report, null, 2) + "\n";
if (args.length === 1 && args[0] === "--json") process.stdout.write(output);
else {
  if (args.length) {
    assert(args[0] === "--report" && args.length === 2, "Usage: validate.mjs [--json | --report file.json]");
    await writeFile(args[1], output);
  }
  console.log(`${report.total} GLBs, ${report.clips} animations, ${report.errors} errors, ${report.warnings} warnings`);
}
if (report.errors || report.clips !== 54) process.exitCode = 1;
