import { tvDpr, tvMinScale } from "@/lib/tvMode";
import * as THREE from "three";
import { MODEL_SCALE, carBody, carWheel, hasCarBody, decoInstances, loadCarModels, loadDecoModels, type DecoId } from "./carreras3dModels";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { mulberry32 } from "./random";
import { Bloom, aimShadow, glowColor, type Quality } from "./postfx";
import type { StartLights } from "./carrerasAudio";
import {
  BRIDGE_CLEARANCE,
  CAR_LENGTH,
  CAR_WIDTH,
  MAX_SPEED,
  RAMP_HEIGHT,
  frameAt,
  type Track,
  type TrackTheme,
  type Zone,
  TUNNEL_HEIGHT,
  inTunnel,
  intoZone,
} from "./carrerasTrack";

/**
 * Carreras in 3D (three.js), browser only. The 2D world maps to the ground
 * plane: (x, y) → (x, 0, y), heights go up y, heading h → rotation.y = -h, so
 * steering right still turns right on screen. Everything is built from the
 * track's sampled centerline, dressed by its theme: the road rides on earth
 * banks over the hills and on pillars where it crosses over itself. Road
 * pieces are unlit (fog only), cars and scenery are lit. Wheels, pitch, brake
 * lights, smoke, sparks and boost flames are worked out here from the poses
 * alone, so they look the same for local cars and rivals.
 */

export type CameraMode = "detras" | "cabina";

const ROAD_Y = 0.6;
const SKY_RADIUS = 5200;

interface Look {
  skyTop: number;
  horizon: number;
  fogNear: number;
  fogFar: number;
  hemi: [number, number, number];
  sun: [number, number];
  /** Direction the sunlight comes from (also where the sun/moon is drawn). */
  sunDir: [number, number, number];
  ground: [string, string];
  runoff: number;
  asphalt: [number, number];
  curb: [number, number];
  wall: [number, number];
  scenery: "campo" | "desierto" | "nieve";
  mountain: number;
  snowCaps: boolean;
  clouds: number;
  cloud: number;
  /** Color of the smoke when sliding (dust in the desert, powder on snow). */
  smoke: number;
  night: boolean;
}

const LOOKS: Record<TrackTheme, Look> = {
  campo: {
    skyTop: 0x2f7fd6,
    horizon: 0xc4e7fb,
    fogNear: 900,
    fogFar: 3600,
    hemi: [0xe0f2fe, 0x365314, 1.5],
    sun: [0xffffff, 1.7],
    sunDir: [-0.5, 0.75, -0.35],
    ground: ["#3f9a43", "#378a3b"],
    runoff: 0xd6c38f,
    asphalt: [0x3b3b44, 0x35353d],
    curb: [0xdc2626, 0xf8fafc],
    wall: [0xdc2626, 0xf1f5f9],
    scenery: "campo",
    mountain: 0x64748b,
    snowCaps: true,
    clouds: 16,
    cloud: 0xffffff,
    smoke: 0xe2e8f0,
    night: false,
  },
  atardecer: {
    skyTop: 0x2c2366,
    horizon: 0xff9d66,
    fogNear: 800,
    fogFar: 3300,
    hemi: [0xffd1a8, 0x4a3426, 1.25],
    sun: [0xffa860, 2],
    sunDir: [0.75, 0.22, -0.6],
    ground: ["#5a8f3a", "#52833a"],
    runoff: 0xd9b98a,
    asphalt: [0x3d3a44, 0x37343e],
    curb: [0xe11d48, 0xfff1e6],
    wall: [0xe11d48, 0xfff1e6],
    scenery: "campo",
    mountain: 0x6b4a6e,
    snowCaps: false,
    clouds: 12,
    cloud: 0xffc4a3,
    smoke: 0xf5d0c5,
    night: false,
  },
  desierto: {
    skyTop: 0x3b95d9,
    horizon: 0xf6e3bb,
    fogNear: 900,
    fogFar: 3600,
    hemi: [0xfff4d6, 0x8a6a3a, 1.45],
    sun: [0xfff1d0, 1.9],
    sunDir: [0.3, 0.85, 0.4],
    ground: ["#dcb97c", "#d2ae70"],
    runoff: 0xead5a3,
    asphalt: [0x45434a, 0x3e3c43],
    curb: [0xea580c, 0xfafaf9],
    wall: [0xea580c, 0xfafaf9],
    scenery: "desierto",
    mountain: 0xb4703f,
    snowCaps: false,
    clouds: 4,
    cloud: 0xffffff,
    smoke: 0xe9cf9b,
    night: false,
  },
  nieve: {
    skyTop: 0x6f97c2,
    horizon: 0xe4edf6,
    fogNear: 700,
    fogFar: 3000,
    hemi: [0xf1f5f9, 0x94a3b8, 1.5],
    sun: [0xffffff, 1.25],
    sunDir: [-0.4, 0.6, 0.5],
    ground: ["#eef3f8", "#e2e9f1"],
    runoff: 0xcbd5e1,
    asphalt: [0x40424c, 0x3a3c45],
    curb: [0x2563eb, 0xf8fafc],
    wall: [0x2563eb, 0xf8fafc],
    scenery: "nieve",
    mountain: 0x8796ab,
    snowCaps: true,
    clouds: 18,
    cloud: 0xe2e8f0,
    smoke: 0xffffff,
    night: false,
  },
  noche: {
    skyTop: 0x020617,
    horizon: 0x1c2a4d,
    fogNear: 600,
    fogFar: 2800,
    hemi: [0x6077b8, 0x0b1020, 0.75],
    sun: [0xa5b4fc, 0.7],
    sunDir: [0.45, 0.55, -0.6],
    ground: ["#1c3a24", "#19341f"],
    runoff: 0x5f5848,
    asphalt: [0x2c2c35, 0x282830],
    curb: [0xb91c1c, 0xcbd5e1],
    wall: [0xb91c1c, 0xcbd5e1],
    scenery: "campo",
    mountain: 0x1e293b,
    snowCaps: false,
    clouds: 0,
    cloud: 0xffffff,
    smoke: 0x94a3b8,
    night: true,
  },
};

interface Normals {
  nx: Float64Array;
  ny: Float64Array;
}

function trackNormals(track: Track): Normals {
  const n = track.xs.length;
  const nx = new Float64Array(n);
  const ny = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n;
    const b = (i + 1) % n;
    const tx = track.xs[b] - track.xs[a];
    const ty = track.ys[b] - track.ys[a];
    const len = Math.hypot(tx, ty) || 1;
    nx[i] = -ty / len;
    ny[i] = tx / len;
  }
  return { nx, ny };
}

/**
 * A band along the track between two offsets from the centerline (both sides
 * when `mirror`), `y` above the road's height, one color per quad; null skips
 * the quad. UVs run across (u) and along the track (v, one unit every 64), for
 * a grain texture.
 */
function band(
  track: Track,
  nm: Normals,
  inner: number,
  outer: number,
  y: number,
  color: (i: number) => THREE.Color | null,
  mirror = true
): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const n = track.xs.length;
  const sides = mirror ? [1, -1] : [1];
  for (const side of sides) {
    for (let i = 0; i < n; i++) {
      const c = color(i);
      if (!c) continue;
      const j = (i + 1) % n;
      const p = (k: number, off: number) => [track.xs[k] + nm.nx[k] * off * side, track.hs[k] + y, track.ys[k] + nm.ny[k] * off * side];
      const ai = p(i, inner);
      const bi = p(i, outer);
      const aj = p(j, inner);
      const bj = p(j, outer);
      pos.push(...ai, ...bi, ...bj, ...ai, ...bj, ...aj);
      const vi = track.cum[i] / 64;
      const vj = j === 0 ? track.length / 64 : track.cum[j] / 64;
      const ui = inner / 64;
      const uo = outer / 64;
      uv.push(ui, vi, uo, vi, uo, vj, ui, vi, uo, vj, ui, vj);
      for (let v = 0; v < 6; v++) col.push(c.r, c.g, c.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/** Low walls on both edges, alternating colors like tire barriers, with a lighter top rail. */
function walls(track: Track, nm: Normals, offset: number, height: number, colors: [number, number]): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const n = track.xs.length;
  const a = new THREE.Color(colors[0]);
  const b = new THREE.Color(colors[1]);
  const rail = new THREE.Color(0xe2e8f0);
  for (const side of [1, -1]) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x = (k: number, off = 0) => track.xs[k] + nm.nx[k] * (offset + off) * side;
      const z = (k: number, off = 0) => track.ys[k] + nm.ny[k] * (offset + off) * side;
      const c = Math.floor(track.cum[i] / 30) % 2 ? a : b;
      const hi = track.hs[i];
      const hj = track.hs[j];
      const quad = (y0: number, y1: number, o0: number, o1: number, cc: THREE.Color) => {
        pos.push(x(i, o0), hi + y0, z(i, o0), x(i, o1), hi + y1, z(i, o1), x(j, o1), hj + y1, z(j, o1));
        pos.push(x(i, o0), hi + y0, z(i, o0), x(j, o1), hj + y1, z(j, o1), x(j, o0), hj + y0, z(j, o0));
        for (let v = 0; v < 6; v++) col.push(cc.r, cc.g, cc.b);
      };
      quad(0, height, 0, 0, c);
      // Top of the wall, a bit wide, so it reads as a solid barrier from the cockpit.
      quad(height, height, 0, 5, rail);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** How far the runoff reaches from the centerline; banks and bridge decks start there. */
const edgeOf = (track: Track) => track.def.width / 2 + 26;
/** Earth banks spread this much sideways per unit of height. */
const BANK_SPREAD = 1.3;
const DECK_DEPTH = 8;

/**
 * Samples that carry the road over a lower part of the track (a bridge): there
 * the road rests on pillars instead of an earth bank, which would bury the
 * road underneath.
 */
function bridgeSamples(track: Track): boolean[] {
  const { xs, ys, hs, cum, length } = track;
  const n = xs.length;
  const edge = edgeOf(track);
  const over = new Array<boolean>(n).fill(false);
  for (let i = 0; i < n; i++) {
    if (hs[i] < BRIDGE_CLEARANCE / 3) continue;
    const reach = edge + hs[i] * BANK_SPREAD + track.def.width / 2 + 30;
    for (let j = 0; j < n; j++) {
      if (hs[j] > hs[i] - BRIDGE_CLEARANCE / 3) continue;
      let along = Math.abs(cum[j] - cum[i]);
      along = Math.min(along, length - along);
      if (along < reach * 2 || Math.hypot(xs[j] - xs[i], ys[j] - ys[i]) > reach) continue;
      over[i] = true;
      break;
    }
  }
  return over;
}

/**
 * Under the raised road: sloping earth banks down to the ground (with an end
 * wall where a bridge starts), or a concrete deck over the bridges.
 */
function embankments(track: Track, nm: Normals, over: boolean[], earth: THREE.Color, concrete: THREE.Color): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const n = track.xs.length;
  const edge = edgeOf(track);
  const at = (k: number, off: number, y: number) => [track.xs[k] + nm.nx[k] * off, y, track.ys[k] + nm.ny[k] * off];
  const quad = (a: number[], b: number[], c: number[], d: number[], color: THREE.Color) => {
    pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let v = 0; v < 6; v++) col.push(color.r, color.g, color.b);
  };
  const tri = (a: number[], b: number[], c: number[], color: THREE.Color) => {
    pos.push(...a, ...b, ...c);
    for (let v = 0; v < 3; v++) col.push(color.r, color.g, color.b);
  };
  const bankColor = earth.clone().multiplyScalar(0.82);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const hi = track.hs[i];
    const hj = track.hs[j];
    if (hi < 0.5 && hj < 0.5) continue;
    if (over[i] || over[j]) {
      for (const side of [1, -1]) {
        const o = edge * side;
        quad(at(i, o, hi + 0.3), at(j, o, hj + 0.3), at(j, o, hj - DECK_DEPTH), at(i, o, hi - DECK_DEPTH), concrete);
      }
      quad(at(i, -edge, hi - DECK_DEPTH), at(j, -edge, hj - DECK_DEPTH), at(j, edge, hj - DECK_DEPTH), at(i, edge, hi - DECK_DEPTH), concrete);
    } else {
      for (const side of [1, -1]) {
        quad(
          at(i, edge * side, hi + 0.3),
          at(j, edge * side, hj + 0.3),
          at(j, (edge + hj * BANK_SPREAD) * side, 0),
          at(i, (edge + hi * BANK_SPREAD) * side, 0),
          bankColor
        );
      }
    }
    // Where the bank meets a bridge: a wall across, so the bank isn't hollow.
    const k = over[i] && !over[j] ? j : !over[i] && over[j] ? i : -1;
    if (k >= 0 && track.hs[k] > 0.5) {
      const h = track.hs[k];
      const spread = edge + h * BANK_SPREAD;
      quad(at(k, -edge, h), at(k, edge, h), at(k, edge, 0), at(k, -edge, 0), concrete);
      for (const side of [1, -1]) tri(at(k, edge * side, h), at(k, spread * side, 0), at(k, edge * side, 0), concrete);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Pillars under the bridges, every so often, never standing on the road below. */
function pillarSpots(track: Track, over: boolean[]): [number, number, number][] {
  const { xs, ys, hs, cum } = track;
  const n = xs.length;
  const spots: [number, number, number][] = [];
  const clear = track.def.width / 2 + 16;
  const free = (x: number, y: number, h: number) => {
    for (let j = 0; j < n; j++) {
      if (hs[j] < h - BRIDGE_CLEARANCE / 3 && Math.hypot(xs[j] - x, ys[j] - y) < clear) return false;
    }
    return true;
  };
  let nextAt = -Infinity;
  for (let i = 0; i < n; i++) {
    if (!over[i] || cum[i] < nextAt || hs[i] < 14) continue;
    if (free(xs[i], ys[i], hs[i])) {
      spots.push([xs[i], ys[i], hs[i] - DECK_DEPTH]);
      nextAt = cum[i] + 90;
    }
  }
  return spots;
}

/** Where a point `d` along a zone and `lat` across it is, and the road's height under it. */
function zonePoint(track: Track, zone: Zone, d: number, lat: number): [number, number, number] {
  const f = frameAt(track, zone.s0 + d);
  return [f.x - f.dy * lat, f.h, f.y + f.dx * lat];
}

/** A ramp: a striped wedge rising to its lip, with orange sides and a dark face at the drop. */
function rampGeometry(track: Track, zone: Zone): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const yellow = new THREE.Color(0xfacc15);
  const dark = new THREE.Color(0x1f2937);
  const side = new THREE.Color(0xf97316);
  const tri = (a: number[], b: number[], c: number[], color: THREE.Color) => {
    pos.push(...a, ...b, ...c);
    for (let v = 0; v < 3; v++) col.push(color.r, color.g, color.b);
  };
  const steps = 8;
  const y0 = ROAD_Y + 0.2;
  const corner = (k: number, lat: number, top: boolean) => {
    const d = (zone.len * k) / steps;
    const [x, h, z] = zonePoint(track, zone, d, lat);
    return [x, h + y0 + (top ? (RAMP_HEIGHT * k) / steps : 0), z];
  };
  for (let k = 0; k < steps; k++) {
    const c = k % 2 ? dark : yellow;
    const a = corner(k, zone.lo, true);
    const b = corner(k, zone.hi, true);
    const cc = corner(k + 1, zone.hi, true);
    const d = corner(k + 1, zone.lo, true);
    tri(a, b, cc, c);
    tri(a, cc, d, c);
    for (const lat of [zone.lo, zone.hi]) {
      const top0 = corner(k, lat, true);
      const top1 = corner(k + 1, lat, true);
      const bot0 = corner(k, lat, false);
      const bot1 = corner(k + 1, lat, false);
      tri(bot0, top0, top1, side);
      tri(bot0, top1, bot1, side);
    }
  }
  const lipLo = corner(steps, zone.lo, true);
  const lipHi = corner(steps, zone.hi, true);
  const baseLo = corner(steps, zone.lo, false);
  const baseHi = corner(steps, zone.hi, false);
  tri(lipLo, lipHi, baseHi, dark);
  tri(lipLo, baseHi, baseLo, dark);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** A boost pad: a strip on the road; its arrows (v runs along the track, square tiles) scroll forward. */
function boostGeometry(track: Track, zone: Zone): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const steps = 6;
  const across = zone.hi - zone.lo;
  for (let k = 0; k < steps; k++) {
    const d0 = (zone.len * k) / steps;
    const d1 = (zone.len * (k + 1)) / steps;
    const p = (d: number, lat: number) => {
      const [x, h, z] = zonePoint(track, zone, d, lat);
      return [x, h + ROAD_Y + 0.35, z];
    };
    pos.push(...p(d0, zone.lo), ...p(d0, zone.hi), ...p(d1, zone.hi), ...p(d0, zone.lo), ...p(d1, zone.hi), ...p(d1, zone.lo));
    const v0 = d0 / across;
    const v1 = d1 / across;
    uv.push(0, v0, 1, v0, 1, v1, 0, v0, 1, v1, 0, v1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

function canvasTexture(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  paint(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function checkerTexture(cols: number, rows: number): THREE.CanvasTexture {
  const t = canvasTexture(cols * 16, rows * 16, (ctx) => {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = (r + c) % 2 ? "#0f172a" : "#f8fafc";
        ctx.fillRect(c * 16, r * 16, 16, 16);
      }
    }
  });
  t.magFilter = THREE.NearestFilter;
  return t;
}

function groundTexture(colors: [string, string]): THREE.CanvasTexture {
  const t = canvasTexture(128, 128, (ctx) => {
    ctx.fillStyle = colors[0];
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = colors[1];
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillRect(64, 64, 64, 64);
    const rand = mulberry32(7);
    for (let i = 0; i < 500; i++) {
      ctx.fillStyle = rand() > 0.5 ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.07)";
      const s = 1 + rand() * 2.5;
      ctx.fillRect(rand() * 128, rand() * 128, s, s);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Light grain multiplied over the asphalt's vertex colors. */
function grainTexture(): THREE.CanvasTexture {
  const t = canvasTexture(64, 64, (ctx) => {
    ctx.fillStyle = "#f2f2f2";
    ctx.fillRect(0, 0, 64, 64);
    const rand = mulberry32(11);
    for (let i = 0; i < 700; i++) {
      const v = Math.floor(200 + rand() * 55);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(rand() * 64, rand() * 64, 1 + rand() * 1.5, 1 + rand() * 1.5);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** A soft round spot, white in the middle; tinted by the material. */
function glowTexture(): THREE.CanvasTexture {
  const t = canvasTexture(64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.35, "rgba(255,255,255,0.55)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  });
  t.name = "glow";
  return t;
}

/** Boost pad tile: a bright chevron pointing forward (up the texture) on a translucent orange. */
function arrowTexture(): THREE.CanvasTexture {
  const t = canvasTexture(64, 64, (ctx) => {
    ctx.fillStyle = "rgba(249,115,22,0.45)";
    ctx.fillRect(0, 0, 64, 64);
    ctx.strokeStyle = "#fde047";
    ctx.lineWidth = 11;
    ctx.lineJoin = "miter";
    ctx.beginPath();
    ctx.moveTo(10, 46);
    ctx.lineTo(32, 20);
    ctx.lineTo(54, 46);
    ctx.stroke();
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}


/** Signed curvature at each sample (+ = turning right), over a few samples each way. */
function curvatures(track: Track): Float64Array {
  const { xs, ys } = track;
  const n = xs.length;
  const out = new Float64Array(n);
  const k = 6;
  for (let i = 0; i < n; i++) {
    const a = (i - k + n) % n;
    const b = (i + k) % n;
    let d = Math.atan2(ys[b] - ys[i], xs[b] - xs[i]) - Math.atan2(ys[i] - ys[a], xs[i] - xs[a]);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    const arc = Math.hypot(xs[i] - xs[a], ys[i] - ys[a]) + Math.hypot(xs[b] - xs[i], ys[b] - ys[i]);
    out[i] = arc > 0 ? d / arc : 0;
  }
  return out;
}

/** No other part of the track (far along it) within `r` of (x, z). */
function clearOfTrack(track: Track, i: number, x: number, z: number, r: number): boolean {
  const { xs, ys, cum, length } = track;
  for (let j = 0; j < xs.length; j += 2) {
    let along = Math.abs(cum[j] - cum[i]);
    along = Math.min(along, length - along);
    if (along < 260) continue;
    if (Math.hypot(xs[j] - x, ys[j] - z) < r + track.hs[j] * BANK_SPREAD) return false;
  }
  return true;
}

/** Corner warning board: red chevrons pointing right on white (mirrored for left turns). */
function chevronTexture(): THREE.CanvasTexture {
  return canvasTexture(128, 64, (ctx) => {
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, 128, 64);
    ctx.fillStyle = "#dc2626";
    for (const x of [8, 48, 88]) {
      ctx.beginPath();
      ctx.moveTo(x, 8);
      ctx.lineTo(x + 18, 8);
      ctx.lineTo(x + 34, 32);
      ctx.lineTo(x + 18, 56);
      ctx.lineTo(x, 56);
      ctx.lineTo(x + 16, 32);
      ctx.closePath();
      ctx.fill();
    }
  });
}

/** Trackside ads, in Talo's colors. */
const BOARDS: { bg: string; fg: string; text: string }[] = [
  { bg: "#FFD400", fg: "#111111", text: "TALO" },
  { bg: "#111111", fg: "#FFD400", text: "taloplay.com" },
  { bg: "#f8fafc", fg: "#111111", text: "¡Juega con amigos!" },
  { bg: "#2563eb", fg: "#f8fafc", text: "CARRERAS 3D" },
];

function boardTexture(b: { bg: string; fg: string; text: string }): THREE.CanvasTexture {
  return canvasTexture(512, 128, (ctx) => {
    ctx.fillStyle = b.bg;
    ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = b.fg;
    ctx.font = "900 72px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(b.text, 256, 68, 480);
  });
}

/** A city block's face: dark walls with a grid of windows; `lit` keeps only the lit windows (for the emissive map). */
function windowsTexture(lit: boolean): THREE.CanvasTexture {
  const t = canvasTexture(128, 128, (ctx) => {
    const rand = mulberry32(31);
    ctx.fillStyle = lit ? "#000000" : "#3a4256";
    ctx.fillRect(0, 0, 128, 128);
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const on = rand() < 0.42;
        const warm = rand() < 0.7;
        if (lit && !on) continue;
        ctx.fillStyle = lit ? (warm ? "#ffd27a" : "#bfe3ff") : on ? (warm ? "#f6c76a" : "#a9d4f5") : "#1b2131";
        ctx.fillRect(c * 16 + 4, r * 16 + 4, 8, 9);
      }
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** A box with its sides' UVs in world units (one window every 16), its roof plain. */
function buildingGeometry(w: number, h: number, d: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(0, h / 2, 0);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  // BoxGeometry faces: +x, -x, +y, -y, +z, -z, four vertices each.
  const dims: [number, number][] = [[d, h], [d, h], [0, 0], [0, 0], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const k = f * 4 + v;
      uv.setXY(k, (uv.getX(k) * dims[f][0]) / 16 / 8, (uv.getY(k) * dims[f][1]) / 16 / 8);
    }
  }
  return g;
}

function labelSprite(text: string, color: string): THREE.Sprite {
  const tex = canvasTexture(256, 64, (ctx) => {
    ctx.font = "bold 36px system-ui, sans-serif";
    const w = Math.min(248, ctx.measureText(text).width + 28);
    ctx.fillStyle = "rgba(2,6,23,0.75)";
    ctx.beginPath();
    ctx.roundRect(128 - w / 2, 6, w, 52, 14);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 128, 33, 230);
  });
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false }));
  sprite.scale.set(48, 12, 1);
  sprite.position.y = 32;
  return sprite;
}

// ---- Cars ------------------------------------------------------------------

const WHEEL_R = 4.2;
/** A drift's first sparks, before the first color. */
const DRIFT_WHITE = glowColor(0xf8fafc, 1.2);
/** The slipstream's streaks: a pale sky blue. */
const DRAFT_COLOR = glowColor(0xbae6fd, 1.15);
/** The mini-turbo's sparks: blue, orange, purple (over 1: they glow under bloom). */
const DRIFT_COLORS = [glowColor(0x60a5fa, 1.6), glowColor(0xfb923c, 1.6), glowColor(0xc084fc, 1.8)];
/** The race number's square on a modeled body's doors (meters; shared by every car). */
let numberPlane: THREE.PlaneGeometry | null = null;
const TAIL_OFF = new THREE.Color(0x7f1d1d);
// Over 1: under bloom (high quality) the brake lights glow; without it, they're just bright red.
const TAIL_ON = glowColor(0xff2d2d, 2.4);
/** Tire marks left on the asphalt (oldest reused). */
const SKID_MARKS = 700;

export interface CarLook {
  color: string;
  /** Stripes and wing (white or ink, whatever reads on the paint). */
  accent?: string;
  /** Race number on the doors. */
  number?: number;
  label?: string;
  /** The driver's cosmetics (lib/carrerasProgress.ts `carPaint`), all optional. */
  metal?: boolean;
  rims?: string;
  rimGlow?: boolean;
  /** A colored glow under the car. */
  neon?: string;
  /** The boost flames' two colors. */
  flames?: [string, string];
  /** The label's color (the seat's, when the paint is the driver's own). */
  tag?: string;
  /** The modeled body (lib/carreras3dModels.ts `CarBodyId`); drawn car until the models load. */
  body?: string;
}

interface CarParts {
  /** Placed at the car and turned to its heading. */
  group: THREE.Group;
  /** The car itself, pitched with the climb or the flight. */
  body: THREE.Group;
  /** On the road under the car (blob shadow, headlight beam), pitched with the road. */
  floor: THREE.Group;
  shadow: THREE.MeshBasicMaterial;
  wheels: THREE.Object3D[];
  steering: THREE.Object3D[];
  tail: THREE.MeshBasicMaterial;
  /** The wheels' radius (they roll by it). */
  wheelR: number;
  /** Drawn from the modeled body (false: the drawn car, until the models load). */
  modeled: boolean;
}

/** Geometry every car shares (only the materials change), built once per scene. */
interface CarGeometry {
  paint: THREE.BufferGeometry;
  stripes: THREE.BufferGeometry;
  dark: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  chrome: THREE.BufferGeometry;
  heads: THREE.BufferGeometry;
  tails: THREE.BufferGeometry;
  decals: THREE.BufferGeometry;
  tire: THREE.BufferGeometry;
  rim: THREE.BufferGeometry;
  shadow: THREE.BufferGeometry;
  beam: THREE.BufferGeometry;
}

/** Merges parts into one geometry (one draw call per material). */
function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    n.clearGroups();
    for (const key of Object.keys(n.attributes)) if (key !== "position" && key !== "normal" && key !== "uv") n.deleteAttribute(key);
    return n;
  });
  const out = mergeGeometries(flat, false)!;
  out.userData.shared = true;
  return out;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, rz = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
}

/**
 * A GT racer: a low body extruded from its side profile, bulging fenders over
 * the wheels, a glass cabin under a painted roof, splitter, side skirts,
 * diffuser, twin exhausts and a wing; stripes run over hood, roof and deck.
 * Nose at +x, y up, the car's middle at z 0.
 */
function carGeometry(): CarGeometry {
  const half = CAR_LENGTH / 2;
  const profile = new THREE.Shape();
  profile.moveTo(-half - 1, 3);
  profile.lineTo(half, 2.6);
  profile.quadraticCurveTo(half + 3.4, 2.8, half + 3, 5.2);
  profile.quadraticCurveTo(half + 1.5, 7.2, half - 3, 8);
  profile.lineTo(3, 9.4);
  profile.lineTo(-half + 3, 10.4);
  profile.quadraticCurveTo(-half - 0.6, 10.5, -half - 1, 8.8);
  profile.closePath();
  const extrude = (shape: THREE.Shape, depth: number, bevel: number) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 8 });
    g.translate(0, 0, -depth / 2);
    return g;
  };
  const body = extrude(profile, CAR_WIDTH - 4, 1.1);

  // Cabin: glass with a painted roof slab over it.
  const cabin = new THREE.Shape();
  cabin.moveTo(-11, 10);
  cabin.lineTo(4.2, 9.2);
  cabin.quadraticCurveTo(-0.5, 14.6, -3, 15);
  cabin.lineTo(-8.5, 15);
  cabin.quadraticCurveTo(-10.5, 14.4, -11, 10);
  const glass = extrude(cabin, CAR_WIDTH - 7, 0.7);
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-9.2, 14.6);
  roofShape.lineTo(-1.8, 14.6);
  roofShape.lineTo(-2.6, 15.8);
  roofShape.lineTo(-8.6, 15.8);
  roofShape.closePath();
  const roof = extrude(roofShape, CAR_WIDTH - 6.4, 0.5);

  // Fenders: half discs bulging out over each wheel.
  const fenders: THREE.BufferGeometry[] = [];
  for (const x of [11, -11]) {
    for (const side of [1, -1]) {
      const f = new THREE.CylinderGeometry(WHEEL_R + 1.7, WHEEL_R + 1.7, 3.6, 18, 1, false, -Math.PI / 2, Math.PI);
      f.rotateX(Math.PI / 2);
      f.translate(x, WHEEL_R + 0.4, side * (CAR_WIDTH / 2 - 0.4));
      fenders.push(f);
    }
  }
  const mirrors = [1, -1].map((side) => box(1.6, 1.3, 2, 3, 10.4, side * (CAR_WIDTH / 2 - 0.2)));
  const wingBlade = box(5.2, 0.8, CAR_WIDTH + 3, -half + 1, 15.6, 0, 0.08);

  // Stripes: thin slabs of the profile, a hair bigger, over hood, deck, roof and wing.
  const stripeSlab = (z: number, width: number) => {
    const g = extrude(profile, width, 0);
    g.scale(1.008, 1.018, 1);
    g.translate(0, -0.05, z);
    const r = extrude(roofShape, width, 0);
    r.scale(1, 1.012, 1);
    r.translate(0, 0.25, z);
    return [g, r];
  };
  const stripes = [...stripeSlab(2.3, 2.2), ...stripeSlab(-2.3, 2.2)];

  const dark = [
    box(4, 0.9, CAR_WIDTH - 1, half + 2, 2.1, 0), // splitter
    box(1.2, 1.8, CAR_WIDTH - 8, half + 3.1, 4.2, 0), // intake
    box(13, 1.6, CAR_WIDTH + 0.6, 0, 3.1, 0), // skirts
    box(2.2, 2.6, CAR_WIDTH - 5, -half - 1.6, 3.6, 0), // diffuser
    ...[1, -1].map((side) => box(6.2, 4.6, 0.6, -half + 1, 14.6, side * (CAR_WIDTH / 2 + 1.2))), // wing end plates
    ...[1, -1].map((side) => box(1.2, 4, 1, -half + 2, 12.4, side * 4)), // wing posts
  ];
  const chrome = [1, -1].map((side) => {
    const g = new THREE.CylinderGeometry(0.85, 0.85, 2.6, 10);
    g.rotateZ(Math.PI / 2);
    g.translate(-half - 2.2, 3.6, side * 3.4);
    return g;
  });
  const heads = [1, -1].map((side) => box(1.6, 1.5, 3.8, half + 1.3, 6.4, side * 5.3, -0.5));
  const tails = [1, -1].map((side) => box(0.8, 1.4, 4.6, -half - 1.05, 8.4, side * 4.8));
  // Number roundels on both doors.
  const decals = [1, -1].map((side) => {
    const g = new THREE.PlaneGeometry(6.4, 6.4);
    if (side < 0) g.rotateY(Math.PI);
    g.translate(-1.5, 6.2, side * (CAR_WIDTH / 2 - 0.85));
    return g;
  });

  // Wheels: tire, and a rim with five spokes (so it's seen turning).
  const tire = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 3.6, 20);
  tire.rotateX(Math.PI / 2);
  const rimParts: THREE.BufferGeometry[] = [];
  const disc = new THREE.CylinderGeometry(2.7, 2.7, 3.7, 14);
  disc.rotateX(Math.PI / 2);
  rimParts.push(disc);
  for (let k = 0; k < 5; k++) {
    const spoke = new THREE.BoxGeometry(0.9, 2.9, 3.9);
    spoke.translate(0, 1.4, 0);
    spoke.rotateZ((k / 5) * Math.PI * 2);
    rimParts.push(spoke);
  }

  const shadow = new THREE.PlaneGeometry(CAR_LENGTH + 18, CAR_WIDTH + 16);
  shadow.rotateX(-Math.PI / 2);
  const beam = new THREE.PlaneGeometry(120, 64);
  beam.rotateX(-Math.PI / 2);

  const shared = (g: THREE.BufferGeometry) => {
    g.userData.shared = true;
    return g;
  };
  return {
    paint: merged([body, roof, ...fenders, ...mirrors, wingBlade]),
    stripes: merged(stripes),
    dark: merged(dark),
    glass: merged([glass]),
    chrome: merged(chrome),
    heads: merged(heads),
    tails: merged(tails),
    decals: merged(decals),
    tire: shared(tire),
    rim: merged(rimParts),
    shadow: shared(shadow),
    beam: shared(beam),
  };
}

/** A white roundel with the race number, for the doors. */
function numberTexture(n: number): THREE.CanvasTexture {
  return canvasTexture(128, 128, (ctx) => {
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.arc(64, 64, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    ctx.fillStyle = "#111111";
    ctx.font = "900 76px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(n), 64, 70);
  });
}

function carMesh(geo: CarGeometry, look: CarLook, night: boolean, glow: THREE.Texture): CarParts {
  // root (position, heading) holds the body and the floor, each pitched about the lateral axis (z).
  const root = new THREE.Group();
  const group = new THREE.Group();
  const floor = new THREE.Group();
  root.add(group, floor);
  // A metal paint (gold, chrome) shines harder and mirrors more.
  const paint = look.metal
    ? new THREE.MeshPhongMaterial({ color: look.color, shininess: 200, specular: 0xffffff, reflectivity: 1 })
    : new THREE.MeshPhongMaterial({ color: look.color, shininess: 110, specular: 0x8a8a8a });
  const accent = new THREE.MeshPhongMaterial({ color: look.accent ?? "#f8fafc", shininess: 110, specular: 0x8a8a8a });
  const glass = new THREE.MeshPhongMaterial({ color: 0x0b1222, shininess: 140, specular: 0xbcd0ff });
  const dark = new THREE.MeshLambertMaterial({ color: 0x15171c });
  const chrome = new THREE.MeshPhongMaterial({ color: 0xd8dee8, shininess: 150, specular: 0xffffff });
  const tireMat = new THREE.MeshLambertMaterial({ color: 0x0b0b0f });
  // Rims in the driver's color (neon ones glow a little).
  const rimMat = look.rims
    ? new THREE.MeshPhongMaterial({ color: look.rims, shininess: 150, specular: 0xffffff, emissive: look.rimGlow ? new THREE.Color(look.rims).multiplyScalar(0.5) : 0x000000 })
    : chrome;
  const head = new THREE.MeshBasicMaterial({ color: night ? glowColor(0xfff7d6, 1.6) : new THREE.Color(0xfefce8) });
  const tail = new THREE.MeshBasicMaterial({ color: TAIL_OFF.clone() });
  const wheels: THREE.Object3D[] = [];
  const steering: THREE.Object3D[] = [];
  let wheelR = WHEEL_R;
  // The driver's body, modeled (lib/carreras3dModels.ts), once loaded; until then the drawn one.
  const model = look.body ? carBody(look.body) : null;
  if (model) {
    // Its parts take this car's materials, by name.
    const byName: Record<string, THREE.Material> = {
      Pintura: paint,
      Franjas: accent,
      Vidrio: glass,
      Negro: dark,
      Cromo: chrome,
      Faros: head,
      "Luces traseras": tail,
      Neumático: tireMat,
      Llanta: rimMat,
    };
    const dress = (root: THREE.Object3D) =>
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.material = byName[(m.material as THREE.Material).name] ?? dark;
      });
    dress(model.scene);
    // Meters, nose +z → race units, nose +x.
    const holder = new THREE.Group();
    holder.rotation.y = Math.PI / 2;
    holder.scale.setScalar(MODEL_SCALE);
    holder.add(model.scene);
    group.add(holder);
    if (look.number) {
      // On both doors, facing out (readable from either side).
      numberPlane ??= new THREE.PlaneGeometry(0.5, 0.5);
      numberPlane.userData.shared = true;
      const decal = new THREE.MeshLambertMaterial({ map: numberTexture(look.number), transparent: true, alphaTest: 0.5 });
      for (const side of [1, -1]) {
        const d = new THREE.Mesh(numberPlane, decal);
        d.position.set(model.number.x * side, model.number.y, model.number.z);
        d.rotation.y = (side * Math.PI) / 2;
        holder.add(d);
      }
    }
    const { spec } = model;
    wheelR = spec.r * MODEL_SCALE;
    for (const [zm, front] of [
      [spec.front, true],
      [spec.back, false],
    ] as [number, boolean][]) {
      for (const xm of [spec.x, -spec.x]) {
        // Model (x, y, z) → race (z, y, −x), scaled.
        const x = zm * MODEL_SCALE;
        const z = -xm * MODEL_SCALE;
        const w = new THREE.Group();
        const tire = carWheel(look.body!);
        if (tire) {
          dress(tire);
          tire.scale.setScalar(MODEL_SCALE);
          // Its axle (x) along the race's z, the outer face out.
          tire.rotation.y = z > 0 ? -Math.PI / 2 : Math.PI / 2;
          w.add(tire);
        }
        wheels.push(w);
        if (front) {
          const pivot = new THREE.Group();
          pivot.position.set(x, wheelR, z);
          pivot.add(w);
          steering.push(pivot);
          group.add(pivot);
        } else {
          w.position.set(x, wheelR, z);
          group.add(w);
        }
      }
    }
  } else {
    group.add(
      new THREE.Mesh(geo.paint, paint),
      new THREE.Mesh(geo.stripes, accent),
      new THREE.Mesh(geo.dark, dark),
      new THREE.Mesh(geo.glass, glass),
      new THREE.Mesh(geo.chrome, chrome),
      new THREE.Mesh(geo.heads, head),
      new THREE.Mesh(geo.tails, tail)
    );
    if (look.number) {
      const decal = new THREE.MeshLambertMaterial({ map: numberTexture(look.number), transparent: true, alphaTest: 0.5 });
      group.add(new THREE.Mesh(geo.decals, decal));
    }
    for (const [x, z, front] of [
      [11, CAR_WIDTH / 2 + 0.6, true],
      [11, -CAR_WIDTH / 2 - 0.6, true],
      [-11, CAR_WIDTH / 2 + 0.6, false],
      [-11, -CAR_WIDTH / 2 - 0.6, false],
    ] as [number, number, boolean][]) {
      const w = new THREE.Group();
      w.add(new THREE.Mesh(geo.tire, tireMat), new THREE.Mesh(geo.rim, rimMat));
      wheels.push(w);
      if (front) {
        const pivot = new THREE.Group();
        pivot.position.set(x, WHEEL_R, z);
        pivot.add(w);
        steering.push(pivot);
        group.add(pivot);
      } else {
        w.position.set(x, WHEEL_R, z);
        group.add(w);
      }
    }
  }

  // Blob shadow: cheaper than real shadows and reads well from the chase camera.
  const shadowMat = new THREE.MeshBasicMaterial({ map: glow, color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false });
  const shadow = new THREE.Mesh(geo.shadow, shadowMat);
  shadow.position.y = ROAD_Y + 0.4;
  shadow.renderOrder = 1;
  floor.add(shadow);
  if (look.neon) {
    // The underglow: a colored halo on the road under the car (brighter at night).
    const neon = new THREE.Mesh(
      geo.shadow,
      new THREE.MeshBasicMaterial({
        map: glow,
        color: new THREE.Color(look.neon).multiplyScalar(night ? 1.7 : 1.15),
        transparent: true,
        opacity: night ? 0.95 : 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    neon.position.y = ROAD_Y + 0.6;
    neon.scale.setScalar(1.4);
    neon.renderOrder = 2;
    floor.add(neon);
  }

  if (night) {
    // Headlight beam on the road.
    const beam = new THREE.Mesh(
      geo.beam,
      new THREE.MeshBasicMaterial({
        map: glow,
        color: 0xfff1c1,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    beam.position.set(CAR_LENGTH / 2 + 55, ROAD_Y + 0.5, 0);
    beam.renderOrder = 2;
    floor.add(beam);
  }
  return { group: root, body: group, floor, shadow: shadowMat, wheels, steering, tail, wheelR, modeled: !!model };
}

// ---- Particles ---------------------------------------------------------------

const PARTICLE_VERT = `
attribute float alpha;
attribute float size;
attribute vec3 pcolor;
uniform float scale;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vAlpha = alpha;
  vColor = pcolor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * scale / max(1.0, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const PARTICLE_FRAG = `
varying float vAlpha;
varying vec3 vColor;
void main() {
  float r = length(gl_PointCoord - 0.5);
  if (r > 0.5) discard;
  gl_FragColor = vec4(vColor, vAlpha * smoothstep(0.5, 0.0, r));
}`;

/** A pool of round particles (smoke, sparks) with per-particle color, size and fade. */
class Particles {
  readonly points: THREE.Points;
  private material: THREE.ShaderMaterial;
  private pos: Float32Array;
  private col: Float32Array;
  private alpha: Float32Array;
  private size: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private startAlpha: Float32Array;
  private grow: Float32Array;
  /** Height each particle can't sink below (the road it came from). */
  private floor: Float32Array;
  private next = 0;

  constructor(
    private max: number,
    additive: boolean,
    private gravity: number
  ) {
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.alpha = new Float32Array(max);
    this.size = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.startAlpha = new Float32Array(max);
    this.grow = new Float32Array(max);
    this.floor = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute("pcolor", new THREE.BufferAttribute(this.col, 3));
    g.setAttribute("alpha", new THREE.BufferAttribute(this.alpha, 1));
    g.setAttribute("size", new THREE.BufferAttribute(this.size, 1));
    this.material = new THREE.ShaderMaterial({
      uniforms: { scale: { value: 300 } },
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
  }

  spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: THREE.Color,
    size: number,
    life: number,
    alpha: number,
    grow: number,
    floor = 0
  ) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.col.set([color.r, color.g, color.b], i * 3);
    this.size[i] = size;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.startAlpha[i] = alpha;
    this.alpha[i] = alpha;
    this.grow[i] = grow;
    this.floor[i] = floor + 0.5;
  }

  update(dt: number) {
    const drag = Math.exp(-dt * 2.5);
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      const k = i * 3;
      this.vel[k] *= drag;
      this.vel[k + 2] *= drag;
      this.vel[k + 1] -= this.gravity * dt;
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] = Math.max(this.floor[i], this.pos[k + 1] + this.vel[k + 1] * dt);
      this.pos[k + 2] += this.vel[k + 2] * dt;
      this.size[i] += this.grow[i] * dt;
      this.alpha[i] = this.startAlpha[i] * (this.life[i] / this.maxLife[i]);
    }
    const attrs = this.points.geometry.attributes;
    attrs.position.needsUpdate = true;
    attrs.alpha.needsUpdate = true;
    attrs.size.needsUpdate = true;
    attrs.pcolor.needsUpdate = true;
  }

  setScale(scale: number) {
    this.material.uniforms.scale.value = scale;
  }
}

// ---- Scene -------------------------------------------------------------------

interface Rig {
  camera: THREE.PerspectiveCamera;
  pos: THREE.Vector3;
  look: THREE.Vector3;
  ready: boolean;
}

interface CarObj extends CarParts {
  /** The look it was built from (rebuilt when it changes). */
  lookKey: string;
  label: THREE.Sprite | null;
  /** Speed along the heading (negative backing up). */
  forward: number;
  lateral: number;
  heading: number;
  /** Height of the car and of the road under it. */
  z: number;
  ground: number;
  bump: number;
  steer: number;
  brake: number;
  lastForward: number;
  lastHeading: number;
  lastZ: number;
  lastGround: number;
  /** Nose up (+) or down, of the car and of the road under it. */
  pitch: number;
  groundPitch: number;
  /** Camera shake left after a hit. */
  shake: number;
  smokeAcc: number;
  flameAcc: number;
  /** Its boost flames: the look's two colors and a white-hot core now and then. */
  flameColors: THREE.Color[];
  /** As its pose says: drifting (signed, 1 + mini-turbo) and a trick spin (0…1). */
  drift: number;
  spin: number;
  driftAcc: number;
  draft: number;
  draftAcc: number;
  /** The drift's look: the nose turned into the bend (eased), the drift last frame, and the hop when one starts. */
  driftYaw: number;
  driftWas: number;
  hop: number;
  /** The shield's bubble (shown while it lasts) and the spin-out's progress. */
  bubble: THREE.Mesh;
  out: number;
}

export interface CarPoseInput {
  x: number;
  y: number;
  /** Height of the car (0 if unknown). */
  z?: number;
  /** Height of the road under it (the car's own height if unknown). */
  ground?: number;
  heading: number;
  vx: number;
  vy: number;
  /** Seconds of wall scrape left (sparks), if known. */
  bump?: number;
  /** Drifting: its side (−/+) times 1 + the mini-turbo charged (1 just drifting … 4 purple); 0 or absent not. */
  drift?: number;
  /** A trick spin's progress, 0…1 (0 or absent: none). */
  spin?: number;
  /** Slipstream charged, 0…1 (wind streaks past the car while it fills). */
  draft?: number;
  /** A shield on (a bubble around it), and a spin-out's progress 0…1 (it turns round twice). */
  shield?: boolean;
  out?: number;
}

/** What's on the road besides the cars (lib/carrerasItems.ts): power-up boxes, oil, rockets. */
export interface ItemWorld {
  boxes: { x: number; y: number; z: number; on: boolean }[];
  slicks: { x: number; y: number; z: number }[];
  rockets: { x: number; y: number; z: number; heading: number }[];
}

export interface ViewRequest {
  /** Car to follow. */
  key: string;
}

/** The race in 3D on one canvas: any number of cars, one camera per view. */
export class RaceScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private look: Look;
  private cars = new Map<string, CarObj>();
  private rigs = new Map<string, Rig>();
  private maxDpr: number;
  private glow: THREE.Texture;
  private smoke = new Particles(500, false, -6);
  private sparks = new Particles(300, true, 160);
  private flames = new Particles(260, true, -20);
  /** Power-ups on the road (`setItemWorld`) and the shared shapes they're made of. */
  private boxes: THREE.Group[] = [];
  private slicks: THREE.Mesh[] = [];
  private rockets: THREE.Group[] = [];
  private boxGeo: THREE.BoxGeometry | null = null;
  private slickGeo: THREE.BufferGeometry | null = null;
  private bubbleGeo: THREE.SphereGeometry | null = null;
  private qTexture: THREE.CanvasTexture | null = null;
  private boxTime = 0;
  /**
   * What the dressing models replace, recorded while building: the drawn pieces
   * (hidden once the models are in) and where they stand.
   */
  private deco: {
    track: Track | null;
    ramps: THREE.Object3D[];
    pads: THREE.Object3D[];
    trees: { meshes: THREE.Object3D[]; spots: [number, number, number][]; kind: DecoId } | null;
    city: { meshes: THREE.Object3D[]; spots: [number, number, number][] } | null;
    tires: { mesh: THREE.Object3D | null; spots: [number, number, number][] };
    mouths: { i: number; enter: boolean; w: number }[];
    /** Street lamps: the drawn poles and bulbs, where each stands and which way it leans (to the road). */
    lamps: { meshes: THREE.Object3D[]; spots: { x: number; y: number; z: number; rot: number }[] } | null;
    /** Grandstands: the group, its drawn parts (steps, roof, posts, people), and its size. */
    stands: { stand: THREE.Group; parts: THREE.Object3D[]; gap: number; depth: number }[];
    /** Billboards: the drawn backs and legs, the faces (kept, moved onto the model's panel), where each stands. */
    boards: { frames: THREE.Object3D[]; faces: THREE.InstancedMesh[]; spots: { x: number; z: number; rot: number }[] } | null;
    /** The start gantry: its group, drawn posts and banner, the light housing and bulbs, and the road's width. */
    start: { gantry: THREE.Group; hide: THREE.Object3D[]; lights: THREE.Object3D[]; w: number } | null;
    /** Where no fence goes (stands, billboards): [x, z, radius]. */
    keepOut: [number, number, number][];
  } = { track: null, ramps: [], pads: [], trees: null, city: null, tires: { mesh: null, spots: [] }, mouths: [], lamps: null, stands: [], boards: null, start: null, keepOut: [] };
  /** Life: the wind's clock for the swaying leaves, the boost pads' arrows (pulsing) and the people in the stands (cheering). */
  private breeze = { value: 0 };
  private padGlow: { mat: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial; base: THREE.Color }[] = [];
  private crowds: { mesh: THREE.InstancedMesh; base: THREE.Vector3[]; phase: number[] }[] = [];
  private disposed = false;
  /** The shadow map was drawn at least once. */
  private shadowReady = false;
  /** Specks rushing past at high speed. */
  private wind = new Particles(260, false, 0);
  private confettiP = new Particles(500, false, 70);
  private skids: THREE.InstancedMesh;
  private skidNext = 0;
  private skidMatrix = new THREE.Matrix4();
  private sun: THREE.DirectionalLight;
  private sunDir: THREE.Vector3;
  private bloom: Bloom | null = null;
  private shadows: boolean;
  private smokeColor: THREE.Color;
  private windColor = new THREE.Color(0xf1f5f9);
  private confettiColors = [0xef4444, 0xfacc15, 0x22c55e, 0x3b82f6, 0xa855f7, 0xf97316].map((c) => new THREE.Color(c));
  private sparkColors = [new THREE.Color(0xfde047), new THREE.Color(0xfb923c), new THREE.Color(0xfffbeb)];
  private flameColors = [new THREE.Color(0xfb923c), new THREE.Color(0xfde047), new THREE.Color(0x60a5fa)];
  private lights: THREE.MeshBasicMaterial[] = [];
  private clouds: THREE.Object3D | null = null;
  private snow: THREE.Points | null = null;
  private snowVel: Float32Array | null = null;
  private arrows: THREE.Texture | null = null;
  private rand = mulberry32(99);
  private carGeo: CarGeometry | null = null;
  private size2 = new THREE.Vector2();
  /** Fraction of the device pixel ratio drawn (adaptive resolution), the average frame time and when it was last checked. */
  private dprScale = 1;
  /** Modo TV (lib/tvMode.ts): fewer pixels, no antialiasing, drawn trees and no fences. */
  private tv = false;
  /** The dressing split by zone of the map (`userData.zone`: its bounds). */
  private zones: THREE.Object3D[] = [];
  private frameAvg = 1 / 60;
  private adaptClock = 0;
  /** Middle of the track's world. */
  private cx: number;
  private cz: number;
  private worldW: number;
  private worldH: number;

  constructor(
    private canvas: HTMLCanvasElement,
    track: Track,
    opts: { maxDpr?: number; quality?: Quality; tv?: boolean } = {}
  ) {
    const high = (opts.quality ?? "alta") === "alta";
    this.tv = !!opts.tv;
    this.shadows = high;
    this.maxDpr = opts.maxDpr ?? (high ? 1.75 : 1.25);
    // The modeled cars: drawn ones until they load, then `setCars` swaps them.
    void loadCarModels();
    // The track's dressing: drawn pieces until the models load, then swapped (`decorate`).
    void loadDecoModels().then((ok) => {
      if (ok && !this.disposed) this.decorate();
    });
    this.look = LOOKS[track.def.theme] ?? LOOKS.campo;
    this.worldW = track.worldW;
    this.worldH = track.worldH;
    this.cx = track.worldW / 2;
    this.cz = track.worldH / 2;
    const L = this.look;
    // Bigger worlds see a bit farther before the haze.
    const far = Math.max(1, Math.min(1.4, track.worldW / 1800));
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.tv, powerPreference: "high-performance" });
    this.renderer.setClearColor(L.horizon);
    if (high) {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      // Updated once per frame by `render`, around all the cars on screen.
      this.renderer.shadowMap.autoUpdate = false;
    }
    this.scene.fog = new THREE.Fog(L.horizon, L.fogNear * far, L.fogFar * far);
    this.scene.add(new THREE.HemisphereLight(L.hemi[0], L.hemi[1], L.hemi[2]));
    const sun = new THREE.DirectionalLight(L.sun[0], L.sun[1]);
    sun.position.set(L.sunDir[0] * 1000, L.sunDir[1] * 1000, L.sunDir[2] * 1000);
    this.scene.add(sun, sun.target);
    sun.userData.moving = true;
    sun.target.userData.moving = true;
    this.sun = sun;
    this.sunDir = new THREE.Vector3(...L.sunDir).normalize();
    if (high) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.bias = -0.0008;
      sun.shadow.normalBias = 1.5;
    }
    this.glow = glowTexture();
    this.smokeColor = new THREE.Color(L.smoke);
    this.scene.add(this.smoke.points, this.sparks.points, this.flames.points, this.wind.points, this.confettiP.points);
    const skidGeo = new THREE.PlaneGeometry(2.6, 5.5);
    skidGeo.rotateX(-Math.PI / 2);
    this.skids = new THREE.InstancedMesh(
      skidGeo,
      new THREE.MeshBasicMaterial({ color: 0x0a0a0a, transparent: true, opacity: 0.32, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
      SKID_MARKS
    );
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < SKID_MARKS; i++) this.skids.setMatrixAt(i, hidden);
    this.skids.frustumCulled = false;
    this.skids.renderOrder = 1;
    this.scene.add(this.skids);
    this.build(track);
    if (high) {
      // Lit things cast and take shadows (the road is unlit: cars keep their soft blob on it).
      this.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || !m.material || Array.isArray(m.material)) return;
        if ((m.material as THREE.Material).type === "MeshBasicMaterial") return;
        m.castShadow = true;
        m.receiveShadow = true;
      });
      this.bloom = new Bloom(this.renderer, this.scene, new THREE.PerspectiveCamera(), { strength: 0.6, radius: 0.5, threshold: 1.05 });
    }
  }

  private build(track: Track) {
    const L = this.look;
    const nm = trackNormals(track);
    const w = track.def.width;
    const rand = mulberry32(Math.round(track.length) * 7919 + track.xs.length);

    this.buildSky(rand);

    // Ground.
    const ground = groundTexture(L.ground);
    const groundSize = Math.max(9000, Math.max(this.worldW, this.worldH) * 2 + 3000);
    ground.repeat.set(groundSize / 100, groundSize / 100);
    const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(groundSize, groundSize), new THREE.MeshLambertMaterial({ map: ground }));
    groundMesh.rotation.x = -Math.PI / 2;
    groundMesh.position.set(this.cx, 0, this.cz);
    this.scene.add(groundMesh);

    // Runoff, asphalt, curbs inside the edge, center dashes, walls.
    const unlit = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const asphaltMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, map: grainTexture() });
    const runoff = new THREE.Color(L.runoff);
    const asphalt = new THREE.Color(L.asphalt[0]);
    const asphaltDark = new THREE.Color(L.asphalt[1]);
    const curbA = new THREE.Color(L.curb[0]);
    const curbB = new THREE.Color(L.curb[1]);
    const white = new THREE.Color(L.night ? 0xcbd5e1 : 0xf8fafc);
    const block = (i: number, size: number) => Math.floor(track.cum[i] / size) % 2 === 0;
    this.scene.add(new THREE.Mesh(band(track, nm, 0, w / 2, ROAD_Y, (i) => (block(i, 40) ? asphalt : asphaltDark)), asphaltMat));
    // Runoff, curbs, the thin white edge line just inside them, center dashes and walls: one mesh, one draw call.
    const wallGeo = walls(track, nm, w / 2 + 3, 9, L.wall);
    wallGeo.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(wallGeo.attributes.position.count * 2), 2));
    this.scene.add(
      new THREE.Mesh(
        mergeGeometries([
          band(track, nm, w / 2, w / 2 + 26, 0.3, () => runoff),
          band(track, nm, w / 2 - 9, w / 2, ROAD_Y + 0.15, (i) => (block(i, 18) ? curbA : curbB)),
          band(track, nm, w / 2 - 12, w / 2 - 10, ROAD_Y + 0.12, () => white),
          band(track, nm, -1.5, 1.5, ROAD_Y + 0.15, (i) => (block(i, 26) ? white : null), false),
          wallGeo,
        ])!,
        unlit
      )
    );

    // What holds the raised road up: banks, bridge decks and pillars.
    const over = bridgeSamples(track);
    const lit = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, flatShading: true });
    const concrete = new THREE.Color(L.night ? 0x64748b : 0xa8b3c2);
    this.scene.add(new THREE.Mesh(embankments(track, nm, over, new THREE.Color(L.ground[0]), concrete), lit));
    const pillars = pillarSpots(track, over);
    if (pillars.length) {
      const geo = new THREE.CylinderGeometry(7, 9, 1, 10);
      geo.translate(0, 0.5, 0);
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: concrete }), pillars.length);
      const m = new THREE.Matrix4();
      pillars.forEach(([x, z, h], i) => mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion(), new THREE.Vector3(1, h, 1))));
      this.scene.add(mesh);
    }

    // Ramps and boost pads.
    const rampMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, flatShading: true });
    this.deco.track = track;
    for (const r of track.ramps) {
      const mesh = new THREE.Mesh(rampGeometry(track, r), rampMat);
      this.deco.ramps.push(mesh);
      this.scene.add(mesh);
    }
    if (track.boosts.length) {
      this.arrows = arrowTexture();
      const mat = new THREE.MeshBasicMaterial({ map: this.arrows, transparent: true, depthWrite: false, side: THREE.DoubleSide });
      for (const b of track.boosts) {
        const pad = new THREE.Mesh(boostGeometry(track, b), mat);
        this.deco.pads.push(pad);
        pad.renderOrder = 1;
        this.scene.add(pad);
      }
    }

    if (track.tunnels.length) this.buildTunnels(track, nm, w);

    this.buildStart(track, w);
    // Places where no tree or building may stand: [x, z, radius].
    const keepOut: [number, number, number][] = [];
    const stand = this.buildGrandstand(track, nm, w, rand, 6);
    if (stand) keepOut.push([...stand, 150]);
    // Long tracks get a second grandstand, on whichever of a few spots has room.
    if (track.def.long) {
      for (const f of [0.5, 0.35, 0.68, 0.8]) {
        const other = this.buildGrandstand(track, nm, w, rand, Math.floor(track.xs.length * f));
        if (other) {
          keepOut.push([...other, 150]);
          break;
        }
      }
    }
    const curv = curvatures(track);
    this.buildCorners(track, nm, w, curv);
    keepOut.push(...this.buildBillboards(track, nm, w, curv));
    this.deco.keepOut = keepOut;
    if (L.night || track.def.city) this.buildLamps(track, nm, w);
    this.buildScenery(track, w, rand, keepOut);
    // Nothing built so far moves: skip recomputing their matrices every frame.
    this.scene.traverse((o) => {
      if (o === this.scene || o.userData.moving) return;
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    });
  }

  private buildSky(rand: () => number) {
    const L = this.look;
    const { cx, cz } = this;
    const geo = new THREE.SphereGeometry(SKY_RADIUS, 32, 16);
    const top = new THREE.Color(L.skyTop);
    const hor = new THREE.Color(L.horizon);
    const pos = geo.attributes.position;
    const colors: number[] = [];
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = Math.max(0, pos.getY(i) / SKY_RADIUS);
      c.copy(hor).lerp(top, Math.pow(t, 0.55));
      colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    const sky = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    sky.position.set(cx, 0, cz);
    sky.renderOrder = -1;
    this.scene.add(sky);

    // Sun or moon, with a halo.
    const dir = new THREE.Vector3(...L.sunDir).normalize();
    const disc = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glow,
        color: L.night ? 0xe0e7ff : L.sun[0],
        fog: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    disc.position.set(cx + dir.x * 4600, dir.y * 4600, cz + dir.z * 4600);
    disc.scale.setScalar(L.night ? 380 : 900);
    this.scene.add(disc);

    if (L.night) {
      const stars: number[] = [];
      for (let i = 0; i < 700; i++) {
        const a = rand() * Math.PI * 2;
        const y = 0.12 + rand() * 0.88;
        const r = Math.sqrt(1 - y * y);
        stars.push(cx + Math.cos(a) * r * 4800, y * 4800, cz + Math.sin(a) * r * 4800);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(stars, 3));
      this.scene.add(
        new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 2, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85 }))
      );
    }

    if (L.clouds > 0) {
      const puffs = new THREE.InstancedMesh(
        new THREE.IcosahedronGeometry(1, 1),
        new THREE.MeshLambertMaterial({ color: L.cloud, flatShading: true, fog: false, emissive: L.cloud, emissiveIntensity: 0.35 }),
        L.clouds * 4
      );
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      let k = 0;
      for (let i = 0; i < L.clouds; i++) {
        const a = rand() * Math.PI * 2;
        const r = 1200 + rand() * 2600;
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        const y = 650 + rand() * 500;
        for (let p = 0; p < 4; p++) {
          const s = 70 + rand() * 90;
          m.compose(new THREE.Vector3(x + (p - 1.5) * 85 + rand() * 30, y + rand() * 25, z + rand() * 60), q, new THREE.Vector3(s * 1.4, s * 0.55, s));
          puffs.setMatrixAt(k++, m);
        }
      }
      const holder = new THREE.Group();
      holder.position.set(cx, 0, cz);
      holder.userData.moving = true;
      holder.add(puffs);
      this.clouds = holder;
      this.scene.add(holder);
    }

    if (L.scenery === "nieve") {
      const n = 2200;
      const p = new Float32Array(n * 3);
      this.snowVel = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        p[i * 3] = -400 + rand() * (this.worldW + 800);
        p[i * 3 + 1] = rand() * 520;
        p[i * 3 + 2] = -300 + rand() * (this.worldH + 600);
        this.snowVel[i] = 25 + rand() * 30;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(p, 3));
      this.snow = new THREE.Points(
        g,
        new THREE.PointsMaterial({ color: 0xffffff, size: 3.2, map: this.glow, transparent: true, depthWrite: false, opacity: 0.95 })
      );
      this.snow.frustumCulled = false;
      this.scene.add(this.snow);
    }
  }

  /** Checkered line, the gantry with the banner and the start lights. */
  /**
   * Tunnels: concrete walls just outside the road's walls, an arched roof at
   * `TUNNEL_HEIGHT`, a portal with warning stripes at each mouth and lights
   * along the roof (they glow under bloom).
   */
  private buildTunnels(track: Track, nm: Normals, w: number) {
    const n = track.xs.length;
    const e = w / 2 + 6;
    const H = TUNNEL_HEIGHT;
    // The cross-section, from the left foot over the roof to the right foot: [offset, height].
    const profile: [number, number][] = [
      [-e, 0],
      [-e, H * 0.78],
      [-e * 0.7, H * 0.95],
      [-e * 0.3, H],
      [e * 0.3, H],
      [e * 0.7, H * 0.95],
      [e, H * 0.78],
      [e, 0],
    ];
    const inner = new THREE.Color(this.look.night ? 0x3f4654 : 0x6b7280);
    const roof = new THREE.Color(this.look.night ? 0x2b303a : 0x4b5260);
    const stripeA = new THREE.Color(0xfacc15);
    const stripeB = new THREE.Color(0x111111);
    const pos: number[] = [];
    const col: number[] = [];
    const lights: THREE.Vector3[] = [];
    const ring = (i: number, k: number, grow = 0) => {
      const [off, h] = profile[k];
      const o = off * (1 + grow);
      return [track.xs[i] + nm.nx[i] * o, track.hs[i] + ROAD_Y + h * (1 + grow), track.ys[i] + nm.ny[i] * o];
    };
    for (const t of track.tunnels) {
      const inside = (i: number) => intoZone(track, t, track.cum[i]) < t.len;
      let first = -1;
      let last = -1;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        if (!inside(i) || !inside(j)) continue;
        if (first < 0 || intoZone(track, t, track.cum[i]) < intoZone(track, t, track.cum[first])) first = i;
        if (last < 0 || intoZone(track, t, track.cum[j]) > intoZone(track, t, track.cum[last])) last = j;
        for (let k = 0; k < profile.length - 1; k++) {
          const c = k === 0 || k === profile.length - 2 ? inner : roof;
          const a = ring(i, k);
          const b = ring(i, k + 1);
          const cj = ring(j, k + 1);
          const d = ring(j, k);
          pos.push(...a, ...b, ...cj, ...a, ...cj, ...d);
          for (let v = 0; v < 6; v++) col.push(c.r, c.g, c.b);
        }
        // A pair of lights on the roof every 45 units.
        if (Math.floor(track.cum[j] / 45) !== Math.floor(track.cum[i] / 45)) {
          for (const side of [-1, 1]) {
            const o = side * e * 0.45;
            lights.push(new THREE.Vector3(track.xs[i] + nm.nx[i] * o, track.hs[i] + ROAD_Y + H * 0.97, track.ys[i] + nm.ny[i] * o));
          }
        }
      }
      // Portals: a thicker frame at each mouth, striped yellow and black.
      for (const end of [first, last]) {
        if (end < 0) continue;
        this.deco.mouths.push({ i: end, enter: end === first, w: e * 2 });
        for (let k = 0; k < profile.length - 1; k++) {
          const a = ring(end, k);
          const b = ring(end, k + 1);
          const a2 = ring(end, k, 0.22);
          const b2 = ring(end, k + 1, 0.22);
          const c = k % 2 ? stripeA : stripeB;
          pos.push(...a, ...b, ...b2, ...a, ...b2, ...a2);
          for (let v = 0; v < 6; v++) col.push(c.r, c.g, c.b);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    this.scene.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, flatShading: true })));
    if (lights.length) {
      const lamp = new THREE.InstancedMesh(new THREE.BoxGeometry(10, 1.5, 4), new THREE.MeshBasicMaterial({ color: glowColor(0xfff1c1, 1.8) }), lights.length);
      const m = new THREE.Matrix4();
      lights.forEach((p, i) => lamp.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z)));
      this.scene.add(lamp);
    }
  }

  private buildStart(track: Track, w: number) {
    const sx = track.xs[0];
    const sz = track.ys[0];
    const angle = -Math.atan2(track.ys[1] - track.ys[0], track.xs[1] - track.xs[0]);
    const line = new THREE.Mesh(new THREE.PlaneGeometry(14, w), new THREE.MeshBasicMaterial({ map: checkerTexture(2, Math.round(w / 9)) }));
    line.rotation.x = -Math.PI / 2;
    line.position.y = ROAD_Y + 0.25;
    const lineHolder = new THREE.Group();
    lineHolder.add(line);
    lineHolder.position.set(sx, 0, sz);
    lineHolder.rotation.y = angle;
    this.scene.add(lineHolder);

    const gantry = new THREE.Group();
    const postMat = new THREE.MeshLambertMaterial({ color: 0x475569 });
    for (const side of [1, -1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(5, 64, 5), postMat);
      post.position.set(0, 32, side * (w / 2 + 8));
      gantry.add(post);
    }
    // Talo's yellow, with checkered ends.
    const bannerTex = canvasTexture(512, 64, (ctx) => {
      ctx.fillStyle = "#FFD400";
      ctx.fillRect(0, 0, 512, 64);
      for (const x0 of [0, 448]) {
        for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
          ctx.fillStyle = (r + c) % 2 ? "#111111" : "#f8fafc";
          ctx.fillRect(x0 + c * 16, r * 16, 16, 16);
        }
      }
      ctx.fillStyle = "#111111";
      ctx.font = "900 46px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("TALO · LARGADA", 256, 35, 360);
    });
    // Local x runs along the track, so the ±x faces are the ones drivers see.
    const bannerMat = new THREE.MeshBasicMaterial({ map: bannerTex });
    const banner = new THREE.Mesh(new THREE.BoxGeometry(4, 14, w + 20), [bannerMat, bannerMat, postMat, postMat, postMat, postMat]);
    banner.position.set(0, 58, 0);
    gantry.add(banner);

    // Start lights, facing the grid (which is behind the line, at -x).
    const housing = new THREE.Mesh(new THREE.BoxGeometry(3, 9, 52), new THREE.MeshLambertMaterial({ color: 0x0f172a }));
    housing.position.set(-1, 70, 0);
    gantry.add(housing);
    const startLights: THREE.Object3D[] = [housing];
    const bulb = new THREE.CircleGeometry(3, 16);
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x1e1b1b });
      const b = new THREE.Mesh(bulb, mat);
      b.position.set(-2.6, 70, -18 + i * 12);
      b.rotation.y = -Math.PI / 2;
      gantry.add(b);
      startLights.push(b);
      this.lights.push(mat);
    }
    gantry.position.set(sx, 0, sz);
    gantry.rotation.y = angle;
    this.scene.add(gantry);
    this.deco.start = { gantry, hide: gantry.children.filter((c) => c !== housing && !startLights.includes(c)), lights: startLights, w };
  }

  /**
   * Stands full of people next to the start, on whichever side has room
   * (another part of the track may run close by). Returns where it went, so
   * no tree grows inside it.
   */
  private buildGrandstand(track: Track, nm: Normals, w: number, rand: () => number, at: number): [number, number] | null {
    const n = track.xs.length;
    const i0 = at % n;
    const tx = track.xs[(i0 + 1) % n] - track.xs[i0];
    const ty = track.ys[(i0 + 1) % n] - track.ys[i0];
    const tl = Math.hypot(tx, ty) || 1;
    const depth = 64;
    const gap = w / 2 + 34;
    const free = (x: number, z: number, r: number) => {
      for (let i = 0; i < n; i++) if (Math.hypot(track.xs[i] - x, track.ys[i] - z) < r) return false;
      return true;
    };
    for (const side of [1, -1]) {
      const ox = track.xs[i0] + nm.nx[i0] * side * (gap + depth / 2);
      const oz = track.ys[i0] + nm.ny[i0] * side * (gap + depth / 2);
      const ends = [-1, 0, 1].every((k) => free(ox + (tx / tl) * k * 100, oz + (ty / tl) * k * 100, gap + depth / 2 - 4));
      if (!ends) continue;

      const stand = new THREE.Group();
      const concrete = new THREE.MeshLambertMaterial({ color: 0x94a3b8 });
      const steps = 4;
      const crowdPos: THREE.Vector3[] = [];
      for (let k = 0; k < steps; k++) {
        const h = 6 + k * 7;
        const step = new THREE.Mesh(new THREE.BoxGeometry(190, h, depth / steps), concrete);
        const z = gap + (k + 0.5) * (depth / steps);
        step.position.set(0, h / 2, z);
        stand.add(step);
        for (let x = -90; x <= 90; x += 4.6) {
          if (rand() < 0.2) continue;
          crowdPos.push(new THREE.Vector3(x + (rand() - 0.5) * 1.5, h, z + (rand() - 0.5) * 5));
        }
      }
      const roof = new THREE.Mesh(new THREE.BoxGeometry(200, 2.5, depth + 10), new THREE.MeshLambertMaterial({ color: 0x7c3aed }));
      roof.position.set(0, 50, gap + depth / 2);
      stand.add(roof);
      for (const x of [-95, 0, 95]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(3, 50, 3), concrete);
        post.position.set(x, 25, gap + depth - 2);
        stand.add(post);
      }
      // People: a shirt and a head each.
      const bodyGeo = new THREE.BoxGeometry(2.8, 4.2, 2.4);
      bodyGeo.translate(0, 2.1, 0);
      const headGeo = new THREE.BoxGeometry(2, 2, 2);
      headGeo.translate(0, 5.3, 0);
      const bodies = new THREE.InstancedMesh(bodyGeo, new THREE.MeshLambertMaterial(), crowdPos.length);
      const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshLambertMaterial(), crowdPos.length);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const one = new THREE.Vector3(1, 1, 1);
      const c = new THREE.Color();
      crowdPos.forEach((p, i) => {
        m.compose(p, q, one);
        bodies.setMatrixAt(i, m);
        heads.setMatrixAt(i, m);
        bodies.setColorAt(i, c.setHSL(rand(), 0.7, 0.55));
        heads.setColorAt(i, c.setHSL(0.07, 0.45, 0.35 + rand() * 0.4));
      });
      stand.add(bodies, heads);
      this.deco.stands.push({ stand, parts: [...stand.children], gap, depth });

      // Local z points away from the track: rotate so it lines up with the normal on this side.
      const angle = -Math.atan2(ty, tx);
      stand.rotation.y = side === 1 ? angle : angle + Math.PI;
      stand.position.set(track.xs[i0], 0, track.ys[i0]);
      this.scene.add(stand);
      return [ox, oz];
    }
    return null;
  }

  /**
   * Sharp bends: chevron boards on the outside, facing the cars that come,
   * and stacks of tires behind the wall.
   */
  private buildCorners(track: Track, nm: Normals, w: number, curv: Float64Array) {
    const { xs, ys, hs, cum } = track;
    const n = xs.length;
    const sharp = 1 / 260;
    const boards: { x: number; y: number; z: number; rot: number; left: boolean }[] = [];
    const tires: [number, number, number][] = [];
    let nextBoard = -Infinity;
    let nextTire = -Infinity;
    for (let i = 0; i < n; i++) {
      const k = curv[i];
      if (Math.abs(k) < sharp || inTunnel(track, track.cum[i])) continue;
      // Outside of a right turn is the left (normals point right).
      const out = k > 0 ? -1 : 1;
      if (cum[i] >= nextBoard) {
        const off = w / 2 + 20;
        const x = xs[i] + nm.nx[i] * out * off;
        const z = ys[i] + nm.ny[i] * out * off;
        if (clearOfTrack(track, i, x, z, w / 2 + 14)) {
          const j = (i + 1) % n;
          // The board faces back along the track, a little toward the road.
          const tx = xs[j] - xs[i];
          const tz = ys[j] - ys[i];
          const len = Math.hypot(tx, tz) || 1;
          const fx = -tx / len + nm.nx[i] * -out * 0.35;
          const fz = -tz / len + nm.ny[i] * -out * 0.35;
          boards.push({ x, y: hs[i], z, rot: Math.atan2(fx, fz), left: k < 0 });
          nextBoard = cum[i] + 60;
        }
      }
      if (cum[i] >= nextTire) {
        const off = w / 2 + 11;
        const x = xs[i] + nm.nx[i] * out * off;
        const z = ys[i] + nm.ny[i] * out * off;
        if (clearOfTrack(track, i, x, z, w / 2 + 6)) {
          tires.push([x, hs[i], z]);
          nextTire = cum[i] + 14;
        }
      }
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const v = new THREE.Vector3();
    const s = new THREE.Vector3();
    if (boards.length) {
      const boardGeo = new THREE.PlaneGeometry(18, 9);
      boardGeo.translate(0, 13, 0);
      const mat = new THREE.MeshLambertMaterial({ map: chevronTexture(), side: THREE.DoubleSide });
      const mesh = new THREE.InstancedMesh(boardGeo, mat, boards.length);
      const postGeo = new THREE.BoxGeometry(1.4, 9, 1.4);
      postGeo.translate(0, 4.5, 0);
      const posts = new THREE.InstancedMesh(postGeo, new THREE.MeshLambertMaterial({ color: 0x334155 }), boards.length * 2);
      boards.forEach((b, i) => {
        q.setFromAxisAngle(up, b.rot);
        // Left turns: the same board mirrored, so its chevrons point left.
        mesh.setMatrixAt(i, m.compose(v.set(b.x, b.y, b.z), q, s.set(b.left ? -1 : 1, 1, 1)));
        for (const side of [-1, 1]) {
          const px = b.x + Math.cos(b.rot) * side * 7;
          const pz = b.z - Math.sin(b.rot) * side * 7;
          posts.setMatrixAt(i * 2 + (side > 0 ? 1 : 0), m.compose(v.set(px, b.y, pz), q, s.set(1, 1, 1)));
        }
      });
      this.scene.add(mesh, posts);
    }
    if (tires.length) {
      // Three tires each, in two colors, stacked.
      const stack = new THREE.CylinderGeometry(4.6, 4.6, 9.6, 12);
      stack.translate(0, 4.8, 0);
      const mesh = new THREE.InstancedMesh(stack, new THREE.MeshLambertMaterial({ color: 0xffffff }), tires.length);
      const a = new THREE.Color(0x18181b);
      const b = new THREE.Color(this.look.wall[0]);
      tires.forEach(([x, y, z], i) => {
        mesh.setMatrixAt(i, m.compose(v.set(x, y, z), q.identity(), s.set(1, 1, 1)));
        mesh.setColorAt(i, i % 3 === 0 ? b : a);
      });
      this.deco.tires = { mesh, spots: tires };
      this.scene.add(mesh);
    }
  }

  /**
   * Ad boards along the straights, angled toward the cars that come. Returns
   * where they stand, so no tree grows in front of them.
   */
  private buildBillboards(track: Track, nm: Normals, w: number, curv: Float64Array): [number, number, number][] {
    const { xs, ys, hs, cum } = track;
    const n = xs.length;
    const spots: { x: number; z: number; rot: number }[] = [];
    let run = 0;
    let side = 1;
    let nextAt = 250;
    for (let i = 0; i < n; i++) {
      run = Math.abs(curv[i]) < 1 / 900 ? run + (cum[(i + 1) % n] - cum[i] || 10) : 0;
      if (run < 160 || cum[i] < nextAt || hs[i] > 4 || inTunnel(track, cum[i])) continue;
      const off = w / 2 + 70;
      const x = xs[i] + nm.nx[i] * side * off;
      const z = ys[i] + nm.ny[i] * side * off;
      if (x < -300 || z < -300 || x > this.worldW + 300 || z > this.worldH + 300) continue;
      if (!clearOfTrack(track, i, x, z, w / 2 + 70)) continue;
      const j = (i + 1) % n;
      const tx = xs[j] - xs[i];
      const tz = ys[j] - ys[i];
      const len = Math.hypot(tx, tz) || 1;
      // Facing the road and back toward the cars that come.
      const fx = -nm.nx[i] * side - (tx / len) * 0.7;
      const fz = -nm.ny[i] * side - (tz / len) * 0.7;
      spots.push({ x, z, rot: Math.atan2(fx, fz) });
      nextAt = cum[i] + 520;
      side = -side;
    }
    if (!spots.length) return [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const v = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    const faceGeo = new THREE.PlaneGeometry(120, 30);
    faceGeo.translate(0, 34, 0.8);
    const backGeo = new THREE.BoxGeometry(124, 34, 1.4);
    backGeo.translate(0, 34, 0);
    const legGeo = new THREE.BoxGeometry(2.4, 20, 2.4);
    legGeo.translate(0, 10, 0);
    const boardFaces: THREE.InstancedMesh[] = [];
    const backs = new THREE.InstancedMesh(backGeo, new THREE.MeshLambertMaterial({ color: 0x1f2937 }), spots.length);
    const legs = new THREE.InstancedMesh(legGeo, new THREE.MeshLambertMaterial({ color: 0x475569 }), spots.length * 2);
    BOARDS.forEach((b, k) => {
      const mine = spots.filter((_, i) => i % BOARDS.length === k);
      if (!mine.length) return;
      const faces = new THREE.InstancedMesh(faceGeo, new THREE.MeshLambertMaterial({ map: boardTexture(b) }), mine.length);
      mine.forEach((p, i) => faces.setMatrixAt(i, m.compose(v.set(p.x, 0, p.z), q.setFromAxisAngle(up, p.rot), one)));
      faces.userData.spots = mine;
      boardFaces.push(faces);
      this.scene.add(faces);
    });
    spots.forEach((p, i) => {
      q.setFromAxisAngle(up, p.rot);
      backs.setMatrixAt(i, m.compose(v.set(p.x, 0, p.z), q, one));
      for (const s of [-1, 1]) {
        legs.setMatrixAt(i * 2 + (s > 0 ? 1 : 0), m.compose(v.set(p.x + Math.cos(p.rot) * s * 45, 0, p.z - Math.sin(p.rot) * s * 45), q, one));
      }
    });
    this.scene.add(backs, legs);
    this.deco.boards = { frames: [backs, legs], faces: boardFaces, spots };
    return spots.map((p) => [p.x, p.z, 90]);
  }

  /** Night: street lamps along the track, each with a pool of light on the asphalt. */
  private buildLamps(track: Track, nm: Normals, w: number) {
    const n = track.xs.length;
    const spots: { x: number; y: number; z: number; px: number; pz: number }[] = [];
    let nextAt = 60;
    let side = 1;
    for (let i = 0; i < n; i++) {
      if (track.cum[i] < nextAt || inTunnel(track, track.cum[i])) continue;
      nextAt += 210;
      side = -side;
      spots.push({
        x: track.xs[i] + nm.nx[i] * side * (w / 2 + 16),
        y: track.hs[i],
        z: track.ys[i] + nm.ny[i] * side * (w / 2 + 16),
        px: track.xs[i] + nm.nx[i] * side * (w / 4),
        pz: track.ys[i] + nm.ny[i] * side * (w / 4),
      });
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    // Poles reach down to the ground, so they also stand beside the raised road.
    const poleGeo = new THREE.CylinderGeometry(1.2, 1.8, 1, 6);
    poleGeo.translate(0, 0.5, 0);
    const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshLambertMaterial({ color: 0x334155 }), spots.length);
    const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(3.5, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff3c4 }), spots.length);
    const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    const pools = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: this.glow,
        color: 0xffd98a,
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
      spots.length
    );
    pools.renderOrder = 2;
    const halos: number[] = [];
    spots.forEach((s, i) => {
      m.compose(new THREE.Vector3(s.x, 0, s.z), q, new THREE.Vector3(1, s.y + 56, 1));
      poles.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(s.x, s.y + 57, s.z), q, one);
      bulbs.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(s.px, s.y + ROAD_Y + 0.45, s.pz), flat, new THREE.Vector3(170, 170, 1));
      pools.setMatrixAt(i, m);
      halos.push(s.x, s.y + 57, s.z);
    });
    this.deco.lamps = { meshes: [poles, bulbs], spots: spots.map((s) => ({ x: s.x, y: s.y, z: s.z, rot: Math.atan2(s.px - s.x, s.pz - s.z) })) };
    const hg = new THREE.BufferGeometry();
    hg.setAttribute("position", new THREE.Float32BufferAttribute(halos, 3));
    const halo = new THREE.Points(
      hg,
      new THREE.PointsMaterial({
        map: this.glow,
        color: 0xffe2a0,
        size: 46,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.scene.add(poles, bulbs, pools, halo);
    // By day (city tracks): lamps standing, but not lit.
    if (!this.look.night) {
      bulbs.visible = false;
      pools.visible = false;
      halo.visible = false;
    }
  }

  /** Trees (or cacti and rocks) away from the track, and mountains on the horizon. */
  private buildScenery(track: Track, w: number, rand: () => number, keepOut: [number, number, number][]) {
    const L = this.look;
    const spots: [number, number, number][] = [];
    // Clear of the road and of the banks under it.
    const clear = w / 2 + 50;
    const area = (this.worldW + 1100) * (this.worldH + 900);
    const count = Math.round(((L.scenery === "desierto" ? 110 : 190) * area) / (2700 * 1800));
    for (let tries = 0; tries < count * 14 && spots.length < count; tries++) {
      const x = -550 + rand() * (this.worldW + 1100);
      const z = -450 + rand() * (this.worldH + 900);
      let ok = keepOut.every(([kx, kz, r]) => Math.hypot(kx - x, kz - z) > r);
      for (let i = 0; ok && i < track.xs.length; i += 2) {
        if (Math.hypot(track.xs[i] - x, track.ys[i] - z) < clear + track.hs[i] * BANK_SPREAD) ok = false;
      }
      if (ok) spots.push([x, z, 0.7 + rand() * 0.8]);
    }
    // A city (Nocturna): most of the spots away from the road get a building instead of a tree.
    if (track.def.city) {
      const far = (x: number, z: number) => {
        for (let i = 0; i < track.xs.length; i += 3) if (Math.hypot(track.xs[i] - x, track.ys[i] - z) < clear + 110) return false;
        return true;
      };
      const blocks: [number, number, number][] = [];
      for (let i = spots.length - 1; i >= 0; i--) {
        if (rand() < 0.8 && far(spots[i][0], spots[i][1])) blocks.push(...spots.splice(i, 1));
      }
      const beforeCity = new Set(this.scene.children);
      this.buildCity(blocks, rand);
      this.deco.city = { meshes: this.scene.children.filter((c) => !beforeCity.has(c)), spots: blocks };
    }
    const beforeTrees = new Set(this.scene.children);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const v = new THREE.Vector3();
    const s3 = new THREE.Vector3();
    const tint = new THREE.Color();

    const place = (mesh: THREE.InstancedMesh, list: [number, number, number][], y: (s: number) => number, color?: (i: number) => THREE.Color) => {
      list.forEach(([x, z, s], i) => {
        q.setFromAxisAngle(up, (x * 13 + z * 7) % (Math.PI * 2));
        m.compose(v.set(x, y(s), z), q, s3.set(s, s, s));
        mesh.setMatrixAt(i, m);
        if (color) mesh.setColorAt(i, color(i));
      });
      // Instance colors multiply the material's: keep it white when they're set.
      if (color) (mesh.material as THREE.MeshLambertMaterial).color.set(0xffffff);
      this.scene.add(mesh);
    };

    if (L.scenery === "desierto") {
      const cacti = spots.filter((_, i) => i % 3 !== 0);
      const rocks = spots.filter((_, i) => i % 3 === 0);
      const arm = (x: number, h: number, lift: number) => {
        const out = new THREE.CylinderGeometry(2.4, 2.4, 9, 6);
        out.rotateZ(Math.PI / 2);
        out.translate(x / 2, h, 0);
        const rise = new THREE.CylinderGeometry(2.4, 2.4, lift, 6);
        rise.translate(x, h + lift / 2, 0);
        return [out, rise];
      };
      const trunk = new THREE.CylinderGeometry(3.6, 4, 40, 7);
      trunk.translate(0, 20, 0);
      const cactusGeo = mergeGeometries([trunk, ...arm(9, 16, 12), ...arm(-9, 24, 9)]);
      place(new THREE.InstancedMesh(cactusGeo, new THREE.MeshLambertMaterial({ color: 0x4d7c2f }), cacti.length), cacti, () => 0);
      place(
        new THREE.InstancedMesh(new THREE.DodecahedronGeometry(9, 0), new THREE.MeshLambertMaterial({ color: 0xa8714a, flatShading: true }), rocks.length),
        rocks,
        (s) => 4 * s,
        () => tint.setHSL(0.07, 0.35, 0.38 + rand() * 0.15)
      );
    } else {
      const snowy = L.scenery === "nieve";
      const pines = L.scenery === "nieve" ? spots : spots.filter((_, i) => i % 3 !== 0);
      const round = L.scenery === "nieve" ? [] : spots.filter((_, i) => i % 3 === 0);
      const crownColor = L.night ? 0x0f3b24 : 0x166534;
      const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(3, 4, 14, 6), new THREE.MeshLambertMaterial({ color: 0x7c4a1e }), spots.length);
      place(trunks, spots, (s) => 7 * s);
      place(
        new THREE.InstancedMesh(new THREE.ConeGeometry(16, 46, 7), new THREE.MeshLambertMaterial({ color: snowy ? 0x1f5139 : crownColor }), pines.length),
        pines,
        (s) => 34 * s,
        () => tint.set(snowy ? 0x1f5139 : crownColor).offsetHSL(0, 0, (rand() - 0.5) * 0.08)
      );
      if (snowy) {
        place(
          new THREE.InstancedMesh(new THREE.ConeGeometry(9.5, 19, 7), new THREE.MeshLambertMaterial({ color: 0xf8fafc }), pines.length),
          pines,
          (s) => 48 * s
        );
      }
      if (round.length) {
        place(
          new THREE.InstancedMesh(new THREE.IcosahedronGeometry(15, 0), new THREE.MeshLambertMaterial({ color: crownColor, flatShading: true }), round.length),
          round,
          (s) => 26 * s,
          () => tint.set(L.night ? 0x14432a : 0x2f8a3a).offsetHSL((rand() - 0.5) * 0.04, 0, (rand() - 0.5) * 0.1)
        );
      }
    }

    this.deco.trees = {
      meshes: this.scene.children.filter((c) => !beforeTrees.has(c)),
      spots,
      kind: L.scenery === "desierto" ? "cactus" : L.scenery === "nieve" ? "pino-nieve" : "arbol",
    };
    const peaks = 30;
    const mountains = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 5), new THREE.MeshLambertMaterial({ flatShading: true }), peaks);
    const caps = L.snowCaps
      ? new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 5), new THREE.MeshLambertMaterial({ color: 0xf8fafc, flatShading: true }), peaks)
      : null;
    for (let i = 0; i < peaks; i++) {
      const a = (i / peaks) * Math.PI * 2 + rand() * 0.2;
      const r = Math.hypot(this.worldW, this.worldH) / 2 + 1350 + rand() * 600;
      const h = 260 + rand() * 380;
      const s = 380 + rand() * 300;
      const x = this.cx + Math.cos(a) * r;
      const z = this.cz + Math.sin(a) * r;
      q.identity();
      m.compose(v.set(x, h / 2, z), q, s3.set(s, h, s));
      mountains.setMatrixAt(i, m);
      mountains.setColorAt(i, tint.set(L.mountain).offsetHSL(0, 0, (rand() - 0.5) * 0.08));
      if (caps) {
        // A slightly fatter copy of the tip, so it sits on the slopes without flickering.
        const k = 0.34;
        m.compose(v.set(x, h - (h * k) / 2 + 0.5, z), q, s3.set(s * k * 1.06, h * k, s * k * 1.06));
        caps.setMatrixAt(i, m);
      }
    }
    this.scene.add(mountains);
    if (caps) this.scene.add(caps);
  }

  /** City blocks: towers of a few sizes with windows, lit at night, each with a red light on top. */
  private buildCity(spots: [number, number, number][], rand: () => number) {
    if (!spots.length) return;
    const night = this.look.night;
    const facade = windowsTexture(false);
    const lit = windowsTexture(true);
    const mat = new THREE.MeshLambertMaterial({
      map: facade,
      emissiveMap: lit,
      emissive: 0xffffff,
      emissiveIntensity: night ? 1 : 0,
    });
    const sizes: [number, number, number][] = [
      [70, 120, 70],
      [96, 190, 64],
      [60, 270, 60],
      [130, 80, 96],
    ];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const v = new THREE.Vector3();
    const s = new THREE.Vector3();
    const tint = new THREE.Color();
    const tops: number[] = [];
    sizes.forEach(([w, h, d], k) => {
      const mine = spots.filter((_, i) => i % sizes.length === k);
      if (!mine.length) return;
      const mesh = new THREE.InstancedMesh(buildingGeometry(w, h, d), mat, mine.length);
      mine.forEach(([x, z, sc], i) => {
        const grow = 0.75 + sc * 0.35;
        q.setFromAxisAngle(up, Math.round(rand() * 4) * (Math.PI / 2) + (rand() - 0.5) * 0.3);
        mesh.setMatrixAt(i, m.compose(v.set(x, 0, z), q, s.set(1, grow, 1)));
        mesh.setColorAt(i, tint.setHSL(0.6 + rand() * 0.1, 0.12, 0.75 + rand() * 0.25));
        tops.push(x, h * grow + 3, z);
      });
      this.scene.add(mesh);
    });
    if (night) {
      // Aircraft warning lights on the roofs.
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(tops, 3));
      this.scene.add(
        new THREE.Points(
          g,
          new THREE.PointsMaterial({ map: this.glow, color: 0xff3b3b, size: 30, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
        )
      );
    }
  }

  /**
   * Swaps the drawn ramps, boost pads, tunnel mouths, tire stacks, trees and
   * city blocks for the dressing models (lib/carreras3dModels.ts), at the same
   * spots. Whatever didn't load keeps its drawn piece.
   */
  private decorate() {
    const d = this.deco;
    const track = d.track;
    if (!track) return;
    const S = MODEL_SCALE;
    const rnd = mulberry32(Math.round(track.length));
    // Each copy a little different: greens for leaves, pastel tints for walls, dimmer or brighter windows at night.
    const tint = (part: string, i: number): THREE.Color | null => {
      const r = mulberry32(i * 7919 + part.length * 31)();
      if (part === "Hojas" || part === "Verde claro" || part === "Pino" || part === "Cactus") return new THREE.Color().setHSL(0.25 + (r - 0.5) * 0.08, 0.5, 0.78 + r * 0.22);
      if (part === "Fachada") return new THREE.Color().setHSL(r, 0.35, 0.82 + r * 0.12);
      if (part === "Luz" && this.look.night) return new THREE.Color().setScalar(0.45 + r * 0.55);
      return null;
    };
    const opts = { night: this.look.night, shadows: this.shadows, glow: (c: THREE.Color, k: number) => c.multiplyScalar(k), tint, wind: this.breeze };
    const m = () => new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const add = (g: THREE.Group | null, replaced: THREE.Object3D[]) => {
      if (!g) return;
      this.scene.add(g);
      for (const r of replaced) r.visible = false;
    };
    // Along the road at arc length s, `lat` across it (+ right): position and facing (+z along the road).
    const along = (s: number, lat: number, lift: number, scale: THREE.Vector3, back = false) => {
      const f = frameAt(track, s);
      q.setFromAxisAngle(up, Math.atan2(back ? -f.dx : f.dx, back ? -f.dy : f.dy));
      return m().compose(new THREE.Vector3(f.x - f.dy * lat, f.h + lift, f.y + f.dx * lat), q, scale);
    };

    // Laid on the road from s0 to s0 + len, `lat` across: from its start to its end point, so it follows the
    // road's slope (flat at its middle height it would sink at one end and stick out at the other on a hill).
    const pitch = new THREE.Quaternion();
    const right = new THREE.Vector3(1, 0, 0);
    const span = (s0: number, len: number, lat: number, lift: number, sx: number, sy: number, unitLen: number) => {
      const at = (s: number) => {
        const f = frameAt(track, ((s % track.length) + track.length) % track.length);
        return new THREE.Vector3(f.x - f.dy * lat, f.h, f.y + f.dx * lat);
      };
      const a = at(s0);
      const b = at(s0 + len);
      const dir = b.clone().sub(a);
      const flat = Math.hypot(dir.x, dir.z);
      q.setFromAxisAngle(up, Math.atan2(dir.x, dir.z)).multiply(pitch.setFromAxisAngle(right, -Math.atan2(dir.y, flat)));
      // On a crest the road between the ends rises over the straight piece: lift it just enough not to sink.
      let sink = 0;
      for (let i = 1; i < 6; i++) sink = Math.max(sink, at(s0 + (len * i) / 6).y - (a.y + (dir.y * i) / 6));
      const mid = a.add(b).multiplyScalar(0.5);
      mid.y += lift + sink;
      return m().compose(mid, q, new THREE.Vector3(sx, sy, dir.length() / unitLen));
    };

    // Ramps and boost pads: stretched to their zone on the road.
    add(
      decoInstances(
        "rampa",
        track.ramps.map((r) => span(r.s0, r.len, (r.lo + r.hi) / 2, ROAD_Y, (r.hi - r.lo) / 15, RAMP_HEIGHT / 3.5, 10)),
        opts
      ),
      d.ramps
    );
    const turbo = decoInstances(
      "turbo",
      track.boosts.map((b) => span(b.s0, b.len, (b.lo + b.hi) / 2, ROAD_Y + 0.3, (b.hi - b.lo) / 7, S, 8)),
      opts
    );
    add(turbo, d.pads);
    // The pads' arrows pulse.
    turbo?.traverse((c) => {
      if (c.name !== "Luz" || !(c as THREE.Mesh).isMesh) return;
      const mat = (c as THREE.Mesh).material as THREE.MeshLambertMaterial | THREE.MeshBasicMaterial;
      if (!this.padGlow.some((p) => p.mat === mat)) this.padGlow.push({ mat, base: mat.color.clone() });
    });
    // Tunnel mouths: facing the cars coming in, and out the other end.
    add(
      decoInstances(
        "tunel-boca",
        d.mouths.map((mo) => along(track.cum[mo.i], 0, ROAD_Y, new THREE.Vector3(mo.w / 17, TUNNEL_HEIGHT / 7.5, S), mo.enter)),
        opts
      ),
      []
    );
    // Tire stacks at the sharp bends.
    add(
      decoInstances(
        "llantas",
        d.tires.spots.map(([x, y, z]) => m().compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, (x * 3 + z) % 6.28), new THREE.Vector3(S * 0.9, S * 0.9, S * 0.9))),
        opts
      ),
      d.tires.mesh ? [d.tires.mesh] : []
    );
    // Trees (or cacti, or snowy pines) where the drawn ones stood.
    // Modo TV keeps the drawn trees: a few dozen triangles each instead of the model's ~3000.
    if (d.trees && !this.tv) {
      add(
        decoInstances(
          d.trees.kind,
          d.trees.spots
            .map(([x, z, sc]) =>
            m().compose(new THREE.Vector3(x, 0, z), q.setFromAxisAngle(up, (x * 13 + z * 7) % (Math.PI * 2)), new THREE.Vector3(1, 1, 1).multiplyScalar(S * 1.15 * sc))
          ),
          opts
        ),
        d.trees.meshes
      );
    }
    // Street lamps, leaning over the road.
    if (d.lamps) {
      add(
        decoInstances(
          "farol",
          d.lamps.spots.map((l) => m().compose(new THREE.Vector3(l.x, l.y, l.z), q.setFromAxisAngle(up, l.rot), new THREE.Vector3(7.6, 7.6, 7.6))),
          opts
        ),
        d.lamps.meshes
      );
    }
    // Billboards: the model's legs and frame; the faces (with their texts) moved onto its panel.
    if (d.boards) {
      const k = 15;
      const frame = decoInstances(
        "cartel",
        d.boards.spots.map((b) => m().compose(new THREE.Vector3(b.x, 0, b.z), q.setFromAxisAngle(up, b.rot), new THREE.Vector3(k, k, k))),
        opts
      );
      if (frame) {
        // The model's own panel stays hidden behind the face.
        frame.traverse((c) => {
          if (c.name === "Cartel") c.visible = false;
        });
        add(frame, d.boards.frames);
        const mat = new THREE.Matrix4();
        for (const faces of d.boards.faces) {
          const spots = faces.userData.spots as { x: number; z: number; rot: number }[];
          spots.forEach((b, i) => {
            // The face (120×30, centered at y 34) onto the panel: 3–6 m up, its front at z 0.29.
            const fx = Math.sin(b.rot);
            const fz = Math.cos(b.rot);
            const front = 0.29 * k + 0.4 - 0.8;
            q.setFromAxisAngle(up, b.rot);
            mat.compose(new THREE.Vector3(b.x + fx * front, 4.5 * k - 34 * 1.5, b.z + fz * front), q, new THREE.Vector3(1, 1.5, 1));
            faces.setMatrixAt(i, mat);
          });
          faces.instanceMatrix.needsUpdate = true;
          faces.computeBoundingSphere();
        }
      }
    }
    // The start gantry: the model over the road; its own lights hidden behind the working ones.
    if (d.start) {
      const st = d.start;
      const k = (st.w / 2 + 8) / 10.5;
      // Model x across the road (the gantry's local z), its front (+z) toward the grid (local −x).
      const g = decoInstances("largada", [m().compose(new THREE.Vector3(0, 0, 0), q.setFromAxisAngle(up, -Math.PI / 2), new THREE.Vector3(k, k, k))], opts);
      if (g) {
        g.traverse((c) => {
          if (c.name === "Luz") c.visible = false;
        });
        st.gantry.add(g);
        for (const o of st.hide) o.visible = false;
        // The working bulbs right on the model's four light discs (its own housing replaces the drawn box).
        for (const o of st.lights) {
          if (o === st.lights[0]) {
            o.visible = false;
            continue;
          }
          o.position.y = 8.5 * k;
          o.position.x = -(0.79 * k + 0.4);
          o.position.z *= (1.71 * k) / 18;
          o.updateMatrix(); // static matrices are frozen after build
        }
        st.gantry.updateMatrixWorld(true);
      }
    }
    // Grandstands: the model, with people standing on its three rows of seats (they cheer).
    for (const sd of d.stands) {
      const kx = 190 / 20;
      const kz = sd.depth / 8;
      const ky = S;
      const g = decoInstances("grada", [m().compose(new THREE.Vector3(0, 0, sd.gap + sd.depth / 2), q.setFromAxisAngle(up, Math.PI), new THREE.Vector3(kx, ky, kz))], opts);
      if (!g) continue;
      sd.stand.add(g);
      for (const p of sd.parts) p.visible = false;
      // Seat rows (model z center, seat top), front (by the track) to back; turned half round.
      const rows: [number, number][] = [
        [2.66, 2.32],
        [0.41, 3.06],
        [-1.84, 3.8],
      ];
      const pos: THREE.Vector3[] = [];
      for (const [zc, top] of rows) {
        for (let x = -76; x <= 76; x += 4.4) {
          if (rnd() < 0.15) continue;
          pos.push(new THREE.Vector3(x + (rnd() - 0.5) * 1.4, top * ky, sd.gap + sd.depth / 2 - zc * kz + (rnd() - 0.5) * 3));
        }
      }
      const bodyGeo = new THREE.BoxGeometry(2.8, 4.2, 2.4).translate(0, 2.1, 0);
      const headGeo = new THREE.BoxGeometry(2, 2, 2).translate(0, 5.3, 0);
      const bodies = new THREE.InstancedMesh(bodyGeo, new THREE.MeshLambertMaterial(), pos.length);
      const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshLambertMaterial(), pos.length);
      const mm = new THREE.Matrix4();
      const c = new THREE.Color();
      pos.forEach((p, i) => {
        mm.makeTranslation(p.x, p.y, p.z);
        bodies.setMatrixAt(i, mm);
        heads.setMatrixAt(i, mm);
        bodies.setColorAt(i, c.setHSL(rnd(), 0.75, 0.55));
        heads.setColorAt(i, c.setHSL(0.07, 0.45, 0.35 + rnd() * 0.4));
      });
      bodies.frustumCulled = heads.frustumCulled = false;
      sd.stand.add(bodies, heads);
      const phase = pos.map(() => rnd() * Math.PI * 2);
      this.crowds.push({ mesh: bodies, base: pos, phase }, { mesh: heads, base: pos, phase });
    }
    // Fences behind the barriers on the straights, and cones by the ramps and the power-up boxes.
    {
      const nm = trackNormals(track);
      const curv = curvatures(track);
      const w = track.def.width;
      const fences: THREE.Matrix4[] = [];
      const len = 6 * S;
      let next = 0;
      for (let i = 0; i < track.xs.length; i++) {
        const s = track.cum[i];
        if (s < next || Math.abs(curv[i]) > 1 / 900 || track.hs[i] > 4 || inTunnel(track, s)) continue;
        for (const side of [-1, 1]) {
          const off = w / 2 + 32;
          const x = track.xs[i] + nm.nx[i] * side * off;
          const z = track.ys[i] + nm.ny[i] * side * off;
          if (!clearOfTrack(track, i, x, z, w / 2 + 24)) continue;
          if (d.keepOut.some(([kx, kz, r]) => Math.hypot(kx - x, kz - z) < r * 0.8)) continue;
          // Along the road, its front to the road.
          q.setFromAxisAngle(up, Math.atan2(-nm.nx[i] * side, -nm.ny[i] * side));
          fences.push(m().compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(S, S, S)));
        }
        next = s + len;
      }
      // Not in Modo TV: ~1000 triangles a section, little seen from the couch.
      if (!this.tv) add(decoInstances("valla", fences, opts), []);
      const cones: THREE.Matrix4[] = [];
      const cone = (s: number) => {
        for (const side of [-1, 1]) cones.push(along(s, side * (w / 2 + 9), 0, new THREE.Vector3(S * 1.5, S * 1.5, S * 1.5)));
      };
      for (const r of track.ramps) {
        cone(r.s0 - 25);
        cone(r.s0 + r.len + 10);
      }
      for (const f of [0.16, 0.48, 0.79]) cone(track.length * f);
      add(decoInstances("cono", cones, opts), []);
    }
    // City blocks: three kinds of building, turned to the street grid.
    if (d.city) {
      const kinds: DecoId[] = ["edificio-a", "edificio-b", "edificio-c"];
      const groups = kinds.map((kind, k) =>
        decoInstances(
          kind,
          d.city!.spots
            .filter((_, i) => i % 3 === k)
            .map(([x, z, sc]) => m().compose(new THREE.Vector3(x, 0, z), q.setFromAxisAngle(up, Math.round((x + z) / 97) * (Math.PI / 2)), new THREE.Vector3(1, 1, 1).multiplyScalar(S * (0.55 + sc * 0.2)))),
          opts
        )
      );
      if (groups.every(Boolean)) {
        for (const g of groups) this.scene.add(g!);
        for (const mesh of d.city.meshes) mesh.visible = false;
      }
    }
    // The dressing's zones (lib/carreras3dModels.ts): `render` hides those past the fog in each view.
    this.zones = [];
    this.scene.traverse((o) => {
      if (o.userData.zone) this.zones.push(o);
    });
  }

  /** Makes the scene's cars match `cars` (key → paint, stripes, number and name label). */
  setCars(cars: Record<string, CarLook>) {
    for (const [key, obj] of this.cars) {
      // Gone, or dressed differently now (a driver changed the look while waiting): rebuilt below.
      // Swapped for the model only when that body really loaded: a body whose file failed (a TV
      // short of memory, a dropped download) would otherwise be torn down and rebuilt every frame.
      if (!(key in cars) || JSON.stringify(cars[key]) !== obj.lookKey || (!obj.modeled && !!cars[key].body && hasCarBody(cars[key].body!))) {
        this.scene.remove(obj.group);
        disposeTree(obj.group);
        this.cars.delete(key);
      }
    }
    for (const [key, info] of Object.entries(cars)) {
      if (this.cars.has(key)) continue;
      this.carGeo ??= carGeometry();
      const parts = carMesh(this.carGeo, info, this.look.night, this.glow);
      if (this.shadows) parts.body.traverse((o) => ((o as THREE.Mesh).castShadow = (o as THREE.Mesh).isMesh));
      const label = info.label ? labelSprite(info.label, info.tag ?? info.color) : null;
      if (label) parts.group.add(label);
      // The shield: a light bubble around the car, hidden until it has one.
      this.bubbleGeo ??= new THREE.SphereGeometry(1, 20, 14);
      this.bubbleGeo.userData.shared = true;
      const bubble = new THREE.Mesh(
        this.bubbleGeo,
        new THREE.MeshBasicMaterial({ color: glowColor(0x7dd3fc, 1.2), transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      bubble.scale.set(26, 15, 17);
      bubble.position.y = 8;
      bubble.visible = false;
      bubble.renderOrder = 3;
      parts.group.add(bubble);
      this.scene.add(parts.group);
      this.cars.set(key, {
        ...parts,
        lookKey: JSON.stringify(info),
        label,
        forward: 0,
        lateral: 0,
        heading: 0,
        z: 0,
        ground: 0,
        bump: 0,
        steer: 0,
        brake: 0,
        lastForward: 0,
        lastHeading: NaN,
        lastZ: NaN,
        lastGround: NaN,
        pitch: 0,
        groundPitch: 0,
        shake: 0,
        smokeAcc: 0,
        flameAcc: 0,
        flameColors: info.flames ? [new THREE.Color(info.flames[0]), new THREE.Color(info.flames[1]), new THREE.Color(0xf8fafc)] : this.flameColors,
        drift: 0,
        spin: 0,
        driftAcc: 0,
        draft: 0,
        draftAcc: 0,
        driftYaw: 0,
        driftWas: 0,
        hop: 0,
        bubble,
        out: 0,
      });
    }
  }

  setPose(key: string, pose: CarPoseInput) {
    const car = this.cars.get(key);
    if (!car) return;
    const fx = Math.cos(pose.heading);
    const fy = Math.sin(pose.heading);
    car.z = pose.z ?? 0;
    car.ground = Math.min(car.z, pose.ground ?? car.z);
    car.group.position.set(pose.x, car.z, pose.y);
    car.group.rotation.y = -pose.heading;
    car.heading = pose.heading;
    car.forward = pose.vx * fx + pose.vy * fy;
    car.lateral = -pose.vx * fy + pose.vy * fx;
    car.bump = pose.bump ?? 0;
    car.drift = pose.drift ?? 0;
    car.spin = pose.spin ?? 0;
    car.draft = pose.draft ?? 0;
    car.bubble.visible = !!pose.shield;
    car.out = pose.out ?? 0;
  }

  /** Boxes, oil and rockets on the road, as the race runner sees them now. */
  setItemWorld(w: ItemWorld) {
    // Boxes: made once per track (their number doesn't change), hidden while taken.
    while (this.boxes.length < w.boxes.length) {
      this.boxGeo ??= new THREE.BoxGeometry(17, 17, 17);
      this.boxGeo.userData.shared = true;
      const g = new THREE.Group();
      g.userData.moving = true;
      const cube = new THREE.Mesh(
        this.boxGeo,
        new THREE.MeshPhongMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.55, transparent: true, opacity: 0.9, shininess: 140 })
      );
      g.add(cube);
      // A halo around it, so it reads from far away (and glows under bloom).
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.glow, color: glowColor(0xfff3b0, 1.4), transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending })
      );
      halo.scale.set(44, 44, 1);
      g.add(halo);
      this.qTexture ??= canvasTexture(64, 64, (ctx) => {
        ctx.font = "bold 52px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineWidth = 6;
        ctx.strokeStyle = "rgba(17,17,17,0.9)";
        ctx.strokeText("?", 32, 35);
        ctx.fillStyle = "#ffffff";
        ctx.fillText("?", 32, 35);
      });
      this.qTexture.name = "glow";
      const q = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.qTexture, depthWrite: false }));
      q.scale.set(15, 15, 1);
      g.add(q);
      this.scene.add(g);
      this.boxes.push(g);
    }
    w.boxes.forEach((b, i) => {
      const g = this.boxes[i];
      g.visible = b.on;
      g.position.set(b.x, b.z + 15, b.y);
    });
    for (let i = w.boxes.length; i < this.boxes.length; i++) this.boxes[i].visible = false;

    // Oil: a dark, glossy puddle with a violet sheen.
    while (this.slicks.length < w.slicks.length) {
      this.slickGeo ??= new THREE.CircleGeometry(20, 24).rotateX(-Math.PI / 2);
      this.slickGeo.userData.shared = true;
      const m = new THREE.Mesh(this.slickGeo, new THREE.MeshPhongMaterial({ color: 0x1b1530, emissive: 0x2e1065, shininess: 160, specular: 0xc4b5fd }));
      m.renderOrder = 1;
      this.scene.add(m);
      this.slicks.push(m);
    }
    this.slicks.forEach((m, i) => {
      const sl = w.slicks[i];
      m.visible = !!sl;
      if (sl) m.position.set(sl.x, sl.z + ROAD_Y + 0.5, sl.y);
    });

    // Rockets: a red body and a nose, nose first, with a flame behind.
    while (this.rockets.length < w.rockets.length) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 12, 10).rotateZ(Math.PI / 2), new THREE.MeshPhongMaterial({ color: 0xef4444, shininess: 90 }));
      const nose = new THREE.Mesh(new THREE.ConeGeometry(2.6, 6, 10).rotateZ(-Math.PI / 2), new THREE.MeshPhongMaterial({ color: 0xf8fafc, shininess: 90 }));
      nose.position.x = 9;
      g.add(body, nose);
      this.scene.add(g);
      this.rockets.push(g);
    }
    this.rockets.forEach((g, i) => {
      const r = w.rockets[i];
      g.visible = !!r;
      if (!r) return;
      g.position.set(r.x, r.z, r.y);
      g.rotation.y = -r.heading;
      // The exhaust.
      const fx = Math.cos(r.heading);
      const fz = Math.sin(r.heading);
      for (let k = 0; k < 2; k++) {
        this.flames.spawn(r.x - fx * 8, r.z, r.y - fz * 8, -fx * 80, (this.rand() - 0.5) * 20, -fz * 80, this.flameColors[k], 4 + this.rand() * 2, 0.15, 0.9, -10, r.z - 6);
      }
    });
  }

  /** Crossing the finish line: confetti over the car. */
  confetti(key: string) {
    const car = this.cars.get(key);
    if (!car) return;
    const p = car.group.position;
    for (let i = 0; i < 160; i++) {
      const a = this.rand() * Math.PI * 2;
      const sp = 20 + this.rand() * 60;
      this.confettiP.spawn(
        p.x + (this.rand() - 0.5) * 30,
        car.ground + 30 + this.rand() * 20,
        p.z + (this.rand() - 0.5) * 30,
        Math.cos(a) * sp + car.forward * Math.cos(car.heading) * 0.6,
        60 + this.rand() * 80,
        Math.sin(a) * sp + car.forward * Math.sin(car.heading) * 0.6,
        this.confettiColors[i % this.confettiColors.length],
        2 + this.rand() * 1.5,
        2.2 + this.rand(),
        1,
        0,
        car.ground
      );
    }
  }

  /** A hit (wall or another car): a burst of sparks and a camera shake. */
  impact(key: string, strength: number) {
    const car = this.cars.get(key);
    if (!car) return;
    const k = Math.min(1, strength / 300);
    car.shake = Math.max(car.shake, 0.25 + k * 0.5);
    const p = car.group.position;
    const fx = Math.cos(car.heading);
    const fz = Math.sin(car.heading);
    for (let i = 0; i < 6 + k * 18; i++) {
      const a = this.rand() * Math.PI * 2;
      const sp = 40 + this.rand() * 120;
      this.sparks.spawn(
        p.x + fx * 14,
        p.y + 6,
        p.z + fz * 14,
        Math.cos(a) * sp,
        40 + this.rand() * 90,
        Math.sin(a) * sp,
        this.sparkColors[i % 3],
        2.5 + this.rand() * 2,
        0.35 + this.rand() * 0.35,
        1,
        -2,
        car.ground
      );
    }
  }

  setStartLights(state: StartLights) {
    this.lights.forEach((mat, i) => {
      if (state === "go") mat.color.set(0x22e36b).multiplyScalar(2.2);
      else if (i < state) mat.color.set(0xff2020).multiplyScalar(2.2);
      else mat.color.set(0x1e1b1b);
    });
  }

  /** Wheels, steering, pitch, brake lights, smoke, sparks and flames; then the ambience. */
  private update(dt: number) {
    if (dt <= 0) return;
    // Power-up boxes: turning, bobbing and cycling through colors.
    this.boxTime += dt;
    // Life: the wind in the leaves, the boost pads' arrows pulsing, the stands cheering.
    this.breeze.value += dt;
    const pulse = 0.75 + 0.45 * Math.sin(this.boxTime * 7);
    for (const p of this.padGlow) p.mat.color.copy(p.base).multiplyScalar(pulse);
    if (this.crowds.length) {
      const mm = new THREE.Matrix4();
      for (const cr of this.crowds) {
        cr.base.forEach((p, i) => {
          const jump = Math.max(0, Math.sin(this.boxTime * 5 + cr.phase[i])) * 2.2;
          cr.mesh.setMatrixAt(i, mm.makeTranslation(p.x, p.y + jump, p.z));
        });
        cr.mesh.instanceMatrix.needsUpdate = true;
      }
    }
    this.boxes.forEach((g, i) => {
      if (!g.visible) return;
      g.rotation.y = this.boxTime * 1.6 + i;
      g.children[0].rotation.x = this.boxTime * 1.1 + i;
      g.position.y += Math.sin(this.boxTime * 3 + i) * 0.04;
      const mat = (g.children[0] as THREE.Mesh).material as THREE.MeshPhongMaterial;
      mat.color.setHSL((this.boxTime * 0.25 + i * 0.13) % 1, 0.9, 0.6);
      mat.emissive.copy(mat.color);
      const s = 1 + 0.08 * Math.sin(this.boxTime * 5 + i);
      g.children[0].scale.setScalar(s);
    });
    const ease = (k: number) => 1 - Math.exp(-dt * k);
    for (const car of this.cars.values()) {
      // Wheels roll with the speed; front wheels follow how fast the car turns.
      for (const w of car.wheels) w.rotation.z -= (car.forward * dt) / car.wheelR;
      if (!Number.isNaN(car.lastHeading)) {
        let d = car.heading - car.lastHeading;
        if (d > Math.PI) d -= Math.PI * 2;
        if (d < -Math.PI) d += Math.PI * 2;
        const target = Math.max(-1, Math.min(1, d / dt / 2.4));
        car.steer += (target - car.steer) * ease(12);
      }
      car.lastHeading = car.heading;
      for (const s of car.steering) s.rotation.y = -car.steer * 0.45;

      // Pitch from how fast the car (and the road under it) goes up or down.
      const run = Math.max(80, Math.abs(car.forward));
      const lift = car.z - car.ground;
      if (!Number.isNaN(car.lastZ)) {
        const clamp = (v: number) => Math.max(-0.45, Math.min(0.45, v));
        const climb = clamp(Math.atan2((car.ground - car.lastGround) / dt, run));
        car.groundPitch += (climb - car.groundPitch) * ease(10);
        const target = lift > 1 ? clamp(Math.atan2((car.z - car.lastZ) / dt, run) * 0.8) : car.groundPitch;
        car.pitch += (target - car.pitch) * ease(lift > 1 ? 5 : 14);
        // Touching down after a real jump: a puff of dust and a jolt.
        if (car.lastZ - car.lastGround > 10 && lift < 1) {
          const p = car.group.position;
          for (let i = 0; i < 14; i++) {
            const a = this.rand() * Math.PI * 2;
            this.smoke.spawn(
              p.x + Math.cos(a) * 10,
              car.ground + 2,
              p.z + Math.sin(a) * 10,
              Math.cos(a) * 60,
              10 + this.rand() * 15,
              Math.sin(a) * 60,
              this.smokeColor,
              9,
              0.7 + this.rand() * 0.4,
              0.4,
              22,
              car.ground
            );
          }
          car.shake = Math.max(car.shake, 0.25);
        }
      }
      car.lastZ = car.z;
      car.lastGround = car.ground;
      car.body.rotation.z = car.pitch;
      // A trick: a full barrel roll while it lasts.
      car.body.rotation.x = car.spin > 0 ? car.spin * Math.PI * 2 * Math.sign(car.lateral || 1) : 0;
      // A spin-out: it turns round twice on itself.
      // Drifting: the nose swings into the bend (well past where it's going), and a little hop as it starts.
      const yawWant = car.drift ? -Math.sign(car.drift) * (0.38 + 0.06 * (Math.abs(car.drift) - 1)) : 0;
      car.driftYaw += (yawWant - car.driftYaw) * ease(9);
      if (car.drift && !car.driftWas) car.hop = 1;
      car.driftWas = car.drift;
      car.hop = Math.max(0, car.hop - dt * 4);
      car.body.position.y = Math.sin(car.hop * Math.PI) * 4;
      car.body.rotation.y = car.out > 0 ? car.out * Math.PI * 4 : car.driftYaw;
      // The shield's bubble shimmers.
      if (car.bubble.visible) (car.bubble.material as THREE.MeshBasicMaterial).opacity = 0.22 + 0.1 * Math.sin(this.boxTime * 9);
      car.floor.rotation.z = car.groundPitch;
      car.floor.position.y = -lift;
      // The shadow spreads and fades the higher the car flies.
      const spread = 1 + Math.min(1, lift / 60) * 0.6;
      car.floor.scale.set(spread, 1, spread);
      car.shadow.opacity = 0.55 / (spread * spread);

      const decel = (car.lastForward - car.forward) / dt;
      car.lastForward = car.forward;
      const braking = car.forward > 20 && decel > 260 && lift < 1 ? 1 : 0;
      car.brake += (braking - car.brake) * ease(14);
      car.tail.color.copy(TAIL_OFF).lerp(TAIL_ON, car.brake);

      const p = car.group.position;
      const fx = Math.cos(car.heading);
      const fz = Math.sin(car.heading);
      const slip = Math.abs(car.lateral);
      if (slip > 55 && Math.abs(car.forward) > 60 && lift < 1) {
        car.smokeAcc += dt * Math.min(40, (slip - 40) * 0.35);
        // Rubber left on the road behind the rear wheels.
        const rot = Math.PI / 2 - car.heading;
        for (const side of [1, -1]) {
          this.skidMatrix.compose(
            new THREE.Vector3(p.x - fx * 11 - fz * side * 8, car.ground + ROAD_Y + 0.3, p.z - fz * 11 + fx * side * 8),
            new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot),
            new THREE.Vector3(1, 1, Math.max(1, (Math.abs(car.forward) * dt) / 5.5) * 1.3)
          );
          this.skids.setMatrixAt(this.skidNext, this.skidMatrix);
          this.skidNext = (this.skidNext + 1) % SKID_MARKS;
        }
        this.skids.instanceMatrix.needsUpdate = true;
        while (car.smokeAcc >= 1) {
          car.smokeAcc -= 1;
          for (const side of [1, -1]) {
            this.smoke.spawn(
              p.x - fx * 11 - fz * side * 9 + (this.rand() - 0.5) * 3,
              p.y + 2,
              p.z - fz * 11 + fx * side * 9 + (this.rand() - 0.5) * 3,
              -fx * 20 + (this.rand() - 0.5) * 18,
              6 + this.rand() * 8,
              -fz * 20 + (this.rand() - 0.5) * 18,
              this.smokeColor,
              7,
              0.9 + this.rand() * 0.5,
              0.32,
              16,
              car.ground
            );
          }
        }
      } else {
        car.smokeAcc = 0;
      }
      const tier = Math.abs(car.drift) - 1;
      if (car.drift && lift < 1) {
        car.driftAcc += dt * (30 + tier * 15);
        const color = tier >= 1 ? DRIFT_COLORS[tier - 1] : DRIFT_WHITE;
        // Tire smoke while it slides.
        if (this.rand() < dt * 30) {
          const side = this.rand() < 0.5 ? 1 : -1;
          this.smoke.spawn(
            p.x - fx * 12 - fz * side * 8,
            car.ground + 3,
            p.z - fz * 12 + fx * side * 8,
            -fx * 30 + (this.rand() - 0.5) * 20,
            12 + this.rand() * 10,
            -fz * 30 + (this.rand() - 0.5) * 20,
            this.smokeColor,
            8,
            0.8,
            0.45,
            20,
            car.ground
          );
        }
        while (car.driftAcc >= 1) {
          car.driftAcc -= 1;
          const side = this.rand() < 0.5 ? 1 : -1;
          const a = this.rand() * Math.PI * 2;
          this.sparks.spawn(
            p.x - fx * 12 - fz * side * 8,
            car.ground + 2,
            p.z - fz * 12 + fx * side * 8,
            Math.cos(a) * 40 - fx * 60,
            30 + this.rand() * 60,
            Math.sin(a) * 40 - fz * 60,
            color,
            2.6 + tier * 0.6 + this.rand() * 1.5,
            0.25 + this.rand() * 0.2,
            1,
            -2,
            car.ground
          );
        }
      } else {
        car.driftAcc = 0;
      }
      if (car.bump > 0 && this.rand() < 0.7) {
        const a = this.rand() * Math.PI * 2;
        this.sparks.spawn(
          p.x,
          p.y + 4,
          p.z,
          Math.cos(a) * 70,
          50 + this.rand() * 50,
          Math.sin(a) * 70,
          this.sparkColors[Math.floor(this.rand() * 3)],
          2.5,
          0.3,
          1,
          -2,
          car.ground
        );
      }
      // Boosting (faster than the engine alone can go): flames out of the exhausts.
      if (car.forward > MAX_SPEED * 1.06) {
        car.flameAcc += dt * 90;
        const back = CAR_LENGTH / 2 + 2;
        const up = p.y + 6 - Math.sin(car.pitch) * back;
        while (car.flameAcc >= 1) {
          car.flameAcc -= 1;
          for (const side of [1, -1]) {
            this.flames.spawn(
              p.x - fx * back - fz * side * 4.5,
              up,
              p.z - fz * back + fx * side * 4.5,
              car.forward * fx * 0.6 - fx * 120 + (this.rand() - 0.5) * 20,
              (this.rand() - 0.2) * 20,
              car.forward * fz * 0.6 - fz * 120 + (this.rand() - 0.5) * 20,
              car.flameColors[this.rand() < 0.15 ? 2 : Math.floor(this.rand() * 2)],
              5 + this.rand() * 3,
              0.12 + this.rand() * 0.1,
              0.95,
              -14,
              car.ground
            );
          }
        }
      } else {
        car.flameAcc = 0;
      }
      // At speed, specks rush past (more with a boost).
      const fast = car.forward / MAX_SPEED;
      if (fast > 0.7 && lift < 30) {
        const n = Math.min(6, dt * (fast > 1.05 ? 140 : 50) * (fast - 0.6));
        const count = Math.floor(n) + (this.rand() < n - Math.floor(n) ? 1 : 0);
        for (let i = 0; i < count; i++) {
          const ahead = 70 + this.rand() * 150;
          const side = (this.rand() - 0.5) * 120;
          this.wind.spawn(
            p.x + fx * ahead - fz * side,
            car.ground + 4 + this.rand() * 50,
            p.z + fz * ahead + fx * side,
            0,
            0,
            0,
            this.windColor,
            2.6 + this.rand() * 1.6,
            0.45,
            fast > 1.05 ? 0.85 : 0.55,
            0,
            car.ground
          );
        }
      }
      // In someone's wake: light streaks rush past along the car, more as the push charges.
      if (car.draft > 0.05) {
        car.draftAcc += dt * (20 + car.draft * 60);
        while (car.draftAcc >= 1) {
          car.draftAcc -= 1;
          const side = (this.rand() < 0.5 ? 1 : -1) * (10 + this.rand() * 10);
          const along = -10 + this.rand() * 40;
          this.wind.spawn(
            p.x + fx * along - fz * side,
            car.ground + 4 + this.rand() * 12,
            p.z + fz * along + fx * side,
            -fx * 320,
            0,
            -fz * 320,
            DRAFT_COLOR,
            2.2 + car.draft * 1.8,
            0.18,
            0.6 + car.draft * 0.4,
            0,
            car.ground
          );
        }
      } else {
        car.draftAcc = 0;
      }
      car.shake = Math.max(0, car.shake - dt);
    }
    this.smoke.update(dt);
    this.sparks.update(dt);
    this.flames.update(dt);
    this.wind.update(dt);
    this.confettiP.update(dt);
    if (this.arrows) this.arrows.offset.y -= dt * 2.2;

    if (this.clouds) this.clouds.rotation.y += dt * 0.004;
    if (this.snow && this.snowVel) {
      const pos = this.snow.geometry.attributes.position as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      const t = performance.now() / 1000;
      for (let i = 0; i < this.snowVel.length; i++) {
        arr[i * 3 + 1] -= this.snowVel[i] * dt;
        arr[i * 3] += Math.sin(t + i) * 6 * dt;
        if (arr[i * 3 + 1] < 0) arr[i * 3 + 1] += 520;
      }
      pos.needsUpdate = true;
    }
  }

  /** Draws one view per request (1 full, 2 side by side, 3–4 in a grid). */
  render(views: ViewRequest[], mode: CameraMode, dt: number) {
    this.adapt(dt);
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    if (!cw || !ch) return;
    const base = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    const dpr = (this.tv ? tvDpr(base, cw, ch) : base) * this.dprScale;
    if (Math.abs(this.renderer.getPixelRatio() - dpr) > 0.01) this.renderer.setPixelRatio(dpr);
    const size = this.renderer.getSize(this.size2);
    if (size.x !== cw || size.y !== ch) this.renderer.setSize(cw, ch, false);
    this.update(dt);

    const n = Math.max(1, views.length);
    const cols = n === 1 ? 1 : 2;
    const rows = n <= 2 ? 1 : 2;
    const vw = cw / cols;
    const vh = ch / rows;
    // Clear everything first: with 3 views the fourth quadrant stays empty.
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, cw, ch);
    this.renderer.clear();
    this.renderer.setScissorTest(n > 1);
    // One shadow map per frame, around every followed car (not one per view).
    if (this.shadows) {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y = 0, count = 0;
      for (const view of views) {
        const car = this.cars.get(view.key);
        if (!car) continue;
        const p = car.group.position;
        x0 = Math.min(x0, p.x);
        x1 = Math.max(x1, p.x);
        z0 = Math.min(z0, p.z);
        z1 = Math.max(z1, p.z);
        y += car.ground;
        count++;
      }
      if (count) {
        // In steps, so the shadows don't shimmer as the box breathes.
        const half = Math.min(900, Math.max(320, Math.ceil((Math.max(x1 - x0, z1 - z0) / 2 + 220) / 80) * 80));
        aimShadow(this.sun, (x0 + x1) / 2, y / count, (z0 + z1) / 2, half, this.sunDir);
        this.renderer.shadowMap.needsUpdate = true;
        this.shadowReady = true;
      } else if (!this.shadowReady) {
        // No car followed yet (the big screen's aerial view before the start): draw the shadow map once anyway.
        // Materials first drawn without it don't match it later, and WebGL then skips everything lit.
        aimShadow(this.sun, this.cx, 0, this.cz, 900, this.sunDir);
        this.renderer.shadowMap.needsUpdate = true;
        this.shadowReady = true;
      }
    }
    views.forEach((view, i) => {
      const x = (i % cols) * vw;
      const yTop = Math.floor(i / cols) * vh;
      const rig = this.rig(view.key);
      this.aim(rig, view.key, mode, dt, vw / vh);
      // Particles are sized in world units: convert for this view's height.
      const scale = (vh * dpr) / (2 * Math.tan((rig.camera.fov * Math.PI) / 360));
      this.smoke.setScale(scale);
      this.sparks.setScale(scale);
      this.flames.setScale(scale);
      this.wind.setScale(scale);
      this.confettiP.setScale(scale);
      // Name tags: not your own (it would float in front of the camera), fading out when a car is right ahead.
      for (const [key, car] of this.cars) {
        if (!car.label) continue;
        const d = car.group.position.distanceTo(rig.camera.position);
        car.label.visible = key !== view.key && d > 70;
        (car.label.material as THREE.SpriteMaterial).opacity = Math.min(1, (d - 70) / 90);
      }
      const fogFar = (this.scene.fog as THREE.Fog).far;
      const eye = rig.camera.position;
      for (const z of this.zones) {
        const sphere = z.userData.zone as THREE.Sphere;
        z.visible = eye.distanceTo(sphere.center) - sphere.radius < fogFar;
      }
      this.renderer.setViewport(x, ch - yTop - vh, vw, vh);
      this.renderer.setScissor(x, ch - yTop - vh, vw, vh);
      // Bloom only works on a full-canvas view: split screens draw plain.
      if (this.bloom && n === 1) this.bloom.render(rig.camera, dt);
      else this.renderer.render(this.scene, rig.camera);
    });
  }

  /**
   * Adaptive resolution: if frames get slow for a while, render fewer pixels;
   * if they're fast again, go back up. Keeps weak phones and big split screens smooth.
   */
  private adapt(dt: number) {
    if (dt <= 0 || dt >= 0.1) return;
    this.frameAvg += (dt - this.frameAvg) * 0.05;
    this.adaptClock += dt;
    if (this.adaptClock < 1.5) return;
    this.adaptClock = 0;
    const min = this.tv ? tvMinScale() : 0.6;
    if (this.dprScale < min) this.dprScale = min;
    if (this.frameAvg > 1 / 40 && this.dprScale > min) this.dprScale = Math.max(min, this.dprScale - 0.1);
    else if (this.frameAvg < 1 / 56 && this.dprScale < 1) this.dprScale = Math.min(1, this.dprScale + 0.05);
  }

  private rig(key: string): Rig {
    let rig = this.rigs.get(key);
    if (!rig) {
      rig = { camera: new THREE.PerspectiveCamera(68, 1, 2, 7500), pos: new THREE.Vector3(), look: new THREE.Vector3(), ready: false };
      this.rigs.set(key, rig);
    }
    return rig;
  }

  private aim(rig: Rig, key: string, mode: CameraMode, dt: number, aspect: number) {
    const car = this.cars.get(key);
    const cam = rig.camera;
    if (!car) {
      // Nothing to follow: a slow aerial orbit around the track.
      const a = performance.now() / 14000;
      const r = Math.max(900, this.worldW * 0.55);
      cam.position.set(this.cx + Math.cos(a) * r, r, this.cz + Math.sin(a) * r);
      cam.lookAt(this.cx, 0, this.cz);
      if (cam.aspect !== aspect || cam.fov !== 60) {
        cam.aspect = aspect;
        cam.fov = 60;
        cam.updateProjectionMatrix();
      }
      return;
    }
    const p = car.group.position;
    const h = car.heading;
    const fx = Math.cos(h);
    const fz = Math.sin(h);
    let pos: THREE.Vector3;
    let look: THREE.Vector3;
    if (mode === "cabina") {
      const tilt = Math.tan(car.pitch);
      pos = new THREE.Vector3(p.x + fx * 2, p.y + 15 + tilt * 2, p.z + fz * 2);
      look = new THREE.Vector3(p.x + fx * 80, p.y + 9 + tilt * 80, p.z + fz * 80);
    } else {
      // Behind and above, following the slope; in a jump it rises less than the car.
      const slope = Math.tan(car.groundPitch);
      const y = car.ground + (p.y - car.ground) * 0.6;
      pos = new THREE.Vector3(p.x - fx * 70, y + 30 - slope * 70, p.z - fz * 70);
      look = new THREE.Vector3(p.x + fx * 35, p.y + 8 + slope * 35, p.z + fz * 35);
    }
    if (!rig.ready || mode === "cabina") {
      rig.pos.copy(pos);
      rig.look.copy(look);
      rig.ready = true;
    } else {
      const k = 1 - Math.exp(-dt * 9);
      rig.pos.lerp(pos, k);
      rig.look.lerp(look, k);
    }
    cam.position.copy(rig.pos);
    if (car.shake > 0) {
      const s = car.shake * 3;
      cam.position.x += (this.rand() - 0.5) * s;
      cam.position.y += (this.rand() - 0.5) * s;
      cam.position.z += (this.rand() - 0.5) * s;
    }
    cam.lookAt(rig.look);
    // Wider the faster, and wider still with a boost.
    const fov = 66 + Math.min(22, (Math.abs(car.forward) / MAX_SPEED) * 14 + Math.max(0, car.forward / MAX_SPEED - 1) * 30);
    if (cam.aspect !== aspect || Math.abs(cam.fov - fov) > 0.1) {
      cam.aspect = aspect;
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
  }

  dispose() {
    this.disposed = true;
    disposeTree(this.scene);
    if (this.carGeo) for (const g of Object.values(this.carGeo)) g.dispose();
    this.bloom?.dispose();
    this.glow.dispose();
    this.renderer.dispose();
  }
}

// ---- A car on its own (the lobby's «Tu auto» preview) ----------------------------------

let previewGeo: CarGeometry | null = null;
let previewGlow: THREE.CanvasTexture | null = null;

/**
 * One car dressed with `look`, outside any race (the lobby's preview), its
 * nose toward +x and its wheels on y = 0, in the race's units (~34 long).
 * The geometry and glow are shared by every preview; `disposeCar` frees the rest.
 */
export function previewCar(look: CarLook): THREE.Object3D {
  previewGeo ??= carGeometry();
  previewGlow ??= glowTexture();
  return carMesh(previewGeo, look, false, previewGlow).group;
}

export function disposeCar(car: THREE.Object3D) {
  disposeTree(car);
}

function disposeTree(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    // Car geometry is shared by every car, disposed once by the scene.
    if (!m.geometry?.userData.shared) m.geometry?.dispose();
    const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : [];
    for (const mat of mats) {
      const map = (mat as THREE.MeshBasicMaterial).map;
      // The shared glow texture is disposed once, by the scene.
      if (map && map.name !== "glow") map.dispose();
      mat.dispose();
    }
  });
}
