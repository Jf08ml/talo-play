import { mulberry32 } from "./random";
import { levelOf, today } from "./arenaProgress";
import type { PatternId, Variant } from "./bingo";

export { levelOf, today };

/**
 * Bingo Talo's progress, with no money anywhere: experience and levels,
 * «estrellitas» earned only by playing (participating, cooperating, missions
 * — never bought), a shop that sells looks directly (no chance), an album of
 * stamps per themed room, three optional missions (one free swap a day), a
 * weekly streak (one day a week is enough; missing a week never takes
 * anything away), milestones that never reset and achievements, some secret.
 *
 * Pure except load/store. Signed in, `lib/bingoProgressSync.ts` keeps it on
 * the account (`bingoProgress/{uid}`), merged by max XP; this device's copy
 * is a cache.
 */

// ---- Themed rooms and the album ----------------------------------------------------------

export type ThemeId = "parque" | "feria" | "playa" | "espacio";

export interface Theme {
  label: string;
  /** Stage tint behind the caller (flat). */
  color: string;
  /** Level that opens the room. */
  level: number;
  /** Its 8 stamps (append only: they're stored by index). */
  stamps: { name: string; emoji: string }[];
}

export const THEMES: Record<ThemeId, Theme> = {
  parque: {
    label: "Parque de Juguetes",
    color: "#FF7A1A",
    level: 1,
    stamps: [
      { name: "Pelota", emoji: "⚽" },
      { name: "Cometa", emoji: "🪁" },
      { name: "Osito", emoji: "🧸" },
      { name: "Patineta", emoji: "🛹" },
      { name: "Globo", emoji: "🎈" },
      { name: "Bloques", emoji: "🧱" },
      { name: "Robot", emoji: "🤖" },
      { name: "Yoyó", emoji: "🪀" },
    ],
  },
  feria: {
    label: "Feria Nocturna",
    color: "#8A4DFF",
    level: 3,
    stamps: [
      { name: "Algodón", emoji: "🍭" },
      { name: "Rueda", emoji: "🎡" },
      { name: "Carrusel", emoji: "🎠" },
      { name: "Palomitas", emoji: "🍿" },
      { name: "Fuegos", emoji: "🎆" },
      { name: "Montaña rusa", emoji: "🎢" },
      { name: "Tiro al blanco", emoji: "🎯" },
      { name: "Farolito", emoji: "🏮" },
    ],
  },
  playa: {
    label: "Playa Talo",
    color: "#00B26B",
    level: 6,
    stamps: [
      { name: "Sombrilla", emoji: "⛱️" },
      { name: "Concha", emoji: "🐚" },
      { name: "Cangrejo", emoji: "🦀" },
      { name: "Ola", emoji: "🌊" },
      { name: "Castillo", emoji: "🏰" },
      { name: "Helado", emoji: "🍦" },
      { name: "Palmera", emoji: "🌴" },
      { name: "Pececito", emoji: "🐠" },
    ],
  },
  espacio: {
    label: "Estación Espacial",
    color: "#2D5BFF",
    level: 10,
    stamps: [
      { name: "Cohete", emoji: "🚀" },
      { name: "Saturno", emoji: "🪐" },
      { name: "Luna", emoji: "🌙" },
      { name: "Estrella", emoji: "⭐" },
      { name: "Ovni", emoji: "🛸" },
      { name: "Astronauta", emoji: "🧑‍🚀" },
      { name: "Cometa", emoji: "☄️" },
      { name: "Satélite", emoji: "🛰️" },
    ],
  },
};

export const THEME_IDS = Object.keys(THEMES) as ThemeId[];

/**
 * The stamp an Estampa square drops: one of the theme's stamps you DON'T have,
 * each with the same chance (shown to the player as «1 de N»). A complete
 * theme gives estrellitas instead. Free, earned by playing, no repeats.
 */
export function stampChance(p: BingoProgress, theme: ThemeId): { missing: number[]; chance: string } {
  const owned = new Set(p.album[theme] ?? []);
  const missing = THEMES[theme].stamps.map((_, i) => i).filter((i) => !owned.has(i));
  return { missing, chance: missing.length ? `1 de ${missing.length}` : "completo" };
}

// ---- Shop (direct, no chance) -------------------------------------------------------------

export type ShopKind = "sello" | "marco" | "voz" | "efecto";

export interface ShopItem {
  id: string;
  kind: ShopKind;
  label: string;
  /** Estrellitas (0 = yours from the start). */
  price: number;
  /** Level needed to buy it. */
  level: number;
  /** Colors (stamps, frames, effects) or the caller's voice. */
  colors?: string[];
  voice?: { pitch: number; rate: number };
}

export const SHOP: ShopItem[] = [
  { id: "sello-violeta", kind: "sello", label: "Sello violeta", price: 0, level: 1, colors: ["#8A4DFF"] },
  { id: "sello-rosa", kind: "sello", label: "Sello rosa", price: 40, level: 1, colors: ["#FF5FA2"] },
  { id: "sello-verde", kind: "sello", label: "Sello verde", price: 40, level: 2, colors: ["#00B26B"] },
  { id: "sello-naranja", kind: "sello", label: "Sello naranja", price: 40, level: 2, colors: ["#FF7A1A"] },
  { id: "sello-azul", kind: "sello", label: "Sello azul", price: 60, level: 4, colors: ["#2D5BFF"] },
  { id: "sello-dorado", kind: "sello", label: "Sello dorado", price: 150, level: 7, colors: ["#E2A500"] },
  { id: "sello-arcoiris", kind: "sello", label: "Sello arcoíris", price: 250, level: 12, colors: ["#FF5FA2", "#FF7A1A", "#FFD400", "#00B26B", "#2D5BFF", "#8A4DFF"] },
  { id: "marco-tinta", kind: "marco", label: "Marco tinta", price: 0, level: 1, colors: ["#1c1c1c"] },
  { id: "marco-amarillo", kind: "marco", label: "Marco amarillo", price: 60, level: 2, colors: ["#FFD400"] },
  { id: "marco-rosa", kind: "marco", label: "Marco rosa", price: 60, level: 3, colors: ["#FF5FA2"] },
  { id: "marco-verde", kind: "marco", label: "Marco verde", price: 80, level: 5, colors: ["#00B26B"] },
  { id: "marco-violeta", kind: "marco", label: "Marco violeta", price: 120, level: 8, colors: ["#8A4DFF"] },
  { id: "voz-normal", kind: "voz", label: "Locutor normal", price: 0, level: 1, voice: { pitch: 1, rate: 1.05 } },
  { id: "voz-grave", kind: "voz", label: "Locutor grave", price: 80, level: 3, voice: { pitch: 0.6, rate: 0.95 } },
  { id: "voz-agudo", kind: "voz", label: "Locutor agudito", price: 80, level: 4, voice: { pitch: 1.6, rate: 1.1 } },
  { id: "voz-rapido", kind: "voz", label: "Locutor apurado", price: 100, level: 6, voice: { pitch: 1.1, rate: 1.45 } },
  { id: "efecto-confeti", kind: "efecto", label: "Confeti Talo", price: 0, level: 1, colors: ["#FFD400", "#FF5FA2", "#FF7A1A", "#2D5BFF", "#00B26B", "#8A4DFF"] },
  { id: "efecto-dorado", kind: "efecto", label: "Lluvia dorada", price: 120, level: 5, colors: ["#FFD400", "#E2A500", "#FFF3B0"] },
  { id: "efecto-helado", kind: "efecto", label: "Brisa helada", price: 120, level: 6, colors: ["#B8F1FF", "#5FD0FF", "#FFFFFF"] },
  { id: "efecto-fuego", kind: "efecto", label: "Chispas", price: 160, level: 9, colors: ["#FF7A1A", "#FF3D3D", "#FFD400"] },
];

export const SHOP_KINDS: Record<ShopKind, string> = { sello: "Sellos", marco: "Marcos de cartón", voz: "Voces del locutor", efecto: "Efectos de BINGO" };

export const itemOf = (id: string) => SHOP.find((i) => i.id === id);

// ---- Missions, milestones and achievements ---------------------------------------------------

/** What a round leaves for the progress (counted by the game). */
export interface RoundStats {
  variant: Variant;
  pattern: PatternId;
  fiesta: boolean;
  cards: number;
  won: boolean;
  /** Shared first place. */
  tie: boolean;
  rightMarks: number;
  wrongTaps: number;
  falseClaims: number;
  maxCombo: number;
  helpers: string[];
  /** Estampa squares marked. */
  stampsDropped: number;
  /** I was at one when someone else sang. */
  nearMiss: boolean;
  /** Someone sang a right BINGO in the round (everyone gets the «¡Brindis Talo!»). */
  brindis: boolean;
  /** People in the round (bots aside). */
  people: number;
  online: boolean;
  daily: boolean;
  /** Ball count at my BINGO (0 if I didn't sing). */
  wonAtBall: number;
  theme: ThemeId;
}

export interface MissionDef {
  id: string;
  text: string;
  goal: number;
  stars: number;
  count: (s: RoundStats) => number;
}

export const MISSIONS: MissionDef[] = [
  { id: "jugar3", text: "Juega 3 rondas", goal: 3, stars: 20, count: () => 1 },
  { id: "marcar40", text: "Marca 40 números", goal: 40, stars: 20, count: (s) => s.rightMarks },
  { id: "bingo1", text: "Canta un BINGO bien cantado", goal: 1, stars: 30, count: (s) => (s.won ? 1 : 0) },
  { id: "grupo2", text: "Juega 2 rondas con otras personas", goal: 2, stars: 30, count: (s) => (s.people >= 2 ? 1 : 0) },
  { id: "fiesta2", text: "Juega 2 rondas de Fiesta Talo", goal: 2, stars: 25, count: (s) => (s.fiesta ? 1 : 0) },
  { id: "combo4", text: "Llega a un combo de 6", goal: 1, stars: 30, count: (s) => (s.maxCombo >= 6 ? 1 : 0) },
  { id: "ayuda3", text: "Usa 3 talos-ayudantes", goal: 3, stars: 25, count: (s) => s.helpers.length },
  { id: "estampa2", text: "Marca 2 casillas Estampa", goal: 2, stars: 25, count: (s) => s.stampsDropped },
  { id: "brindis3", text: "Brinda 3 veces con la mesa", goal: 3, stars: 20, count: (s) => (s.brindis ? 1 : 0) },
  { id: "expres2", text: "Juega 2 rondas Exprés", goal: 2, stars: 20, count: (s) => (s.variant === "expres" ? 1 : 0) },
  { id: "precision", text: "Termina una ronda sin toques equivocados", goal: 1, stars: 25, count: (s) => (s.rightMarks >= 5 && s.wrongTaps === 0 ? 1 : 0) },
];

/** Today's three (same for everyone that UTC day), with my swap applied. */
export function todaysMissions(p: BingoProgress): MissionDef[] {
  const rand = mulberry32((Number(today()) || 1) ^ 0xb1d60);
  const pool = [...MISSIONS];
  const out: MissionDef[] = [];
  while (out.length < 3 && pool.length) out.push(pool.splice(Math.floor(rand() * pool.length), 1)[0]);
  if (p.day === today() && p.swapped) {
    const at = out.findIndex((m) => m.id === p.swapped!.from);
    const to = MISSIONS.find((m) => m.id === p.swapped!.to);
    if (at >= 0 && to) out[at] = to;
  }
  return out;
}

/** Swaps one of today's missions for another (once a day, free). */
export function swapMission(p: BingoProgress, from: string): BingoProgress | null {
  const base = fresh(p);
  if (base.swapped) return null;
  const current = todaysMissions(base);
  if (!current.some((m) => m.id === from) || base.done.includes(from)) return null;
  const options = MISSIONS.filter((m) => !current.some((c) => c.id === m.id));
  const to = options[Math.floor(Math.random() * options.length)];
  return to ? { ...base, swapped: { from, to: to.id } } : null;
}

export interface Achievement {
  id: string;
  label: string;
  text: string;
  /** Shown as «???» until unlocked. */
  secret?: boolean;
  check: (p: BingoProgress, s: RoundStats) => boolean;
}

const wonWith = (pattern: PatternId) => (_: BingoProgress, s: RoundStats) => s.won && s.variant === "clasico" && s.pattern === pattern;

export const ACHIEVEMENTS: Achievement[] = [
  { id: "primera", label: "¡Hola, tómbola!", text: "Juega tu primera ronda.", check: (p) => p.rounds >= 1 },
  { id: "bingo1", label: "Primer BINGO", text: "Canta tu primer BINGO.", check: (p) => p.bingos >= 1 },
  { id: "bingo10", label: "Cantor", text: "Canta 10 BINGOS.", check: (p) => p.bingos >= 10 },
  { id: "bingo50", label: "Voz de oro", text: "Canta 50 BINGOS.", check: (p) => p.bingos >= 50 },
  { id: "rondas10", label: "Habitué", text: "Juega 10 rondas.", check: (p) => p.rounds >= 10 },
  { id: "rondas100", label: "De la casa", text: "Juega 100 rondas.", check: (p) => p.rounds >= 100 },
  { id: "marcas100", label: "Sellador", text: "Marca 100 números.", check: (p) => p.marks >= 100 },
  { id: "marcas1000", label: "Sellador mayor", text: "Marca 1.000 números.", check: (p) => p.marks >= 1000 },
  { id: "combo6", label: "En racha", text: "Llega a un combo de 6 en Fiesta Talo.", check: (_, s) => s.maxCombo >= 6 },
  { id: "combo12", label: "Imparable", text: "Llega a un combo de 12.", check: (_, s) => s.maxCombo >= 12 },
  { id: "ayudantes", label: "Equipo completo", text: "Usa los cuatro talos-ayudantes.", check: (p) => (p.helpersUsed ?? []).length >= 4 },
  { id: "expres", label: "Exprés", text: "Gana una ronda Exprés.", check: (_, s) => s.won && s.variant === "expres" },
  { id: "linea", label: "En línea recta", text: "Gana con una línea.", check: wonWith("linea") },
  { id: "esquinas", label: "Rincones", text: "Gana con las 4 esquinas.", check: wonWith("esquinas") },
  { id: "x", label: "Equis", text: "Gana con la X.", check: wonWith("x") },
  { id: "t", label: "Te gané", text: "Gana con la T.", check: wonWith("t") },
  { id: "marco", label: "Enmarcado", text: "Gana con el marco.", check: wonWith("marco") },
  { id: "lleno", label: "Cartón lleno", text: "Gana llenando el cartón.", check: (_, s) => s.won && s.pattern === "lleno" && s.variant === "clasico" },
  { id: "talo", label: "Silueta Talo", text: "Gana con la silueta Talo.", check: wonWith("talo") },
  { id: "cuatro", label: "Malabarista", text: "Juega con 4 cartones a la vez.", check: (_, s) => s.cards >= 4 },
  { id: "cuatrogana", label: "Pulpo", text: "Gana jugando con 4 cartones.", check: (_, s) => s.won && s.cards >= 4 },
  { id: "empate", label: "Mitad y mitad", text: "Comparte el primer puesto.", check: (_, s) => s.won && s.tie },
  { id: "pelito", label: "Por un pelito", text: "Queda a uno cuando otro canta BINGO.", check: (_, s) => s.nearMiss },
  { id: "grupo", label: "En patota", text: "Juega una ronda con 4 personas o más.", check: (_, s) => s.people >= 4 },
  { id: "publica", label: "Mesa abierta", text: "Juega en una mesa en línea.", check: (_, s) => s.online },
  { id: "desafio", label: "Madrugador", text: "Completa un Desafío del Día.", check: (_, s) => s.daily && s.won },
  { id: "estampas10", label: "Coleccionista", text: "Junta 10 estampas.", check: (p) => stampCount(p) >= 10 },
  { id: "album1", label: "Álbum completo", text: "Completa una sala temática del álbum.", check: (p) => THEME_IDS.some((t) => (p.album[t] ?? []).length >= THEMES[t].stamps.length) },
  { id: "albumes", label: "Gran coleccionista", text: "Completa las cuatro salas del álbum.", check: (p) => THEME_IDS.every((t) => (p.album[t] ?? []).length >= THEMES[t].stamps.length) },
  { id: "racha3", label: "Constante", text: "Juega 3 semanas seguidas.", check: (p) => p.streak >= 3 },
  { id: "compra", label: "Estrenando", text: "Consigue algo de la tienda con estrellitas.", check: (p) => p.owned.length > SHOP.filter((i) => i.price === 0).length },
  // Secret and funny.
  { id: "drama", label: "Rey del drama", text: "Canta 3 BINGOS falsos en una ronda.", secret: true, check: (_, s) => s.falseClaims >= 3 },
  { id: "principiante", label: "Suerte de principiante", text: "Gana en las primeras 12 bolas.", secret: true, check: (_, s) => s.won && s.wonAtBall > 0 && s.wonAtBall <= 12 },
  { id: "mano", label: "Mano firme", text: "Gana sin un solo toque equivocado.", secret: true, check: (_, s) => s.won && s.wrongTaps === 0 && s.falseClaims === 0 },
  { id: "dormido", label: "Siesta", text: "Termina una ronda sin marcar nada.", secret: true, check: (_, s) => s.rightMarks === 0 },
];

// ---- Saved progress ---------------------------------------------------------------------------

export interface BingoProgress {
  xp: number;
  stars: number;
  /** Shop items owned and the ones in use. */
  owned: string[];
  equipped: Partial<Record<ShopKind, string>>;
  /** Stamps per theme (indexes into THEMES[t].stamps). */
  album: Partial<Record<ThemeId, number[]>>;
  /** The themed room I play in. */
  theme: ThemeId;
  /** UTC day the mission counters belong to; counters; paid ones; my swap. */
  day: string;
  missions: Record<string, number>;
  done: string[];
  swapped: { from: string; to: string } | null;
  /** Weekly streak: the last week I played (Monday, yyyymmdd) and how many in a row. */
  week: string;
  streak: number;
  /** Milestones (never reset). */
  rounds: number;
  bingos: number;
  marks: number;
  helpersUsed: string[];
  achievements: string[];
}

const KEY = "bingo.progreso";
export const PROGRESS_EVENT = "bingo-progress";
const FREE = SHOP.filter((i) => i.price === 0).map((i) => i.id);

export function blank(): BingoProgress {
  return {
    xp: 0,
    stars: 0,
    owned: [...FREE],
    equipped: { sello: "sello-violeta", marco: "marco-tinta", voz: "voz-normal", efecto: "efecto-confeti" },
    album: {},
    theme: "parque",
    day: today(),
    missions: {},
    done: [],
    swapped: null,
    week: "",
    streak: 0,
    rounds: 0,
    bingos: 0,
    marks: 0,
    helpersUsed: [],
    achievements: [],
  };
}

/** A new UTC day resets only the missions' counters (never the milestones). */
function fresh(p: BingoProgress): BingoProgress {
  return p.day === today() ? p : { ...p, day: today(), missions: {}, done: [], swapped: null };
}

export function normalize(raw: Partial<BingoProgress> | null | undefined): BingoProgress {
  const b = blank();
  if (!raw) return b;
  const p: BingoProgress = {
    ...b,
    ...raw,
    owned: [...new Set([...FREE, ...(raw.owned ?? [])])],
    equipped: { ...b.equipped, ...(raw.equipped ?? {}) },
    album: raw.album ?? {},
    missions: raw.missions ?? {},
    done: raw.done ?? [],
    swapped: raw.swapped ?? null,
    helpersUsed: raw.helpersUsed ?? [],
    achievements: raw.achievements ?? [],
  };
  return fresh(p);
}

export function loadProgress(): BingoProgress {
  try {
    return normalize(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return blank();
  }
}

export function storeProgress(p: BingoProgress) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {}
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PROGRESS_EVENT));
}

export const stampCount = (p: BingoProgress) => THEME_IDS.reduce((n, t) => n + (p.album[t] ?? []).length, 0);

/** The Monday (UTC, yyyymmdd) of the week of `date`. */
export function mondayOf(date = new Date()): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

function weekBefore(monday: string): string {
  const d = new Date(Date.UTC(+monday.slice(0, 4), +monday.slice(4, 6) - 1, +monday.slice(6, 8) - 7));
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

export interface RoundReward {
  xp: number;
  stars: number;
  stamps: { theme: ThemeId; index: number }[];
  missions: MissionDef[];
  achievements: Achievement[];
  levelsUp: number;
  level: number;
  streak: number;
  brindis: boolean;
  nearMiss: boolean;
}

/**
 * A finished round: experience and estrellitas (playing, cooperating, a bonus
 * for playing in a group), the stamps its Estampa squares dropped (missing
 * ones only), missions, the weekly streak, milestones and achievements.
 */
export function applyRound(p0: BingoProgress, s: RoundStats, rand: () => number = Math.random): { next: BingoProgress; reward: RoundReward } {
  const p = fresh(p0);
  const before = levelOf(p.xp).level;
  let xp = 15 + s.rightMarks * 2 + (s.won ? 40 : 0) + Math.min(20, s.maxCombo * 2) + (s.people >= 2 ? 10 : 0);
  let stars = 5 + (s.won ? 10 : 0) + (s.brindis ? 3 : 0) + (s.nearMiss ? 5 : 0) + (s.people >= 2 ? 5 : 0);

  // Stamps: one per Estampa square, always one you don't have; a full theme pays estrellitas.
  const album = { ...p.album };
  const stamps: RoundReward["stamps"] = [];
  for (let k = 0; k < s.stampsDropped; k++) {
    const owned = new Set(album[s.theme] ?? []);
    const missing = THEMES[s.theme].stamps.map((_, i) => i).filter((i) => !owned.has(i));
    if (!missing.length) {
      stars += 15;
      continue;
    }
    const index = missing[Math.floor(rand() * missing.length)];
    album[s.theme] = [...owned, index].sort((a, b) => a - b);
    stamps.push({ theme: s.theme, index });
  }
  // «¡Por un pelito!»: a stamp of the theme too, when I was at one.
  if (s.nearMiss) {
    const owned = new Set(album[s.theme] ?? []);
    const missing = THEMES[s.theme].stamps.map((_, i) => i).filter((i) => !owned.has(i));
    if (missing.length) {
      const index = missing[Math.floor(rand() * missing.length)];
      album[s.theme] = [...owned, index].sort((a, b) => a - b);
      stamps.push({ theme: s.theme, index });
    }
  }

  // Missions.
  const missions = { ...p.missions };
  const done = [...p.done];
  const completed: MissionDef[] = [];
  for (const m of todaysMissions(p)) {
    missions[m.id] = Math.min(m.goal, (missions[m.id] ?? 0) + m.count(s));
    if (missions[m.id] >= m.goal && !done.includes(m.id)) {
      done.push(m.id);
      completed.push(m);
      stars += m.stars;
      xp += 30;
    }
  }

  // The weekly streak: playing in a new week adds one if the last week was played too.
  const week = mondayOf();
  const streak = p.week === week ? p.streak : p.week === weekBefore(week) ? p.streak + 1 : 1;

  let next: BingoProgress = {
    ...p,
    xp: p.xp + xp,
    stars: p.stars + stars,
    album,
    missions,
    done,
    week,
    streak,
    rounds: p.rounds + 1,
    bingos: p.bingos + (s.won ? 1 : 0),
    marks: p.marks + s.rightMarks,
    helpersUsed: [...new Set([...p.helpersUsed, ...s.helpers])],
  };
  const unlocked = ACHIEVEMENTS.filter((a) => !next.achievements.includes(a.id) && a.check(next, s));
  if (unlocked.length) {
    next = { ...next, achievements: [...next.achievements, ...unlocked.map((a) => a.id)], stars: next.stars + unlocked.length * 10 };
    stars += unlocked.length * 10;
  }
  const level = levelOf(next.xp).level;
  return {
    next,
    reward: { xp, stars, stamps, missions: completed, achievements: unlocked, levelsUp: level - before, level, streak, brindis: s.brindis, nearMiss: s.nearMiss },
  };
}

/** Gets an item from the shop with estrellitas (and the level it asks for). */
export function buy(p: BingoProgress, id: string): BingoProgress | null {
  const item = itemOf(id);
  if (!item || p.owned.includes(id) || p.stars < item.price || levelOf(p.xp).level < item.level) return null;
  return { ...p, stars: p.stars - item.price, owned: [...p.owned, id], equipped: { ...p.equipped, [item.kind]: id } };
}

export function equip(p: BingoProgress, id: string): BingoProgress | null {
  const item = itemOf(id);
  if (!item || !p.owned.includes(id)) return null;
  return { ...p, equipped: { ...p.equipped, [item.kind]: id } };
}

export function setTheme(p: BingoProgress, theme: ThemeId): BingoProgress | null {
  return levelOf(p.xp).level >= THEMES[theme].level ? { ...p, theme } : null;
}

/** What's in use, resolved to colors and voice. */
export function looks(p: BingoProgress) {
  const get = (k: ShopKind, fallback: string) => itemOf(p.equipped[k] ?? fallback) ?? itemOf(fallback)!;
  return {
    stamp: get("sello", "sello-violeta").colors!,
    frame: get("marco", "marco-tinta").colors![0],
    voice: get("voz", "voz-normal").voice!,
    effect: get("efecto", "efecto-confeti").colors!,
    theme: THEMES[p.theme],
  };
}
