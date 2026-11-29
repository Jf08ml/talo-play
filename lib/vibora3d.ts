import * as THREE from "three";
import { NECK, POWERS, pelletRadius, type PowerKind } from "./viboraSim";
import { DEFAULT_LOOK, type SnakeLook } from "./viboraProgress";
import type { Mood } from "./viboraDraw";
import { floatGeometry, loadModel } from "./gltfUtil";
import { mulberry32 } from "./random";

/**
 * Viborita in 3D (three.js, browser only): the same world as the 2D canvas,
 * seen from above with a tilt. The map's (x, y) is three's (x, 0, y), so the
 * camera looking down with its top toward -z shows it like the 2D view.
 *
 * Bodies are instanced spheres along each snake (they stretch and coil, no
 * model can); heads, hats, power-ups, food and the scenery are the Meshy
 * models in public/models/vibora (meshopt, small webp textures). Until they
 * load, simple shapes stand in. Eyes are drawn by code so the face keeps its
 * moods. "baja" quality: no shadows, coarser spheres, fewer decorations.
 */

export interface Snake3D {
  id: string;
  color: string;
  /** Head first, flat (map coordinates). */
  body: number[];
  a: number;
  r: number;
  look?: SnakeLook;
  mood: Mood;
  /** Where the pupils look (radians). */
  lookAt: number;
  shielded: boolean;
  boosting: boolean;
  magnet: boolean;
  /** 0–1: red on the hard part (online, close to me). */
  danger: number;
  /** How far its head has travelled (keeps the pattern on the body). */
  odo: number;
}

export interface World3D {
  snakes: Snake3D[];
  pellets: { x: number; y: number; v: number; hue: number; grow: number; i: number }[];
  drops: { x: number; y: number; v: number; c: string; alpha: number }[];
  powers: { x: number; y: number; kind: PowerKind; i: number; grow: number }[];
  /** Online: the edge kills (it glows red). */
  deadly: boolean;
}

export type Quality3D = "alta" | "baja";

const M = "/models/vibora/";
const HATS = ["gorra", "mono", "flor", "cuernos", "aureola"] as const;
const POWER_FILE: Record<PowerKind, string> = { iman: "poder-iman", escudo: "poder-escudo", turbo: "poder-rayo", estrella: "poder-estrella" };
const DECOR = ["arbusto", "rocas", "hongos", "cristales", "pasto"] as const;
const FOV = 40;
/** Length of one stone piece of the wall, in map units. */
const WALL_PIECE = 130;
const GALAXY = new THREE.Color("#7c3aed");
const TILT = (28 * Math.PI) / 180;

/** Normalized model: a scene clone whose width (x) is 1, base on y = 0, centered. */
function normalized(model: THREE.Object3D, by: "x" | "max" = "x"): THREE.Group {
  const o = model.clone(true);
  const box = new THREE.Box3().setFromObject(o, true);
  const size = box.getSize(new THREE.Vector3());
  const s = 1 / (by === "x" ? size.x : Math.max(size.x, size.y, size.z));
  o.position.set((-(box.min.x + box.max.x) / 2) * s, -box.min.y * s, (-(box.min.z + box.max.z) / 2) * s);
  o.scale.multiplyScalar(s);
  const g = new THREE.Group();
  g.add(o);
  return g;
}

/** One geometry (floats, transform baked) out of a whole model, for instancing. */
function mergedGeometry(model: THREE.Object3D, base: THREE.Matrix4): { geo: THREE.BufferGeometry; mat: THREE.Material }[] {
  const out: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
  model.updateMatrixWorld(true);
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = floatGeometry(mesh.geometry);
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(base, mesh.matrixWorld));
    g.computeBoundingSphere();
    out.push({ geo: g, mat: mesh.material as THREE.Material });
  });
  return out;
}

function hexColor(hex: string, k = 0): THREE.Color {
  const c = new THREE.Color(hex);
  if (k > 0) c.lerp(new THREE.Color("#ffffff"), k);
  else if (k < 0) c.multiplyScalar(1 + k);
  return c;
}

/** The floor: soft checkered grass, made once on a canvas. */
function floorTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = "#7cc16a";
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = "#72b860";
  g.fillRect(0, 0, 128, 128);
  g.fillRect(128, 128, 128, 128);
  // A few lighter flecks so it isn't flat.
  const rand = mulberry32(7);
  for (let k = 0; k < 220; k++) {
    g.fillStyle = rand() < 0.5 ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.05)";
    g.fillRect(rand() * 256, rand() * 256, 2 + rand() * 4, 2 + rand() * 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

interface HeadRig {
  group: THREE.Group;
  head: THREE.Object3D | null;
  paint: THREE.MeshStandardMaterial[];
  plates: THREE.MeshStandardMaterial[];
  fallback: THREE.Mesh;
  eyes: THREE.Group;
  whites: THREE.Mesh[];
  pupils: THREE.Mesh[];
  brows: THREE.Mesh[];
  lenses: THREE.Object3D | null;
  hat: THREE.Object3D | null;
  hatId: string;
  eyesId: string;
  color: string;
  shield: THREE.Mesh;
  magnet: THREE.Mesh;
  seen: boolean;
}

export class ViboraScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 1, 1, 12000);
  private sun: THREE.DirectionalLight;
  private shadows: boolean;
  private detail: number;
  private dpr = 1;
  private w = 0;
  private h = 0;
  private arena = new THREE.Group();
  private edgeRing: THREE.Mesh | null = null;
  private arenaKey = "";

  private bodyGeo: THREE.SphereGeometry;
  private bodyMat = new THREE.MeshStandardMaterial({ roughness: 0.38, metalness: 0.05 });
  private bodies: THREE.InstancedMesh;
  private bodyCap = 0;

  private foodMesh: THREE.InstancedMesh;
  private dropMesh: THREE.InstancedMesh;
  private foodCap = 900;

  private rigs = new Map<string, HeadRig>();
  private models = new Map<string, THREE.Object3D>();
  private powerPool: { kind: PowerKind; obj: THREE.Group; ring: THREE.Mesh }[] = [];
  private eyeGeo = new THREE.SphereGeometry(1, 16, 12);
  private whiteMat = new THREE.MeshStandardMaterial({ color: "#f8fafc", roughness: 0.25 });
  private pupilMat = new THREE.MeshStandardMaterial({ color: "#0b0a14", roughness: 0.3 });
  private browGeo = new THREE.BoxGeometry(1, 1, 1);
  private shieldMat = new THREE.MeshBasicMaterial({ color: "#bae6fd", transparent: true, opacity: 0.22, depthWrite: false });
  private magnetMat = new THREE.MeshBasicMaterial({ color: POWERS.iman.color, transparent: true, opacity: 0.7 });
  private raycaster = new THREE.Raycaster();
  private ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private tmp = new THREE.Object3D();
  private col = new THREE.Color();
  private disposed = false;
  /** Frame time average, for the switch to 2D when it's too slow. */
  slowMs = 0;

  /** `preview`: one snake on a transparent background (the lobby card), no arena. */
  constructor(canvas: HTMLCanvasElement, quality: Quality3D, preview = false) {
    this.shadows = quality === "alta" && !preview;
    this.detail = quality === "alta" ? 1 : 0;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: quality === "alta" || preview, alpha: preview, powerPreference: preview ? "default" : "high-performance" });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = this.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    if (!preview) {
      this.scene.background = new THREE.Color("#4f8f45");
      this.scene.fog = new THREE.Fog("#4f8f45", 2600, 6000);
    }

    this.scene.add(new THREE.HemisphereLight("#fffbe8", "#4a6b3a", 1.6));
    this.sun = new THREE.DirectionalLight("#fff6dc", 2.1);
    this.sun.castShadow = this.shadows;
    if (this.shadows) {
      this.sun.shadow.mapSize.set(2048, 2048);
      this.sun.shadow.bias = -0.0008;
      this.sun.shadow.normalBias = 1.5;
    }
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(this.arena);

    this.bodyGeo = new THREE.SphereGeometry(1, quality === "alta" ? 16 : 9, quality === "alta" ? 12 : 7);
    this.bodies = this.makeBodies(2000);

    // Food: berries until the model arrives (then its shape, our colors).
    const berry = new THREE.IcosahedronGeometry(1, 1);
    const foodMat = new THREE.MeshStandardMaterial({ roughness: 0.25, metalness: 0.05 });
    this.foodMesh = new THREE.InstancedMesh(berry, foodMat, this.foodCap);
    this.foodMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.foodCap * 3), 3);
    this.foodMesh.frustumCulled = false;
    this.dropMesh = new THREE.InstancedMesh(berry, foodMat.clone(), 400);
    this.dropMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(400 * 3), 3);
    this.dropMesh.frustumCulled = false;
    this.scene.add(this.foodMesh, this.dropMesh);

    void this.loadModels();
  }

  private makeBodies(cap: number): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(this.bodyGeo, this.bodyMat, cap);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    m.castShadow = this.shadows;
    m.receiveShadow = false;
    m.frustumCulled = false;
    this.bodyCap = cap;
    this.scene.add(m);
    return m;
  }

  private async loadModels() {
    const names = ["cabeza", "lentes", "comida", "muro", ...HATS, ...Object.values(POWER_FILE), ...DECOR];
    await Promise.all(
      names.map(async (n) => {
        const m = await loadModel(`${M}${n}.glb`);
        if (m && !this.disposed) this.models.set(n, m);
      })
    );
    if (this.disposed) return;
    // Food takes the berry's shape (one color per pellet, set per instance).
    const food = this.models.get("comida");
    if (food) {
      const parts = mergedGeometry(normalized(food, "max"), new THREE.Matrix4().makeTranslation(0, -0.5, 0));
      if (parts[0]) {
        this.foodMesh.geometry = parts[0].geo;
        this.dropMesh.geometry = parts[0].geo;
      }
    }
    // Heads and the arena rebuild with the models.
    for (const rig of this.rigs.values()) this.disposeRig(rig);
    this.rigs.clear();
    this.arenaKey = "";
    for (const p of this.powerPool) this.scene.remove(p.obj, p.ring);
    this.powerPool = [];
  }

  // ---- Arena ---------------------------------------------------------------------

  /**
   * The floor, the wall around the edge and the scenery outside. Built once
   * per map; when the edge moves (the arena grows or shrinks) only their
   * positions follow it (`applyRadius`).
   */
  setArena(radius: number, seed: number) {
    const key = `${seed}:${this.models.size}`;
    // A big change of size is laid out again (the wall pieces would stretch too much).
    if (key !== this.arenaKey || Math.abs(radius / this.buildRadius - 1) > 0.25) {
      this.arenaKey = key;
      this.build(radius, seed);
    }
    if (Math.abs(radius - this.radiusNow) > 1) this.applyRadius(radius);
  }

  private floorMesh: THREE.Mesh | null = null;
  private floorTex: THREE.CanvasTexture | null = null;
  private radiusNow = 0;
  private buildRadius = 1;
  /** Instanced pieces placed around the edge: each copy's angle, distance past the edge (or share of the radius inside), turn and size. */
  private placed: { meshes: THREE.InstancedMesh[]; items: { ang: number; off: number; inside: boolean; rot: number; s: number; sy: number }[]; wall: boolean }[] = [];

  private build(radius: number, seed: number) {
    this.clearGroup(this.arena);
    this.placed = [];
    this.radiusNow = 0;
    this.buildRadius = radius;

    const outside = new THREE.Mesh(new THREE.CircleGeometry(9000, 64), new THREE.MeshStandardMaterial({ color: "#5c9e4f", roughness: 1 }));
    outside.rotation.x = -Math.PI / 2;
    outside.position.y = -1;
    outside.receiveShadow = this.shadows;
    this.arena.add(outside);

    this.floorTex = floorTexture();
    this.floorMesh = new THREE.Mesh(new THREE.CircleGeometry(1, 128), new THREE.MeshStandardMaterial({ map: this.floorTex, roughness: 0.95 }));
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.receiveShadow = this.shadows;
    this.arena.add(this.floorMesh);

    // The edge: a band on the floor that glows red online.
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.985, 1, 160),
      new THREE.MeshBasicMaterial({ color: "#f43f5e", transparent: true, opacity: 0.5, depthWrite: false })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.6;
    this.arena.add(ring);
    this.edgeRing = ring;

    const rand = mulberry32((seed ^ 0x51ab) >>> 0);
    // The wall: stone pieces all around, just outside the edge (as many as the edge needs now).
    const wall = this.models.get("muro");
    if (wall) {
      const n = Math.ceil((2 * Math.PI * radius) / WALL_PIECE);
      const items = Array.from({ length: n }, (_, k) => ({ ang: (k / n) * Math.PI * 2, off: 12, inside: false, rot: 0, s: WALL_PIECE * 1.06, sy: 1 }));
      this.place(normalized(wall), items, true, true);
    } else {
      const w = new THREE.Mesh(new THREE.TorusGeometry(1, 0.01, 8, 160), new THREE.MeshStandardMaterial({ color: "#a8a29e", roughness: 0.9 }));
      w.rotation.x = Math.PI / 2;
      w.position.y = 8;
      w.userData.ringWall = true;
      this.arena.add(w);
    }

    // Scenery outside the wall: denser right by it, sparser further out.
    const counts: Record<(typeof DECOR)[number], number> = { arbusto: 70, rocas: 40, hongos: 30, cristales: 18, pasto: 160 };
    const sizes: Record<(typeof DECOR)[number], [number, number]> = { arbusto: [90, 170], rocas: [80, 160], hongos: [60, 110], cristales: [70, 130], pasto: [55, 90] };
    const scale = this.detail ? 1 : 0.45;
    for (const d of DECOR) {
      const model = this.models.get(d);
      if (!model) continue;
      const total = Math.round(counts[d] * scale * (radius / 1700));
      const items = Array.from({ length: total }, () => ({
        ang: rand() * Math.PI * 2,
        off: 80 + Math.pow(rand(), 1.6) * 900,
        inside: false,
        rot: rand() * Math.PI * 2,
        s: sizes[d][0] + rand() * (sizes[d][1] - sizes[d][0]),
        sy: 1,
      }));
      this.place(normalized(model, "max"), items, d !== "pasto", false);
    }
    // Grass tufts inside the arena too, flat, so the floor has some life.
    const grass = this.models.get("pasto");
    if (grass) {
      const items = Array.from({ length: Math.round(90 * scale * (radius / 1700)) }, () => ({
        ang: rand() * Math.PI * 2,
        off: Math.sqrt(rand()) * 0.96,
        inside: true,
        rot: rand() * Math.PI * 2,
        s: 40,
        sy: 0.35,
      }));
      this.place(normalized(grass, "max"), items, false, false);
    }
  }

  private place(model: THREE.Object3D, items: (typeof this.placed)[number]["items"], cast: boolean, isWall: boolean) {
    if (!items.length) return;
    const meshes: THREE.InstancedMesh[] = [];
    for (const { geo, mat } of mergedGeometry(model, new THREE.Matrix4())) {
      mat.userData.shared = true;
      const inst = new THREE.InstancedMesh(geo, mat, items.length);
      inst.castShadow = cast && this.shadows;
      inst.receiveShadow = this.shadows;
      inst.frustumCulled = false;
      this.arena.add(inst);
      meshes.push(inst);
    }
    this.placed.push({ meshes, items, wall: isWall });
  }

  /** Moves everything that hangs on the edge to a new radius. */
  private applyRadius(radius: number) {
    this.radiusNow = radius;
    if (this.floorMesh) this.floorMesh.scale.set(radius, radius, 1);
    if (this.floorTex) this.floorTex.repeat.set((radius * 2) / 240, (radius * 2) / 240);
    if (this.edgeRing) this.edgeRing.scale.set(radius, radius, 1);
    this.arena.children.forEach((o) => {
      if (o.userData.ringWall) o.scale.set(radius + 14, radius + 14, 1400);
    });
    for (const group of this.placed) {
      // The wall's pieces stretch to close the circle at any size.
      const stretch = group.wall ? (2 * Math.PI * radius) / group.items.length / WALL_PIECE : 1;
      group.items.forEach((it, i) => {
        const rr = it.inside ? it.off * radius : radius + it.off;
        this.tmp.position.set(Math.cos(it.ang) * rr, 0, Math.sin(it.ang) * rr);
        if (group.wall) {
          this.tmp.rotation.set(0, -it.ang - Math.PI / 2, 0);
          this.tmp.scale.set(it.s * stretch, it.s, it.s);
        } else {
          this.tmp.rotation.set(0, it.rot, 0);
          this.tmp.scale.set(it.s, it.s * it.sy, it.s);
        }
        this.tmp.updateMatrix();
        for (const m of group.meshes) m.setMatrixAt(i, this.tmp.matrix);
      });
      for (const m of group.meshes) m.instanceMatrix.needsUpdate = true;
    }
  }

  private clearGroup(g: THREE.Group) {
    g.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material & { map?: THREE.Texture | null };
        // Model materials are shared with the cache: only our own go.
        if (!mat.userData?.shared) {
          mat.map?.dispose();
          mat.dispose();
        }
      }
    });
    g.clear();
  }

  // ---- Camera --------------------------------------------------------------------

  /** Follows (x, y) at `zoom` screen pixels per map unit, like the 2D view. */
  setCamera(x: number, y: number, zoom: number, w: number, h: number, dpr: number) {
    if (w !== this.w || h !== this.h || dpr !== this.dpr) {
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / Math.max(1, h);
    }
    const span = h / zoom;
    const dist = span / (2 * Math.tan(((FOV / 2) * Math.PI) / 180));
    this.camera.position.set(x, Math.cos(TILT) * dist, y + Math.sin(TILT) * dist);
    this.camera.up.set(0, 0, -1);
    this.camera.lookAt(x, 0, y);
    this.camera.far = dist * 3 + 3000;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    // The sun's shadow box follows the camera.
    this.sun.position.set(x - 500, 1400, y - 900);
    this.sun.target.position.set(x, 0, y);
    if (this.shadows) {
      const half = span * 0.9;
      const cam = this.sun.shadow.camera;
      cam.left = -half;
      cam.right = half;
      cam.top = half;
      cam.bottom = -half;
      cam.near = 100;
      cam.far = 3500;
      cam.updateProjectionMatrix();
    }
  }

  /** The preview card's camera: a little from the front and above, framing `span` map units. */
  setPreviewCamera(w: number, h: number, dpr: number, span: number) {
    if (w !== this.w || h !== this.h || dpr !== this.dpr) {
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
    }
    this.camera.aspect = w / Math.max(1, h);
    this.camera.up.set(0, 1, 0);
    // Wide and low cards need the camera further back, or the head leaves the frame.
    const dist = Math.max((span / (2 * Math.tan(((FOV / 2) * Math.PI) / 180)) / Math.max(1, this.camera.aspect)) * 2.2, span * 0.85);
    this.camera.position.set(dist * 0.32, dist * 0.55, dist * 0.78);
    this.camera.lookAt(-15, 0, 22);
    this.camera.near = 1;
    this.camera.far = dist * 4;
    this.camera.updateProjectionMatrix();
    this.sun.position.set(-200, 600, 400);
    this.sun.target.position.set(0, 0, 0);
  }

  /** A map point (at a height) on the screen, in CSS pixels. */
  project(x: number, y: number, height = 0): { x: number; y: number } {
    const v = new THREE.Vector3(x, height, y).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.w, y: ((1 - v.y) / 2) * this.h };
  }

  /** Screen pixels per map unit around a point (for sizes on the overlay). */
  scaleAt(x: number, y: number): number {
    const a = this.project(x, y);
    const b = this.project(x + 100, y);
    return Math.hypot(b.x - a.x, b.y - a.y) / 100;
  }

  /** Where a screen point lands on the floor (map coordinates). */
  screenToWorld(sx: number, sy: number): { x: number; y: number } | null {
    this.raycaster.setFromCamera(new THREE.Vector2((sx / this.w) * 2 - 1, 1 - (sy / this.h) * 2), this.camera);
    const p = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.ground, p) ? { x: p.x, y: p.z } : null;
  }

  /** The map box the screen sees (to skip what's off screen). */
  bounds(): { minX: number; maxX: number; minY: number; maxY: number } {
    const pts = [
      [0, 0],
      [this.w, 0],
      [0, this.h],
      [this.w, this.h],
    ]
      .map(([sx, sy]) => this.screenToWorld(sx, sy))
      .filter((p): p is { x: number; y: number } => !!p);
    if (!pts.length) return { minX: -1e9, maxX: 1e9, minY: -1e9, maxY: 1e9 };
    return {
      minX: Math.min(...pts.map((p) => p.x)) - 60,
      maxX: Math.max(...pts.map((p) => p.x)) + 60,
      minY: Math.min(...pts.map((p) => p.y)) - 60,
      maxY: Math.max(...pts.map((p) => p.y)) + 60,
    };
  }

  // ---- Snakes ----------------------------------------------------------------

  private rig(id: string): HeadRig {
    let rig = this.rigs.get(id);
    if (rig) return rig;
    const group = new THREE.Group();
    const model = this.models.get("cabeza");
    let head: THREE.Object3D | null = null;
    const paint: THREE.MeshStandardMaterial[] = [];
    const plates: THREE.MeshStandardMaterial[] = [];
    if (model) {
      head = normalized(model);
      head.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
        mat.roughness = 0.35;
        mesh.material = mat;
        mesh.castShadow = this.shadows;
        (mat.name === "Placas" ? plates : paint).push(mat);
      });
      group.add(head);
    }
    const fallback = new THREE.Mesh(this.bodyGeo, new THREE.MeshStandardMaterial({ roughness: 0.35 }));
    fallback.scale.set(0.5, 0.36, 0.6);
    fallback.position.y = 0.2;
    fallback.visible = !head;
    group.add(fallback);
    const eyes = new THREE.Group();
    group.add(eyes);
    const shield = new THREE.Mesh(this.eyeGeo, this.shieldMat);
    shield.scale.setScalar(1.15);
    shield.position.y = 0.2;
    group.add(shield);
    const magnet = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.05, 6, 40), this.magnetMat);
    magnet.rotation.x = Math.PI / 2;
    magnet.position.y = 0.1;
    group.add(magnet);
    this.scene.add(group);
    rig = { group, head, paint, plates, fallback, eyes, whites: [], pupils: [], brows: [], lenses: null, hat: null, hatId: "", eyesId: "", color: "", shield, magnet, seen: true };
    this.rigs.set(id, rig);
    return rig;
  }

  /** Eyes for a look: two (or one, cíclope), with brows; sunglasses are a model. */
  private buildEyes(rig: HeadRig, eyesId: string) {
    rig.eyesId = eyesId;
    rig.eyes.clear();
    rig.whites = [];
    rig.pupils = [];
    rig.brows = [];
    if (rig.lenses) rig.group.remove(rig.lenses);
    rig.lenses = null;
    if (eyesId === "lentes" && this.models.get("lentes")) {
      const l = normalized(this.models.get("lentes")!);
      // Lying over the eyes, leaning back like on a face.
      l.scale.setScalar(1.0);
      l.position.set(0, 0.42, 0.28);
      l.rotation.x = -0.55;
      rig.lenses = l;
      rig.group.add(l);
      return;
    }
    const sides = eyesId === "ciclope" ? [0] : [-1, 1];
    for (const side of sides) {
      const white = new THREE.Mesh(this.eyeGeo, this.whiteMat);
      white.position.set(side * 0.27, 0.4, 0.24);
      const pupil = new THREE.Mesh(this.eyeGeo, this.pupilMat);
      rig.eyes.add(white, pupil);
      rig.whites.push(white);
      rig.pupils.push(pupil);
      const brow = new THREE.Mesh(this.browGeo, this.pupilMat);
      brow.scale.set(0.26, 0.05, 0.07);
      rig.eyes.add(brow);
      rig.brows.push(brow);
    }
  }

  private buildHat(rig: HeadRig, hatId: string) {
    rig.hatId = hatId;
    if (rig.hat) rig.group.remove(rig.hat);
    rig.hat = null;
    const model = hatId !== "ninguno" ? this.models.get(hatId) : undefined;
    if (!model) return;
    const hat = normalized(model, "max");
    // Sitting on the back of the head, facing where the head goes.
    if (hatId === "gorra") {
      hat.scale.setScalar(0.62);
      hat.position.set(0, 0.42, -0.12);
      hat.rotation.y = Math.PI; // The visor backwards, off the eyes.
    } else if (hatId === "aureola") {
      hat.scale.setScalar(0.62);
      hat.position.set(0, 0.86, -0.08);
    } else if (hatId === "cuernos") {
      hat.scale.setScalar(0.95);
      hat.position.set(0, 0.42, -0.18);
    } else if (hatId === "flor") {
      hat.scale.setScalar(0.42);
      hat.position.set(0.3, 0.5, -0.12);
      hat.rotation.set(-0.5, 0, -0.35);
    } else {
      hat.scale.setScalar(0.48);
      hat.position.set(0, 0.48, -0.3);
      hat.rotation.x = -0.4;
    }
    rig.hat = hat;
    rig.group.add(hat);
  }

  private disposeRig(rig: HeadRig) {
    this.scene.remove(rig.group);
    rig.paint.forEach((m) => m.dispose());
    rig.plates.forEach((m) => m.dispose());
    (rig.fallback.material as THREE.Material).dispose();
    (rig.magnet.geometry as THREE.BufferGeometry).dispose();
  }

  // ---- Frame ----------------------------------------------------------------

  render(world: World3D, t: number) {
    let n = 0;
    const need = world.snakes.reduce((s, v) => s + v.body.length, 0) + 64;
    if (need > this.bodyCap) {
      this.scene.remove(this.bodies);
      this.bodies.dispose();
      this.bodies = this.makeBodies(Math.ceil(need * 1.5));
    }
    for (const r of this.rigs.values()) r.seen = false;

    for (const v of world.snakes) {
      if (v.body.length < 4) continue;
      const look = v.look ?? DEFAULT_LOOK;
      const r = v.r;
      const base = look.p === "dorada" ? "#f5b81c" : look.p === "galaxia" ? "#312e81" : v.color;
      const baseC = hexColor(base, v.boosting ? 0.18 : 0);
      const light = hexColor(base, 0.35);
      const dark = hexColor(base, -0.45);
      const neck = hexColor(base, -0.25);
      const red = new THREE.Color("#f43f5e");
      const pulse = v.danger * (0.55 + 0.35 * Math.sin(t / 110));
      const step = Math.max(3, r * (this.detail ? 0.55 : 0.75));
      const pts = sampleAlong(v.body, step);
      const count = pts.length / 3;
      const total = pts[pts.length - 1];
      const band = r * 1.7;
      const alpha = v.shielded ? 0.6 + 0.2 * Math.sin(t / 90) : 1;
      // Tail first so the instance order roughly matches depth.
      for (let i = count - 1; i >= 1 && n < this.bodyCap; i--) {
        const d = pts[i * 3 + 2];
        const taper = total > 0 && d > total * 0.65 ? 1 - 0.45 * ((d - total * 0.65) / (total * 0.35)) : 1;
        const s = r * 1.05 * taper;
        const b = Math.floor((v.odo - d) / band);
        const mod = (k: number) => ((b % k) + k) % k;
        if (d <= NECK) this.col.copy(neck).lerp(red, pulse);
        else if (look.p === "rayas" || look.p === "dorada") this.col.copy(mod(3) === 0 ? light : baseC);
        else if (look.p === "anillos") this.col.copy(mod(4) < 2 ? baseC : dark);
        else if (look.p === "arcoiris") this.col.setHSL((((b * 24 + t / 20) % 360) + 360) % 360 / 360, 0.85, 0.6);
        else if (look.p === "puntos") this.col.copy(mod(2) === 0 && i % 2 === 0 ? light : baseC);
        else if (look.p === "galaxia") this.col.copy(baseC).lerp(GALAXY, 0.5 + 0.5 * Math.sin(i * 0.9 + t / 400));
        else this.col.copy(baseC);
        if (alpha < 1) this.col.lerp(new THREE.Color("#e0f2fe"), 1 - alpha);
        this.tmp.position.set(pts[i * 3], s * 0.92, pts[i * 3 + 1]);
        this.tmp.rotation.set(0, 0, 0);
        this.tmp.scale.set(s, s * 0.92, s);
        this.tmp.updateMatrix();
        this.bodies.setMatrixAt(n, this.tmp.matrix);
        this.bodies.setColorAt(n, this.col);
        n++;
      }

      // The head.
      const rig = this.rig(v.id);
      rig.seen = true;
      if (rig.eyesId !== look.e) this.buildEyes(rig, look.e);
      if (rig.hatId !== look.h) this.buildHat(rig, look.h);
      const colorKey = `${base}|${v.boosting}|${pulse.toFixed(1)}`;
      if (rig.color !== colorKey) {
        rig.color = colorKey;
        for (const m of rig.paint) m.color.copy(baseC);
        for (const m of rig.plates) m.color.copy(neck).lerp(red, pulse);
        (rig.fallback.material as THREE.MeshStandardMaterial).color.copy(baseC);
      }
      const width = r * 3.3;
      rig.group.position.set(pts[0] + Math.cos(v.a) * r * 0.45, 0, pts[1] + Math.sin(v.a) * r * 0.45);
      rig.group.rotation.set(0, Math.PI / 2 - v.a, 0);
      rig.group.scale.setScalar(width);
      this.face(rig, v, t);
      rig.shield.visible = v.shielded;
      if (v.shielded) rig.shield.scale.setScalar(1.15 + 0.04 * Math.sin(t / 120));
      rig.magnet.visible = v.magnet;
      if (v.magnet) rig.magnet.rotation.z = t / 300;
    }
    this.bodies.count = n;
    this.bodies.instanceMatrix.needsUpdate = true;
    if (this.bodies.instanceColor) this.bodies.instanceColor.needsUpdate = true;
    for (const [id, rig] of this.rigs) {
      if (rig.seen) continue;
      this.disposeRig(rig);
      this.rigs.delete(id);
    }

    // Food and remains.
    let f = 0;
    for (const p of world.pellets) {
      if (f >= this.foodCap) break;
      const s = pelletRadius(p.v) * 2.3 * p.grow;
      this.tmp.position.set(p.x, s * 0.9 + 2 * Math.sin(t / 260 + p.i), p.y);
      this.tmp.rotation.set(0, t / 900 + p.i, 0);
      this.tmp.scale.setScalar(s);
      this.tmp.updateMatrix();
      this.foodMesh.setMatrixAt(f, this.tmp.matrix);
      this.foodMesh.setColorAt(f, this.col.setHSL(p.hue / 360, 0.95, 0.55));
      f++;
    }
    this.foodMesh.count = f;
    this.foodMesh.instanceMatrix.needsUpdate = true;
    if (this.foodMesh.instanceColor) this.foodMesh.instanceColor.needsUpdate = true;
    let dn = 0;
    for (const d of world.drops) {
      if (dn >= 400) break;
      const s = pelletRadius(Math.max(2.4, Math.min(d.v, 6))) * 1.7 * (0.6 + 0.4 * d.alpha) * (1 + 0.12 * Math.sin(t / 200 + d.x));
      this.tmp.position.set(d.x, s, d.y);
      this.tmp.rotation.set(0, t / 700 + d.x, 0);
      this.tmp.scale.setScalar(s);
      this.tmp.updateMatrix();
      this.dropMesh.setMatrixAt(dn, this.tmp.matrix);
      this.dropMesh.setColorAt(dn, this.col.set(d.c));
      dn++;
    }
    this.dropMesh.count = dn;
    this.dropMesh.instanceMatrix.needsUpdate = true;
    if (this.dropMesh.instanceColor) this.dropMesh.instanceColor.needsUpdate = true;

    // Power-ups: the model floating and turning over a pulsing ring.
    for (let k = 0; k < world.powers.length; k++) {
      const pw = world.powers[k];
      let slot = this.powerPool[k];
      if (!slot || slot.kind !== pw.kind) {
        if (slot) this.scene.remove(slot.obj, slot.ring);
        const model = this.models.get(POWER_FILE[pw.kind]);
        const obj = model ? normalized(model, "max") : new THREE.Group();
        if (!model) obj.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.5), new THREE.MeshStandardMaterial({ color: POWERS[pw.kind].color })));
        obj.traverse((o) => ((o as THREE.Mesh).castShadow = this.shadows));
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.85, 1, 40),
          new THREE.MeshBasicMaterial({ color: POWERS[pw.kind].color, transparent: true, opacity: 0.6, depthWrite: false })
        );
        ring.rotation.x = -Math.PI / 2;
        slot = { kind: pw.kind, obj, ring };
        this.powerPool[k] = slot;
        this.scene.add(obj, ring);
      }
      const size = 58 * pw.grow;
      slot.obj.visible = slot.ring.visible = true;
      slot.obj.scale.setScalar(size);
      slot.obj.position.set(pw.x, 10 + 6 * Math.sin(t / 300 + pw.i), pw.y);
      // Facing the camera, rocking a little (seen edge-on they vanish).
      slot.obj.rotation.set(-0.5, Math.sin(t / 500 + pw.i) * 0.6, 0);
      const k2 = (t / 1200 + pw.i * 0.37) % 1;
      slot.ring.position.set(pw.x, 0.8, pw.y);
      slot.ring.scale.setScalar(26 * (1 + k2 * 0.9));
      (slot.ring.material as THREE.MeshBasicMaterial).opacity = 0.6 * (1 - k2);
    }
    for (let k = world.powers.length; k < this.powerPool.length; k++) this.powerPool[k].obj.visible = this.powerPool[k].ring.visible = false;

    if (this.edgeRing) {
      const m = this.edgeRing.material as THREE.MeshBasicMaterial;
      m.opacity = world.deadly ? 0.45 + 0.25 * Math.sin(t / 280) : 0.28;
    }
    const t0 = performance.now();
    this.renderer.render(this.scene, this.camera);
    this.slowMs = this.slowMs * 0.95 + (performance.now() - t0) * 0.05;
  }

  /** Eyes by look and mood, pupils toward where it's going. */
  private face(rig: HeadRig, v: Snake3D, t: number) {
    const look = v.look ?? DEFAULT_LOOK;
    const mood = v.mood;
    if (rig.lenses) return;
    const big = look.e === "grandes" ? 1.25 : 1;
    const cyclops = look.e === "ciclope";
    const er = (cyclops ? 0.24 : 0.17) * big * (mood === "susto" ? 1.15 : 1);
    const pr = (mood === "susto" ? 0.45 : mood === "turbo" ? 0.62 : 0.55) * er;
    const blink = Math.sin(t / 1300 + v.odo * 0.001) > 0.985;
    const closed = mood === "feliz" || mood === "dolor" || blink;
    // Pupils look along `lookAt`, relative to the head.
    const rel = v.lookAt - v.a;
    const px = -Math.sin(rel) * er * 0.4;
    const pz = Math.cos(rel) * er * 0.45;
    rig.whites.forEach((w, k) => {
      const side = cyclops ? 0 : k === 0 ? -1 : 1;
      w.position.set(side * 0.27, 0.42, cyclops ? 0.28 : 0.24);
      w.visible = !closed;
      w.scale.setScalar(er);
      const p = rig.pupils[k];
      if (closed) {
        // A closed eye: a dark lid line where the eye was.
        p.position.set(w.position.x, w.position.y + er * 0.5, w.position.z);
        p.scale.set(er * 0.95, er * 0.14, er * 0.3);
      } else {
        p.position.set(w.position.x + px, w.position.y + er * 0.55, w.position.z + pz);
        p.scale.setScalar(pr);
      }
      const brow = rig.brows[k];
      const angry = look.e === "enojados" || mood === "turbo";
      brow.visible = (angry || mood === "susto" || mood === "dolor") && !cyclops;
      // Lying over the eye (seen from above): slanted in toward the middle when angry.
      brow.position.set(w.position.x, w.position.y + er * 0.95, w.position.z + er * 0.75);
      brow.rotation.set(0, (angry ? 0.5 : -0.4) * (side || 1), 0);
    });
  }

  dispose() {
    this.disposed = true;
    for (const rig of this.rigs.values()) this.disposeRig(rig);
    this.rigs.clear();
    this.clearGroup(this.arena);
    this.bodies.dispose();
    this.foodMesh.dispose();
    this.dropMesh.dispose();
    this.bodyGeo.dispose();
    this.eyeGeo.dispose();
    this.browGeo.dispose();
    this.renderer.dispose();
  }
}

/** Evenly spaced points along a polyline (head first): [x, y, distance from the head]. */
function sampleAlong(body: number[], step: number): number[] {
  const out = [body[0], body[1], 0];
  let need = step;
  let acc = 0;
  for (let i = 2; i + 1 < body.length; i += 2) {
    let ax = body[i - 2];
    let ay = body[i - 1];
    const bx = body[i];
    const by = body[i + 1];
    let len = Math.hypot(bx - ax, by - ay);
    while (len >= need) {
      ax += ((bx - ax) * need) / len;
      ay += ((by - ay) * need) / len;
      acc += need;
      out.push(ax, ay, acc);
      len -= need;
      need = step;
    }
    acc += len;
    need -= len;
  }
  return out;
}
