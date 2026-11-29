/**
 * ¡Te vi, Talo!: the maps and their geometry. Pure, no Firebase or DOM, so
 * the rules, the bots and the tests share it.
 *
 * The world is a flat floor in meters, x to the right and y down (2D); the
 * 3D scene maps (x, y) to (x, 0, y). Walls and tall shelves block movement
 * and sight; low furniture (`mueble`) only blocks movement. Hiding spots are
 * of many kinds (`SPOTS`): inside a box, under a bed, behind a curtain, under
 * the rug… each with its own reach, room for people, how far you see from
 * inside and what may give you away up close. Every round lights a few of a
 * map's spots, picked from the round's seed (`activeContainers`), so the
 * good ones rotate. Maps, their spots and the pick are deterministic:
 * changing them changes every room's rounds.
 */

import { mulberry32 } from "./random";

export type WallKind = "pared" | "estante" | "mueble";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: WallKind;
  /** What low furniture looks like (drawing only). */
  look?: "lavarropas" | "butacas" | "tarima" | "mostrador" | "escritorio";
}

export type FloorKind = "madera" | "baldosa" | "moqueta" | "cemento" | "escenario" | "alfombra";

export interface Floor {
  x: number;
  y: number;
  w: number;
  h: number;
  f: FloorKind;
}

export type SpotKind =
  | "caja"
  | "cofre"
  | "regalo"
  | "cesto"
  | "tambor"
  | "casita"
  | "barril"
  | "ropero"
  | "cama"
  | "mesa"
  | "sillon"
  | "cortina"
  | "perchero"
  | "alfombra"
  | "ropa"
  | "planta"
  | "banera"
  | "escenario";

/** What gives someone away up close: feet under a curtain, a bulge, a silhouette. */
export type Tell = "" | "pies" | "bulto" | "silueta";

export interface SpotInfo {
  label: string;
  /** The seeker's button near it. */
  verb: string;
  /** People that fit in it. */
  cap: number;
  /** How far you see from inside. */
  peek: number;
  tell: Tell;
  /** How close (with sight) the tell shows. */
  tellR: number;
  /** Footprint: a circle of radius r (rect spots give w × h on the map). */
  r: number;
  /** Blocks walking (a rug or a trapdoor doesn't). */
  solid: boolean;
}

export const SPOTS: Record<SpotKind, SpotInfo> = {
  caja: { label: "Caja de cartón", verb: "Abrir", cap: 1, peek: 5, tell: "", tellR: 0, r: 0.55, solid: true },
  cofre: { label: "Baúl", verb: "Abrir", cap: 1, peek: 5, tell: "", tellR: 0, r: 0.55, solid: true },
  regalo: { label: "Regalo gigante", verb: "Abrir", cap: 1, peek: 5, tell: "", tellR: 0, r: 0.55, solid: true },
  cesto: { label: "Canasto", verb: "Abrir", cap: 1, peek: 5, tell: "", tellR: 0, r: 0.55, solid: true },
  tambor: { label: "Tambor", verb: "Abrir", cap: 1, peek: 5, tell: "", tellR: 0, r: 0.55, solid: true },
  casita: { label: "Casita de muñecas", verb: "Abrir", cap: 1, peek: 5, tell: "", tellR: 0, r: 0.55, solid: true },
  barril: { label: "Barril de pelotas", verb: "Abrir", cap: 1, peek: 5, tell: "", tellR: 0, r: 0.55, solid: true },
  ropero: { label: "Ropero", verb: "Abrir", cap: 2, peek: 4, tell: "", tellR: 0, r: 0.6, solid: true },
  cama: { label: "Debajo de la cama", verb: "Mirar debajo", cap: 2, peek: 4, tell: "", tellR: 0, r: 0.9, solid: true },
  mesa: { label: "Debajo de la mesa", verb: "Levantar el mantel", cap: 2, peek: 5, tell: "", tellR: 0, r: 0.8, solid: true },
  sillon: { label: "Detrás del sillón", verb: "Mirar detrás", cap: 1, peek: 6, tell: "silueta", tellR: 1.8, r: 0.7, solid: true },
  cortina: { label: "Detrás de la cortina", verb: "Correr la cortina", cap: 1, peek: 7, tell: "pies", tellR: 2.6, r: 0.45, solid: true },
  perchero: { label: "Entre la ropa del perchero", verb: "Revisar la ropa", cap: 1, peek: 6, tell: "pies", tellR: 2.6, r: 0.55, solid: true },
  alfombra: { label: "Bajo la alfombra", verb: "Levantar la alfombra", cap: 1, peek: 3, tell: "bulto", tellR: 3.5, r: 0.9, solid: false },
  ropa: { label: "En la pila de ropa", verb: "Revolver la ropa", cap: 1, peek: 4, tell: "bulto", tellR: 2, r: 0.6, solid: true },
  planta: { label: "Detrás de la planta", verb: "Mirar detrás", cap: 1, peek: 8, tell: "silueta", tellR: 2.2, r: 0.5, solid: true },
  banera: { label: "En la bañera", verb: "Correr la cortina", cap: 2, peek: 4, tell: "", tellR: 0, r: 0.8, solid: true },
  escenario: { label: "Bajo la trampilla", verb: "Abrir la trampilla", cap: 3, peek: 4, tell: "", tellR: 0, r: 0.8, solid: false },
};

export interface Container {
  x: number;
  y: number;
  kind: SpotKind;
  /** Rectangular spots (beds, tables…): width and height on the map. */
  w?: number;
  h?: number;
}

export interface TeviMap {
  id: string;
  name: string;
  /** One line for the lobby and the room settings. */
  hint: string;
  w: number;
  h: number;
  walls: Box[];
  floors: Floor[];
  containers: Container[];
  /** Where the seeker counts and the hiders start around it. */
  start: { x: number; y: number };
  /** How many spots light up per round (min–max). */
  active: [number, number];
  /** Seconds of seeking when the room leaves it to the map. */
  seek: number;
  /** Stars out at once (Estrellitas). */
  stars: number;
  /** Colors: page behind the map, walls and their stripe. */
  theme: { bg: string; wall: string; trim: string };
}

/** Body radius of a talo. */
export const BODY_R = 0.35;
/** How close to a spot's edge you can use it. */
export const REACH_GAP = 1.0;
/** Wall thickness. */
const T = 0.3;

export const spotInfo = (c: Container) => SPOTS[c.kind];
export const isRect = (c: Container) => c.w !== undefined && c.h !== undefined;

/** Distance from a point to a spot's outline (0 inside it). */
export function spotDist(c: Container, x: number, y: number): number {
  if (isRect(c)) {
    const dx = Math.max(Math.abs(x - c.x) - c.w! / 2, 0);
    const dy = Math.max(Math.abs(y - c.y) - c.h! / 2, 0);
    return Math.hypot(dx, dy);
  }
  return Math.max(0, Math.hypot(x - c.x, y - c.y) - SPOTS[c.kind].r);
}

/** The outer size of a spot (for drawing): half extents. */
export function spotHalf(c: Container): [number, number] {
  if (isRect(c)) return [c.w! / 2, c.h! / 2];
  const r = SPOTS[c.kind].r;
  return [r, r];
}

// ---- Building maps --------------------------------------------------------------

/** A horizontal wall from x0 to x1 at y, with door gaps ([center, width]). */
function hwall(x0: number, x1: number, y: number, doors: [number, number][] = [], kind: WallKind = "pared"): Box[] {
  const out: Box[] = [];
  let x = x0;
  for (const [c, w] of [...doors].sort((a, b) => a[0] - b[0])) {
    if (c - w / 2 > x) out.push({ x, y: y - T / 2, w: c - w / 2 - x, h: T, kind });
    x = c + w / 2;
  }
  if (x1 > x) out.push({ x, y: y - T / 2, w: x1 - x, h: T, kind });
  return out;
}

function vwall(y0: number, y1: number, x: number, doors: [number, number][] = [], kind: WallKind = "pared"): Box[] {
  return hwall(y0, y1, x, doors, kind).map((b) => ({ x: b.y, y: b.x, w: b.h, h: b.w, kind }));
}

const box = (x: number, y: number, w: number, h: number, kind: WallKind, look?: Box["look"]): Box => (look ? { x, y, w, h, kind, look } : { x, y, w, h, kind });

// La Juguetería: a toy store, mirrored left and right.
const J_W = 26;
const J_H = 18;
const J_LEFT: Box[] = [box(3, 3, 5, 0.8, "estante"), box(3, 14.2, 5, 0.8, "estante"), box(3, 7, 0.8, 4, "estante"), box(9, 5.5, 0.8, 2.5, "estante"), box(9, 10, 0.8, 2.5, "estante")];
const J_SPOTS: Container[] = [
  { x: 1.2, y: 1.2, kind: "cofre" },
  { x: 5.5, y: 2.2, kind: "caja" },
  { x: 5.5, y: 4.6, kind: "regalo" },
  { x: 1.2, y: 9, kind: "cesto" },
  { x: 4.6, y: 9, kind: "tambor" },
  { x: 1.2, y: 16.8, kind: "casita" },
  { x: 5.5, y: 13.4, kind: "caja" },
  { x: 5.5, y: 15.8, kind: "barril" },
  { x: 10.6, y: 6.8, kind: "ropero" },
  { x: 8.2, y: 11.2, kind: "regalo" },
];
const J_MIRROR: Partial<Record<SpotKind, SpotKind>> = { cofre: "casita", casita: "cofre", cesto: "barril", barril: "cesto", tambor: "caja" };

export const JUGUETERIA: TeviMap = {
  id: "jugueteria",
  name: "La Juguetería",
  hint: "Una tienda de juguetes: estanterías, cajas, baúles y regalos gigantes.",
  w: J_W,
  h: J_H,
  walls: [...J_LEFT, ...J_LEFT.map((b) => ({ ...b, x: J_W - b.x - b.w })), box(11.8, 4.4, 2.4, 0.8, "estante"), box(11.8, 12.8, 2.4, 0.8, "estante")],
  floors: [{ x: 0, y: 0, w: J_W, h: J_H, f: "madera" }],
  containers: [...J_SPOTS, ...J_SPOTS.map((c) => ({ x: J_W - c.x, y: c.y, kind: J_MIRROR[c.kind] ?? c.kind }))],
  start: { x: J_W / 2, y: J_H / 2 },
  active: [12, 14],
  seek: 80,
  stars: 6,
  theme: { bg: "#2A2140", wall: "#BFA8F0", trim: "#FFD400" },
};

// La Casa: two bedrooms, a bathroom, a hallway, living room, kitchen and laundry.
export const CASA: TeviMap = {
  id: "casa",
  name: "La Casa",
  hint: "Una casa entera: dormitorios, baño, living, cocina y lavadero. Camas, roperos, cortinas y alfombras.",
  w: 42,
  h: 28,
  walls: [
    ...hwall(0, 42, 12, [
      [6, 1.8],
      [18, 1.8],
      [30, 2],
    ]),
    ...hwall(0, 42, 16, [
      [5, 3],
      [26, 2],
      [37, 1.8],
    ]),
    ...vwall(0, 12, 14),
    ...vwall(0, 12, 22),
    ...vwall(16, 28, 20, [[22, 2]]),
    ...vwall(16, 28, 32, [[24, 1.8]]),
    box(9.5, 0.2, 2.5, 0.8, "mueble", "escritorio"),
    box(22.5, 27.2, 8, 0.7, "mueble", "mostrador"),
    box(14.3, 0.2, 1.2, 0.7, "mueble", "mostrador"),
  ],
  floors: [
    { x: 0, y: 0, w: 14, h: 12, f: "moqueta" },
    { x: 14, y: 0, w: 8, h: 12, f: "baldosa" },
    { x: 22, y: 0, w: 20, h: 12, f: "madera" },
    { x: 0, y: 12, w: 42, h: 4, f: "madera" },
    { x: 0, y: 16, w: 20, h: 12, f: "madera" },
    { x: 20, y: 16, w: 12, h: 12, f: "baldosa" },
    { x: 32, y: 16, w: 10, h: 12, f: "cemento" },
  ],
  containers: [
    // Bedroom one.
    { x: 2.2, y: 1.7, kind: "cama", w: 1.6, h: 2.2 },
    { x: 12.9, y: 1.1, kind: "ropero" },
    { x: 7, y: 7, kind: "alfombra" },
    { x: 0.6, y: 8, kind: "cortina" },
    { x: 1.3, y: 10.8, kind: "caja" },
    { x: 12.8, y: 10.8, kind: "planta" },
    { x: 7, y: 1.1, kind: "cofre" },
    // Bathroom.
    { x: 18.4, y: 1.3, kind: "banera", w: 3, h: 1.3 },
    { x: 15.2, y: 10.8, kind: "cesto" },
    { x: 20.7, y: 10.7, kind: "ropa" },
    // The kids' bedroom.
    { x: 24.3, y: 1.7, kind: "cama", w: 1.6, h: 2.2 },
    { x: 29, y: 1.7, kind: "cama", w: 1.6, h: 2.2 },
    { x: 41.1, y: 5, kind: "ropero" },
    { x: 35, y: 1.1, kind: "cofre" },
    { x: 32, y: 7, kind: "alfombra" },
    { x: 41.4, y: 10.2, kind: "cortina" },
    { x: 23.2, y: 10.8, kind: "planta" },
    { x: 36.5, y: 10.6, kind: "casita" },
    // Hallway.
    { x: 0.9, y: 14, kind: "planta" },
    { x: 41.1, y: 14, kind: "ropero" },
    // Living room.
    { x: 6, y: 21, kind: "sillon", w: 3.2, h: 1 },
    { x: 13.5, y: 22, kind: "mesa", w: 2.6, h: 1.4 },
    { x: 6, y: 24.6, kind: "alfombra" },
    { x: 0.6, y: 20, kind: "cortina" },
    { x: 18.5, y: 17.4, kind: "regalo" },
    { x: 1.2, y: 27, kind: "planta" },
    // Kitchen.
    { x: 26, y: 21.5, kind: "mesa", w: 2.4, h: 1.4 },
    { x: 31, y: 17.3, kind: "caja" },
    { x: 21.2, y: 17.3, kind: "cesto" },
    // Laundry.
    { x: 35, y: 26.8, kind: "ropa" },
    { x: 37.5, y: 20, kind: "cortina" },
    { x: 41, y: 27, kind: "cesto" },
    { x: 33.3, y: 17.3, kind: "barril" },
  ],
  start: { x: 21, y: 14 },
  active: [18, 22],
  seek: 110,
  stars: 10,
  theme: { bg: "#1F2A33", wall: "#F2E6D0", trim: "#FF7A1A" },
};

// La Lavandería: rows of washing machines, sheets drying, folding tables.
export const LAVANDERIA: TeviMap = {
  id: "lavanderia",
  name: "La Lavandería",
  hint: "Torres de lavarropas, sábanas colgadas y montañas de ropa: ideal para el bulto escondido.",
  w: 30,
  h: 20,
  walls: [
    box(3, 3, 0.8, 5, "estante"),
    box(26.2, 3, 0.8, 5, "estante"),
    box(3, 12, 0.8, 5, "estante"),
    box(26.2, 12, 0.8, 5, "estante"),
    box(7, 0.2, 16, 1, "mueble", "lavarropas"),
    box(7, 18.8, 16, 1, "mueble", "lavarropas"),
    // Washers with dryers on top: tall, they block the view.
    box(8, 9.5, 5, 1, "estante", "lavarropas"),
    box(17, 9.5, 5, 1, "estante", "lavarropas"),
    box(18, 4, 1, 3, "estante", "lavarropas"),
    box(11, 12.5, 1, 3, "estante", "lavarropas"),
  ],
  floors: [{ x: 0, y: 0, w: 30, h: 20, f: "baldosa" }],
  containers: [
    { x: 15, y: 5, kind: "mesa", w: 3, h: 1.4 },
    { x: 15, y: 15, kind: "mesa", w: 3, h: 1.4 },
    { x: 7.5, y: 10, kind: "cortina" },
    { x: 22.5, y: 10, kind: "cortina" },
    { x: 15, y: 12.4, kind: "cortina" },
    { x: 1.2, y: 1.2, kind: "cesto" },
    { x: 28.8, y: 1.2, kind: "cesto" },
    { x: 1.2, y: 18.8, kind: "cesto" },
    { x: 28.8, y: 18.8, kind: "cesto" },
    { x: 8.5, y: 6, kind: "ropa" },
    { x: 21.5, y: 14, kind: "ropa" },
    { x: 9, y: 15.5, kind: "ropa" },
    { x: 21, y: 5, kind: "ropa" },
    { x: 0.8, y: 10, kind: "ropero" },
    { x: 29.2, y: 10, kind: "ropero" },
    { x: 19.5, y: 2.3, kind: "caja" },
    { x: 10.5, y: 2.3, kind: "barril" },
    { x: 10.5, y: 17.7, kind: "caja" },
  ],
  start: { x: 15, y: 7.6 },
  active: [14, 15],
  seek: 90,
  stars: 7,
  theme: { bg: "#1A2B36", wall: "#9FD8F0", trim: "#2D5BFF" },
};

// El Teatro: a stage with wings and backstage, rows of seats, and the lobby.
const SEAT_ROWS = [11.6, 13.4, 15.2, 17];
export const TEATRO: TeviMap = {
  id: "teatro",
  name: "El Teatro",
  hint: "Telones, percheros de disfraces, butacas y una trampilla en el escenario donde caben tres.",
  w: 40,
  h: 26,
  walls: [
    ...hwall(9, 31, 3, [
      [14, 1.8],
      [26, 1.8],
    ]),
    box(6, 9, 28, 0.4, "mueble", "tarima"),
    ...SEAT_ROWS.flatMap((y) => [box(7, y, 11.5, 0.55, "mueble", "butacas"), box(21.5, y, 11.5, 0.55, "mueble", "butacas")]),
    ...hwall(0, 40, 20, [
      [6, 2.4],
      [20, 3],
      [34, 2.4],
    ]),
    box(0.3, 4, 0.8, 3, "estante"),
    box(38.9, 4, 0.8, 3, "estante"),
  ],
  floors: [
    { x: 0, y: 0, w: 40, h: 3, f: "cemento" },
    { x: 0, y: 3, w: 40, h: 6.2, f: "escenario" },
    { x: 0, y: 9.2, w: 40, h: 10.8, f: "alfombra" },
    { x: 0, y: 20, w: 40, h: 6, f: "baldosa" },
  ],
  containers: [
    { x: 20, y: 6, kind: "escenario" },
    { x: 6.6, y: 5.5, kind: "cortina" },
    { x: 33.4, y: 5.5, kind: "cortina" },
    { x: 11, y: 1.3, kind: "perchero" },
    { x: 29, y: 1.3, kind: "perchero" },
    { x: 20, y: 1.2, kind: "cofre" },
    { x: 16.6, y: 1.3, kind: "caja" },
    { x: 3, y: 1.6, kind: "mesa", w: 2.4, h: 1.2 },
    { x: 37, y: 1.6, kind: "ropa" },
    { x: 3, y: 10.6, kind: "tambor" },
    { x: 37, y: 10.6, kind: "barril" },
    { x: 1, y: 25, kind: "planta" },
    { x: 39, y: 25, kind: "planta" },
    { x: 12, y: 25.2, kind: "ropero" },
    { x: 20, y: 23.5, kind: "alfombra" },
    { x: 28, y: 24.6, kind: "sillon", w: 3, h: 1 },
    { x: 37, y: 21.5, kind: "caja" },
    { x: 0.6, y: 22.6, kind: "cortina" },
    { x: 8, y: 22, kind: "regalo" },
  ],
  start: { x: 20, y: 10.4 },
  active: [15, 17],
  seek: 100,
  stars: 8,
  theme: { bg: "#2B1A24", wall: "#B84A62", trim: "#FFD400" },
};

export const MAPS: Record<string, TeviMap> = { jugueteria: JUGUETERIA, casa: CASA, lavanderia: LAVANDERIA, teatro: TEATRO };
export const MAP_IDS = Object.keys(MAPS);
export const getMap = (id: string | undefined): TeviMap => MAPS[id ?? ""] ?? JUGUETERIA;

/** A map for the round: the one asked for, or one from the seed ("azar"). */
export function pickMap(choice: string, seed: number): string {
  if (MAPS[choice]) return choice;
  return MAP_IDS[Math.abs(seed >> 3) % MAP_IDS.length];
}

/** How many spots are lit this round, from the seed. */
export function activeCount(map: TeviMap, seed: number): number {
  const [lo, hi] = map.active;
  return lo + (Math.abs(seed) % (hi - lo + 1));
}

/** The spots usable this round (indexes into `map.containers`), the same on every client. */
export function activeContainers(map: TeviMap, seed: number): number[] {
  const rnd = mulberry32(seed ^ 0x5eed);
  const ids = map.containers.map((_, i) => i);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return ids.slice(0, Math.min(ids.length, activeCount(map, seed))).sort((a, b) => a - b);
}

/** The round's special spot: a lit one-person spot with nothing that gives you away (−1 = none). */
export function specialSpot(map: TeviMap, seed: number, active: number[]): number {
  const ok = active.filter((ci) => {
    const s = SPOTS[map.containers[ci].kind];
    return s.cap === 1 && !s.tell && s.solid;
  });
  if (!ok.length) return -1;
  return ok[Math.floor(mulberry32(seed ^ 0x57a7)() * ok.length)];
}

// ---- Sight ---------------------------------------------------------------------

export const blocksSight = (b: Box) => b.kind !== "mueble";

/** Whether the segment a→b crosses a box (slab test). */
function segmentHitsBox(ax: number, ay: number, bx: number, by: number, b: Box): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number) => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  return clip(-dx, ax - b.x) && clip(dx, b.x + b.w - ax) && clip(-dy, ay - b.y) && clip(dy, b.y + b.h - ay) && t0 <= t1;
}

/** Clear line between two points (walls and shelves block it; low furniture doesn't). */
export function lineOfSight(map: TeviMap, ax: number, ay: number, bx: number, by: number): boolean {
  for (const s of map.walls) if (blocksSight(s) && segmentHitsBox(ax, ay, bx, by, s)) return false;
  return true;
}

/** Whether a viewer at (vx, vy) sees (x, y): within `radius` and in line of sight. */
export function sees(map: TeviMap, vx: number, vy: number, x: number, y: number, radius: number): boolean {
  const d = Math.hypot(x - vx, y - vy);
  return d <= radius && lineOfSight(map, vx, vy, x, y);
}

/** Distance along a ray from (x, y) at angle a to the first sight blocker or the edge, up to `max`. */
export function rayLength(map: TeviMap, x: number, y: number, a: number, max: number): number {
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  let best = max;
  if (dx > 1e-9) best = Math.min(best, (map.w - x) / dx);
  if (dx < -1e-9) best = Math.min(best, -x / dx);
  if (dy > 1e-9) best = Math.min(best, (map.h - y) / dy);
  if (dy < -1e-9) best = Math.min(best, -y / dy);
  for (const b of map.walls) {
    if (!blocksSight(b)) continue;
    let t0 = 0;
    let t1 = best;
    const axes: [number, number, number, number][] = [
      [dx, x, b.x, b.x + b.w],
      [dy, y, b.y, b.y + b.h],
    ];
    let hit = true;
    for (const [d, p, lo, hi] of axes) {
      if (Math.abs(d) < 1e-9) {
        if (p < lo || p > hi) {
          hit = false;
          break;
        }
        continue;
      }
      let ta = (lo - p) / d;
      let tb = (hi - p) / d;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
      if (t0 > t1) {
        hit = false;
        break;
      }
    }
    if (hit && t0 >= 0 && t0 < best) best = t0;
  }
  return Math.max(0, best);
}

/** The visibility polygon around a viewer (a fan of `rays` points), for the fog. */
export function sightPolygon(map: TeviMap, x: number, y: number, radius: number, rays = 120): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < rays; i++) {
    const a = (i / rays) * Math.PI * 2;
    const r = rayLength(map, x, y, a, radius);
    out.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r });
  }
  return out;
}

// ---- Movement ------------------------------------------------------------------

function pushOutOfBox(x: number, y: number, r: number, b: { x: number; y: number; w: number; h: number }): [number, number] {
  const cx = Math.max(b.x, Math.min(x, b.x + b.w));
  const cy = Math.max(b.y, Math.min(y, b.y + b.h));
  const dx = x - cx;
  const dy = y - cy;
  const d = Math.hypot(dx, dy);
  if (d >= r) return [x, y];
  if (d > 1e-6) return [cx + (dx / d) * r, cy + (dy / d) * r];
  // The center is inside: out through the nearest side.
  const out = [
    [x - b.x, -1, 0],
    [b.x + b.w - x, 1, 0],
    [y - b.y, 0, -1],
    [b.y + b.h - y, 0, 1],
  ].sort((p, q) => p[0] - q[0])[0];
  return [x + out[1] * (out[0] + r), y + out[2] * (out[0] + r)];
}

/** Pushes a body of radius r at (x, y) out of every wall, the given solid spots and the edges. */
export function resolve(map: TeviMap, x: number, y: number, r: number, solidContainers: number[]): [number, number] {
  for (let pass = 0; pass < 3; pass++) {
    for (const b of map.walls) [x, y] = pushOutOfBox(x, y, r, b);
    for (const i of solidContainers) {
      const c = map.containers[i];
      if (!SPOTS[c.kind].solid) continue;
      if (isRect(c)) {
        [x, y] = pushOutOfBox(x, y, r, { x: c.x - c.w! / 2, y: c.y - c.h! / 2, w: c.w!, h: c.h! });
        continue;
      }
      const dx = x - c.x;
      const dy = y - c.y;
      const d = Math.hypot(dx, dy);
      const min = r + SPOTS[c.kind].r;
      if (d >= min) continue;
      const k = d > 1e-6 ? min / d : 1;
      x = c.x + (d > 1e-6 ? dx * k : min);
      y = c.y + (d > 1e-6 ? dy * k : 0);
    }
    x = Math.max(r, Math.min(map.w - r, x));
    y = Math.max(r, Math.min(map.h - r, y));
  }
  return [x, y];
}

/** Whether a body fits at (x, y) without touching anything. */
export function freeAt(map: TeviMap, x: number, y: number, r: number, solidContainers: number[]): boolean {
  const [rx, ry] = resolve(map, x, y, r, solidContainers);
  return Math.abs(rx - x) < 1e-4 && Math.abs(ry - y) < 1e-4;
}

/** A free spot next to a spot (to step out of it), preferring direction (dx, dy). */
export function exitSpot(map: TeviMap, ci: number, dx: number, dy: number, solid: number[]): [number, number] {
  const c = map.containers[ci];
  const [hw, hh] = spotHalf(c);
  const base = Math.atan2(dy, dx);
  const others = solid.filter((s) => s !== ci);
  const blockers = SPOTS[c.kind].solid ? [...others, ci] : others;
  for (const extra of [0.12, 0.5, 1]) {
    for (let k = 0; k < 16; k++) {
      const a = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Out to the outline along that direction, then a body further.
      const toEdge = isRect(c) ? Math.min(Math.abs(ca) > 1e-6 ? hw / Math.abs(ca) : Infinity, Math.abs(sa) > 1e-6 ? hh / Math.abs(sa) : Infinity) : hw;
      const reach = toEdge + BODY_R + extra;
      const x = c.x + ca * reach;
      const y = c.y + sa * reach;
      if (freeAt(map, x, y, BODY_R, blockers)) return [x, y];
    }
  }
  return resolve(map, c.x + hw + BODY_R + 0.2, c.y, BODY_R, blockers);
}

// ---- Navigation (bots) ----------------------------------------------------------

export const CELL = 0.5;

export interface NavGrid {
  cols: number;
  rows: number;
  /** 1 = a body can stand at the cell's center. */
  open: Uint8Array;
}

const navCache = new Map<string, NavGrid>();

/** Cells a body can stand on (every solid spot counts, lit or not). */
export function navGrid(map: TeviMap): NavGrid {
  const hit = navCache.get(map.id);
  if (hit) return hit;
  const cols = Math.round(map.w / CELL);
  const rows = Math.round(map.h / CELL);
  const open = new Uint8Array(cols * rows);
  const all = map.containers.map((_, i) => i);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      open[r * cols + c] = freeAt(map, (c + 0.5) * CELL, (r + 0.5) * CELL, BODY_R + 0.05, all) ? 1 : 0;
    }
  }
  const g = { cols, rows, open };
  // Pockets nobody can walk into (a corner closed by furniture) don't count.
  const reach = distanceField(g, [nearestOpen(g, map.start.x, map.start.y)]);
  for (let i = 0; i < open.length; i++) if (open[i] && !Number.isFinite(reach[i])) open[i] = 0;
  navCache.set(map.id, g);
  return g;
}

export const cellOf = (g: NavGrid, x: number, y: number) => {
  const c = Math.max(0, Math.min(g.cols - 1, Math.floor(x / CELL)));
  const r = Math.max(0, Math.min(g.rows - 1, Math.floor(y / CELL)));
  return r * g.cols + c;
};
export const cellCenter = (g: NavGrid, i: number): [number, number] => [((i % g.cols) + 0.5) * CELL, (Math.floor(i / g.cols) + 0.5) * CELL];

/** The nearest open cell to a point (for targets that sit on solid things). */
export function nearestOpen(g: NavGrid, x: number, y: number): number {
  const start = cellOf(g, x, y);
  if (g.open[start]) return start;
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < g.open.length; i++) {
    if (!g.open[i]) continue;
    const [cx, cy] = cellCenter(g, i);
    const d = (cx - x) ** 2 + (cy - y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Distances (in cells, 8-way with √2 diagonals, no corner cutting) from a set of open cells. */
export function distanceField(g: NavGrid, sources: number[]): Float32Array {
  const dist = new Float32Array(g.open.length).fill(Infinity);
  const queue: number[] = [];
  for (const s of sources) {
    if (s < 0 || !g.open[s]) continue;
    dist[s] = 0;
    queue.push(s);
  }
  const steps: [number, number, number][] = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
    [-1, 1, Math.SQRT2],
    [-1, -1, Math.SQRT2],
  ];
  let head = 0;
  while (head < queue.length) {
    const i = queue[head++];
    const c = i % g.cols;
    const r = Math.floor(i / g.cols);
    for (const [dc, dr, w] of steps) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= g.cols || nr >= g.rows) continue;
      const j = nr * g.cols + nc;
      if (!g.open[j]) continue;
      if (dc && dr && (!g.open[r * g.cols + nc] || !g.open[nr * g.cols + c])) continue;
      const nd = dist[i] + w;
      if (nd < dist[j] - 1e-6) {
        dist[j] = nd;
        queue.push(j);
      }
    }
  }
  return dist;
}

const fieldCache = new Map<string, Float32Array>();

/** The open cell a bot walks to to use a spot: the nearest one to its center within reach. */
export function approachCell(map: TeviMap, ci: number): number {
  const g = navGrid(map);
  const c = map.containers[ci];
  return nearestOpen(g, c.x, c.y);
}

/** Distance field toward a spot's side (cached per map and spot). */
export function fieldToContainer(map: TeviMap, ci: number): Float32Array {
  const key = `${map.id}:${ci}`;
  const hit = fieldCache.get(key);
  if (hit) return hit;
  const f = distanceField(navGrid(map), [approachCell(map, ci)]);
  fieldCache.set(key, f);
  return f;
}

/** Distance field toward a point (not cached: points move). */
export function fieldToPoint(map: TeviMap, x: number, y: number): Float32Array {
  const g = navGrid(map);
  return distanceField(g, [nearestOpen(g, x, y)]);
}

/**
 * Which way to walk down a distance field from (x, y): a unit vector toward
 * the best cell two steps ahead, or [0, 0] when already there.
 */
export function stepDown(map: TeviMap, field: Float32Array, x: number, y: number): [number, number] {
  const g = navGrid(map);
  let i = cellOf(g, x, y);
  if (!g.open[i]) i = nearestOpen(g, x, y);
  if (field[i] === 0) return [0, 0];
  let target = i;
  for (let hop = 0; hop < 2; hop++) {
    const c = target % g.cols;
    const r = Math.floor(target / g.cols);
    let best = target;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const nc = c + dc;
        const nr = r + dr;
        if (nc < 0 || nr < 0 || nc >= g.cols || nr >= g.rows) continue;
        const j = nr * g.cols + nc;
        if (dc && dr && (!g.open[r * g.cols + nc] || !g.open[nr * g.cols + c])) continue;
        if (field[j] < field[best]) best = j;
      }
    }
    if (best === target) break;
    target = best;
  }
  const [tx, ty] = cellCenter(g, target);
  const dx = tx - x;
  const dy = ty - y;
  const d = Math.hypot(dx, dy);
  return d < 0.05 ? [0, 0] : [dx / d, dy / d];
}

/** Path length (meters) from a point to a field's source. */
export function fieldDistance(map: TeviMap, field: Float32Array, x: number, y: number): number {
  const g = navGrid(map);
  let i = cellOf(g, x, y);
  if (!g.open[i]) i = nearestOpen(g, x, y);
  return field[i] * CELL;
}

/** A random open cell for star i of a round (its `gen`-th time out), away from the middle. */
export function starAt(map: TeviMap, seed: number, i: number, gen: number): { x: number; y: number } {
  const g = navGrid(map);
  const rnd = mulberry32((seed ^ (i * 7919 + 1)) + gen * 104729);
  for (let k = 0; k < 200; k++) {
    const c = Math.floor(rnd() * g.open.length);
    if (!g.open[c]) continue;
    const [x, y] = cellCenter(g, c);
    if (Math.hypot(x - map.start.x, y - map.start.y) < 4) continue;
    return { x, y };
  }
  return { x: map.start.x + 4, y: map.start.y };
}
