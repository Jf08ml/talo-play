import * as THREE from "three";
import { taloShape, type TaloShape } from "./talos";
import { isRect, sightPolygon, spotHalf, type Box, type Container, type FloorKind, type TeviMap } from "./teviMap";
import type { BoxDraw, FrameView, PrintDraw, TaloDraw } from "./teviView";

/**
 * ¡Te vi, Talo! in 3D (three.js, browser only): the map seen from above at an
 * angle, following the viewer. Floors by room (planks, tiles, carpet,
 * concrete, the stage, the theater's red carpet), walls cut low like a
 * dollhouse so the camera sees in, tall shelves full of toys, low furniture
 * (washing machines, rows of seats, counters), the round's lit hiding spots —
 * each kind its own toy-like piece that opens its own way (a lid, the bed's
 * skirt, the tablecloth, a curtain sliding, the rug's corner, a trapdoor…)
 * and gives its occupant away up close (feet, a bulge, a silhouette) — the
 * talos with their brand shapes, faces and hats, footprints and stars.
 * A dark veil covers the floor the viewer can't see (the same sight polygon
 * as the 2D view).
 *
 * Everything comes from the `FrameView`; this file decides nothing. Map
 * (x, y) is three (x, 0, y). Shadows only on quality "alta" (the sun follows
 * the camera, so big maps keep sharp shadows).
 */

const TAU = Math.PI * 2;
const TALO_SCALE = 0.62;
const WALL_H = 1.25;
const SHELF_H = 1.9;
const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const ACCENTS = ["#FF5FA2", "#2D5BFF", "#00B26B", "#FF7A1A", "#8A4DFF", "#22D3EE"];

type MatFn = (c: string | number, shiny?: number) => THREE.MeshPhongMaterial;
type GeoFn = <G extends THREE.BufferGeometry>(g: G) => G;
type PutFn = (parent: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material, x?: number, y?: number, z?: number) => THREE.Mesh;

interface TaloMesh {
  root: THREE.Group;
  body: THREE.Group;
  bodyMat: THREE.MeshPhongMaterial;
  eyes: { white: THREE.Mesh; pupil: THREE.Mesh; happy: THREE.Mesh; dead: THREE.Group; closed: THREE.Mesh }[];
  feet: THREE.Group[];
  stars: THREE.Group;
  cap: THREE.Group;
  hat: THREE.Group | null;
  hatId: string;
  label: THREE.Sprite;
  labelKey: string;
  phase: number;
  walk: number;
  shownMood: string;
}

type LidMode = "hinge" | "lift" | "doors" | "skirt" | "tilt" | "slide" | "corner" | "scatter" | "spread";

interface BoxMesh {
  ci: number;
  root: THREE.Group;
  body: THREE.Group;
  lid: THREE.Object3D;
  lidMode: LidMode;
  parts: THREE.Object3D[];
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  tell: THREE.Group | null;
  tellMat: THREE.MeshPhongMaterial | null;
  /** The tell's material takes the occupant's color (feet, silhouette); a bulge keeps the spot's. */
  tellTinted: boolean;
  special: THREE.Group;
  lastOpen: number;
}

interface Bit {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  spin: THREE.Vector3;
}

function taloOutline(shape: TaloShape): THREE.Shape {
  const s = new THREE.Shape();
  const B = 0.1;
  const y0 = 0.2 + B;
  const y1 = 1.74 - B;
  const h = y1 - y0;
  const roundRect = (w: number, r: number) => {
    const x0 = -w / 2;
    const x1 = w / 2;
    s.moveTo(x0 + r, y0);
    s.lineTo(x1 - r, y0);
    s.quadraticCurveTo(x1, y0, x1, y0 + r);
    s.lineTo(x1, y1 - r);
    s.quadraticCurveTo(x1, y1, x1 - r, y1);
    s.lineTo(x0 + r, y1);
    s.quadraticCurveTo(x0, y1, x0, y1 - r);
    s.lineTo(x0, y0 + r);
    s.quadraticCurveTo(x0, y0, x0 + r, y0);
  };
  const arch = (w: number, topR: number, footR: number) => {
    const x0 = -w / 2;
    const x1 = w / 2;
    s.moveTo(x0 + footR, y0);
    s.lineTo(x1 - footR, y0);
    s.quadraticCurveTo(x1, y0, x1, y0 + footR);
    s.lineTo(x1, y1 - topR);
    s.absellipse(0, y1 - topR, w / 2, topR, 0, Math.PI, false);
    s.lineTo(x0, y0 + footR);
    s.quadraticCurveTo(x0, y0, x0 + footR, y0);
  };
  if (shape === "pochi") s.absellipse(0, (y0 + y1) / 2, 0.56, h / 2, 0, TAU, false);
  else if (shape === "pipo") s.absellipse(0, (y0 + y1) / 2, 0.48, h / 2, 0, TAU, false);
  else if (shape === "tano") arch(0.8, 0.4, 0.08);
  else if (shape === "dado") roundRect(1.0, 0.22);
  else if (shape === "mora") arch(1.12, 0.6, 0.14);
  else arch(0.92, 0.46, 0.12);
  return s;
}

const EYE_AT: Record<TaloShape, { y: number; gap: number }> = {
  pochi: { y: 1.36, gap: 0.19 },
  pipo: { y: 1.3, gap: 0.17 },
  tano: { y: 1.4, gap: 0.16 },
  dado: { y: 1.34, gap: 0.2 },
  mora: { y: 1.3, gap: 0.22 },
  sombra: { y: 1.38, gap: 0.19 },
};

function labelSprite(text: string, me: boolean, seeker: boolean): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 320;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  ctx.font = "bold 32px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const w = Math.min(310, ctx.measureText(text).width + 30);
  ctx.fillStyle = me ? "#FFD400" : seeker ? "#FF5FA2" : "rgba(17,17,17,0.78)";
  ctx.beginPath();
  ctx.roundRect(160 - w / 2, 8, w, 48, 24);
  ctx.fill();
  ctx.fillStyle = me || seeker ? "#111111" : "#FFFFFF";
  ctx.fillText(text, 160, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sprite.scale.set(2, 0.4, 1);
  sprite.renderOrder = 20;
  return sprite;
}

/** A tiling canvas texture for each kind of floor. */
function floorTexture(kind: FloorKind): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d")!;
  if (kind === "madera" || kind === "escenario") {
    const tones = kind === "madera" ? ["#E6C08C", "#DDB37C", "#E9C795", "#D9AE76"] : ["#8A5A3A", "#7E5133", "#946342", "#83573A"];
    for (let row = 0; row < 4; row++) {
      let x = -((row * 97) % 90);
      while (x < 256) {
        const len = 80 + ((row * 31 + Math.abs(x)) % 60);
        g.fillStyle = tones[Math.abs(row * 7 + Math.floor(x / 25)) % tones.length];
        g.fillRect(x, row * 64, len, 64);
        g.fillStyle = "rgba(60,35,15,0.25)";
        g.fillRect(x, row * 64, 2, 64);
        x += len;
      }
      g.fillStyle = "rgba(60,35,15,0.3)";
      g.fillRect(0, row * 64, 256, 2);
    }
  } else if (kind === "baldosa") {
    for (let r = 0; r < 4; r++)
      for (let q = 0; q < 4; q++) {
        g.fillStyle = (r + q) % 2 ? "#E8EEF0" : "#D3E2EA";
        g.fillRect(q * 64, r * 64, 64, 64);
      }
    g.strokeStyle = "rgba(120,140,150,0.45)";
    g.lineWidth = 3;
    for (let k = 0; k <= 4; k++) {
      g.beginPath();
      g.moveTo(k * 64, 0);
      g.lineTo(k * 64, 256);
      g.moveTo(0, k * 64);
      g.lineTo(256, k * 64);
      g.stroke();
    }
  } else {
    const base = kind === "moqueta" ? "#C9B8EA" : kind === "cemento" ? "#BCC3C9" : "#B8323F";
    g.fillStyle = base;
    g.fillRect(0, 0, 256, 256);
    for (let k = 0; k < 900; k++) {
      g.fillStyle = `rgba(${kind === "alfombra" ? "255,220,200" : "0,0,0"},${0.04 + hash(k) * 0.06})`;
      g.fillRect(hash(k + 1) * 256, hash(k + 2) * 256, 2, 2);
    }
    if (kind === "alfombra") {
      g.strokeStyle = "rgba(255,212,0,0.35)";
      g.lineWidth = 4;
      for (let k = 0; k < 4; k++) {
        g.beginPath();
        g.arc(128, 128, 30 + k * 30, 0, TAU);
        g.stroke();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Flat footprint shapes (cosmetic: only the shape changes, nobody can tell whose). */
function printShapes(style: string): THREE.Shape[] {
  const ellipse = (x: number, y: number, rx: number, ry: number) => {
    const s = new THREE.Shape();
    s.absellipse(x, y, rx, ry, 0, TAU, false);
    return s;
  };
  switch (style) {
    case "estrellas": {
      const s = new THREE.Shape();
      for (let k = 0; k < 10; k++) {
        const r = k % 2 ? 0.05 : 0.12;
        const a = (k / 10) * TAU - Math.PI / 2;
        if (k) s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        else s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      return [s];
    }
    case "corazones": {
      const s = new THREE.Shape();
      s.moveTo(0, 0.08);
      s.bezierCurveTo(0.12, -0.04, 0.06, -0.13, 0, -0.06);
      s.bezierCurveTo(-0.06, -0.13, -0.12, -0.04, 0, 0.08);
      return [s];
    }
    case "rayos": {
      const s = new THREE.Shape();
      s.moveTo(-0.03, -0.13);
      s.lineTo(0.06, -0.01);
      s.lineTo(0.01, -0.01);
      s.lineTo(0.04, 0.13);
      s.lineTo(-0.06, 0.01);
      s.lineTo(-0.01, 0.01);
      s.closePath();
      return [s];
    }
    case "flores":
      return [ellipse(0, 0, 0.04, 0.04), ...Array.from({ length: 5 }, (_, k) => ellipse(Math.cos((k / 5) * TAU) * 0.07, Math.sin((k / 5) * TAU) * 0.07, 0.045, 0.045))];
    case "zapatillas":
      return [ellipse(0, 0, 0.065, 0.14)];
    default:
      // Patitas: a pad and three toes.
      return [ellipse(0, 0.02, 0.06, 0.075), ellipse(-0.06, -0.08, 0.025, 0.03), ellipse(0, -0.1, 0.025, 0.03), ellipse(0.06, -0.08, 0.025, 0.03)];
  }
}

export class TeviScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.1, 160);
  private sun: THREE.DirectionalLight;
  private map: TeviMap;
  private talos = new Map<string, TaloMesh>();
  private boxes = new Map<number, BoxMesh>();
  private veil: THREE.Mesh;
  private veilMat: THREE.MeshBasicMaterial;
  private sonar: THREE.Mesh;
  private sonarMat: THREE.MeshBasicMaterial;
  private prints = new Map<string, THREE.InstancedMesh>();
  private starMeshes: THREE.Mesh[] = [];
  private starGeo: THREE.BufferGeometry;
  private starMatGold: THREE.MeshPhongMaterial;
  private bits: Bit[] = [];
  private bitGeo = new THREE.BoxGeometry(0.09, 0.09, 0.09);
  private bitMats: THREE.Material[];
  private starMat = new THREE.MeshBasicMaterial({ color: "#FFD400" });
  private disposables: { dispose: () => void }[] = [];
  private cam = new THREE.Vector3();
  private camReady = false;
  private shadows: boolean;
  private lastTime = 0;
  private slowFor = 0;
  private dpr = 1;
  private mat: MatFn;
  private geo: GeoFn;
  private put: PutFn;
  /** Called once when frames stay slow, so the game can switch to 2D. */
  onSlow: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement, map: TeviMap, { shadows = false }: { shadows?: boolean } = {}) {
    this.map = map;
    this.shadows = shadows;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.shadowMap.enabled = shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.background = new THREE.Color(map.theme.bg);

    this.scene.add(new THREE.HemisphereLight(0xfff4e6, 0x6d5a8a, 1.6));
    this.sun = new THREE.DirectionalLight(0xfff0d6, 1.9);
    this.sun.position.set(map.w / 2 - 6, 16, map.h / 2 - 8);
    this.sun.target.position.set(map.w / 2, 0, map.h / 2);
    this.scene.add(this.sun, this.sun.target);
    if (shadows) {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(2048, 2048);
      this.sun.shadow.bias = -0.0006;
      this.sun.shadow.normalBias = 0.03;
      const sc = this.sun.shadow.camera;
      sc.left = -16;
      sc.right = 16;
      sc.top = 14;
      sc.bottom = -14;
      sc.far = 50;
    }

    const mat: MatFn = (color, shiny = 30) => {
      const m = new THREE.MeshPhongMaterial({ color, shininess: shiny, specular: 0x222222 });
      this.disposables.push(m);
      return m;
    };
    const geo: GeoFn = (g) => {
      this.disposables.push(g);
      return g;
    };
    const put: PutFn = (parent, g, m, x = 0, y = 0, z = 0) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = shadows;
      mesh.receiveShadow = shadows;
      parent.add(mesh);
      return mesh;
    };
    this.mat = mat;
    this.geo = geo;
    this.put = put;

    // Floors, room by room.
    for (const f of map.floors) {
      const tex = floorTexture(f.f);
      tex.repeat.set(f.w / 4, f.h / 4);
      this.disposables.push(tex);
      const m = new THREE.MeshLambertMaterial({ map: tex });
      this.disposables.push(m);
      const floor = new THREE.Mesh(geo(new THREE.PlaneGeometry(f.w, f.h)), m);
      floor.rotation.x = -Math.PI / 2;
      floor.position.set(f.x + f.w / 2, 0, f.y + f.h / 2);
      floor.receiveShadow = shadows;
      this.scene.add(floor);
    }
    // The counting rug in the middle.
    const rug = new THREE.Mesh(geo(new THREE.CircleGeometry(1.7, 40)), new THREE.MeshLambertMaterial({ color: "#FF5FA2" }));
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(map.start.x, 0.012, map.start.y);
    this.scene.add(rug);
    const rugIn = new THREE.Mesh(geo(new THREE.RingGeometry(1.15, 1.32, 40)), new THREE.MeshLambertMaterial({ color: "#FFD400" }));
    rugIn.rotation.x = -Math.PI / 2;
    rugIn.position.set(map.start.x, 0.016, map.start.y);
    this.scene.add(rugIn);
    const out = new THREE.Mesh(geo(new THREE.PlaneGeometry(map.w + 80, map.h + 80)), new THREE.MeshBasicMaterial({ color: map.theme.bg }));
    out.rotation.x = -Math.PI / 2;
    out.position.set(map.w / 2, -0.02, map.h / 2);
    this.scene.add(out);

    // The outer walls (low, so the camera sees over them).
    const wallMat = mat(map.theme.wall);
    const trimMat = mat(map.theme.trim);
    const T = 0.4;
    for (const [x, z, w, d] of [
      [map.w / 2, -T / 2, map.w + 2 * T, T],
      [map.w / 2, map.h + T / 2, map.w + 2 * T, T],
      [-T / 2, map.h / 2, T, map.h],
      [map.w + T / 2, map.h / 2, T, map.h],
    ] as const) {
      put(this.scene, geo(new THREE.BoxGeometry(w, WALL_H, d)), wallMat, x, WALL_H / 2, z);
      put(this.scene, geo(new THREE.BoxGeometry(w + 0.02, 0.16, d + 0.02)), trimMat, x, WALL_H - 0.22, z);
    }

    // Inside walls, shelves and furniture.
    const toyMats = ["#FF5FA2", "#2D5BFF", "#00B26B", "#FF7A1A", "#8A4DFF", "#FFD400", "#22D3EE"].map((c) => mat(c, 60));
    const toyGeos = [geo(new THREE.BoxGeometry(0.3, 0.3, 0.3)), geo(new THREE.SphereGeometry(0.18, 12, 10)), geo(new THREE.ConeGeometry(0.17, 0.36, 10)), geo(new THREE.CylinderGeometry(0.15, 0.15, 0.3, 12))];
    map.walls.forEach((b, si) => this.buildWall(b, si, wallMat, trimMat, toyMats, toyGeos));

    // Every spot (only the round's lit ones are shown).
    map.containers.forEach((c, ci) => {
      const m = this.buildSpot(c, ci);
      m.root.position.set(c.x, 0, c.y);
      if (!isRect(c) && c.kind !== "cortina" && c.kind !== "perchero") m.root.rotation.y = hash(ci + 90) * 0.5 - 0.25;
      m.root.visible = false;
      this.scene.add(m.root);
      this.boxes.set(ci, m);
    });

    // The veil over what the viewer can't see, and the sonar ring.
    this.veilMat = new THREE.MeshBasicMaterial({ color: "#0B0816", transparent: true, opacity: 0.72, depthWrite: false, side: THREE.DoubleSide });
    this.disposables.push(this.veilMat);
    this.veil = new THREE.Mesh(new THREE.BufferGeometry(), this.veilMat);
    this.veil.rotation.x = Math.PI / 2;
    this.veil.position.y = 0.035;
    this.veil.renderOrder = 2;
    this.scene.add(this.veil);
    this.sonarMat = new THREE.MeshBasicMaterial({ color: "#FFD400", transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    this.disposables.push(this.sonarMat);
    this.sonar = new THREE.Mesh(geo(new THREE.RingGeometry(0.9, 1, 64)), this.sonarMat);
    this.sonar.rotation.x = -Math.PI / 2;
    this.sonar.position.y = 0.05;
    this.sonar.renderOrder = 3;
    this.scene.add(this.sonar);

    // Stars: chunky gold.
    const star = new THREE.Shape();
    for (let k = 0; k < 10; k++) {
      const r = k % 2 ? 0.13 : 0.3;
      const a = (k / 10) * TAU + Math.PI / 2;
      if (k) star.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      else star.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    this.starGeo = geo(new THREE.ExtrudeGeometry(star, { depth: 0.08, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 2 }));
    this.starGeo.center();
    this.starMatGold = new THREE.MeshPhongMaterial({ color: "#FFD400", emissive: "#6B5500", shininess: 90 });
    this.disposables.push(this.starMatGold);

    this.bitMats = ["#FF5FA2", "#2D5BFF", "#00B26B", "#FFD400", "#FFFFFF"].map((c) => {
      const m = new THREE.MeshBasicMaterial({ color: c });
      this.disposables.push(m);
      return m;
    });
    this.disposables.push(this.bitGeo, this.starMat);
    // For testing in development: window.__tevi3d.
    if (process.env.NODE_ENV !== "production") (window as unknown as { __tevi3d?: TeviScene }).__tevi3d = this;
  }

  private buildWall(b: Box, si: number, wallMat: THREE.Material, trimMat: THREE.Material, toyMats: THREE.Material[], toyGeos: THREE.BufferGeometry[]) {
    const { mat, geo, put } = this;
    const g = new THREE.Group();
    g.position.set(b.x + b.w / 2, 0, b.y + b.h / 2);
    const long = b.w >= b.h;
    const L = long ? b.w : b.h;
    const D = long ? b.h : b.w;
    const along = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) =>
      put(g, geo(long ? new THREE.BoxGeometry(w, h, d) : new THREE.BoxGeometry(d, h, w)), m, long ? x : z, y, long ? z : x);
    if (b.kind === "pared") {
      along(L, WALL_H, D, wallMat, 0, WALL_H / 2, 0);
      along(L + 0.01, 0.14, D + 0.02, trimMat, 0, WALL_H - 0.2, 0);
    } else if (b.kind === "estante" && b.look === "lavarropas") {
      // A washer with a dryer on top, all along.
      const white = mat("#F4F6F8", 70);
      const glass = mat("#7DD3FC", 90);
      const ring = mat("#94A3B8", 60);
      const n = Math.max(1, Math.round(L / 0.95));
      for (let k = 0; k < n; k++) {
        const x = -L / 2 + (k + 0.5) * (L / n);
        along(L / n - 0.06, 1.85, D, white, x, 0.925, 0);
        for (const y of [0.45, 1.35])
          for (const face of [-1, 1]) {
            const px = long ? x : (face * D) / 2 + face * 0.01;
            const pz = long ? (face * D) / 2 + face * 0.01 : x;
            const door = put(g, geo(new THREE.TorusGeometry(0.24, 0.05, 8, 20)), ring, px, y, pz);
            door.rotation.y = long ? 0 : Math.PI / 2;
            const win = put(g, geo(new THREE.CircleGeometry(0.22, 20)), glass, px, y, pz);
            win.rotation.y = long ? (face > 0 ? 0 : Math.PI) : face > 0 ? Math.PI / 2 : -Math.PI / 2;
          }
      }
    } else if (b.kind === "estante") {
      const wood = mat("#B9763F");
      const dark = mat("#8E5530");
      along(L, 0.08, D, dark, 0, 0.04, 0);
      along(L, 0.06, D, wood, 0, SHELF_H, 0);
      for (const lv of [0.62, 1.24]) along(L, 0.06, D, wood, 0, lv, 0);
      for (const end of [-1, 1]) along(0.08, SHELF_H, D, dark, (end * (L - 0.08)) / 2, SHELF_H / 2, 0);
      along(L, SHELF_H, 0.06, dark, 0, SHELF_H / 2, 0);
      let n = si * 37;
      for (const lv of [0.07, 0.68, 1.3]) {
        for (let k = 0; k < Math.floor(L / 0.55); k++) {
          for (const face of [-1, 1]) {
            n++;
            if (hash(n) < 0.25) continue;
            const t = new THREE.Mesh(toyGeos[Math.floor(hash(n + 1) * toyGeos.length)], toyMats[Math.floor(hash(n + 2) * toyMats.length)]);
            const a = -L / 2 + 0.35 + k * 0.55 + hash(n + 3) * 0.1;
            const across = face * (D / 4);
            t.position.set(long ? a : across, lv + 0.2, long ? across : a);
            t.rotation.y = hash(n + 4) * TAU;
            t.castShadow = this.shadows;
            g.add(t);
          }
        }
      }
    } else if (b.look === "lavarropas") {
      const white = mat("#F4F6F8", 70);
      const glass = mat("#7DD3FC", 90);
      const ring = mat("#94A3B8", 60);
      const n = Math.max(1, Math.round(L / 0.95));
      for (let k = 0; k < n; k++) {
        const x = -L / 2 + (k + 0.5) * (L / n);
        along(L / n - 0.06, 0.95, D, white, x, 0.475, 0);
        for (const face of [-1, 1]) {
          const px = long ? x : (face * D) / 2 + face * 0.01;
          const pz = long ? (face * D) / 2 + face * 0.01 : x;
          const door = put(g, geo(new THREE.TorusGeometry(0.24, 0.05, 8, 20)), ring, px, 0.45, pz);
          door.rotation.y = long ? 0 : Math.PI / 2;
          const win = put(g, geo(new THREE.CircleGeometry(0.22, 20)), glass, px, 0.45, pz);
          win.rotation.y = long ? (face > 0 ? 0 : Math.PI) : face > 0 ? Math.PI / 2 : -Math.PI / 2;
        }
      }
    } else if (b.look === "butacas") {
      const red = mat("#C2334A", 40);
      const dark = mat("#5B1A26");
      along(L, 0.45, D, red, 0, 0.225, 0);
      along(L, 0.7, 0.12, red, 0, 0.55, D / 2 - 0.06);
      const n = Math.max(1, Math.round(L / 0.6));
      for (let k = 1; k < n; k++) along(0.05, 0.72, D + 0.02, dark, -L / 2 + (k * L) / n, 0.36, 0);
    } else if (b.look === "tarima") {
      along(L, 0.5, D, mat("#5E3A22"), 0, 0.25, 0);
      along(L, 0.06, D + 0.04, mat("#FFD400", 60), 0, 0.5, 0);
    } else {
      // Counters and desks.
      const top = mat(b.look === "escritorio" ? "#C98B54" : "#E8E2D6", 50);
      along(L, 0.85, D, mat(b.look === "escritorio" ? "#A86B3C" : "#7FA7C9"), 0, 0.425, 0);
      along(L + 0.04, 0.06, D + 0.04, top, 0, 0.88, 0);
    }
    this.scene.add(g);
  }

  private buildSpot(c: Container, ci: number): BoxMesh {
    const { mat, geo, put } = this;
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    let lid: THREE.Object3D = body;
    let lidMode: LidMode = "lift";
    const parts: THREE.Object3D[] = [];
    let tell: THREE.Group | null = null;
    let tellMat: THREE.MeshPhongMaterial | null = null;
    let tellTinted = true;
    const accent = ACCENTS[ci % ACCENTS.length];
    const [hw, hh] = spotHalf(c);
    const group = (y = 0, z = 0, x = 0) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      body.add(g);
      return g;
    };
    const newTell = (color = "#ffffff") => {
      tellMat = new THREE.MeshPhongMaterial({ color, shininess: 40 });
      this.disposables.push(tellMat);
      tell = new THREE.Group();
      tell.visible = false;
      root.add(tell);
      return { tg: tell, tm: tellMat };
    };
    switch (c.kind) {
      case "caja": {
        const card = mat("#C8925A", 10);
        put(body, geo(new THREE.BoxGeometry(1, 0.8, 0.95)), card, 0, 0.4, 0);
        put(body, geo(new THREE.BoxGeometry(1.01, 0.08, 0.2)), mat("#E9D9B0", 10), 0, 0.5, 0);
        const g = group(0.8, -0.475);
        put(g, geo(new THREE.BoxGeometry(1, 0.03, 0.95)), card, 0, 0, 0.475);
        lid = g;
        lidMode = "hinge";
        break;
      }
      case "cofre": {
        const red = mat(accent, 50);
        const gold = mat("#FFD400", 80);
        put(body, geo(new THREE.BoxGeometry(1.1, 0.6, 0.8)), red, 0, 0.3, 0);
        put(body, geo(new THREE.BoxGeometry(1.12, 0.1, 0.82)), gold, 0, 0.55, 0);
        const g = group(0.6, -0.4);
        const top = put(g, geo(new THREE.CylinderGeometry(0.4, 0.4, 1.1, 16, 1, false, 0, Math.PI)), red, 0, 0, 0.4);
        top.rotation.z = Math.PI / 2;
        put(g, geo(new THREE.BoxGeometry(0.16, 0.2, 0.06)), gold, 0, 0.05, 0.82);
        lid = g;
        lidMode = "hinge";
        break;
      }
      case "regalo": {
        const paper = mat(accent, 40);
        const ribbon = mat("#FFD400", 70);
        put(body, geo(new THREE.BoxGeometry(1, 0.85, 1)), paper, 0, 0.425, 0);
        put(body, geo(new THREE.BoxGeometry(1.02, 0.86, 0.16)), ribbon, 0, 0.43, 0);
        put(body, geo(new THREE.BoxGeometry(0.16, 0.86, 1.02)), ribbon, 0, 0.43, 0);
        const g = group(0.85);
        put(g, geo(new THREE.BoxGeometry(1.08, 0.18, 1.08)), paper, 0, 0.09, 0);
        put(g, geo(new THREE.BoxGeometry(1.1, 0.19, 0.16)), ribbon, 0, 0.09, 0);
        for (const sd of [-1, 1]) {
          const bow = put(g, geo(new THREE.TorusGeometry(0.15, 0.05, 8, 16)), ribbon, sd * 0.14, 0.3, 0);
          bow.rotation.y = Math.PI / 2;
          bow.rotation.x = sd * 0.5;
        }
        lid = g;
        break;
      }
      case "cesto": {
        const wicker = mat("#D9A55B", 15);
        put(body, geo(new THREE.CylinderGeometry(0.55, 0.45, 0.8, 18)), wicker, 0, 0.4, 0);
        for (const y of [0.2, 0.45, 0.7]) put(body, geo(new THREE.TorusGeometry(0.5 + y * 0.06, 0.025, 6, 24)), mat("#B4823F", 10), 0, y, 0).rotation.x = Math.PI / 2;
        const g = group(0.8);
        put(g, geo(new THREE.CylinderGeometry(0.58, 0.58, 0.07, 18)), wicker, 0, 0.035, 0);
        put(g, geo(new THREE.TorusGeometry(0.12, 0.035, 6, 14)), mat("#B4823F"), 0, 0.12, 0);
        lid = g;
        break;
      }
      case "tambor": {
        const shell = mat(accent, 60);
        const rim = mat("#FFFFFF", 80);
        put(body, geo(new THREE.CylinderGeometry(0.55, 0.55, 0.75, 20)), shell, 0, 0.375, 0);
        put(body, geo(new THREE.TorusGeometry(0.55, 0.05, 8, 24)), rim, 0, 0.05, 0).rotation.x = Math.PI / 2;
        const g = group(0.75);
        put(g, geo(new THREE.CylinderGeometry(0.57, 0.57, 0.06, 20)), mat("#F6EEDC", 20), 0, 0.03, 0);
        put(g, geo(new THREE.TorusGeometry(0.56, 0.05, 8, 24)), rim, 0, 0.05, 0).rotation.x = Math.PI / 2;
        lid = g;
        break;
      }
      case "casita": {
        put(body, geo(new THREE.BoxGeometry(1.05, 0.8, 0.9)), mat("#FFF1D6", 20), 0, 0.4, 0);
        put(body, geo(new THREE.BoxGeometry(0.28, 0.42, 0.02)), mat("#8A4DFF"), 0, 0.21, 0.46);
        for (const sd of [-1, 1]) put(body, geo(new THREE.BoxGeometry(0.2, 0.2, 0.02)), mat("#7DD3FC", 80), sd * 0.32, 0.55, 0.46);
        const g = group(0.8);
        const roof = put(g, geo(new THREE.CylinderGeometry(0.01, 0.75, 0.5, 4)), mat(accent, 40), 0, 0.25, 0);
        roof.rotation.y = Math.PI / 4;
        roof.scale.set(1, 1, 0.85);
        lid = g;
        break;
      }
      case "barril": {
        const pts: THREE.Vector2[] = [];
        for (let k = 0; k <= 10; k++) pts.push(new THREE.Vector2(0.46 + Math.sin((k / 10) * Math.PI) * 0.08, (k / 10) * 0.85));
        put(body, geo(new THREE.LatheGeometry(pts, 20)), mat("#2D5BFF", 60), 0, 0, 0);
        for (const y of [0.15, 0.7]) put(body, geo(new THREE.TorusGeometry(0.51, 0.03, 6, 24)), mat("#FFD400", 80), 0, y, 0).rotation.x = Math.PI / 2;
        const g = group(0.85);
        put(g, geo(new THREE.CylinderGeometry(0.47, 0.47, 0.05, 20)), mat("#1E3FBF", 40), 0, 0.025, 0);
        const balls = ["#FF5FA2", "#FFD400", "#00B26B", "#FF7A1A"];
        for (let k = 0; k < 5; k++) put(g, geo(new THREE.SphereGeometry(0.13, 10, 8)), mat(balls[k % 4], 80), Math.cos(k * 1.3) * 0.25, 0.14, Math.sin(k * 1.3) * 0.25);
        lid = g;
        break;
      }
      case "ropero": {
        put(body, geo(new THREE.BoxGeometry(1.15, 1.55, 0.8)), mat("#E8A6C8", 30), 0, 0.775, -0.02);
        put(body, geo(new THREE.BoxGeometry(1.2, 0.08, 0.85)), mat(accent), 0, 1.57, -0.02);
        for (const sd of [-1, 1]) {
          const g = group(0, 0.39, sd * 0.57);
          put(g, geo(new THREE.BoxGeometry(0.55, 1.42, 0.04)), mat("#F4C3DB", 30), -sd * 0.275, 0.78, 0);
          put(g, geo(new THREE.SphereGeometry(0.04, 8, 6)), mat("#FFD400", 80), -sd * 0.48, 0.8, 0.04);
          parts.push(g);
        }
        lidMode = "doors";
        break;
      }
      case "cama": {
        // The long side along the spot's longer dimension; the headboard at one end.
        const L = Math.max(hw, hh) * 2;
        const W = Math.min(hw, hh) * 2;
        const bed = group();
        if (hh > hw) bed.rotation.y = Math.PI / 2;
        put(bed, geo(new THREE.BoxGeometry(L, 0.3, W)), mat("#A86B3C"), 0, 0.3, 0);
        put(bed, geo(new THREE.BoxGeometry(L - 0.1, 0.2, W - 0.1)), mat("#FFFFFF", 20), 0, 0.55, 0);
        put(bed, geo(new THREE.BoxGeometry(L * 0.7, 0.08, W + 0.02)), mat(accent, 20), L * 0.12, 0.66, 0);
        put(bed, geo(new THREE.BoxGeometry(0.4, 0.14, W * 0.7)), mat("#F1F5F9", 20), -L / 2 + 0.3, 0.72, 0);
        put(bed, geo(new THREE.BoxGeometry(0.1, 0.9, W)), mat("#8E5530"), -L / 2 + 0.05, 0.45, 0);
        // The bed skirt: fabric to the floor, rolled up to look under.
        const skirt = new THREE.Group();
        skirt.position.y = 0.45;
        bed.add(skirt);
        put(skirt, geo(new THREE.BoxGeometry(L + 0.04, 0.42, W + 0.04)), mat(accent, 10), 0, -0.22, 0);
        lid = skirt;
        lidMode = "skirt";
        break;
      }
      case "mesa": {
        const L = hw * 2;
        const W = hh * 2;
        put(body, geo(new THREE.BoxGeometry(L, 0.06, W)), mat("#C98B54", 50), 0, 0.76, 0);
        put(body, geo(new THREE.BoxGeometry(0.3, 0.2, 0.3)), mat("#FF5FA2", 60), 0.2, 0.89, 0);
        put(body, geo(new THREE.CylinderGeometry(0.1, 0.12, 0.12, 12)), mat("#FFFFFF", 60), -0.3, 0.85, 0.1);
        const cloth = new THREE.Group();
        cloth.position.y = 0.79;
        body.add(cloth);
        put(cloth, geo(new THREE.BoxGeometry(L + 0.12, 0.62, W + 0.12)), mat(ci % 2 ? "#FFFFFF" : "#F87171", 10), 0, -0.31, 0);
        put(cloth, geo(new THREE.BoxGeometry(L + 0.14, 0.05, W + 0.14)), mat(ci % 2 ? "#F87171" : "#FFFFFF", 10), 0, -0.55, 0);
        lid = cloth;
        lidMode = "skirt";
        break;
      }
      case "sillon": {
        const L = Math.max(hw, hh) * 2;
        const W = Math.min(hw, hh) * 2;
        const sofa = group();
        if (hh > hw) sofa.rotation.y = Math.PI / 2;
        const cloth = mat(accent, 20);
        put(sofa, geo(new THREE.BoxGeometry(L, 0.45, W)), cloth, 0, 0.225, 0);
        put(sofa, geo(new THREE.BoxGeometry(L, 0.55, 0.25)), cloth, 0, 0.6, -W / 2 + 0.125);
        for (const sd of [-1, 1]) put(sofa, geo(new THREE.BoxGeometry(0.22, 0.65, W)), cloth, sd * (L / 2 - 0.11), 0.33, 0);
        for (let k = 0; k < 3; k++) put(sofa, geo(new THREE.BoxGeometry(L / 3 - 0.1, 0.12, W - 0.35)), mat("#FFFFFF", 20), -L / 3 + k * (L / 3), 0.5, 0.06);
        lid = sofa;
        lidMode = "tilt";
        // The silhouette: a head peeking over the back.
        const { tg, tm } = newTell();
        const head = put(tg, geo(new THREE.SphereGeometry(0.24, 14, 10, 0, TAU, 0, Math.PI / 2)), tm, 0, 0.86, 0);
        head.scale.set(1.2, 0.9, 0.7);
        tg.rotation.y = hh > hw ? Math.PI / 2 : 0;
        if (hh > hw) tg.position.x = -W / 2 - 0.1;
        else tg.position.z = -W / 2 - 0.1;
        break;
      }
      case "cortina":
      case "perchero": {
        const isRack = c.kind === "perchero";
        const rod = mat("#94A3B8", 80);
        put(body, geo(new THREE.CylinderGeometry(0.025, 0.025, 1.2, 8)), rod, 0, 1.9, 0).rotation.z = Math.PI / 2;
        if (isRack) {
          for (const sd of [-1, 1]) put(body, geo(new THREE.CylinderGeometry(0.025, 0.025, 1.9, 8)), rod, sd * 0.6, 0.95, 0);
          put(body, geo(new THREE.BoxGeometry(1.3, 0.05, 0.5)), rod, 0, 0.03, 0);
        }
        const cloth = new THREE.Group();
        cloth.position.y = 1.88;
        body.add(cloth);
        const colors = isRack ? ["#FF5FA2", "#2D5BFF", "#FFD400", "#00B26B", "#8A4DFF"] : [accent];
        const n = isRack ? 5 : 6;
        for (let k = 0; k < n; k++) {
          const panel = put(cloth, geo(new THREE.BoxGeometry(isRack ? 0.2 : 0.22, isRack ? 1.1 : 1.72, 0.08)), mat(colors[k % colors.length], 15), -0.55 + (k + 0.5) * (1.1 / n), isRack ? -0.6 : -0.86, (k % 2 ? 1 : -1) * 0.04);
          parts.push(panel);
        }
        lid = cloth;
        lidMode = "slide";
        // Feet showing underneath.
        const { tg, tm } = newTell();
        for (const sd of [-1, 1]) put(tg, geo(new THREE.CapsuleGeometry(0.06, 0.1, 4, 8)), tm, sd * 0.12, 0.06, 0.16).rotation.x = Math.PI / 2;
        break;
      }
      case "alfombra": {
        const rug = new THREE.Group();
        rug.position.set(-0.95, 0, 0);
        body.add(rug);
        const plate = put(rug, geo(new THREE.CylinderGeometry(0.9, 0.9, 0.03, 32)), mat(accent, 10), 0.95, 0.02, 0);
        plate.scale.set(1.15, 1, 0.8);
        const border = put(rug, geo(new THREE.TorusGeometry(0.82, 0.04, 6, 32)), mat("#FFD400", 10), 0.95, 0.04, 0);
        border.rotation.x = Math.PI / 2;
        border.scale.set(1.15, 0.8, 1);
        lid = rug;
        lidMode = "corner";
        // The bulge, in the rug's color.
        const { tg, tm } = newTell(accent);
        tellTinted = false;
        const hump = put(tg, geo(new THREE.SphereGeometry(0.45, 16, 10, 0, TAU, 0, Math.PI / 2)), tm, 0, 0.02, 0);
        hump.scale.set(1, 0.5, 0.8);
        break;
      }
      case "ropa": {
        const colors = ["#FF5FA2", "#2D5BFF", "#FFD400", "#00B26B", "#FF7A1A", "#FFFFFF", "#8A4DFF"];
        for (let k = 0; k < 9; k++) {
          const a = (k / 9) * TAU;
          const r = k === 8 ? 0 : 0.32;
          const blob = put(body, geo(new THREE.SphereGeometry(0.28, 10, 8)), mat(colors[k % colors.length], 15), Math.cos(a) * r, k === 8 ? 0.42 : 0.2, Math.sin(a) * r);
          blob.scale.set(1.2, 0.6, 1);
          parts.push(blob);
        }
        lidMode = "scatter";
        // The bulge: the pile breathes taller.
        const { tg, tm } = newTell("#F1F5F9");
        tellTinted = false;
        const hump = put(tg, geo(new THREE.SphereGeometry(0.35, 12, 8)), tm, 0, 0.55, 0);
        hump.scale.set(1, 0.7, 1);
        break;
      }
      case "planta": {
        put(body, geo(new THREE.CylinderGeometry(0.38, 0.3, 0.55, 14)), mat("#E07A4F", 20), 0, 0.275, 0);
        put(body, geo(new THREE.CylinderGeometry(0.36, 0.36, 0.05, 14)), mat("#5B3A22"), 0, 0.55, 0);
        const leaves = group(0.55);
        const green = [mat("#2F9E55", 30), mat("#3FBF6A", 30)];
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * TAU;
          const leaf = put(leaves, geo(new THREE.SphereGeometry(0.3, 10, 8)), green[k % 2], Math.cos(a) * 0.25, 0.5 + (k % 3) * 0.22, Math.sin(a) * 0.25);
          leaf.scale.set(0.7, 1.4, 0.4);
          leaf.rotation.y = a;
          leaf.rotation.z = 0.4;
        }
        lid = leaves;
        lidMode = "spread";
        const { tg, tm } = newTell();
        const sil = put(tg, geo(new THREE.SphereGeometry(0.25, 12, 8, 0, TAU, 0, Math.PI / 2)), tm, 0.45, 0.8, 0);
        sil.scale.set(0.6, 1.5, 0.6);
        break;
      }
      case "banera": {
        const L = Math.max(hw, hh) * 2;
        const W = Math.min(hw, hh) * 2;
        const tub = group();
        if (hh > hw) tub.rotation.y = Math.PI / 2;
        put(tub, geo(new THREE.BoxGeometry(L, 0.55, W)), mat("#F8FAFC", 80), 0, 0.275, 0);
        put(tub, geo(new THREE.BoxGeometry(L - 0.2, 0.05, W - 0.2)), mat("#7DD3FC", 90), 0, 0.53, 0);
        put(tub, geo(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 8)), mat("#94A3B8", 90), -L / 2 + 0.15, 0.7, 0);
        const rod = put(tub, geo(new THREE.CylinderGeometry(0.02, 0.02, L, 8)), mat("#94A3B8", 80), 0, 1.75, W / 2);
        rod.rotation.z = Math.PI / 2;
        const curtain = new THREE.Group();
        curtain.position.set(0, 1.73, W / 2);
        tub.add(curtain);
        const n = 6;
        for (let k = 0; k < n; k++) parts.push(put(curtain, geo(new THREE.BoxGeometry(L / n + 0.02, 1.2, 0.05)), mat(k % 2 ? "#BAE6FD" : "#F0ABFC", 15), -L / 2 + (k + 0.5) * (L / n), -0.6, (k % 2 ? 1 : -1) * 0.03));
        lid = curtain;
        lidMode = "slide";
        break;
      }
      case "escenario": {
        put(body, geo(new THREE.BoxGeometry(1.5, 0.02, 1.5)), mat("#2A1A10"), 0, 0.012, 0);
        const g = group(0.03, -0.75);
        put(g, geo(new THREE.BoxGeometry(1.45, 0.04, 1.45)), mat("#6B4426"), 0, 0, 0.75);
        for (const z of [0.3, 0.75, 1.2]) put(g, geo(new THREE.BoxGeometry(1.46, 0.045, 0.04)), mat("#4A2E19"), 0, 0.005, z);
        put(g, geo(new THREE.TorusGeometry(0.08, 0.02, 6, 12)), mat("#FFD400", 80), 0, 0.03, 1.3).rotation.x = Math.PI / 2;
        lid = g;
        lidMode = "hinge";
        break;
      }
    }
    // The highlight ring on the floor (in reach / mine).
    const ringMat = new THREE.MeshBasicMaterial({ color: "#FFD400", transparent: true, opacity: 0, depthWrite: false });
    this.disposables.push(ringMat);
    const rr = Math.max(hw, hh) + 0.2;
    const ring = new THREE.Mesh(geo(new THREE.RingGeometry(rr, rr + 0.14, 40)), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.045;
    if (isRect(c)) ring.scale.set((hw + 0.2) / rr, (hh + 0.2) / rr, 1);
    root.add(ring);
    // The special spot: a golden star turning above it and a golden ring.
    const special = new THREE.Group();
    const sp = put(special, geo(new THREE.OctahedronGeometry(0.22, 0)), mat("#FFD400", 90), 0, 2.3, 0);
    sp.scale.set(1, 1.3, 1);
    const goldMat = new THREE.MeshBasicMaterial({ color: "#FFD400", transparent: true, opacity: 0.8, depthWrite: false });
    this.disposables.push(goldMat);
    const goldRing = new THREE.Mesh(geo(new THREE.RingGeometry(rr + 0.2, rr + 0.32, 40)), goldMat);
    goldRing.rotation.x = -Math.PI / 2;
    goldRing.position.y = 0.05;
    if (isRect(c)) goldRing.scale.copy(ring.scale);
    special.add(goldRing);
    special.visible = false;
    root.add(special);
    return { ci, root, body, lid, lidMode, parts, ring, ringMat, tell, tellMat, tellTinted, special, lastOpen: 0 };
  }

  private makeHat(id: string): THREE.Group | null {
    const g = new THREE.Group();
    const m = (c: string, shiny = 50) => new THREE.MeshPhongMaterial({ color: c, shininess: shiny });
    const add = (geo: THREE.BufferGeometry, mt: THREE.Material, x = 0, y = 0, z = 0) => {
      const mesh = new THREE.Mesh(geo, mt);
      mesh.position.set(x, y, z);
      g.add(mesh);
      return mesh;
    };
    switch (id) {
      case "gorro":
        add(new THREE.SphereGeometry(0.34, 16, 10, 0, TAU, 0, Math.PI / 2), m("#2D5BFF"));
        add(new THREE.CylinderGeometry(0.35, 0.35, 0.1, 16), m("#FFFFFF"), 0, 0.02, 0);
        add(new THREE.SphereGeometry(0.1, 10, 8), m("#FF5FA2"), 0, 0.38, 0);
        break;
      case "mono":
        for (const sd of [-1, 1]) add(new THREE.ConeGeometry(0.13, 0.26, 10), m("#FF5FA2"), 0.18 + sd * 0.15, 0.08, 0.05).rotation.z = (sd * Math.PI) / 2;
        add(new THREE.SphereGeometry(0.07, 8, 6), m("#FF5FA2"), 0.18, 0.08, 0.05);
        break;
      case "flor":
        for (let k = 0; k < 6; k++) add(new THREE.SphereGeometry(0.08, 8, 6), m("#FFFFFF"), -0.2 + Math.cos((k / 6) * TAU) * 0.12, 0.06, Math.sin((k / 6) * TAU) * 0.12);
        add(new THREE.SphereGeometry(0.08, 8, 6), m("#FFD400"), -0.2, 0.08, 0);
        break;
      case "auriculares": {
        const band = add(new THREE.TorusGeometry(0.42, 0.04, 8, 20, Math.PI), m("#111827"), 0, -0.1, 0);
        band.rotation.y = 0;
        for (const sd of [-1, 1]) add(new THREE.CylinderGeometry(0.13, 0.13, 0.12, 14), m("#FF5FA2"), sd * 0.44, -0.12, 0).rotation.z = Math.PI / 2;
        break;
      }
      case "corona": {
        const gold = m("#FFD400", 90);
        add(new THREE.CylinderGeometry(0.28, 0.28, 0.16, 16, 1, true), gold, 0, 0.08, 0);
        for (let k = 0; k < 6; k++) add(new THREE.ConeGeometry(0.06, 0.16, 6), gold, Math.cos((k / 6) * TAU) * 0.26, 0.22, Math.sin((k / 6) * TAU) * 0.26);
        break;
      }
      case "copa":
        add(new THREE.CylinderGeometry(0.42, 0.42, 0.04, 18), m("#111827"), 0, 0, 0);
        add(new THREE.CylinderGeometry(0.26, 0.28, 0.45, 18), m("#111827"), 0, 0.24, 0);
        add(new THREE.CylinderGeometry(0.285, 0.285, 0.08, 18), m("#FF5FA2"), 0, 0.08, 0);
        break;
      case "vikingo":
        add(new THREE.SphereGeometry(0.36, 16, 10, 0, TAU, 0, Math.PI / 2), m("#94A3B8", 80));
        for (const sd of [-1, 1]) add(new THREE.ConeGeometry(0.08, 0.36, 10), m("#FFF7E6"), sd * 0.38, 0.18, 0).rotation.z = -sd * 0.9;
        break;
      case "helice": {
        add(new THREE.SphereGeometry(0.33, 16, 10, 0, TAU, 0, Math.PI / 2), m("#FF7A1A"));
        add(new THREE.CylinderGeometry(0.02, 0.02, 0.15, 6), m("#111827"), 0, 0.38, 0);
        const blades = new THREE.Group();
        blades.position.y = 0.46;
        blades.name = "helice";
        for (const [c, x] of [
          ["#2D5BFF", 0.2],
          ["#FFD400", -0.2],
        ] as const) {
          const b = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.02, 0.08), m(c));
          b.position.x = x;
          blades.add(b);
        }
        g.add(blades);
        break;
      }
      case "aureola":
        add(new THREE.TorusGeometry(0.28, 0.04, 8, 24), new THREE.MeshBasicMaterial({ color: "#FFE680" }), 0, 0.3, 0).rotation.x = Math.PI / 2;
        break;
      default:
        return null;
    }
    g.position.y = 1.62;
    return g;
  }

  private makeTalo(t: TaloDraw): TaloMesh {
    const shape = taloShape(t.id);
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    root.scale.setScalar(TALO_SCALE);
    const bodyMat = new THREE.MeshPhongMaterial({ color: t.color, shininess: 70, specular: 0x444444, transparent: true });
    const ink = new THREE.MeshPhongMaterial({ color: 0x1b1b20, shininess: 40 });
    const white = new THREE.MeshPhongMaterial({ color: 0xffffff, shininess: 80 });
    const black = new THREE.MeshBasicMaterial({ color: 0x111111 });
    const torso = new THREE.Mesh(
      new THREE.ExtrudeGeometry(taloOutline(shape), { depth: 0.42, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.1, bevelSegments: 4, curveSegments: 24 }),
      bodyMat
    );
    torso.geometry.translate(0, 0, -0.21);
    torso.castShadow = this.shadows;
    body.add(torso);
    const { y: eyeY, gap } = EYE_AT[shape];
    const eyes: TaloMesh["eyes"] = [];
    for (const sd of [-1, 1]) {
      const x = sd * gap;
      const w = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), white);
      w.position.set(x, eyeY, 0.33);
      w.scale.set(1, 1.1, 0.45);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 10), black);
      pupil.position.set(x, eyeY - 0.01, 0.4);
      pupil.scale.set(1, 1, 0.5);
      const happy = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.026, 6, 14, Math.PI), black);
      happy.position.set(x, eyeY - 0.04, 0.37);
      happy.visible = false;
      const closed = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.035, 0.03), black);
      closed.position.set(x, eyeY - 0.02, 0.38);
      closed.visible = false;
      const dead = new THREE.Group();
      dead.position.set(x, eyeY, 0.38);
      for (const r of [Math.PI / 4, -Math.PI / 4]) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.045, 0.03), black);
        bar.rotation.z = r;
        dead.add(bar);
      }
      dead.visible = false;
      body.add(w, pupil, happy, closed, dead);
      eyes.push({ white: w, pupil, happy, dead, closed });
    }
    const feet: THREE.Group[] = [];
    for (const sd of [-1, 1]) {
      const f = new THREE.Group();
      f.position.set(sd * 0.22, 0, 0.02);
      const foot = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.16, 4, 10), ink);
      foot.rotation.x = Math.PI / 2;
      foot.position.set(0, 0.1, 0.03);
      foot.castShadow = this.shadows;
      f.add(foot);
      root.add(f);
      feet.push(f);
    }
    // The seeker's cap: Talo yellow with a visor (instead of any hat).
    const cap = new THREE.Group();
    const capMat = new THREE.MeshPhongMaterial({ color: "#FFD400", shininess: 70 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.36, 18, 10, 0, TAU, 0, Math.PI / 2), capMat);
    const visor = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.04, 18, 1, false, -Math.PI / 2, Math.PI), capMat);
    visor.position.set(0, 0, 0.18);
    visor.scale.set(1, 1, 0.9);
    cap.add(dome, visor);
    cap.position.y = 1.62;
    cap.visible = false;
    body.add(cap);
    const stars = new THREE.Group();
    for (let k = 0; k < 3; k++) {
      const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.11, 0), this.starMat);
      s.position.set(Math.cos((k / 3) * TAU) * 0.4, 0, Math.sin((k / 3) * TAU) * 0.4);
      stars.add(s);
    }
    stars.position.y = 2.0;
    stars.visible = false;
    root.add(stars);
    const label = labelSprite(t.me ? "Tú" : t.name, t.me, t.seeker);
    label.position.y = 2.65;
    label.scale.multiplyScalar(1 / TALO_SCALE);
    root.add(label);
    this.scene.add(root);
    let phase = 0;
    for (const ch of t.id) phase = (phase * 31 + ch.charCodeAt(0)) % 1000;
    return { root, body, bodyMat, eyes, feet, stars, cap, hat: null, hatId: "", label, labelKey: `${t.me}|${t.name}|${t.seeker}`, phase: phase / 159, walk: 0, shownMood: "" };
  }

  private dropTalo(t: TaloMesh) {
    this.scene.remove(t.root);
    t.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && m.geometry !== this.bitGeo) m.geometry.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mt of mats) {
        if (mt === this.starMat) continue;
        (mt as THREE.SpriteMaterial).map?.dispose();
        mt.dispose();
      }
    });
  }

  private burst(x: number, y: number, z: number, n: number, up = 3) {
    for (let k = 0; k < n; k++) {
      const mesh = new THREE.Mesh(this.bitGeo, this.bitMats[k % this.bitMats.length]);
      mesh.position.set(x, y, z);
      this.scene.add(mesh);
      const a = Math.random() * TAU;
      const s = 1 + Math.random() * 2;
      this.bits.push({ mesh, vel: new THREE.Vector3(Math.cos(a) * s, up + Math.random() * 2, Math.sin(a) * s), life: 1, spin: new THREE.Vector3(Math.random() * 8, Math.random() * 8, 0) });
    }
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  render(v: FrameView) {
    const dt = this.lastTime ? Math.min(0.1, v.time - this.lastTime) : 0.016;
    this.lastTime = v.time;
    if (dt > 0.038) this.slowFor += dt;
    else this.slowFor = Math.max(0, this.slowFor - dt * 0.5);
    if (this.slowFor > 2.5 && this.dpr > 1) {
      this.dpr = 1;
      this.renderer.setPixelRatio(1);
      this.slowFor = 0;
    } else if (this.slowFor > 5 && this.onSlow) {
      const cb = this.onSlow;
      this.onSlow = null;
      cb();
    }

    const lit = new Set(v.boxes.map((b) => b.ci));
    for (const [ci, m] of this.boxes) m.root.visible = lit.has(ci);
    for (const b of v.boxes) this.drawBox(b, v.time);

    const seen = new Set<string>();
    for (const t of v.talos) {
      seen.add(t.id);
      let m = this.talos.get(t.id);
      const key = `${t.me}|${t.name}|${t.seeker}`;
      if (m && m.labelKey !== key) {
        this.dropTalo(m);
        this.talos.delete(t.id);
        m = undefined;
      }
      if (!m) {
        m = this.makeTalo(t);
        m.root.position.set(t.x, 0, t.y);
        this.talos.set(t.id, m);
      }
      this.drawTalo(m, t, v.time, dt);
    }
    for (const [id, m] of this.talos) {
      if (seen.has(id)) continue;
      this.dropTalo(m);
      this.talos.delete(id);
    }

    this.drawPrints(v.prints);
    this.drawStars(v.stars, v.time);

    if (v.eye) {
      const poly = sightPolygon(this.map, v.eye.x, v.eye.y, v.eye.r, 96);
      const outer = new THREE.Shape();
      const M = 40;
      outer.moveTo(-M, -M);
      outer.lineTo(this.map.w + M, -M);
      outer.lineTo(this.map.w + M, this.map.h + M);
      outer.lineTo(-M, this.map.h + M);
      outer.lineTo(-M, -M);
      const hole = new THREE.Path();
      poly.forEach((p, i) => (i ? hole.lineTo(p.x, p.y) : hole.moveTo(p.x, p.y)));
      hole.closePath();
      outer.holes.push(hole);
      this.veil.geometry.dispose();
      this.veil.geometry = new THREE.ShapeGeometry(outer);
      this.veil.visible = true;
    } else {
      this.veil.visible = false;
    }

    if (v.sonar) {
      const k = 1 - v.sonar.life;
      this.sonar.visible = true;
      this.sonar.position.set(v.sonar.x, 0.05, v.sonar.y);
      const r = v.sonar.r * (0.85 + 0.15 * Math.sin(v.time * 6));
      this.sonar.scale.set(r, r, r);
      this.sonarMat.opacity = Math.min(0.85, v.sonar.life * 1.4) * (k < 0.1 ? k * 10 : 1);
    } else {
      this.sonar.visible = false;
    }

    for (let i = this.bits.length - 1; i >= 0; i--) {
      const b = this.bits[i];
      b.life -= dt * 0.9;
      b.vel.y -= 9 * dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      if (b.mesh.position.y < 0.05) {
        b.mesh.position.y = 0.05;
        b.vel.multiplyScalar(0.5);
        b.vel.y = Math.abs(b.vel.y) * 0.3;
      }
      b.mesh.rotation.x += b.spin.x * dt;
      b.mesh.rotation.y += b.spin.y * dt;
      if (b.life <= 0) {
        this.scene.remove(b.mesh);
        this.bits.splice(i, 1);
      }
    }

    // Camera: from above at an angle, following; further on tall screens and at the reveal.
    const portrait = this.camera.aspect < 1;
    const far = v.reveal ? 1.5 : 1;
    const back = (portrait ? 9.5 : 8.2) * far;
    const up = (portrait ? 15 : 12.5) * far;
    const target = new THREE.Vector3(v.focus.x, 0, v.focus.y + 0.6);
    const want = target.clone().add(new THREE.Vector3(0, up, back));
    if (!this.camReady) {
      this.cam.copy(want);
      this.camReady = true;
    }
    this.cam.lerp(want, Math.min(1, dt * 5));
    this.camera.position.copy(this.cam);
    this.camera.lookAt(this.cam.x, 0, this.cam.z - back + 0.6);
    // The sun (and its shadows) follow the camera.
    if (this.shadows) {
      this.sun.position.set(this.cam.x - 6, 16, this.cam.z - back - 6);
      this.sun.target.position.set(this.cam.x, 0, this.cam.z - back);
    }
    this.renderer.render(this.scene, this.camera);
  }

  private drawPrints(prints: PrintDraw[]) {
    const byStyle = new Map<string, PrintDraw[]>();
    for (const p of prints) {
      const list = byStyle.get(p.style) ?? [];
      list.push(p);
      byStyle.set(p.style, list);
    }
    for (const [style, mesh] of this.prints) if (!byStyle.has(style)) mesh.count = 0;
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    for (const [style, list] of byStyle) {
      let mesh = this.prints.get(style);
      if (!mesh) {
        const g = new THREE.ShapeGeometry(printShapes(style));
        g.rotateX(-Math.PI / 2);
        const mt = new THREE.MeshBasicMaterial({ color: "#3B2A1A", transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide });
        this.disposables.push(g, mt);
        mesh = new THREE.InstancedMesh(g, mt, 400);
        mesh.renderOrder = 1;
        mesh.frustumCulled = false;
        this.scene.add(mesh);
        this.prints.set(style, mesh);
      }
      const n = Math.min(400, list.length);
      for (let i = 0; i < n; i++) {
        const p = list[i];
        const s = 0.55 + 0.45 * p.life;
        const side = p.side ? 0.09 : -0.09;
        e.set(0, -p.a - Math.PI / 2, 0);
        q.setFromEuler(e);
        pos.set(p.x + Math.cos(p.a + Math.PI / 2) * side, 0.03, p.y + Math.sin(p.a + Math.PI / 2) * side);
        scl.set(s, s, s);
        m4.compose(pos, q, scl);
        mesh.setMatrixAt(i, m4);
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private drawStars(stars: FrameView["stars"], time: number) {
    while (this.starMeshes.length < stars.length) {
      const m = new THREE.Mesh(this.starGeo, this.starMatGold);
      m.castShadow = this.shadows;
      this.scene.add(m);
      this.starMeshes.push(m);
    }
    this.starMeshes.forEach((m, i) => {
      const s = stars[i];
      m.visible = !!s;
      if (!s) return;
      m.position.set(s.x, 0.55 + Math.sin(time * 3 + i) * 0.1, s.y);
      m.rotation.y = time * 2 + i;
      m.scale.setScalar(Math.max(0.01, s.fade));
    });
  }

  private drawBox(b: BoxDraw, time: number) {
    const m = this.boxes.get(b.ci);
    if (!m) return;
    const wob = b.rustle;
    m.body.rotation.z = Math.sin(time * 38) * 0.09 * wob;
    m.body.rotation.x = Math.cos(time * 31) * 0.06 * wob;
    m.body.position.y = Math.abs(Math.sin(time * 24)) * 0.06 * wob;
    if (b.open > 0.02 && m.lastOpen <= 0.02) {
      const c = this.map.containers[b.ci];
      this.burst(c.x, 0.9, c.y, 10);
    }
    m.lastOpen = b.open;
    const k = b.open;
    switch (m.lidMode) {
      case "hinge":
        m.lid.rotation.x = -k * 1.9;
        break;
      case "lift":
        m.lid.position.y = (m.lid.userData.y0 ??= m.lid.position.y) + k * 0.7;
        m.lid.rotation.z = k * 0.5;
        break;
      case "doors":
        if (m.parts[0]) m.parts[0].rotation.y = -k * 1.6;
        if (m.parts[1]) m.parts[1].rotation.y = k * 1.6;
        break;
      case "skirt":
        m.lid.scale.y = Math.max(0.05, 1 - k * 0.9);
        break;
      case "tilt":
        m.lid.rotation.x = k * 0.5;
        m.lid.position.y = k * 0.15;
        break;
      case "slide":
        m.parts.forEach((p) => {
          const x0 = (p.userData.x0 ??= p.position.x) as number;
          p.position.x = x0 * (1 - k * 0.75) - k * 0.4;
        });
        break;
      case "corner":
        m.lid.rotation.z = k * 1.1;
        break;
      case "scatter":
        m.parts.forEach((p, i) => {
          const base = (p.userData.p0 ??= p.position.clone()) as THREE.Vector3;
          const a = (i / m.parts.length) * TAU;
          p.position.set(base.x + Math.cos(a) * k * 0.6, base.y + Math.sin(k * Math.PI) * 0.5, base.z + Math.sin(a) * k * 0.6);
        });
        break;
      case "spread":
        m.lid.scale.set(1 + k * 0.6, 1 - k * 0.3, 1 + k * 0.6);
        break;
    }
    if (m.tell) {
      m.tell.visible = !!b.tell && k < 0.05;
      if (m.tell.visible && m.tellMat && m.tellTinted) m.tellMat.color.set(b.tellColor);
      if (m.tell.visible) m.tell.scale.y = 1 + Math.sin(time * 3) * 0.06;
    }
    m.special.visible = b.special;
    if (b.special) {
      m.special.children[0].rotation.y = time * 2;
      m.special.children[0].position.y = 2.3 + Math.sin(time * 2.5) * 0.12;
    }
    const ring = b.target ? 0.9 : b.mine ? 0.55 : 0;
    m.ringMat.opacity = ring * (b.target ? 0.75 + 0.25 * Math.sin(time * 8) : 1);
    m.ringMat.color.set(b.mine ? "#22D3EE" : "#FFD400");
  }

  private drawTalo(m: TaloMesh, t: TaloDraw, time: number, dt: number) {
    const p = m.root.position;
    const jump = Math.hypot(p.x - t.x, p.z - t.y) > 2.5;
    if (jump) p.set(t.x, 0, t.y);
    else {
      p.x += (t.x - p.x) * Math.min(1, dt * 14);
      p.z += (t.y - p.z) * Math.min(1, dt * 14);
    }
    const yaw = Math.PI / 2 - t.a;
    let d = yaw - m.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    m.root.rotation.y += d * Math.min(1, dt * 12);

    if (t.moving) m.walk += dt * 11;
    const step = t.moving ? Math.sin(m.walk) : 0;
    m.feet[0].position.z = 0.02 + step * 0.16;
    m.feet[1].position.z = 0.02 - step * 0.16;
    const breathe = 1 + Math.sin(time * 2.4 + m.phase) * 0.02;
    const hop = t.moving ? Math.abs(Math.sin(m.walk)) * 0.06 : 0;
    m.body.position.y = hop;
    m.body.rotation.z = t.moving ? Math.sin(m.walk) * 0.06 : 0;
    m.body.scale.set(1, breathe, 1);
    m.root.position.y = t.pop > 0 && t.pop < 1 ? Math.sin(t.pop * Math.PI) * 1.4 : 0;

    // The hat (the seeker's cap goes instead).
    const hatId = t.seeker ? "" : t.hat;
    if (hatId !== m.hatId) {
      if (m.hat) {
        m.body.remove(m.hat);
        m.hat.traverse((o) => {
          const mesh = o as THREE.Mesh;
          mesh.geometry?.dispose();
          (mesh.material as THREE.Material | undefined)?.dispose();
        });
      }
      m.hat = hatId ? this.makeHat(hatId) : null;
      if (m.hat) m.body.add(m.hat);
      m.hatId = hatId;
    }
    m.hat?.getObjectByName("helice")?.rotateY(dt * 12);

    const mood = t.mood;
    if (mood !== m.shownMood) {
      if (mood === "atrapado") this.burst(t.x, 1, t.y, 8, 2.5);
      m.shownMood = mood;
    }
    const scared = mood === "asustado";
    for (const e of m.eyes) {
      const dead = mood === "atrapado";
      const happy = mood === "contento";
      const closed = mood === "contando";
      e.dead.visible = dead;
      e.happy.visible = happy;
      e.closed.visible = closed;
      const open = !dead && !happy && !closed;
      const s = scared ? 1.25 : 1;
      e.white.scale.set(s, 1.1 * s, 0.45);
      e.pupil.scale.set(scared ? 0.6 : 1, scared ? 0.6 : 1, 0.5);
      const blink = (time + m.phase * 3) % 4.2 < 0.12;
      e.white.visible = open;
      if (open && blink) e.white.scale.y = 0.15;
      e.pupil.visible = open && !blink;
    }
    m.body.position.x = scared ? Math.sin(time * 50) * 0.03 : 0;
    m.stars.visible = mood === "mareado" || mood === "atrapado";
    m.stars.rotation.y = time * 5;
    m.cap.visible = t.seeker;
    m.bodyMat.opacity = t.ghost ? 0.45 : 1;
    m.label.visible = !t.ghost || t.me;
    const lie = mood === "atrapado" ? 1 : 0;
    m.body.rotation.x += (lie * -1.25 - m.body.rotation.x) * Math.min(1, dt * 6);
  }

  dispose() {
    for (const m of this.talos.values()) this.dropTalo(m);
    this.talos.clear();
    for (const b of this.bits) this.scene.remove(b.mesh);
    this.bits = [];
    this.veil.geometry.dispose();
    for (const d of this.disposables) d.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    this.renderer.dispose();
  }
}
