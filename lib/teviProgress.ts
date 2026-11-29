import { mulberry32 } from "./random";
import { levelOf, today, type LookItem } from "./arenaProgress";

export { levelOf, today };
export type { LookItem };

/**
 * ¡Te vi, Talo!'s progress: experience and levels (the arena's curve), looks
 * unlocked by level — a hat and the shape of your footprints, only how you
 * look, never an advantage — and three daily missions (the same for everyone
 * that UTC day). Kept in this browser (`tevi.progreso`); signed in, also on
 * the account (lib/teviProgressSync.ts). Pure except `loadProgress`/`storeProgress`.
 */

/** A talo's look as it travels with the player: hat and footprint ids. */
export interface TeviLook {
  h: string;
  f: string;
}

export const DEFAULT_LOOK: TeviLook = { h: "ninguno", f: "patitas" };

export const HATS: LookItem[] = [
  { id: "ninguno", label: "Nada", level: 1 },
  { id: "gorro", label: "Gorro de lana", level: 2 },
  { id: "mono", label: "Moño", level: 3 },
  { id: "flor", label: "Flor", level: 5 },
  { id: "auriculares", label: "Auriculares", level: 7 },
  { id: "corona", label: "Corona", level: 9 },
  { id: "copa", label: "Sombrero de copa", level: 12 },
  { id: "vikingo", label: "Cuernos de vikingo", level: 15 },
  { id: "helice", label: "Gorra con hélice", level: 18 },
  { id: "aureola", label: "Aureola", level: 22 },
];

/** The shape of the footprints you leave (Huellas): everyone sees them, nobody can tell whose. */
export const PRINTS: LookItem[] = [
  { id: "patitas", label: "Patitas", level: 1 },
  { id: "zapatillas", label: "Zapatillas", level: 4 },
  { id: "estrellas", label: "Estrellitas", level: 6 },
  { id: "corazones", label: "Corazones", level: 10 },
  { id: "rayos", label: "Rayos", level: 14 },
  { id: "flores", label: "Flores", level: 19 },
];

export const TITLES: LookItem[] = [
  { id: "novato", label: "Novato", level: 1 },
  { id: "escondedor", label: "Escondedor", level: 3 },
  { id: "sigiloso", label: "Sigiloso", level: 6 },
  { id: "fantasma", label: "Fantasma", level: 10 },
  { id: "maestro", label: "Maestro del escondite", level: 15 },
  { id: "invisible", label: "Invisible", level: 20 },
  { id: "leyenda", label: "Leyenda de las escondidas", level: 25 },
];

export function titleFor(level: number): string {
  return [...TITLES].reverse().find((t) => t.level <= level)?.label ?? TITLES[0].label;
}

const pickOk = (list: LookItem[], id: string | undefined, dflt: string, level = Infinity) => (list.some((i) => i.id === id && i.level <= level) ? id! : dflt);

/** A look with anything not unlocked (or unknown) put back to the default. */
export function validLook(look: Partial<TeviLook> | undefined, level: number): TeviLook {
  return { h: pickOk(HATS, look?.h, DEFAULT_LOOK.h, level), f: pickOk(PRINTS, look?.f, DEFAULT_LOOK.f, level) };
}

/** Any known look (what others draw: they trust the ids, not the level). */
export function knownLook(look: Partial<TeviLook> | undefined): TeviLook {
  return { h: pickOk(HATS, look?.h, DEFAULT_LOOK.h), f: pickOk(PRINTS, look?.f, DEFAULT_LOOK.f) };
}

/** A random look for a bot, like a player's of about that level. */
export function botLook(seed: number): TeviLook {
  const rand = mulberry32(seed >>> 0);
  const level = 1 + Math.floor(rand() * rand() * 22);
  const pick = (list: LookItem[]) => {
    const open = list.filter((i) => i.level <= level);
    return open[Math.floor(rand() * open.length)].id;
  };
  return { h: rand() < 0.5 ? "ninguno" : pick(HATS), f: pick(PRINTS) };
}

// ---- What a round earns ----------------------------------------------------------

export interface RoundStats {
  seeker: boolean;
  won: boolean;
  survived: boolean;
  captures: number;
  stars: number;
  near: number;
  bitten: number;
  /** Survived in the special spot. */
  special: boolean;
  /** Times I got away after the seeker saw me. */
  escapes: number;
  /** Kinds of spots I hid in this round. */
  kinds: string[];
}

export function roundXp(s: RoundStats): number {
  return 15 + s.captures * 12 + (s.survived ? 20 : 0) + s.stars * 4 + s.near * 5 + s.bitten * 8 + (s.special ? 25 : 0) + s.escapes * 8 + (s.won ? 15 : 0);
}

export interface MissionDef {
  id: string;
  text: string;
  goal: number;
  xp: number;
  count: (s: RoundStats) => number;
}

export const MISSIONS: MissionDef[] = [
  { id: "sobrevive2", text: "Sobrevive 2 rondas", goal: 2, xp: 70, count: (s) => (s.survived ? 1 : 0) },
  { id: "encuentra4", text: "Encuentra a 4 escondidos", goal: 4, xp: 70, count: (s) => s.captures },
  { id: "estrellas8", text: "Junta 8 estrellitas", goal: 8, xp: 60, count: (s) => s.stars },
  { id: "senuelo", text: "Que muerdan tu señuelo", goal: 1, xp: 60, count: (s) => s.bitten },
  { id: "especial", text: "Sobrevive en el escondite especial", goal: 1, xp: 90, count: (s) => (s.special ? 1 : 0) },
  { id: "casi3", text: "Que casi te encuentren 3 veces", goal: 3, xp: 60, count: (s) => s.near },
  { id: "debajo", text: "Escóndete debajo de una cama o una mesa", goal: 1, xp: 40, count: (s) => (s.kinds.some((k) => k === "cama" || k === "mesa") ? 1 : 0) },
  { id: "cortina", text: "Escóndete detrás de una cortina", goal: 1, xp: 40, count: (s) => (s.kinds.includes("cortina") ? 1 : 0) },
  { id: "escapa2", text: "Escápate del buscador 2 veces", goal: 2, xp: 70, count: (s) => s.escapes },
  { id: "rondas4", text: "Juega 4 rondas", goal: 4, xp: 50, count: () => 1 },
  { id: "buscador", text: "Gana una ronda buscando", goal: 1, xp: 80, count: (s) => (s.seeker && s.won ? 1 : 0) },
];

/** The day's three missions (same for everyone that UTC day). */
export function dailyMissions(day: string): MissionDef[] {
  const rand = mulberry32((Number(day) || 1) ^ 0x7e71);
  const pool = [...MISSIONS];
  const out: MissionDef[] = [];
  while (out.length < 3 && pool.length) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
  return out;
}

export interface TeviProgress {
  xp: number;
  look: TeviLook;
  /** The UTC day (yyyymmdd) the mission counters belong to. */
  day: string;
  missions: Record<string, number>;
  done: string[];
  rounds: number;
  found: number;
  stars: number;
}

const KEY = "tevi.progreso";
export const PROGRESS_EVENT = "tevi-progress";

const fresh = (): TeviProgress => ({ xp: 0, look: { ...DEFAULT_LOOK }, day: today(), missions: {}, done: [], rounds: 0, found: 0, stars: 0 });

export function loadProgress(): TeviProgress {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<TeviProgress> | null;
    if (!raw) return fresh();
    const p: TeviProgress = { ...fresh(), ...raw, look: { ...DEFAULT_LOOK, ...raw.look } };
    return p.day === today() ? p : { ...p, day: today(), missions: {}, done: [] };
  } catch {
    return fresh();
  }
}

export function storeProgress(p: TeviProgress) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // Not saved.
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PROGRESS_EVENT));
}

export interface RoundResult {
  gained: number;
  completed: MissionDef[];
  levelsUp: number;
  level: number;
}

/** Adds a finished round: experience, mission counters and the ones completed now. */
export function applyRound(p: TeviProgress, s: RoundStats): { next: TeviProgress; result: RoundResult } {
  const day = today();
  const base = p.day === day ? p : { ...p, day, missions: {}, done: [] };
  const missions = { ...base.missions };
  const completed: MissionDef[] = [];
  let gained = roundXp(s);
  for (const m of dailyMissions(day)) {
    missions[m.id] = Math.min(m.goal, (missions[m.id] ?? 0) + m.count(s));
    if (missions[m.id] >= m.goal && !base.done.includes(m.id)) {
      completed.push(m);
      gained += m.xp;
    }
  }
  const before = levelOf(base.xp).level;
  const next: TeviProgress = {
    ...base,
    xp: base.xp + gained,
    missions,
    done: [...base.done, ...completed.map((m) => m.id)],
    rounds: base.rounds + 1,
    found: base.found + s.captures,
    stars: base.stars + s.stars,
  };
  const level = levelOf(next.xp).level;
  return { next, result: { gained, completed, levelsUp: level - before, level } };
}
