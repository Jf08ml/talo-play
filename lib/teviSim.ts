/**
 * ¡Te vi, Talo!: timing, movement, what each role may see, the sonar and the
 * bots. Pure (no Firebase, no DOM).
 *
 * Visibility is the heart of the game: `seekerObservation` and
 * `hiderObservation` build the only facts a bot of that role gets, the same
 * facts its human counterpart sees on screen (a talo outside a container in
 * line of sight, containers that rustle where you can see them, your own
 * sonar's hint). A bot never reads who is inside a container.
 */

import {
  BODY_R,
  REACH_GAP,
  SPOTS,
  exitSpot,
  fieldDistance,
  fieldToContainer,
  fieldToPoint,
  lineOfSight,
  navGrid,
  resolve,
  sees,
  spotDist,
  stepDown,
  cellCenter,
  type TeviMap,
} from "./teviMap";
import { mulberry32 } from "./random";

// ---- Timing (ms) -------------------------------------------------------------

/** Between the start and the hiding phase, so every phone has loaded the scene. */
export const PREP_MS = 2500;
export const HIDE_MS = 12_000;
/** Seconds of seeking a room may pick (0 = what the map says). */
export const SEEK_OPTIONS = [0, 60, 80, 100, 120] as const;
export const REVEAL_MS = 10_000;
/** The seeker after opening an empty spot, and after biting a decoy. */
export const CONFUSE_MS = 1100;
export const DECOY_CONFUSE_MS = 1800;
export const SONAR_COOLDOWN_MS = 15_000;
export const SONAR_SHOW_MS = 4500;
/** Anti-camping (a room option): a spot with the same hider this long starts to rustle. */
export const ANTICAMP_MS = 40_000;
/** A player away this long is played by a bot until they come back. */
export const GONE_MS = 15_000;
/** Again into a spot after leaving one. */
export const REHIDE_MS = 1500;
/** Holding the stick this long (pushed) gets you out of a spot. */
export const EXIT_HOLD_MS = 220;
export const NEAR_COOLDOWN_MS = 6000;
/** Contagio: a found hider stands up to seek this long after. */
export const INFECT_MS = 2500;
/** Huellas: footprints last this long. */
export const PRINT_MS = 7000;
/** Estrellitas: a taken star comes back (elsewhere) this long after. */
export const STAR_RESPAWN_MS = 12_000;
/** The special spot: «¡Aguanta!» windows, how long each lasts, how long to hold, and the shaking if you don't. */
export const HOLD_FIRST_MS = 8000;
export const HOLD_EVERY_MS = 11_000;
export const HOLD_WINDOW_MS = 3000;
export const HOLD_NEED_MS = 900;
export const LOUD_MS = 3000;
/** The getaway: a burst of speed when leaving a spot, and how long until the next one. */
export const DASH_MS = 1000;
export const DASH_MULT = 1.55;
export const DASH_COOLDOWN_MS = 8000;
/** Chases: «¡Te vio!» at most this often; seen this long arms an escape, lost this long pays it. */
export const SEEN_ALERT_MS = 4000;
export const ESCAPE_SEEN_MS = 600;
export const ESCAPE_LOST_MS = 3000;
/** The slam: hiding while seen this recently shakes the spots around too, this long. */
export const SLAM_RECENT_MS = 2500;
export const SLAM_MS = 1600;
export const SLAM_R = 4.5;

// ---- Space (m) ---------------------------------------------------------------

export const HIDER_SPEED = 4.0;
export const SEEKER_SPEED = 4.4;
/** How far from a spot's edge it can be used (to hide in it or open it). */
export const REACH = REACH_GAP;
export const DECOY_REACH = 5;
/** Touch distance for «¡Te vi!» on someone out in the open. */
export const TAG_R = 1.05;
/** Sight in the open (peeking out of a spot depends on the spot). */
export const VIEW_R = 9;
export const PEEK_R = 5;
export const NEAR_R = 2.2;
export const SONAR_R = 4;
export const SONAR_JITTER = 2.6;
/** A footprint every this many meters walked. */
export const PRINT_STEP = 0.55;
export const STAR_REACH = 0.8;

// ---- Points ------------------------------------------------------------------

export const POINTS = { survive: 3, near: 1, nearMax: 3, decoy: 2, capture: 2, allBonus: 3, bet: 1, star: 1, special: 4, escape: 2, escapeMax: 2 } as const;

// ---- Phases -------------------------------------------------------------------

export type Phase = "prep" | "hide" | "seek" | "over";

export interface Timeline {
  startedAt: number;
  seekMs: number;
}

export const hideEnd = (t: Timeline) => t.startedAt + HIDE_MS;
export const seekEnd = (t: Timeline) => t.startedAt + HIDE_MS + t.seekMs;

export function phaseAt(t: Timeline, now: number): Phase {
  if (now < t.startedAt) return "prep";
  if (now < hideEnd(t)) return "hide";
  if (now < seekEnd(t)) return "seek";
  return "over";
}

// ---- Spots ---------------------------------------------------------------------

/** What the shared node of a spot holds (rooms/{id}/tevi/box/g{n}/c{i}). */
export interface BoxState {
  /** Who's inside, and since when (server ms). */
  occ: Record<string, number>;
  /** A decoy left by this hider ("" = none), and when. */
  d: string;
  dat: number;
  /** The last opening: who were found (comma-separated, "" = nobody), by whom, when, and what it was. */
  got: string;
  by: string;
  gt: number;
  r: "" | "empty" | "got" | "decoy";
  /** Times opened. */
  n: number;
  /** The special spot shakes until then (someone inside didn't hold on). */
  loud: number;
}

export function normalizeBox(raw: Partial<BoxState> | null | undefined): BoxState {
  return {
    occ: raw?.occ ?? {},
    d: raw?.d ?? "",
    dat: raw?.dat ?? 0,
    got: raw?.got ?? "",
    by: raw?.by ?? "",
    gt: raw?.gt ?? 0,
    r: raw?.r ?? "",
    n: raw?.n ?? 0,
    loud: raw?.loud ?? 0,
  };
}

export const occupants = (b: BoxState | undefined) => (b ? Object.keys(b.occ) : []);

/**
 * How much a spot rustles now (0–1), as anyone looking at it sees it: a decoy
 * rustles every few seconds; with anti-camping on, so does a spot holding the
 * same hider for over `ANTICAMP_MS` (both look the same on purpose); the
 * special spot shakes hard while someone inside fails to hold on.
 */
export function rustleAt(box: BoxState | undefined, now: number, anticamp: boolean, seekStart: number): number {
  if (!box) return 0;
  if (now < box.loud) return 0.7 + 0.3 * Math.abs(Math.sin(now / 90));
  const pulse = (since: number, every: number, lasts: number, phase: number) => {
    if (since < 0) return 0;
    const k = ((since + phase) % every) / lasts;
    return k < 1 ? Math.sin(k * Math.PI) : 0;
  };
  let v = 0;
  if (box.d && now >= seekStart) v = Math.max(v, pulse(now - Math.max(box.dat, seekStart), 3200, 900, 400));
  const entries = Object.values(box.occ);
  if (anticamp && entries.length) {
    const since = now - Math.max(Math.min(...entries), seekStart) - ANTICAMP_MS;
    if (since >= 0) v = Math.max(v, pulse(since, 5000, 1000, 0));
  }
  return v;
}

/** Whether a spot's tell (feet, bulge, silhouette) shows to a viewer at (vx, vy). */
export function tellShows(map: TeviMap, ci: number, box: BoxState | undefined, vx: number, vy: number): boolean {
  const c = map.containers[ci];
  const info = SPOTS[c.kind];
  if (!info.tell || !box || !occupants(box).length) return false;
  return sees(map, vx, vy, c.x, c.y, info.tellR);
}

/**
 * The special spot's «¡Aguanta!» window at `now` (its start, ms), or 0:
 * windows every `HOLD_EVERY_MS` (± a little, from the seed) after
 * `HOLD_FIRST_MS` of seeking.
 */
export function holdWindowAt(seed: number, seekStart: number, now: number): number {
  if (now < seekStart + HOLD_FIRST_MS) return 0;
  const since = now - seekStart - HOLD_FIRST_MS;
  const k = Math.floor(since / HOLD_EVERY_MS);
  const jitter = Math.floor(mulberry32(seed + k * 131)() * 2500);
  const start = seekStart + HOLD_FIRST_MS + k * HOLD_EVERY_MS + jitter;
  return now >= start && now < start + HOLD_WINDOW_MS ? start : 0;
}

// ---- Bodies ------------------------------------------------------------------

export interface Mover {
  x: number;
  y: number;
  /** Facing (radians, 0 = +x). */
  a: number;
  /** Spot it's in (−1 = out in the open). */
  inBox: number;
  /** Until when it can't move (seeker: confused). */
  stunUntil: number;
  /** Last time it left a spot. */
  leftAt: number;
  /** Since when the stick has been pushed while inside (0 = not). */
  pushSince: number;
  moving: boolean;
  /** The getaway burst: until when, and when the last one started. */
  dashUntil: number;
  lastDash: number;
}

export function newMover(x: number, y: number, a = Math.PI / 2): Mover {
  return { x, y, a, inBox: -1, stunUntil: 0, leftAt: 0, pushSince: 0, moving: false, dashUntil: 0, lastDash: -DASH_COOLDOWN_MS };
}

/** Where each player stands at the start: the seeker in the middle, the rest in a ring around. */
export function startSpot(map: TeviMap, index: number, count: number, seeker: boolean): [number, number] {
  if (seeker) return [map.start.x, map.start.y];
  const a = (index / Math.max(1, count)) * Math.PI * 2 + 0.3;
  return resolve(map, map.start.x + Math.cos(a) * 1.6, map.start.y + Math.sin(a) * 1.6, BODY_R, []);
}

/** Walks a body in the open by a stick (ix, iy in −1…1), blocked by walls and the lit solid spots. */
export function stepMover(map: TeviMap, m: Mover, ix: number, iy: number, speed: number, dt: number, solid: number[], now: number) {
  m.moving = false;
  if (m.inBox >= 0 || now < m.stunUntil) return;
  const len = Math.hypot(ix, iy);
  if (len < 0.08) return;
  const k = Math.min(1, len) * (now < m.dashUntil ? DASH_MULT : 1);
  const dx = (ix / len) * k * speed * dt;
  const dy = (iy / len) * k * speed * dt;
  const [x, y] = resolve(map, m.x + dx, m.y + dy, BODY_R, solid);
  m.moving = Math.hypot(x - m.x, y - m.y) > speed * dt * 0.1;
  m.x = x;
  m.y = y;
  m.a = Math.atan2(iy, ix);
}

/** While inside: a pushed stick held for `EXIT_HOLD_MS` gets out. Returns the exit spot, or null. */
export function wantsOut(map: TeviMap, m: Mover, ix: number, iy: number, now: number, solid: number[]): [number, number] | null {
  if (m.inBox < 0) return null;
  if (Math.hypot(ix, iy) < 0.6) {
    m.pushSince = 0;
    return null;
  }
  if (!m.pushSince) m.pushSince = now;
  if (now - m.pushSince < EXIT_HOLD_MS) return null;
  m.pushSince = 0;
  return exitSpot(map, m.inBox, ix, iy, solid);
}

/** Leaving a spot: the getaway burst, if it's recharged. Returns whether it fired. */
export function startDash(m: Mover, now: number): boolean {
  if (now - m.lastDash < DASH_COOLDOWN_MS) return false;
  m.lastDash = now;
  m.dashUntil = now + DASH_MS;
  return true;
}

/** The slam: a spot and the (up to two) nearest lit ones around it that shake together. */
export function slamSpots(map: TeviMap, active: number[], ci: number): number[] {
  const c = map.containers[ci];
  const near = active
    .filter((o) => o !== ci)
    .map((o) => ({ o, d: Math.hypot(map.containers[o].x - c.x, map.containers[o].y - c.y) }))
    .filter((x) => x.d <= SLAM_R)
    .sort((a, b) => a.d - b.d)
    .slice(0, 2)
    .map((x) => x.o);
  return [ci, ...near];
}

/** The nearest lit spot within `reach` of its edge from a point (−1 = none). */
export function nearestContainer(map: TeviMap, active: number[], x: number, y: number, reach = REACH, skip: (ci: number) => boolean = () => false): number {
  let best = -1;
  let bestD = reach;
  for (const ci of active) {
    if (skip(ci)) continue;
    const d = spotDist(map.containers[ci], x, y);
    if (d <= bestD) {
      bestD = d;
      best = ci;
    }
  }
  return best;
}

/** How far a hider sees: from inside a spot, as far as that spot lets it peek. */
export const sightOf = (map: TeviMap, inBox: number) => (inBox >= 0 ? SPOTS[map.containers[inBox].kind].peek : VIEW_R);

// ---- Footprints and stars ---------------------------------------------------------

export interface Print {
  x: number;
  y: number;
  a: number;
  t: number;
  /** Left or right foot. */
  side: 0 | 1;
  /** Whose (for its look; the seeker can't tell them apart). */
  id: string;
}

/** Adds footprints along a body's walk (out in the open); keeps each trail's last point in `last`. */
export function trackPrints(prints: Print[], last: Map<string, { x: number; y: number; side: 0 | 1 }>, id: string, x: number, y: number, a: number, now: number, walking: boolean) {
  const l = last.get(id);
  if (!walking || !l) {
    last.set(id, { x, y, side: l?.side ?? 0 });
    return;
  }
  const d = Math.hypot(x - l.x, y - l.y);
  if (d > 3) {
    last.set(id, { x, y, side: l.side });
    return;
  }
  if (d < PRINT_STEP) return;
  const side = (l.side ? 0 : 1) as 0 | 1;
  prints.push({ x, y, a, t: now, side, id });
  last.set(id, { x, y, side });
}

/** Drops footprints older than `PRINT_MS`. */
export function prunePrints(prints: Print[], now: number) {
  let k = 0;
  while (k < prints.length && now - prints[k].t > PRINT_MS) k++;
  if (k) prints.splice(0, k);
}

export interface StarTaken {
  n: number;
  at: number;
}

// ---- What each role sees -----------------------------------------------------

export interface BodyView {
  id: string;
  x: number;
  y: number;
  /** In a spot: nobody sees it (until the reveal). */
  inBox: number;
  caught: boolean;
}

export interface SeekerObservation {
  now: number;
  me: { x: number; y: number };
  active: number[];
  /** Hiders out in the open that the seeker sees right now. */
  visible: { id: string; x: number; y: number }[];
  /** Lit spots the seeker sees rustling right now. */
  rustling: number[];
  /** Lit spots giving someone away (feet, bulge, silhouette) in sight. */
  tells: number[];
  /** Footprints in sight (Huellas). */
  prints: { x: number; y: number; t: number }[];
  /** Spots the seeker can see. */
  inSight: number[];
  /** The seeker's last sonar hint (center, radius) while it shows. */
  sonar: { x: number; y: number; r: number } | null;
}

export function seekerObservation(
  map: TeviMap,
  me: { x: number; y: number },
  hiders: BodyView[],
  active: number[],
  rustle: (ci: number) => number,
  sonar: SeekerObservation["sonar"],
  now: number,
  tellAt: (ci: number) => boolean = () => false,
  prints: Print[] = []
): SeekerObservation {
  const visible = hiders.filter((h) => !h.caught && h.inBox < 0 && sees(map, me.x, me.y, h.x, h.y, VIEW_R)).map((h) => ({ id: h.id, x: h.x, y: h.y }));
  const inSight = active.filter((ci) => sees(map, me.x, me.y, map.containers[ci].x, map.containers[ci].y, VIEW_R));
  const seenPrints = prints.filter((p) => sees(map, me.x, me.y, p.x, p.y, VIEW_R)).map((p) => ({ x: p.x, y: p.y, t: p.t }));
  return { now, me, active, visible, rustling: inSight.filter((ci) => rustle(ci) > 0.05), tells: inSight.filter(tellAt), prints: seenPrints, inSight, sonar };
}

export interface HiderObservation {
  now: number;
  me: { x: number; y: number };
  inBox: number;
  /** The seeker, only when this hider sees it. */
  seeker: { x: number; y: number } | null;
  active: number[];
  /** Spots this hider just saw being opened (within its sight). */
  opened: number[];
  /** Stars it sees (Estrellitas). */
  stars: { i: number; x: number; y: number }[];
}

/** `openedNow`: spots opened in the last moment (everyone hears it; the hider only knows which if it sees it). */
export function hiderObservation(
  map: TeviMap,
  me: Mover,
  seeker: { x: number; y: number } | null,
  active: number[],
  now: number,
  openedNow: number[] = [],
  stars: { i: number; x: number; y: number }[] = []
): HiderObservation {
  const r = sightOf(map, me.inBox);
  const seen = seeker && sees(map, me.x, me.y, seeker.x, seeker.y, r) ? seeker : null;
  const opened = openedNow.filter((ci) => sees(map, me.x, me.y, map.containers[ci].x, map.containers[ci].y, r + 1));
  const starsSeen = stars.filter((s) => sees(map, me.x, me.y, s.x, s.y, r));
  return { now, me: { x: me.x, y: me.y }, inBox: me.inBox, seeker: seen, active, opened, stars: starsSeen };
}

// ---- Sonar --------------------------------------------------------------------

export type Warmth = "caliente" | "tibio" | "frio";

/**
 * The seeker's sonar: an area (never the spot) around the nearest hider still
 * hidden — center moved up to `SONAR_JITTER` by `rnd` — and how warm it is.
 * Null when nobody is left.
 */
export function sonarHint(seeker: { x: number; y: number }, hidden: { x: number; y: number }[], rnd: () => number): { x: number; y: number; r: number; warmth: Warmth } | null {
  if (!hidden.length) return null;
  let best = hidden[0];
  let bestD = Infinity;
  for (const h of hidden) {
    const d = Math.hypot(h.x - seeker.x, h.y - seeker.y);
    if (d < bestD) {
      bestD = d;
      best = h;
    }
  }
  const a = rnd() * Math.PI * 2;
  const k = 0.4 + rnd() * 0.6;
  return {
    x: best.x + Math.cos(a) * SONAR_JITTER * k,
    y: best.y + Math.sin(a) * SONAR_JITTER * k,
    r: SONAR_R,
    warmth: bestD < 5 ? "caliente" : bestD < 10 ? "tibio" : "frio",
  };
}

// ---- Bots ---------------------------------------------------------------------

export type BotLevel = "facil" | "medio" | "dificil";
/** Seeker styles and hider styles; each bot gets one at the start. */
export type SeekerStyle = "metodico" | "olfato" | "apurado";
export type HiderStyle = "quieto" | "nervioso" | "astuto";

export const BOT_NAMES = ["Rulo", "Pepa", "Chispa", "Bombón", "Tito", "Lola", "Pancho", "Mimi", "Coco", "Tuti", "Nacho", "Luli", "Pipo", "Kiki", "Bruno", "Fefi"];

const LEVEL_PACE: Record<BotLevel, number> = { facil: 0.8, medio: 0.92, dificil: 1 };

export interface SeekerBrain {
  kind: "seeker";
  level: BotLevel;
  style: SeekerStyle;
  /** When each container was last opened by me (ms). */
  checked: Map<number, number>;
  /** Containers where a hider vanished, and when I noticed. */
  suspicious: Map<number, number>;
  /** The last places I saw each hider (to notice them vanish). */
  lastSeen: Map<string, { x: number; y: number; at: number }>;
  target: number;
  chase: string;
  nextThink: number;
  /** A small pause before acting, so it doesn't play like a machine. */
  actAt: number;
  sonarAt: number;
  noise: number;
  /** Looking around after an opening, until then. */
  pauseUntil: number;
  /** The fresh end of a footprint trail it's following (Huellas). */
  trail: { x: number; y: number; t: number; field: Float32Array } | null;
}

export interface HiderBrain {
  kind: "hider";
  level: BotLevel;
  style: HiderStyle;
  /** The container it's going for (−1 = a spot in the open). */
  target: number;
  /** Containers that turned out taken. */
  tried: Set<number>;
  spot: [number, number] | null;
  /** Distance field toward `spot` (worked out once). */
  spotField: Float32Array | null;
  nextThink: number;
  /** Decoy used this round. */
  decoyUsed: boolean;
  /** Bolting away from the seeker until then. */
  fleeUntil: number;
  /** Moving to another container after the seeker went by (astuto). */
  relocateAt: number;
  /** A fixed personal roll per container, so bots spread over different spots. */
  rolls: Map<number, number>;
  /** Containers it saw opened (and when): the seeker won't look there again soon. */
  seenOpened: Map<number, number>;
  lastSawSeeker: number;
  /** Getting out to move into another container. */
  relocating: boolean;
  /** Where it's running to, while it runs. */
  flee: { x: number; y: number; until: number; field: Float32Array } | null;
  /** A star it went out for (Estrellitas). */
  star: { i: number; x: number; y: number; field: Float32Array } | null;
}

const pick = <T>(list: readonly T[], rnd: () => number) => list[Math.floor(rnd() * list.length) % list.length];

export function newSeekerBrain(level: BotLevel, rnd: () => number): SeekerBrain {
  const style = pick<SeekerStyle>(level === "facil" ? ["metodico", "apurado"] : level === "medio" ? ["metodico", "olfato", "apurado"] : ["olfato", "metodico"], rnd);
  return { kind: "seeker", level, style, checked: new Map(), suspicious: new Map(), lastSeen: new Map(), target: -1, chase: "", nextThink: 0, actAt: 0, sonarAt: 0, noise: rnd(), pauseUntil: 0, trail: null };
}

export function newHiderBrain(level: BotLevel, rnd: () => number): HiderBrain {
  const style = pick<HiderStyle>(level === "facil" ? ["quieto", "nervioso", "nervioso"] : level === "medio" ? ["quieto", "nervioso", "astuto"] : ["astuto", "nervioso", "quieto"], rnd);
  return { kind: "hider", level, style, target: -1, tried: new Set(), spot: null, spotField: null, nextThink: 0, decoyUsed: false, fleeUntil: 0, relocateAt: 0, seenOpened: new Map(), lastSawSeeker: 0, relocating: false, flee: null, star: null, rolls: new Map(Array.from({ length: 40 }, (_, i) => [i, rnd()])) };
}

export const botPace = (level: BotLevel) => LEVEL_PACE[level];
/** A seeking bot walks slower than a hiding one: it looks around as it goes. */
const SEEK_PACE: Record<BotLevel, number> = { facil: 0.74, medio: 0.77, dificil: 0.82 };
export const seekerPace = (level: BotLevel) => SEEK_PACE[level];

export interface SeekerDecision {
  stick: [number, number];
  /** Open this container now (−1 = no). */
  open: number;
  /** Tag this hider now ("" = no). */
  tag: string;
  sonar: boolean;
}

/**
 * The seeker bot, from what it sees only. Priorities: tag a visible hider in
 * reach, chase a visible one, then go open containers — rustling ones, those
 * inside the sonar area and where someone vanished first, then the nearest
 * not opened lately.
 */
export function thinkSeeker(map: TeviMap, b: SeekerBrain, o: SeekerObservation, sonarReady: boolean, rnd: () => number): SeekerDecision {
  const now = o.now;
  const out: SeekerDecision = { stick: [0, 0], open: -1, tag: "", sonar: false };
  const looking = now < b.pauseUntil;

  // Who vanished near a container I could see: someone hid there.
  const seenNow = new Set(o.visible.map((v) => v.id));
  for (const v of o.visible) b.lastSeen.set(v.id, { x: v.x, y: v.y, at: now });
  for (const [id, p] of b.lastSeen) {
    if (seenNow.has(id)) continue;
    b.lastSeen.delete(id);
    if (now - p.at > 700) continue;
    for (const ci of o.active) {
      const c = map.containers[ci];
      if (spotDist(c, p.x, p.y) < REACH + 0.3) b.suspicious.set(ci, now);
    }
  }
  for (const ci of o.rustling) if (b.level !== "facil" || rnd() < 0.5) b.suspicious.set(ci, now);
  // Feet under a curtain, a bulge under the rug, a silhouette behind the plant: someone's there.
  for (const ci of o.tells) if (!b.suspicious.has(ci) && rnd() < (b.level === "facil" ? 0.02 : b.level === "medio" ? 0.04 : 0.06)) b.suspicious.set(ci, now);
  // Footprints: follow the freshest trail; if it ends by a spot, that spot is suspicious.
  const freshest = o.prints.reduce<{ x: number; y: number; t: number } | null>((best, p) => (!best || p.t > best.t ? p : best), null);
  if (freshest && now - freshest.t < 4500 && (b.level !== "facil" || rnd() < 0.4) && (!b.trail || freshest.t > b.trail.t + 400)) {
    let byASpot = false;
    for (const ci of o.active) {
      if (spotDist(map.containers[ci], freshest.x, freshest.y) < REACH + 0.5) {
        b.suspicious.set(ci, now);
        byASpot = true;
      }
    }
    b.trail = byASpot ? null : { ...freshest, field: fieldToPoint(map, freshest.x, freshest.y) };
  }
  if (b.trail && (now - b.trail.t > 6000 || Math.hypot(b.trail.x - o.me.x, b.trail.y - o.me.y) < 0.8)) b.trail = null;

  // Tag or chase someone in sight.
  let chase = o.visible.find((v) => v.id === b.chase) ?? null;
  if (!chase && o.visible.length) {
    chase = [...o.visible].sort((p, q) => Math.hypot(p.x - o.me.x, p.y - o.me.y) - Math.hypot(q.x - o.me.x, q.y - o.me.y))[0];
  }
  b.chase = chase?.id ?? "";
  if (chase) {
    const d = Math.hypot(chase.x - o.me.x, chase.y - o.me.y);
    if (d <= TAG_R) {
      if (!b.actAt) b.actAt = now + (b.level === "facil" ? 350 : b.level === "medio" ? 180 : 60);
      if (now >= b.actAt) {
        b.actAt = 0;
        out.tag = chase.id;
      }
    }
    // Straight at them when in clear sight, else around the shelves.
    out.stick = lineOfSight(map, o.me.x, o.me.y, chase.x, chase.y) ? unit(chase.x - o.me.x, chase.y - o.me.y) : stepDown(map, fieldToPoint(map, chase.x, chase.y), o.me.x, o.me.y);
    return out;
  }

  // The sonar when it's ready (how eagerly depends on the level).
  if (sonarReady && now >= b.sonarAt) {
    const eager = b.level === "dificil" ? 0.75 : b.level === "medio" ? 0.55 : 0.25;
    b.sonarAt = now + 2500;
    if (rnd() < eager) out.sonar = true;
  }

  // Looking around after an opening, like a person would.
  if (looking) return out;

  // Following footprints.
  if (b.trail) {
    out.stick = stepDown(map, b.trail.field, o.me.x, o.me.y);
    return out;
  }

  // Pick a container to open.
  // How long it remembers what it opened (easy bots forget and open again).
  const forget = (b.level === "facil" ? 14_000 : b.level === "medio" ? 18_000 : 22_000) * (b.style === "apurado" ? 0.6 : 1);
  const score = (ci: number) => {
    const c = map.containers[ci];
    let s = fieldDistance(map, fieldToContainer(map, ci), o.me.x, o.me.y);
    const opened = b.checked.get(ci);
    const sus = b.suspicious.get(ci);
    const fresh = sus !== undefined && (opened === undefined || sus > opened);
    if (opened !== undefined && now - opened < forget && !fresh) s += 60;
    if (fresh) s -= b.style === "olfato" ? 40 : 25;
    if (o.sonar && Math.hypot(c.x - o.sonar.x, c.y - o.sonar.y) <= o.sonar.r + 0.5) s -= b.style === "olfato" ? 30 : 18;
    // A little personal noise so two seekers don't sweep the same way.
    s += ((ci * 7919 + Math.floor(b.noise * 1000)) % 13) * (b.level === "facil" ? 1.8 : b.level === "medio" ? 1.1 : 0.9);
    return s;
  };
  if (b.target < 0 || now >= b.nextThink) {
    b.nextThink = now + (b.level === "dificil" ? 700 : 900);
    let best = -1;
    let bestS = Infinity;
    for (const ci of o.active) {
      const s = score(ci);
      if (s < bestS) {
        bestS = s;
        best = ci;
      }
    }
    b.target = best;
  }
  if (b.target < 0) return out;
  const d = spotDist(map.containers[b.target], o.me.x, o.me.y);
  if (d <= REACH - 0.1) {
    if (!b.actAt) b.actAt = now + (b.level === "facil" ? 500 : b.level === "medio" ? 260 : 120);
    if (now >= b.actAt) {
      b.actAt = 0;
      out.open = b.target;
      b.pauseUntil = now + (b.level === "facil" ? 1700 : b.level === "medio" ? 1550 : 1250) + rnd() * 500;
      b.checked.set(b.target, now);
      b.suspicious.delete(b.target);
      b.target = -1;
      b.nextThink = 0;
    }
    return out;
  }
  out.stick = stepDown(map, fieldToContainer(map, b.target), o.me.x, o.me.y);
  return out;
}

export interface HiderDecision {
  stick: [number, number];
  /** Try to get into this container now (−1 = no). */
  hide: number;
  /** Leave a decoy in this container now (−1 = no). */
  decoy: number;
}

/**
 * The hider bot, from what it sees. While hiding it heads for a container
 * (astutos: far from the middle; the rest: whatever's near) or, now and then,
 * a dark corner in the open. Seeking: quiet ones stay put; nervous ones bolt
 * when the seeker gets close; clever ones leave their decoy and move to
 * another container once the seeker has gone by.
 */
export function thinkHider(map: TeviMap, me: Mover, b: HiderBrain, o: HiderObservation, phase: Phase, rnd: () => number): HiderDecision {
  const now = o.now;
  const out: HiderDecision = { stick: [0, 0], hide: -1, decoy: -1 };
  for (const ci of o.opened) b.seenOpened.set(ci, now);
  if (o.seeker) b.lastSawSeeker = now;
  const choose = () => {
    let best = -1;
    let bestS = Infinity;
    for (const ci of o.active) {
      if (b.tried.has(ci)) continue;
      const c = map.containers[ci];
      const walk = fieldDistance(map, fieldToContainer(map, ci), me.x, me.y);
      const fromMiddle = Math.hypot(c.x - map.start.x, c.y - map.start.y);
      // Far from where the seeker starts, spread out (a personal roll per container), and not too long a walk.
      const s = (b.style === "astuto" ? -fromMiddle * 0.8 : -fromMiddle * 0.6) + walk * 0.2 + (b.rolls.get(ci) ?? 0) * 10;
      if (s < bestS) {
        bestS = s;
        best = ci;
      }
    }
    return best;
  };

  if (me.inBox >= 0) {
    // Inside a container.
    const seeker = o.seeker;
    if (seeker && phase === "seek") {
      const d = Math.hypot(seeker.x - me.x, seeker.y - me.y);
      if (!b.decoyUsed && b.level !== "facil" && d < 5.5 && d > 2) {
        const ci = nearestContainer(map, o.active, me.x, me.y, DECOY_REACH, (c) => c === me.inBox || b.tried.has(c));
        if (ci >= 0) {
          b.decoyUsed = true;
          out.decoy = ci;
        }
      }
      if (b.style === "nervioso" && d < 2.4 && rnd() < 0.35) {
        b.fleeUntil = now + 3000;
        out.stick = unit(me.x - seeker.x, me.y - seeker.y);
        return out;
      }
    }
    // Move into a container the seeker already opened, once it's gone (not the quiet ones).
    const wait = b.level === "dificil" ? 3000 : b.level === "medio" ? 5000 : 8000;
    if (!b.relocating && phase === "seek" && b.style !== "quieto" && !seeker && now - b.lastSawSeeker > wait && now >= b.relocateAt) {
      b.relocateAt = now + 2500;
      const willing = b.style === "astuto" ? 0.7 : 0.35;
      let best = -1;
      let bestD = Infinity;
      for (const [ci, at] of b.seenOpened) {
        if (ci === me.inBox || b.tried.has(ci) || now - at > 25_000) continue;
        const c = map.containers[ci];
        const dd = Math.hypot(c.x - me.x, c.y - me.y);
        if (dd < bestD) {
          bestD = dd;
          best = ci;
        }
      }
      if (best >= 0 && bestD < 9 && rnd() < willing) {
        b.seenOpened.delete(best);
        b.target = best;
        b.relocating = true;
      }
    }
    // Out for a star nearby when the seeker isn't around (the quiet ones rarely).
    if (!b.relocating && !b.star && phase === "seek" && !seeker && now - b.lastSawSeeker > wait && now >= b.relocateAt && o.stars.length) {
      b.relocateAt = now + 2500;
      const want = b.style === "nervioso" ? 0.4 : b.style === "astuto" ? 0.3 : 0.06;
      const near = o.stars.map((st) => ({ st, d: Math.hypot(st.x - me.x, st.y - me.y) })).sort((p, q) => p.d - q.d)[0];
      if (near && near.d < 6.5 && rnd() < want) {
        b.star = { ...near.st, field: fieldToPoint(map, near.st.x, near.st.y) };
        b.target = -1;
        out.stick = unit(near.st.x - me.x, near.st.y - me.y);
        return out;
      }
    }
    if (b.star) {
      out.stick = unit(b.star.x - me.x, b.star.y - me.y);
      return out;
    }
    if (b.relocating && b.target >= 0) {
      const c = map.containers[b.target];
      out.stick = unit(c.x - me.x, c.y - me.y);
    }
    return out;
  }
  b.relocating = false;

  // Out in the open.
  if (b.star) {
    const still = o.stars.some((st) => st.i === b.star!.i && Math.hypot(st.x - b.star!.x, st.y - b.star!.y) < 0.1);
    if (!still || Math.hypot(b.star.x - me.x, b.star.y - me.y) < 0.4 || o.seeker) {
      b.star = null;
      b.target = -1;
    } else {
      out.stick = stepDown(map, b.star.field, me.x, me.y);
      return out;
    }
  }
  const seeker = o.seeker;
  if (seeker && phase === "seek") {
    const d = Math.hypot(seeker.x - me.x, seeker.y - me.y);
    if (d < 6 || now < b.fleeUntil) {
      // Run away: the open cell that keeps the most distance, or a container on the way.
      const near = nearestContainer(map, o.active, me.x, me.y, REACH, (c) => b.tried.has(c));
      const cNear = near >= 0 ? map.containers[near] : null;
      if (cNear && Math.hypot(cNear.x - seeker.x, cNear.y - seeker.y) > 3 && rnd() < 0.5) {
        out.hide = near;
        return out;
      }
      out.stick = fleeStep(map, me, b, seeker, now, rnd);
      return out;
    }
  }
  if (b.target < 0 && !b.spot) {
    if (b.style !== "astuto" && rnd() < (b.level === "facil" ? 0.18 : 0.08)) b.spot = darkSpot(map, rnd);
    else b.target = choose();
  }
  if (b.spot) {
    const [sx, sy] = b.spot;
    b.spotField ??= fieldToPoint(map, sx, sy);
    out.stick = stepDown(map, b.spotField, me.x, me.y);
    return out;
  }
  if (b.target >= 0) {
    if (spotDist(map.containers[b.target], me.x, me.y) <= REACH - 0.15) {
      if (now >= me.leftAt + REHIDE_MS) out.hide = b.target;
    } else {
      out.stick = stepDown(map, fieldToContainer(map, b.target), me.x, me.y);
    }
  }
  return out;
}

/** The hider bot was refused a container (taken, or a decoy there): try another. */
export function containerTaken(b: HiderBrain, ci: number) {
  b.tried.add(ci);
  if (b.target === ci) b.target = -1;
}

/** A corner of the open away from the middle, behind a shelf if possible. */
function darkSpot(map: TeviMap, rnd: () => number): [number, number] {
  const g = navGrid(map);
  let best: [number, number] = [1, 1];
  let bestS = -Infinity;
  for (let k = 0; k < 40; k++) {
    const i = Math.floor(rnd() * g.open.length);
    if (!g.open[i]) continue;
    const [x, y] = cellCenter(g, i);
    const s = Math.hypot(x - map.start.x, y - map.start.y) + (lineOfSight(map, x, y, map.start.x, map.start.y) ? 0 : 6) + rnd() * 2;
    if (s > bestS) {
      bestS = s;
      best = [x, y];
    }
  }
  return best;
}

/**
 * Where to run from the seeker: a spot picked once (kept for a moment, so
 * the bot doesn't dither between two sides of a shelf) far from the seeker by
 * the walking distance, out of its sight if possible and not too far for me,
 * then walked to around the shelves.
 */
function fleeStep(map: TeviMap, me: Mover, b: HiderBrain, seeker: { x: number; y: number }, now: number, rnd: () => number): [number, number] {
  if (!b.flee || now >= b.flee.until || Math.hypot(b.flee.x - me.x, b.flee.y - me.y) < 0.6) {
    const g = navGrid(map);
    const fromSeeker = fieldToPoint(map, seeker.x, seeker.y);
    const fromMe = fieldToPoint(map, me.x, me.y);
    let best = -1;
    let bestS = -Infinity;
    for (let k = 0; k < 90; k++) {
      const i = Math.floor(rnd() * g.open.length);
      if (!g.open[i] || !Number.isFinite(fromMe[i])) continue;
      const [x, y] = cellCenter(g, i);
      const mine = fromMe[i];
      if (mine > 24) continue;
      const s = fromSeeker[i] - mine * 0.6 + (lineOfSight(map, x, y, seeker.x, seeker.y) ? 0 : 8);
      if (s > bestS) {
        bestS = s;
        best = i;
      }
    }
    if (best < 0) return unit(me.x - seeker.x, me.y - seeker.y);
    const [x, y] = cellCenter(g, best);
    b.flee = { x, y, until: now + 2500, field: fieldToPoint(map, x, y) };
    // A hider staying in the open makes it its new corner.
    if (b.spot) {
      b.spot = [x, y];
      b.spotField = b.flee.field;
    }
  }
  return stepDown(map, b.flee.field, me.x, me.y);
}

function unit(dx: number, dy: number): [number, number] {
  const d = Math.hypot(dx, dy);
  return d < 1e-6 ? [0, 0] : [dx / d, dy / d];
}

/** Whether a bot inside the special spot holds on in an «¡Aguanta!» window. */
export function botHolds(level: BotLevel, rnd: () => number): boolean {
  return rnd() < (level === "facil" ? 0.55 : level === "medio" ? 0.8 : 0.93);
}
