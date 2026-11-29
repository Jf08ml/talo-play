import { mulberry32 } from "./random";
import { levelOf, today, type LookItem } from "./arenaProgress";

export { levelOf, today };
export type { LookItem };

/**
 * Viborita's progress: experience and levels (the arena's curve), looks
 * unlocked by level — only how your snake looks, never an advantage — and
 * three daily missions (the same for everyone that UTC day). Kept in this
 * browser (`vibora.progreso`), so it works without an account. Pure except
 * `loadProgress`/`storeProgress`.
 */

/** A snake's look as it travels with the player: pattern, eyes and hat ids. */
export interface SnakeLook {
  p: string;
  e: string;
  h: string;
}

export const DEFAULT_LOOK: SnakeLook = { p: "rayas", e: "normales", h: "ninguno" };

export const PATTERNS: LookItem[] = [
  { id: "rayas", label: "Rayas", level: 1 },
  { id: "lisa", label: "Lisa", level: 1 },
  { id: "puntos", label: "Lunares", level: 3 },
  { id: "anillos", label: "Anillos", level: 5 },
  { id: "arcoiris", label: "Arcoíris", level: 9 },
  { id: "galaxia", label: "Galaxia", level: 13 },
  { id: "dorada", label: "Dorada", level: 18 },
];

export const EYES: LookItem[] = [
  { id: "normales", label: "Normales", level: 1 },
  { id: "grandes", label: "Saltones", level: 2 },
  { id: "enojados", label: "Enojados", level: 4 },
  { id: "pestanas", label: "Pestañas", level: 6 },
  { id: "lentes", label: "Lentes de sol", level: 10 },
  { id: "ciclope", label: "Cíclope", level: 15 },
];

export const HATS: LookItem[] = [
  { id: "ninguno", label: "Nada", level: 1 },
  { id: "gorra", label: "Gorra", level: 3 },
  { id: "mono", label: "Moño", level: 7 },
  { id: "flor", label: "Flor", level: 11 },
  { id: "cuernos", label: "Cuernos", level: 14 },
  { id: "aureola", label: "Aureola", level: 20 },
];

export const TITLES: LookItem[] = [
  { id: "lombriz", label: "Lombriz", level: 1 },
  { id: "culebrita", label: "Culebrita", level: 3 },
  { id: "vibora", label: "Víbora", level: 6 },
  { id: "serpiente", label: "Serpiente", level: 10 },
  { id: "piton", label: "Pitón", level: 15 },
  { id: "anaconda", label: "Anaconda", level: 20 },
  { id: "dragon", label: "Dragón", level: 25 },
];

/** The title a level gives (the best one reached). */
export function titleFor(level: number): string {
  return [...TITLES].reverse().find((t) => t.level <= level)?.label ?? TITLES[0].label;
}

/** A look with anything not unlocked (or unknown) put back to the default. */
export function validLook(look: Partial<SnakeLook> | undefined, level: number): SnakeLook {
  const ok = (list: LookItem[], id: string | undefined, dflt: string) => (list.some((i) => i.id === id && i.level <= level) ? id! : dflt);
  return { p: ok(PATTERNS, look?.p, DEFAULT_LOOK.p), e: ok(EYES, look?.e, DEFAULT_LOOK.e), h: ok(HATS, look?.h, DEFAULT_LOOK.h) };
}

/** Any known look (what others draw: they trust the ids, not the level). */
export function knownLook(look: Partial<SnakeLook> | undefined): SnakeLook {
  const ok = (list: LookItem[], id: string | undefined, dflt: string) => (list.some((i) => i.id === id) ? id! : dflt);
  return { p: ok(PATTERNS, look?.p, DEFAULT_LOOK.p), e: ok(EYES, look?.e, DEFAULT_LOOK.e), h: ok(HATS, look?.h, DEFAULT_LOOK.h) };
}

/** A random look for a bot, like a player's of about that level. */
export function botLook(seed: number): SnakeLook {
  const rand = mulberry32(seed >>> 0);
  const level = 1 + Math.floor(rand() * rand() * 20);
  const pick = (list: LookItem[]) => {
    const open = list.filter((i) => i.level <= level);
    return open[Math.floor(rand() * open.length)].id;
  };
  return { p: pick(PATTERNS), e: pick(EYES), h: rand() < 0.55 ? "ninguno" : pick(HATS) };
}

// ---- What a life (online) or a match (friends) earns ------------------------------

export interface LifeStats {
  /** Biggest size reached. */
  best: number;
  /** Snakes that crashed into me (the id kept its old name). */
  cuts: number;
  powers: number;
  /** Mass eaten from pellets and remains. */
  food: number;
  /** Was #1 of the map at some point. */
  leader: boolean;
  boostSeconds: number;
  seconds: number;
  /** Friends' match won (alone or with the team). */
  won: boolean;
}

export const EMPTY_STATS: LifeStats = { best: 0, cuts: 0, powers: 0, food: 0, leader: false, boostSeconds: 0, seconds: 0, won: false };

/** Lives under this long earn nothing (a crash right after spawning). */
export const MIN_SECONDS = 15;

export function lifeXp(s: LifeStats): number {
  if (s.seconds < MIN_SECONDS) return 0;
  return 10 + Math.min(60, Math.floor(s.best / 8)) + s.cuts * 12 + s.powers * 4 + (s.leader ? 20 : 0) + (s.won ? 30 : 0);
}

export interface MissionDef {
  id: string;
  text: string;
  goal: number;
  xp: number;
  count: (s: LifeStats) => number;
}

export const MISSIONS: MissionDef[] = [
  { id: "largo100", text: "Llega a 100 de largo", goal: 1, xp: 60, count: (s) => (s.best >= 100 ? 1 : 0) },
  { id: "largo250", text: "Llega a 250 de largo", goal: 1, xp: 110, count: (s) => (s.best >= 250 ? 1 : 0) },
  { id: "cortar5", text: "Haz que 3 víboras choquen contigo", goal: 3, xp: 80, count: (s) => s.cuts },
  { id: "cortar12", text: "Haz que 8 víboras choquen contigo", goal: 8, xp: 130, count: (s) => s.cuts },
  { id: "poderes4", text: "Agarra 4 poderes", goal: 4, xp: 60, count: (s) => s.powers },
  { id: "comer400", text: "Come 400 de comida", goal: 400, xp: 70, count: (s) => s.food },
  { id: "lider", text: "Sé el #1 del mapa", goal: 1, xp: 90, count: (s) => (s.leader ? 1 : 0) },
  { id: "turbo30", text: "Acelera 30 segundos en total", goal: 30, xp: 50, count: (s) => Math.floor(s.boostSeconds) },
  { id: "vidas3", text: "Juega 3 vidas o partidas", goal: 3, xp: 50, count: () => 1 },
  { id: "durar5", text: "Aguanta 5 minutos sin perder", goal: 1, xp: 90, count: (s) => (s.seconds >= 300 ? 1 : 0) },
];

/** The day's three missions (same for everyone that UTC day). */
export function dailyMissions(day: string): MissionDef[] {
  const rand = mulberry32((Number(day) || 1) ^ 0x5eed);
  const pool = [...MISSIONS];
  const out: MissionDef[] = [];
  while (out.length < 3 && pool.length) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
  return out;
}

export interface ViboraProgress {
  xp: number;
  look: SnakeLook;
  /** The UTC day (yyyymmdd) the mission counters belong to. */
  day: string;
  missions: Record<string, number>;
  /** Missions already paid today. */
  done: string[];
  lives: number;
  best: number;
  cuts: number;
}

const KEY = "vibora.progreso";
export const PROGRESS_EVENT = "vibora-progress";

const fresh = (): ViboraProgress => ({ xp: 0, look: { ...DEFAULT_LOOK }, day: today(), missions: {}, done: [], lives: 0, best: 0, cuts: 0 });

export function loadProgress(): ViboraProgress {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<ViboraProgress> | null;
    if (!raw) return fresh();
    const p: ViboraProgress = { ...fresh(), ...raw, look: { ...DEFAULT_LOOK, ...raw.look } };
    return p.day === today() ? p : { ...p, day: today(), missions: {}, done: [] };
  } catch {
    return fresh();
  }
}

/** Saves and tells the page (the lobby card, the room's player) it changed. */
export function storeProgress(p: ViboraProgress) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {}
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PROGRESS_EVENT));
}

export interface LifeResult {
  gained: number;
  completed: MissionDef[];
  levelsUp: number;
  level: number;
}

/** Adds a finished life or match: experience, mission counters and the ones completed now. */
export function applyLife(p: ViboraProgress, s: LifeStats): { next: ViboraProgress; result: LifeResult } {
  const day = today();
  const base = p.day === day ? p : { ...p, day, missions: {}, done: [] };
  if (s.seconds < MIN_SECONDS) return { next: base, result: { gained: 0, completed: [], levelsUp: 0, level: levelOf(base.xp).level } };
  const missions = { ...base.missions };
  const completed: MissionDef[] = [];
  let gained = lifeXp(s);
  for (const m of dailyMissions(day)) {
    missions[m.id] = Math.min(m.goal, (missions[m.id] ?? 0) + m.count(s));
    if (missions[m.id] >= m.goal && !base.done.includes(m.id)) {
      completed.push(m);
      gained += m.xp;
    }
  }
  const before = levelOf(base.xp).level;
  const next: ViboraProgress = {
    ...base,
    xp: base.xp + gained,
    missions,
    done: [...base.done, ...completed.map((m) => m.id)],
    lives: base.lives + 1,
    best: Math.max(base.best, Math.floor(s.best)),
    cuts: base.cuts + s.cuts,
  };
  const level = levelOf(next.xp).level;
  return { next, result: { gained, completed, levelsUp: level - before, level } };
}
