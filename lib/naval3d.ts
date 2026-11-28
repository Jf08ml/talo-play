import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { floatGeometry } from "./gltfUtil";
import { FLEET, SIZE, isHorizontal, isSunk, shipAt, shipCells } from "./naval";

/**
 * Batalla naval's board in 3D (three.js, browser only): a toy board seen at an
 * angle — low-poly water that moves, a frame with A–J / 1–10, the ships
 * (Meshy models in `public/models/naval/`, hull in the player's color) and
 * what the shots did: a buoy on a miss, fire and smoke on a hit, a sunk ship
 * dark and low in the water with smoke.
 *
 * A shot that just happened is animated (`shoot`): the shell flies in an arc
 * and its result (and a sinking) only shows when it lands, then `onLand`
 * tells the page so it can show «¡Tocado!» and play the sound.
 *
 * The board is 10×10 units centered on the origin: column c is x = c − 4.5,
 * row r is z = r − 4.5 (row A far away, at the top of the screen).
 */

export interface BoardView {
  /** The real fleet on this board (100 chars, see lib/naval.ts). */
  fleet: string;
  /** The shots that landed on this board. */
  shots: string;
  /** Draw every ship (my own board, or the game is over); otherwise only sunk ones. */
  reveal: boolean;
  /** Hull color. */
  color: string;
  /** Placing: the ship picked (lifted, with its cells lit). */
  selected: number | null;
  /** Placing: where a dragged ship would go, green if it fits. */
  ghost: { cells: number[]; ok: boolean } | null;
  /** The cell under the crosshair, −1 for none. */
  aim: number;
}

export type LandKind = "miss" | "hit" | "sunk";

const SHIP_FILES = ["barco-portaaviones", "barco-acorazado", "barco-crucero", "barco-submarino", "barco-destructor"];
const HALF = SIZE / 2;
const FRAME_IN = HALF + 0.05;
const FRAME_OUT = HALF + 0.7;
const WATER_Y = 0;
const SHELL_SECONDS = 0.8;
const SINK_SECONDS = 2.4;
const BRAND_YELLOW = "#FFD400";

interface Models {
  ships: THREE.Object3D[];
  buoy: THREE.Object3D;
}

let modelsPromise: Promise<Models | null> | null = null;

/** The ship and buoy models, loaded once for every board. */
export function loadNavalModels(): Promise<Models | null> {
  modelsPromise ??= (async () => {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    await MeshoptDecoder.ready;
    const load = (f: string) => loader.loadAsync(`/models/naval/${f}.glb`).then((g) => g.scene);
    const [ships, buoy] = await Promise.all([Promise.all(SHIP_FILES.map(load)), load("boya")]);
    return { ships, buoy };
  })().catch((err) => {
    console.error(err);
    return null;
  });
  return modelsPromise;
}

const cellX = (idx: number) => (idx % SIZE) - HALF + 0.5;
const cellZ = (idx: number) => Math.floor(idx / SIZE) - HALF + 0.5;

/** Ships float a little in the water. */
const SHIP_SINK_IN = 0.07;

interface ShipObj {
  key: string;
  group: THREE.Group;
  inner: THREE.Group;
  mats: { mat: THREE.MeshStandardMaterial; base: THREE.Color }[];
  height: number;
  modeled: boolean;
  /** 0 afloat … 1 sunk. */
  sink: number;
  sinking: boolean;
}

interface Particle {
  p: THREE.Vector3;
  v: THREE.Vector3;
  age: number;
  life: number;
  s0: number;
  s1: number;
  c0: THREE.Color;
  c1: THREE.Color;
  gravity: number;
}

/** A pool of low-poly puffs drawn as one instanced mesh (smoke, fire, spray). */
class Puffs {
  mesh: THREE.InstancedMesh;
  private parts: Particle[] = [];
  private max: number;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private c = new THREE.Color();

  constructor(material: THREE.Material, max: number) {
    this.max = max;
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), material, max);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, new THREE.Color());
  }

  emit(p: THREE.Vector3, v: THREE.Vector3, life: number, s0: number, s1: number, c0: string, c1: string, gravity = 0) {
    if (this.parts.length >= this.max) this.parts.shift();
    this.parts.push({ p: p.clone(), v: v.clone(), age: 0, life, s0, s1, c0: new THREE.Color(c0), c1: new THREE.Color(c1), gravity });
  }

  update(dt: number) {
    let n = 0;
    const alive: Particle[] = [];
    for (const pt of this.parts) {
      pt.age += dt;
      if (pt.age >= pt.life) continue;
      alive.push(pt);
      pt.v.y += pt.gravity * dt;
      pt.p.addScaledVector(pt.v, dt);
      const k = pt.age / pt.life;
      // Grow (or shrink) and pop out at the end: no transparency needed.
      const size = (pt.s0 + (pt.s1 - pt.s0) * k) * Math.min(1, (1 - k) * 4);
      this.q.setFromAxisAngle(this.s.set(0.3, 1, 0.2).normalize(), pt.age * 2 + pt.life * 7);
      this.m.compose(pt.p, this.q, this.s.setScalar(Math.max(0.0001, size)));
      this.mesh.setMatrixAt(n, this.m);
      this.mesh.setColorAt(n, this.c.copy(pt.c0).lerp(pt.c1, k));
      n++;
    }
    this.parts = alive;
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear() {
    this.parts = [];
    this.mesh.count = 0;
  }
}

interface Shell {
  idx: number;
  from: THREE.Vector3;
  to: THREE.Vector3;
  age: number;
  mesh: THREE.Mesh;
}

interface Ripple {
  mesh: THREE.Mesh;
  age: number;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

function labelTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.font = "bold 44px system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, 32, 35);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export class NavalScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(34, 1, 0.5, 80);
  private canvas: HTMLCanvasElement;
  private raf = 0;
  private last = 0;
  private time = 0;
  private disposed = false;
  private ro: ResizeObserver;
  private disposables: { dispose: () => void }[] = [];

  private water: THREE.Mesh;
  private waterBase: Float32Array;
  private ships = new Map<number, ShipObj>();
  private models: Models | null = null;
  private buoys: THREE.InstancedMesh[] = [];
  private buoyScale = 1;
  private wrecks: THREE.InstancedMesh;
  private tiles: THREE.InstancedMesh;
  private aimGroup = new THREE.Group();
  private smoke: Puffs;
  private fire: Puffs;
  private shells: Shell[] = [];
  private ripples: Ripple[] = [];
  private flash: THREE.PointLight;
  private flashLife = 0;
  private shake = 0;
  private emitClock = new Map<number, number>();

  private view: BoardView | null = null;
  /** Shells in the air: their cells look unshot until they land. */
  private pending = new Set<number>();
  private incomingFrom: "near" | "far";
  private onLand?: (idx: number, kind: LandKind, ship: number) => void;
  private built = false;

  constructor(
    canvas: HTMLCanvasElement,
    opts: { incomingFrom: "near" | "far"; onLand?: (idx: number, kind: LandKind, ship: number) => void },
  ) {
    this.canvas = canvas;
    this.incomingFrom = opts.incomingFrom;
    this.onLand = opts.onLand;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    const keep = <T extends { dispose: () => void }>(x: T) => {
      this.disposables.push(x);
      return x;
    };

    // Light: soft sky, a warm sun casting the ships' shadows on the water.
    this.scene.add(new THREE.HemisphereLight(0xdff3ff, 0x1b3550, 1.6));
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    sun.position.set(-5, 12, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -7;
    sc.right = sc.top = 7;
    sc.near = 1;
    sc.far = 30;
    sun.shadow.bias = -0.0015;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);
    this.flash = new THREE.PointLight(0xffa040, 0, 6, 1.6);
    this.scene.add(this.flash);

    // Water: a low-poly sheet whose vertices roll (flat shading does the facets).
    const wg = keep(new THREE.PlaneGeometry(FRAME_IN * 2, FRAME_IN * 2, 40, 40));
    wg.rotateX(-Math.PI / 2);
    this.waterBase = Float32Array.from(wg.attributes.position.array as Float32Array);
    this.water = new THREE.Mesh(
      wg,
      keep(new THREE.MeshStandardMaterial({ color: 0x2b8fd0, roughness: 0.32, metalness: 0.05, flatShading: true })),
    );
    this.water.receiveShadow = true;
    this.scene.add(this.water);

    // The seabed under it, seen through nothing but giving the frame a floor.
    const bed = new THREE.Mesh(keep(new THREE.PlaneGeometry(FRAME_IN * 2, FRAME_IN * 2)), keep(new THREE.MeshBasicMaterial({ color: 0x0d3150 })));
    bed.rotation.x = -Math.PI / 2;
    bed.position.y = -0.6;
    this.scene.add(bed);

    // Grid lines, just over the waves.
    const pts: number[] = [];
    for (let i = 1; i < SIZE; i++) {
      const v = i - HALF;
      pts.push(-HALF, 0, v, HALF, 0, v, v, 0, -HALF, v, 0, HALF);
    }
    const lg = keep(new THREE.BufferGeometry());
    lg.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(lg, keep(new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28 })));
    lines.position.y = 0.075;
    this.scene.add(lines);

    // The frame: a toy board's plastic rim, with the coordinates on top.
    const frameMat = keep(new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.55 }));
    const w = FRAME_OUT - FRAME_IN;
    const sideGeo = keep(new THREE.BoxGeometry(FRAME_OUT * 2, 0.45, w));
    const endGeo = keep(new THREE.BoxGeometry(w, 0.45, FRAME_IN * 2));
    for (const s of [-1, 1]) {
      const a = new THREE.Mesh(sideGeo, frameMat);
      a.position.set(0, 0.0, s * (FRAME_IN + w / 2));
      const b = new THREE.Mesh(endGeo, frameMat);
      b.position.set(s * (FRAME_IN + w / 2), 0.0, 0);
      for (const m of [a, b]) {
        m.castShadow = m.receiveShadow = true;
        this.scene.add(m);
      }
    }
    const labelGeo = keep(new THREE.PlaneGeometry(0.46, 0.46));
    const addLabel = (text: string, x: number, z: number) => {
      const tex = keep(labelTexture(text));
      const m = new THREE.Mesh(labelGeo, keep(new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.85, depthWrite: false })));
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, 0.235, z);
      this.scene.add(m);
    };
    const mid = FRAME_IN + w / 2;
    for (let i = 0; i < SIZE; i++) {
      addLabel(String.fromCharCode(65 + i), -mid, i - HALF + 0.5);
      addLabel(String(i + 1), i - HALF + 0.5, -mid);
    }

    // Tiles (placing: the picked ship's cells, where a dragged one would go).
    this.tiles = new THREE.InstancedMesh(
      keep(new THREE.BoxGeometry(0.94, 0.04, 0.94)),
      keep(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, depthWrite: false })),
      12,
    );
    this.tiles.count = 0;
    this.tiles.setColorAt(0, new THREE.Color());
    this.tiles.position.y = 0.09;
    this.scene.add(this.tiles);

    // Burnt patches where a hidden ship was hit.
    const wreckGeo = keep(new THREE.CylinderGeometry(0.3, 0.36, 0.08, 7));
    this.wrecks = new THREE.InstancedMesh(wreckGeo, keep(new THREE.MeshStandardMaterial({ color: 0x2a1d17, roughness: 1, flatShading: true })), SIZE * SIZE);
    this.wrecks.count = 0;
    this.scene.add(this.wrecks);

    // Crosshair.
    const yellow = keep(new THREE.MeshBasicMaterial({ color: BRAND_YELLOW, toneMapped: false }));
    const ring = new THREE.Mesh(keep(new THREE.RingGeometry(0.33, 0.42, 28)), yellow);
    ring.rotation.x = -Math.PI / 2;
    this.aimGroup.add(ring);
    const tickGeo = keep(new THREE.BoxGeometry(0.06, 0.02, 0.2));
    for (let i = 0; i < 4; i++) {
      const t = new THREE.Mesh(tickGeo, yellow);
      const a = (i * Math.PI) / 2;
      t.position.set(Math.sin(a) * 0.5, 0, Math.cos(a) * 0.5);
      t.rotation.y = a;
      this.aimGroup.add(t);
    }
    const glow = new THREE.Mesh(
      keep(new THREE.PlaneGeometry(0.96, 0.96)),
      keep(new THREE.MeshBasicMaterial({ color: BRAND_YELLOW, transparent: true, opacity: 0.22, depthWrite: false, toneMapped: false })),
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = -0.02;
    this.aimGroup.add(glow);
    this.aimGroup.position.y = 0.14;
    this.aimGroup.visible = false;
    this.scene.add(this.aimGroup);

    this.smoke = new Puffs(keep(new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true })), 500);
    this.fire = new Puffs(keep(new THREE.MeshBasicMaterial({ toneMapped: false })), 400);
    this.scene.add(this.smoke.mesh, this.fire.mesh);
    this.disposables.push(this.smoke.mesh.geometry, this.fire.mesh.geometry);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();

    loadNavalModels().then((m) => {
      if (this.disposed || !m) return;
      this.models = m;
      this.buildBuoys(m.buoy);
      // Rebuild the ships with the models.
      for (const s of this.ships.values()) this.dropShip(s);
      this.ships.clear();
      if (this.view) this.apply(false);
    });

    this.raf = requestAnimationFrame(this.loop);
  }

  /** The cell under a screen point, or −1. */
  pick(clientX: number, clientY: number): number {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.05), hit)) return -1;
    const c = Math.floor(hit.x + HALF);
    const r2 = Math.floor(hit.z + HALF);
    if (c < 0 || c >= SIZE || r2 < 0 || r2 >= SIZE) return -1;
    return r2 * SIZE + c;
  }

  set(view: BoardView) {
    const first = !this.view;
    this.view = view;
    this.apply(!first && this.built);
  }

  /** A shell flies to `idx`; its result shows when it lands. */
  shoot(idx: number) {
    if (idx < 0) return;
    this.pending.add(idx);
    const to = new THREE.Vector3(cellX(idx), 0.15, cellZ(idx));
    const from = this.incomingFrom === "near" ? new THREE.Vector3(to.x * 0.3, 2.5, HALF + 4) : new THREE.Vector3(to.x * 0.3, 2.5, -HALF - 4);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.4, metalness: 0.5 }));
    mesh.castShadow = true;
    mesh.position.copy(from);
    this.scene.add(mesh);
    this.shells.push({ idx, from, to, age: 0, mesh });
    if (this.view) this.apply(true);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    for (const s of this.ships.values()) this.dropShip(s);
    for (const sh of this.shells) {
      sh.mesh.geometry.dispose();
      (sh.mesh.material as THREE.Material).dispose();
    }
    for (const r of this.ripples) {
      r.mesh.geometry.dispose();
      (r.mesh.material as THREE.Material).dispose();
    }
    for (const b of this.buoys) b.geometry.dispose();
    this.disposables.forEach((d) => d.dispose());
    this.renderer.dispose();
  }

  // ---- building ----------------------------------------------------------

  private resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    this.camera.aspect = aspect;
    // Fit the whole board (frame included) seen at a 58° tilt.
    const tilt = (54 * Math.PI) / 180;
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const halfW = FRAME_OUT + 0.15;
    const halfH = FRAME_OUT * Math.sin(tilt) + 0.1;
    const d = Math.max(halfH / tan, halfW / (tan * aspect)) + FRAME_OUT * Math.cos(tilt);
    this.camera.position.set(0, Math.sin(tilt) * d, Math.cos(tilt) * d);
    this.camera.lookAt(0, -0.2, 0.45);
    this.camera.updateProjectionMatrix();
  }

  /** The shots that count right now: those still in the air don't. */
  private landedShots(): string {
    const v = this.view!;
    if (!this.pending.size) return v.shots;
    const arr = [...v.shots];
    for (const i of this.pending) arr[i] = ".";
    return arr.join("");
  }

  private apply(animate: boolean) {
    const v = this.view;
    if (!v) return;
    const shots = this.landedShots();

    // Ships.
    for (let i = 0; i < FLEET.length; i++) {
      const cells = shipCells(v.fleet, i);
      const sunk = cells.length > 0 && isSunk(v.fleet, shots, i);
      const visible = cells.length > 0 && (v.reveal || sunk);
      let s = this.ships.get(i);
      const key = visible ? `${cells[0]}:${isHorizontal(v.fleet, i)}:${!!this.models}` : "";
      if (s && s.key !== key) {
        this.dropShip(s);
        this.ships.delete(i);
        s = undefined;
      }
      if (!visible) continue;
      if (!s) {
        s = this.makeShip(i, cells[0], isHorizontal(v.fleet, i), v.color);
        s.key = key;
        this.ships.set(i, s);
        s.sink = sunk && !animate ? 1 : 0;
      }
      if (sunk && s.sink < 1) s.sinking = true;
      if (!sunk) {
        s.sinking = false;
        s.sink = 0;
      }
      this.shadeShip(s);
    }

    // Buoys on misses, burnt patches on hits of hidden ships.
    const m = new THREE.Matrix4();
    let misses = 0;
    let wrecks = 0;
    for (let idx = 0; idx < SIZE * SIZE; idx++) {
      if (shots[idx] !== "x") continue;
      const ship = shipAt(v.fleet, idx);
      if (ship < 0) {
        const yaw = (idx * 2.399) % (Math.PI * 2);
        m.makeRotationY(yaw).scale(new THREE.Vector3(this.buoyScale, this.buoyScale, this.buoyScale)).setPosition(cellX(idx), -0.04, cellZ(idx));
        for (const b of this.buoys) b.setMatrixAt(misses, m);
        misses++;
      } else if (!this.ships.has(ship)) {
        m.makeRotationY(idx).setPosition(cellX(idx), 0.02, cellZ(idx));
        this.wrecks.setMatrixAt(wrecks++, m);
      }
    }
    for (const b of this.buoys) {
      b.count = misses;
      b.instanceMatrix.needsUpdate = true;
    }
    this.wrecks.count = wrecks;
    this.wrecks.instanceMatrix.needsUpdate = true;

    // Tiles.
    const c = new THREE.Color();
    let n = 0;
    const tile = (idx: number, color: string) => {
      if (n >= 12) return;
      this.tiles.setMatrixAt(n, m.makeTranslation(cellX(idx), 0, cellZ(idx)));
      this.tiles.setColorAt(n, c.set(color));
      n++;
    };
    if (v.selected !== null) for (const idx of shipCells(v.fleet, v.selected)) tile(idx, BRAND_YELLOW);
    if (v.ghost) for (const idx of v.ghost.cells) tile(idx, v.ghost.ok ? "#34d399" : "#f43f5e");
    this.tiles.count = n;
    this.tiles.instanceMatrix.needsUpdate = true;
    if (this.tiles.instanceColor) this.tiles.instanceColor.needsUpdate = true;

    this.aimGroup.visible = v.aim >= 0;
    if (v.aim >= 0) this.aimGroup.position.set(cellX(v.aim), 0.14, cellZ(v.aim));
    this.built = true;
  }

  private buildBuoys(model: THREE.Object3D) {
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model, true);
    // A buoy about half a cell tall.
    this.buoyScale = 0.5 / Math.max(0.01, box.max.y - box.min.y);
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const g = floatGeometry(mesh.geometry);
      g.applyMatrix4(mesh.matrixWorld);
      const inst = new THREE.InstancedMesh(g, mesh.material, SIZE * SIZE);
      inst.count = 0;
      inst.castShadow = true;
      this.buoys.push(inst);
      this.scene.add(inst);
    });
  }

  private makeShip(i: number, start: number, horizontal: boolean, color: string): ShipObj {
    const len = FLEET[i].len;
    const group = new THREE.Group();
    const inner = new THREE.Group();
    group.add(inner);
    const mats: ShipObj["mats"] = [];
    const hull = new THREE.Color(color);
    let height = 0.3;
    const model = this.models?.ships[i];
    if (model) {
      const obj = model.clone(true);
      obj.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(obj, true);
      const size = box.getSize(new THREE.Vector3());
      const s = (len * 0.92) / Math.max(0.01, size.z);
      // Every ship about half a cell wide: thin ones widened (they read better from above), the chubby submarine slimmed.
      const sx = THREE.MathUtils.clamp(0.52 / Math.max(0.01, size.x * s), 0.6, 1.6);
      obj.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
      const holder = new THREE.Group();
      holder.add(obj);
      holder.scale.set(s * sx, s, s);
      inner.add(holder);
      height = size.y * s;
      obj.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        const src = mesh.material as THREE.MeshStandardMaterial;
        const mat = src.clone();
        if (src.name.startsWith("Casco")) {
          mat.color.copy(hull);
          mat.roughness = 0.45;
        } else if (src.name.startsWith("Cubierta")) {
          // The deck is what's seen from above: a light shade of the player's color.
          mat.color.copy(hull).lerp(new THREE.Color(0xffffff), 0.45);
          mat.roughness = 0.6;
        }
        mesh.material = mat;
        mats.push({ mat, base: mat.color.clone() });
      });
    } else {
      // Until the models arrive: a simple hull and a cabin.
      const hullMat = new THREE.MeshStandardMaterial({ color: hull, roughness: 0.5, flatShading: true });
      const deckMat = new THREE.MeshStandardMaterial({ color: 0x9aa7b4, roughness: 0.6, flatShading: true });
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.22, len * 0.9), hullMat);
      h.position.y = 0.11;
      const cab = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, Math.min(0.9, len * 0.3)), deckMat);
      cab.position.y = 0.32;
      for (const m of [h, cab]) {
        m.castShadow = true;
        inner.add(m);
      }
      mats.push({ mat: hullMat, base: hullMat.color.clone() }, { mat: deckMat, base: deckMat.color.clone() });
      height = 0.42;
    }
    const cells = Array.from({ length: len }, (_, k) => (horizontal ? start + k : start + k * SIZE));
    const cx = cells.reduce((a, idx) => a + cellX(idx), 0) / len;
    const cz = cells.reduce((a, idx) => a + cellZ(idx), 0) / len;
    group.position.set(cx, WATER_Y - SHIP_SINK_IN, cz);
    group.rotation.y = horizontal ? Math.PI / 2 : 0;
    this.scene.add(group);
    return { key: "", group, inner, mats, height, modeled: !!model, sink: 0, sinking: false };
  }

  private dropShip(s: ShipObj) {
    this.scene.remove(s.group);
    s.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (!s.modeled) mesh.geometry.dispose();
    });
    s.mats.forEach(({ mat }) => mat.dispose());
  }

  /** Sunk ships go dark and lean over as they settle. */
  private shadeShip(s: ShipObj) {
    const k = s.sink;
    const dark = new THREE.Color(0x1d1a18);
    for (const { mat, base } of s.mats) mat.color.copy(base).lerp(dark, k * 0.5);
    s.inner.position.y = -k * s.height * 0.45;
    s.inner.rotation.z = k * 0.32;
    s.inner.rotation.x = k * 0.06;
  }

  // ---- animation ---------------------------------------------------------

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0;
    this.last = now;
    this.time += dt;
    this.step(dt);
    this.renderer.render(this.scene, this.camera);
  };

  private step(dt: number) {
    const t = this.time;
    // Waves.
    const pos = this.water.geometry.attributes.position as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const x = this.waterBase[i];
      const z = this.waterBase[i + 2];
      arr[i + 1] = WATER_Y + 0.035 * Math.sin(x * 1.2 + t * 1.4) + 0.03 * Math.sin(z * 1.5 - t * 1.1 + x * 0.4);
    }
    pos.needsUpdate = true;

    // Ships bob; sinking ones settle.
    let idx = 0;
    for (const s of this.ships.values()) {
      if (s.sinking) {
        s.sink = Math.min(1, s.sink + dt / SINK_SECONDS);
        if (s.sink >= 1) s.sinking = false;
        this.shadeShip(s);
      }
      if (s.sink === 0) {
        s.inner.position.y = 0.025 * Math.sin(t * 1.6 + idx * 1.7);
        s.inner.rotation.z = 0.03 * Math.sin(t * 1.2 + idx);
      }
      idx++;
    }

    // Crosshair breathes.
    if (this.aimGroup.visible) {
      const k = 1 + 0.08 * Math.sin(t * 6);
      this.aimGroup.scale.set(k, 1, k);
      this.aimGroup.rotation.y = t * 0.6;
    }

    this.stepShells(dt);
    this.emitBurning(dt);
    this.smoke.update(dt);
    this.fire.update(dt);

    // Ripples.
    this.ripples = this.ripples.filter((r) => {
      r.age += dt;
      const k = r.age / 1.1;
      if (k >= 1) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
        return false;
      }
      r.mesh.scale.setScalar(0.4 + k * 2.2);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - k);
      return true;
    });

    // Flash and shake.
    if (this.flashLife > 0) {
      this.flashLife = Math.max(0, this.flashLife - dt);
      this.flash.intensity = 40 * (this.flashLife / 0.35);
    }
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 1.6);
      this.camera.position.x = (Math.random() - 0.5) * this.shake * 0.25;
    } else if (this.camera.position.x !== 0) {
      this.camera.position.x = 0;
    }
  }

  private stepShells(dt: number) {
    const landed: Shell[] = [];
    for (const sh of this.shells) {
      sh.age += dt;
      const k = Math.min(1, sh.age / SHELL_SECONDS);
      const p = sh.mesh.position.lerpVectors(sh.from, sh.to, k);
      p.y = sh.from.y + (sh.to.y - sh.from.y) * k + Math.sin(k * Math.PI) * 3.2;
      if (Math.random() < 0.7) this.smoke.emit(p, new THREE.Vector3(0, 0.2, 0), 0.45, 0.07, 0.02, "#f1f5f9", "#94a3b8");
      if (k >= 1) landed.push(sh);
    }
    for (const sh of landed) {
      this.shells.splice(this.shells.indexOf(sh), 1);
      this.scene.remove(sh.mesh);
      sh.mesh.geometry.dispose();
      (sh.mesh.material as THREE.Material).dispose();
      this.land(sh.idx);
    }
  }

  private land(idx: number) {
    this.pending.delete(idx);
    const v = this.view;
    if (!v) return;
    const ship = shipAt(v.fleet, idx);
    const at = new THREE.Vector3(cellX(idx), 0.1, cellZ(idx));
    let kind: LandKind = "miss";
    if (ship >= 0) {
      kind = isSunk(v.fleet, this.landedShots(), ship) ? "sunk" : "hit";
      this.explode(at, kind === "sunk");
    } else {
      this.splash(at);
    }
    this.apply(true);
    this.onLand?.(idx, kind, ship);
  }

  private explode(at: THREE.Vector3, big: boolean) {
    const n = big ? 34 : 22;
    for (let i = 0; i < n; i++) {
      const dir = new THREE.Vector3(rand(-1, 1), rand(0.4, 1.4), rand(-1, 1)).normalize().multiplyScalar(rand(1.2, big ? 3.6 : 2.6));
      this.fire.emit(at, dir, rand(0.3, 0.55), rand(0.12, 0.26), 0.02, "#fff3a0", "#ff4a12", -3);
    }
    for (let i = 0; i < (big ? 18 : 10); i++) {
      const dir = new THREE.Vector3(rand(-0.6, 0.6), rand(0.8, 1.8), rand(-0.6, 0.6));
      this.smoke.emit(at, dir, rand(0.9, 1.6), rand(0.1, 0.18), rand(0.35, 0.55), "#3b3b3b", "#9ca3af");
    }
    this.flash.position.set(at.x, 0.9, at.z);
    this.flashLife = 0.35;
    this.shake = big ? 0.9 : 0.55;
    this.ripple(at, 0xffb37a);
  }

  private splash(at: THREE.Vector3) {
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = rand(0.2, 0.9);
      const vel = new THREE.Vector3(Math.cos(a) * r, rand(2.6, 4.6), Math.sin(a) * r);
      this.smoke.emit(at, vel, rand(0.6, 0.95), rand(0.08, 0.14), 0.04, "#ffffff", "#bfe6ff", -9.5);
    }
    this.ripple(at, 0xffffff);
    this.shake = 0.2;
  }

  private ripple(at: THREE.Vector3, color: number) {
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.36, 28),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, depthWrite: false }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(at.x, 0.09, at.z);
    this.scene.add(mesh);
    this.ripples.push({ mesh, age: 0 });
  }

  /** Hit cells keep burning; sunk ships just smoke. */
  private emitBurning(dt: number) {
    const v = this.view;
    if (!v) return;
    const shots = this.landedShots();
    for (let idx = 0; idx < SIZE * SIZE; idx++) {
      if (shots[idx] !== "x") continue;
      const ship = shipAt(v.fleet, idx);
      if (ship < 0) continue;
      const s = this.ships.get(ship);
      const sunk = isSunk(v.fleet, shots, ship);
      const clock = (this.emitClock.get(idx) ?? Math.random() * 0.3) - dt;
      if (clock > 0) {
        this.emitClock.set(idx, clock);
        continue;
      }
      const top = s ? Math.max(0.12, s.height * (1 - s.sink * 0.6) - SHIP_SINK_IN) * 0.7 : 0.1;
      const p = new THREE.Vector3(cellX(idx) + rand(-0.12, 0.12), top, cellZ(idx) + rand(-0.12, 0.12));
      if (!sunk) {
        this.fire.emit(p, new THREE.Vector3(rand(-0.12, 0.12), rand(0.8, 1.2), rand(-0.12, 0.12)), rand(0.4, 0.6), rand(0.16, 0.24), 0.03, "#ffe08a", "#ff3d0a");
        if (Math.random() < 0.4)
          this.smoke.emit(p, new THREE.Vector3(0.18, rand(0.7, 1), rand(-0.05, 0.05)), rand(1.8, 2.4), 0.12, rand(0.36, 0.5), "#2a2a2a", "#7d8793");
        this.emitClock.set(idx, rand(0.09, 0.15));
      } else {
        this.smoke.emit(p, new THREE.Vector3(0.12, rand(0.45, 0.65), 0), rand(2, 2.6), 0.1, rand(0.3, 0.42), "#3f3f3f", "#9aa3ad");
        this.emitClock.set(idx, rand(0.35, 0.6));
      }
    }
  }
}
