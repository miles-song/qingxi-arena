import { ModelStage, THREE, loader } from "./stage.js";
import { loadEffects } from "../../effects/runtime.mjs";
import { createCarriedCask } from "../../game/visuals/carried-cask.mjs";

const $ = (id) => document.getElementById(id);
const buttons = (selector) => [...document.querySelectorAll(selector)];
const fps = 60;
const ctrl = {
  frame: 0,
  endFrame: 0,
  authoredEnd: 0,
  playing: false,
  rate: 1,
  group: "all",
  compare: false,
  capePose: "action",
  effects: true,
};
const portraitCenters = { saitama: 331, genos: 350, cowboy: 295, sijidou: 330 };
const inputOrder = ["LMB", "Shift", "E", "Q", "move"];
const saitamaConcept = "/models/reference/01-saitama.png";
const actionSheets = {
  saitama: ["冲刺关键姿势", "saitama-charge.png"],
  genos: ["喷射与焚烧炮", "genos-jet-beam.png"],
  cowboy: ["抛瓶关键姿势", "cowboy-toss.png"],
  sijidou: ["种植与开花", "sijidou-vine-garden.png"],
};
const assets = new Map();
const playIcon = $("play").innerHTML;
let heroes = [],
  hero,
  clip,
  stage,
  fx,
  carriedCask,
  loadHeroSequence = 0,
  markerNodes = [],
  effectInfo = null;
const pad = (frame) => String(Math.floor(frame + 0.0001)).padStart(3, "0");
function modelUrl(model) {
  return model.startsWith("/")
    ? model
    : "/" + (model.startsWith("models/") ? model : "models/" + model);
}
function referenceUrl(h) {
  return modelUrl(h.referenceTurnaround);
}
function message(text = "", error = false) {
  $("message").textContent = text;
  $("message").hidden = !text;
  $("message").classList.toggle("error", error);
}
function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}
function current() {
  return {
    hero: hero?.id,
    clip: clip?.id,
    frame: Math.floor(ctrl.frame + 0.0001),
    endFrame: ctrl.endFrame,
    authoredEnd: ctrl.authoredEnd,
    playing: ctrl.playing,
    speed: ctrl.rate,
    view: stage?.view,
    scene: stage?.mode,
    compare: ctrl.compare,
    capePose: ctrl.capePose,
    effects: ctrl.effects,
    activeEffects: effectInfo,
    events: clip?.events || [],
    keyframes: clip?.keyframes || [],
    worldPosition: stage?.actor.position.toArray(),
    reference: $("reference-select").value,
  };
}
function guarded(fn) {
  return (...args) =>
    Promise.resolve()
      .then(() => fn(...args))
      .catch((e) => {
        message(e.message, true);
        console.error(e);
      });
}
function roster() {
  $("roster").replaceChildren(
    ...heroes.map((h) => {
      const row = make("button", "roster-card");
      row.dataset.hero = h.id;
      row.setAttribute("aria-pressed", h === hero);
      const photo = make("span", "portrait");
      photo.style.backgroundImage = `url("${referenceUrl(h)}")`;
      photo.style.backgroundPosition = `${(100 * ((portraitCenters[h.id] || 330) - 126)) / (1536 - 252)}% 1%`;
      const copy = make("span", "roster-copy");
      copy.append(make("strong", "", h.name), make("small", "", h.role));
      row.append(photo, copy, make("span", "roster-dot"));
      row.onclick = guarded(() => selectHero(h.id));
      return row;
    }),
  );
}
function listClips() {
  const visible = hero.clips
    .filter(
      (c) =>
        ctrl.group === "all" ||
        (c.input === "move" ? "move" : "skill") === ctrl.group,
    )
    .sort((a, b) => inputOrder.indexOf(a.input) - inputOrder.indexOf(b.input));
  $("clip-count").textContent = `${visible.length} 段`;
  $("clips").replaceChildren(
    ...visible.map((c) => {
      const row = make("button", "clip-row");
      row.dataset.clip = c.id;
      row.setAttribute("aria-pressed", c.id === clip?.id);
      row.append(
        make("span", "slot", { LMB: "LMB", move: "基础" }[c.input] || c.input),
        make("span", "", c.displayName),
        make("span", "clip-end", `${c.keyframes.at(-1).frame} F`),
      );
      row.onclick = guarded(() => selectClip(c.id));
      return row;
    }),
  );
}
function markers() {
  const map = new Map(
    clip.keyframes.map((k) => [k.frame, { ...k, events: [] }]),
  );
  for (const event of clip.events) {
    if (!map.has(event.frame))
      map.set(event.frame, {
        frame: event.frame,
        label: event.label,
        events: [],
      });
    map.get(event.frame).events.push(event);
  }
  if (ctrl.effects && fx?.timeline) {
    // Successful hits, persistent fields, and delayed ticks are inspectable after release.
    const effectNames = {
      spill: "酒液飞溅",
      pool: "酒滩形成",
      "pool-tick": "酒滩脉冲",
      "cask-break": "酒桶破裂",
      muzzle: "掌炮火花",
      heal: "回春叶光",
      reveal: "侦察声环",
      dust: "踏地尘屑",
    };
    for (const cue of fx.timeline.cues) {
      if (
        !effectNames[cue.asset] ||
        fx.timeline.markers.some((m) => m.frame === cue.start)
      )
        continue;
      const label =
        effectNames[cue.asset] + (cue.tick ? ` · ${cue.tick}/6` : "");
      const entry = map.get(cue.start) || {
        frame: cue.start,
        label,
        events: [],
      };
      entry.events.push({ name: cue.asset });
      map.set(cue.start, entry);
    }
  }
  markerNodes = [...map.values()]
    .sort((a, b) => a.frame - b.frame)
    .map((mark) => {
      const row = make(
        "button",
        "event-row" + (mark.events.length ? " has-event" : ""),
      );
      row.dataset.frame = mark.frame;
      const copy = make("span", "key-label", mark.label);
      if (mark.events.length)
        copy.append(
          make("small", "", mark.events.map((e) => e.name).join(" / ")),
        );
      row.append(
        make("span", "stamp", pad(mark.frame) + " F"),
        make("i", "diamond"),
        copy,
      );
      row.onclick = () => seek(mark.frame);
      return row;
    });
  $("events").replaceChildren(...markerNodes);
  $("ticks").replaceChildren(
    ...[...map.values()].map((k) => {
      const tick = make("i", k.events.length ? "event-tick" : "");
      tick.style.left = `${(100 * k.frame) / Math.max(1, ctrl.endFrame)}%`;
      return tick;
    }),
  );
}
function updateTransport() {
  $("frame").textContent = pad(ctrl.frame);
  $("scrub").value = Math.floor(ctrl.frame + 0.0001);
  const last = markerNodes.findLast(
    (node) => Number(node.dataset.frame) <= ctrl.frame + 0.0001,
  );
  for (const node of markerNodes)
    node.setAttribute("aria-current", node === last);
  $("prev-key").disabled = !clip.keyframes.some(
    (key) => key.frame < ctrl.frame - 0.0001,
  );
  $("next-key").disabled = !clip.keyframes.some(
    (key) => key.frame > ctrl.frame + 0.0001,
  );
}
function refreshEnd() {
  ctrl.endFrame = ctrl.effects
    ? Math.max(ctrl.authoredEnd, fx?.endFrame(clip.id) || 0)
    : ctrl.authoredEnd;
  $("scrub").max = ctrl.endFrame;
  $("end-frame").textContent = pad(ctrl.endFrame);
}
function displacement(frame) {
  const pos = new THREE.Vector3();
  // Distances here only frame the preview. Game movement remains authoritative.
  const starts = clip.events.find(
    (e) => e.name === "travel_start" || e.name === "jet_start",
  );
  const ends = clip.events.find(
    (e) => e.name === "travel_end" || e.name === "jet_end",
  );
  if (!starts || !ends) return pos;
  const p = THREE.MathUtils.clamp(
    (frame - starts.frame) / Math.max(1, ends.frame - starts.frame),
    0,
    1,
  );
  if (clip.id === "Charge") pos.z = p * 3.6;
  if (clip.id === "JetLeft") pos.x = p * 1.4;
  if (clip.id === "JetRight") pos.x = -p * 1.4;
  if (clip.id === "JetBack") pos.z = -p * 1.4;
  return pos;
}
function pose(frame, follow = true) {
  stage.pose(
    Math.min(frame, ctrl.authoredEnd) / fps,
    displacement(frame),
    follow,
  );
}
function applyFrame(value) {
  ctrl.frame = THREE.MathUtils.clamp(value, 0, ctrl.endFrame);
  const isAction = ctrl.capePose === "action";
  if (isAction) pose(ctrl.frame);
  effectInfo = fx?.update(clip, ctrl.frame, ctrl.effects && isAction) ?? [];
  carriedCask?.update({
    clip: ctrl.effects && isAction ? clip.id : null,
    frame: ctrl.frame,
    worldCaskActive: effectInfo.some(cue => cue.asset === "cask" && cue.id.startsWith("kick_cask")),
  });
  updateTransport();
  stage.render();
}
function seek(value) {
  const frame = Number(value);
  if (!Number.isFinite(frame)) throw new Error("请输入有效的帧号");
  setPlaying(false);
  changeCapePose("action");
  applyFrame(frame);
  return current();
}
function stepKey(direction) {
  const frames = clip.keyframes.map((k) => k.frame);
  const next =
    direction > 0
      ? frames.find((f) => f > ctrl.frame + 0.0001)
      : frames.findLast((f) => f < ctrl.frame - 0.0001);
  return seek(next ?? ctrl.frame);
}
function setPlaying(value) {
  if (value && ctrl.capePose !== "action") setCapePose("action");
  ctrl.playing = Boolean(value);
  if (ctrl.playing && ctrl.frame >= ctrl.endFrame) applyFrame(0);
  $("play").innerHTML = ctrl.playing ? $("pause-icon").innerHTML : playIcon;
  $("play").setAttribute("aria-label", ctrl.playing ? "暂停" : "播放");
  $("play").title = ctrl.playing ? "暂停" : "播放";
  return current();
}
function setReference(url) {
  $("reference-select").value = url;
  $("reference").src = url;
  $("reference").alt = `${hero.name} · ${$("reference-select").selectedOptions[0].text}`;
  $("open-reference").href = url;
}
function setCompare(value) {
  ctrl.compare = Boolean(value);
  if (!ctrl.compare && ctrl.capePose !== "action") setCapePose("action");
  $("reference-panel").hidden = !ctrl.compare;
  $("compare").setAttribute("aria-pressed", ctrl.compare);
  return current();
}
function changeCapePose(mode) {
  if (mode === ctrl.capePose) return;
  stage.fitCape?.(mode);
  if (mode !== "action") stage.placeActor(new THREE.Vector3());
  ctrl.capePose = mode;
  buttons("[data-cape]").forEach(b =>
    b.setAttribute("aria-pressed", b.dataset.cape === mode),
  );
}
function setCapePose(mode) {
  if (mode !== "action" && !stage.fitCape) throw new Error("披风姿态仅适用于埼玉");
  setPlaying(false);
  changeCapePose(mode);
  applyFrame(ctrl.frame);
  return current();
}
function references() {
  $("cape-controls").hidden = !stage.fitCape;
  const [title, file] = actionSheets[hero.id];
  const reference = referenceUrl(hero);
  const compact = hero.id === "saitama" && reference.endsWith("/01-saitama-compact.png");
  $("reference-select").replaceChildren(
    new Option(compact ? "收拢站姿 · 定稿三视图" : "角色三视图", reference),
    new Option(title, "/art/" + file),
  );
  if (compact)
    $("reference-select").add(new Option("原始概念 · 宽版三视图", saitamaConcept));
  setReference(reference);
}
async function selectHero(id) {
  const next = heroes.find((h) => h.id === id);
  if (!next) throw new Error(`未知角色 ${id}`);
  const sequence = ++loadHeroSequence;
  setPlaying(false);
  message(`正在载入${next.name}…`);
  if (!assets.has(id))
    assets.set(
      id,
      loader.loadAsync(modelUrl(next.model)).catch((e) => {
        assets.delete(id);
        throw e;
      }),
    );
  const asset = await assets.get(id);
  if (sequence !== loadHeroSequence) return current();
  hero = next;
  ctrl.group = "all";
  buttons("[data-group]").forEach((b) =>
    b.setAttribute("aria-pressed", b.dataset.group === "all"),
  );
  changeCapePose("action");
  stage.setHero(asset, next.scaleHeightM || 1.75, next.id);
  $("hero-role").textContent = hero.role;
  $("hero-name").textContent = hero.name;
  $("hero-id").textContent = hero.id;
  $("download").href = modelUrl(hero.model);
  $("download").download = hero.id + ".glb";
  roster();
  references();
  await selectClip(
    hero.clips.find((c) => c.id === "Idle")?.id || hero.clips[0].id,
  );
  if (sequence === loadHeroSequence) message();
  return current();
}
async function selectClip(id) {
  const next = hero.clips.find((c) => c.id === id);
  if (!next) throw new Error(`未知动作 ${id}`);
  setPlaying(false);
  changeCapePose("action");
  clip = next;
  const group = clip.input === "move" ? "move" : "skill";
  if (ctrl.group !== "all" && ctrl.group !== group) {
    ctrl.group = group;
    buttons("[data-group]").forEach((b) =>
      b.setAttribute("aria-pressed", b.dataset.group === group),
    );
  }
  stage.setClip(id);
  ctrl.authoredEnd = clip.keyframes.at(-1).frame;
  fx?.select(hero, clip);
  carriedCask?.dispose();
  carriedCask = hero.id === "cowboy" && id === "RollingCask" ? createCarriedCask(stage.model, fx?.timeline) : null;
  refreshEnd();
  listClips();
  markers();
  $("clip-name").textContent = clip.displayName;
  applyFrame(0);
  return current();
}
function setView(view) {
  stage.setView(view);
  $("view").value = view;
  return current();
}
async function setScene(mode) {
  message(mode === "arena" ? "正在载入青溪茶埠…" : "");
  if (!(await stage.setMode(mode))) return current();
  $("view").querySelector("[value=overview]").hidden = mode !== "arena";
  $("view").value = stage.view;
  document.body.dataset.scene = mode;
  buttons("[data-scene]").forEach((b) =>
    b.setAttribute("aria-pressed", mode === b.dataset.scene),
  );
  if (clip) applyFrame(ctrl.frame);
  message();
  return current();
}
function setEffects(value) {
  ctrl.effects = Boolean(value);
  $("fx").checked = ctrl.effects;
  refreshEnd();
  markers();
  applyFrame(ctrl.frame);
  return current();
}
function setSpeed(rate) {
  const v = Number(rate);
  if (!Number.isFinite(v) || v <= 0) throw new Error("速度必须大于零");
  ctrl.rate = v;
  $("speed").value = v;
  return current();
}
function bind() {
  buttons("[data-cape]").forEach(b =>
    b.onclick = () => setCapePose(b.dataset.cape),
  );
  $("play").onclick = () => setPlaying(!ctrl.playing);
  $("scrub").oninput = (e) => seek(e.target.value);
  $("prev-key").onclick = () => stepKey(-1);
  $("next-key").onclick = () => stepKey(1);
  $("fx").onchange = (e) => setEffects(e.target.checked);
  $("speed").onchange = (e) => setSpeed(e.target.value);
  $("view").onchange = (e) => setView(e.target.value);
  $("compare").onclick = () => setCompare(!ctrl.compare);
  $("reference-select").onchange = (e) => setReference(e.target.value);
  buttons("[data-scene]").forEach(
    (b) => (b.onclick = guarded(() => setScene(b.dataset.scene))),
  );
  buttons("[data-group]").forEach(
    (b) =>
      (b.onclick = () => {
        ctrl.group = b.dataset.group;
        buttons("[data-group]").forEach((n) =>
          n.setAttribute("aria-pressed", n === b),
        );
        listClips();
      }),
  );
  window.addEventListener("keydown", (e) => {
    if (
      e.altKey ||
      e.metaKey ||
      e.ctrlKey ||
      e.target.closest("button, a, input, select, textarea")
    )
      return;
    if (e.code === "Space") {
      e.preventDefault();
      setPlaying(!ctrl.playing);
    } else if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
      e.preventDefault();
      stepKey(e.code === "ArrowLeft" ? -1 : 1);
    }
  });
}
async function init() {
  stage = new ModelStage($("surface"), () => {
    $("view").value = "orbit";
  });
  const response = await fetch("/models/manifest.json");
  if (!response.ok) throw new Error(`无法读取角色清单（${response.status}）`);
  heroes = (await response.json()).characters;
  fx = await loadEffects({
    stage,
    loader,
    THREE,
    pose,
    frame: () => ctrl.frame,
  });
  await selectHero(heroes[0].id);
  bind();
  stage.controls.addEventListener("change", () => stage.render());
  let previous = performance.now();
  function animate(now) {
    const elapsed = Math.min(0.15, (now - previous) / 1000);
    previous = now;
    if (ctrl.playing && clip) {
      let next = ctrl.frame + elapsed * fps * ctrl.rate;
      if (next >= ctrl.endFrame) {
        if (clip.loop && ctrl.endFrame > 0) next %= ctrl.endFrame;
        else {
          next = ctrl.endFrame;
          setPlaying(false);
        }
      }
      applyFrame(next);
    } else if (stage.mode === "arena") {
      stage.render();
    }
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
  return current();
}
window.workshop = {
  selectHero,
  selectClip,
  seek,
  stepKey,
  setView,
  setScene,
  setPlaying,
  setCompare,
  setCapePose,
  setEffects,
  setSpeed,
  state: current,
  get stage() {
    return stage;
  },
  get manifest() {
    return heroes;
  },
};
window.workshop.ready = init().catch((e) => {
  message(`预览载入失败 · ${e.message}`, true);
  console.error(e);
  throw e;
});
window.addEventListener("pagehide",event => { if (!event.persisted) carriedCask?.dispose(); });
