import * as THREE from "three";
import {installGrassWind} from "../../game/visuals/grass-wind.mjs";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createCapeFitting } from "./cape-fitting.js";
import { createStudioReflection } from "../../game/visuals/reflection-environment.mjs";

export { THREE };
export const loader = new GLTFLoader();

export class ModelStage {
  constructor(surface, onOrbit) {
    this.scene = new THREE.Scene();
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8));
    this.renderer.setClearColor(0xffffff, 0);
    surface.append(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(31, 1, 0.025, 250);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0.88, 0);
    this.controls.minDistance = 0.35;
    this.controls.maxDistance = 240;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.addEventListener("start", () => {
      this.view = "orbit";
      onOrbit();
    });
    this.scene.add(new THREE.HemisphereLight(0xfff9e7, 0xd2ccbc, 1.85));
    const key = new THREE.DirectionalLight(0xfff8e5, 2.15);
    key.position.set(3, 6, 4);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xe9f4ff, 0.8);
    rim.position.set(-3, 4, -3);
    this.scene.add(rim);
    this.reflection = createStudioReflection(this.renderer);
    this.scene.environment = this.reflection.texture;
    this.exhibit = new THREE.Group();
    const grid = new THREE.GridHelper(64, 128, 0x84977a, 0xb2b9aa);
    grid.position.y = -0.045;
    grid.material.transparent = true;
    grid.material.opacity = 0.34;
    this.exhibit.add(grid);
    const platform = new THREE.Mesh(
      new THREE.CylinderGeometry(0.96, 0.97, 0.034, 96),
      new THREE.MeshStandardMaterial({ color: 0xcbd2ba, roughness: 0.98 }),
    );
    platform.position.y = -0.022;
    this.exhibit.add(platform);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.88, 0.887, 96),
      new THREE.MeshBasicMaterial({ color: 0x899d80 }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -0.003;
    this.exhibit.add(ring);
    this.scene.add(this.exhibit);
    const shadowCanvas = document.createElement("canvas");
    shadowCanvas.width = shadowCanvas.height = 96;
    const ctx = shadowCanvas.getContext("2d");
    const shade = ctx.createRadialGradient(48, 48, 0, 48, 48, 47);
    shade.addColorStop(0, "rgba(46,55,37,.40)");
    shade.addColorStop(0.4, "rgba(46,55,37,.20)");
    shade.addColorStop(1, "rgba(46,55,37,0)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 96, 96);
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.32, 0.79),
      new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(shadowCanvas),
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.006;
    this.scene.add(this.shadow);
    this.actor = new THREE.Group();
    this.scene.add(this.actor);
    this.height = 1.76;
    this.followPoint = new THREE.Vector3();
    this.nodeMap = new Map();
    this.mode = "isolate";
    this.view = "front";
    this.resize = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      this.renderer.setSize(width, height, false);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      this.render();
    });
    this.resize.observe(surface);
    this.setView("front");
  }
  setHero(asset, height, heroId) {
    this.fitCape?.("action");
    this.mixer?.stopAllAction();
    if (this.model) this.actor.remove(this.model);
    this.model = asset.scene;
    this.actor.add(this.model);
    this.fitCape = heroId === "saitama" ? createCapeFitting(this.model) : null;
    this.mixer = new THREE.AnimationMixer(this.model);
    this.nodeMap.clear();
    this.model.traverse((node) => {
      this.nodeMap.set(node.userData.bone || node.name, node);
      if (node.userData.sockets) this.sockets = node.userData.sockets;
      if (node.isSkinnedMesh) node.frustumCulled = false;
    });
    this.clips = asset.animations;
    this.height = height;
    this.actor.position.set(0, 0, 0);
    this.followPoint.set(0, 0, 0);
    this.setView(this.view);
  }
  setClip(id) {
    this.mixer.stopAllAction();
    const clip = this.clips.find((item) => item.name === id);
    if (!clip) throw new Error(`模型缺少动作 ${id}`);
    this.action = this.mixer
      .clipAction(clip)
      .reset()
      .setLoop(THREE.LoopOnce, 1);
    this.action.clampWhenFinished = true;
    this.action.play();
    this.duration = clip.duration;
  }
  pose(time, displacement, follow = true) {
    // Sampling action.time directly keeps authored endpoints and backward scrubs exact.
    this.action.enabled = true;
    this.action.paused = true;
    this.action.time = THREE.MathUtils.clamp(time, 0, this.duration);
    this.mixer.update(0);
    this.placeActor(displacement, follow);
  }
  placeActor(displacement, follow = true) {
    this.actor.position.copy(displacement);
    this.actor.updateMatrixWorld(true);
    if (!follow) return;
    const delta = new THREE.Vector3().subVectors(
      displacement,
      this.followPoint,
    );
    if (this.view !== "overview") {
      this.camera.position.add(delta);
      this.controls.target.add(delta);
    }
    this.followPoint.copy(displacement);
    this.shadow.position.x = displacement.x;
    this.shadow.position.z = displacement.z;
    this.shadow.position.y = this.mode === "arena" ? 0.048 : 0.006;
  }
  socket(name, target = new THREE.Vector3()) {
    const def = this.sockets?.[name];
    const bone = this.nodeMap.get(def?.bone || name);
    if (!bone) return target.copy(this.actor.position);
    target.fromArray(def?.translation || [0, 0, 0]);
    return bone.localToWorld(target);
  }
  setView(view) {
    const h = this.height,
      aspect = Math.min(1, Math.max(0.6, this.camera.aspect));
    const distance = (h * 2.22) / aspect;
    const pos = this.actor.position;
    this.controls.target.copy(pos).y += h * 0.51;
    const offsets = {
      front: [0, 0.12, distance],
      side: [-distance, 0.12, 0],
      back: [0, 0.12, -distance],
      shoulder: [-0.61, h * 0.44, -1.25],
      orbit: [distance * 0.59, distance * 0.28, distance * 0.79],
      skill: [-7.2, 2.85, 3.5],
      overview: [54, 108, 73],
    };
    if (!(view in offsets) || (view === "overview" && this.mode !== "arena"))
      throw new Error(`镜头不可用 ${view}`);
    if (view === "overview") this.controls.target.set(0, 0, 0);
    if (view === "skill")
      this.controls.target.copy(pos).add(new THREE.Vector3(0, 0.88, 1.55));
    if (view === "shoulder")
      this.controls.target
        .copy(pos)
        .add(new THREE.Vector3(0.05, h * 0.64, 0.85));
    this.camera.position
      .copy(this.controls.target)
      .add(new THREE.Vector3(...offsets[view]));
    this.camera.near = view === "overview" ? 2 : 0.05;
    this.camera.updateProjectionMatrix();
    this.view = view;
    this.controls.update();
    this.render();
  }
  async setMode(mode) {
    if (!["arena", "isolate"].includes(mode))
      throw new Error(`场景不可用 ${mode}`);
    const sequence = (this.sceneSequence = (this.sceneSequence || 0) + 1);
    if (mode === "arena" && !this.arena) {
      this.pendingArena ??= loader
        .loadAsync("/arena/arena.glb")
        .catch((error) => {
          this.pendingArena = null;
          throw error;
        });
      const asset = await this.pendingArena;
      if (sequence !== this.sceneSequence) return false;
      this.arena = asset.scene;
      this.grassWind = installGrassWind(this.arena, THREE);
      this.scene.add(this.arena);
    }
    this.exhibit.visible = mode === "isolate";
    if (this.arena) this.arena.visible = mode === "arena";
    this.scene.background = mode === "arena" ? new THREE.Color(0xe3e9d9) : null;
    this.mode = mode;
    if (mode === "isolate" && this.view === "overview") this.setView("front");
    this.render();
    return true;
  }
  render() {
    if (this.mode === "arena") this.grassWind?.update(performance.now() / 1000);
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.controls.dispose();
    this.resize.disconnect();
    this.reflection.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
