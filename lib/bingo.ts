import { mulberry32 } from "./random";

/**
 * Bingo Talo's rules, pure (no Firebase, no DOM), so they run in tests and
 * on every client the same way.
 *
 * Variants:
 * - `clasico`: 75 balls, a 5×5 card — B 1–15, I 16–30, N 31–45 (the center
 *   is the free Talo square), G 46–60, O 61–75 — and a pattern to complete.
 * - `expres`: Talo's own short rule — 30 balls, a 3×3 card (columns 1–10,
 *   11–20, 21–30), the full card wins.
 *
 * A card is its numbers row-major (`cells[row * size + col]`, 0 = the free
 * square). Marks are kept as a set of cell indexes; a claim is valid only
 * when every cell of some shape of the pattern is marked *and* was called
 * (marks on numbers that didn't come out never count).
 */

export type Variant = "clasico" | "expres";

export interface VariantInfo {
  label: string;
  /** Cells per side. */
  size: number;
  /** Balls in the drum (numbered 1…balls). */
  balls: number;
  /** Numbers per column (column c holds c*span+1 … (c+1)*span). */
  span: number;
  /** Column letters shown on the card and with each ball ("" = none). */
  letters: string[];
  /** Whether the center is a free square. */
  free: boolean;
}

export const VARIANTS: Record<Variant, VariantInfo> = {
  clasico: { label: "Clásico 75", size: 5, balls: 75, span: 15, letters: ["B", "I", "N", "G", "O"], free: true },
  expres: { label: "Exprés", size: 3, balls: 30, span: 10, letters: ["", "", ""], free: false },
};

export type PatternId = "linea" | "esquinas" | "x" | "t" | "marco" | "lleno" | "talo";

export interface PatternInfo {
  label: string;
  /** A short description for the setup and the guide. */
  hint: string;
}

export const PATTERNS: Record<PatternId, PatternInfo> = {
  linea: { label: "Línea", hint: "Cualquier fila, columna o diagonal completa." },
  esquinas: { label: "4 esquinas", hint: "Las cuatro esquinas del cartón." },
  x: { label: "X", hint: "Las dos diagonales." },
  t: { label: "T", hint: "La fila de arriba y la columna del medio." },
  marco: { label: "Marco", hint: "Todo el borde del cartón." },
  lleno: { label: "Cartón lleno", hint: "Todas las casillas." },
  talo: { label: "Silueta Talo", hint: "La forma de un talo, con sus dos ojos sin marcar." },
};

/** The patterns a variant offers (Exprés is always the full card). */
export function patternsFor(variant: Variant): PatternId[] {
  return variant === "expres" ? ["lleno"] : (Object.keys(PATTERNS) as PatternId[]);
}

// ---- Cards -------------------------------------------------------------------------

export interface Card {
  variant: Variant;
  /** Row-major numbers; 0 = the free square. */
  cells: number[];
}

/** The column (0-based) a ball belongs to. */
export function columnOf(variant: Variant, ball: number): number {
  return Math.floor((ball - 1) / VARIANTS[variant].span);
}

/** "N-38" (or just "17" in Exprés). */
export function ballLabel(variant: Variant, ball: number): string {
  const letter = VARIANTS[variant].letters[columnOf(variant, ball)];
  return letter ? `${letter}-${ball}` : String(ball);
}

/** The center cell index of a card, or -1 when it has no free square. */
export function freeIndex(variant: Variant): number {
  const v = VARIANTS[variant];
  return v.free ? Math.floor((v.size * v.size) / 2) : -1;
}

/**
 * A card from a random source: each column takes `size` distinct numbers of
 * its range, sorted top to bottom (easier to read); the free square is 0.
 */
export function makeCard(variant: Variant, rand: () => number): Card {
  const v = VARIANTS[variant];
  const cells = new Array<number>(v.size * v.size).fill(0);
  for (let c = 0; c < v.size; c++) {
    const pool = Array.from({ length: v.span }, (_, i) => c * v.span + i + 1);
    // Fisher–Yates on the column's range, then take the first `size`.
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const picked = pool.slice(0, v.size).sort((a, b) => a - b);
    for (let r = 0; r < v.size; r++) cells[r * v.size + c] = picked[r];
  }
  const f = freeIndex(variant);
  if (f >= 0) cells[f] = 0;
  return { variant, cells };
}

/** A card from a seed (the same on every client: the daily challenge, rooms). */
export function seededCard(variant: Variant, seed: number): Card {
  return makeCard(variant, mulberry32(seed >>> 0));
}

/** Problems of a card (empty = valid): range, repeats, free square. Used by the tests and on claims. */
export function cardProblems(card: Card): string[] {
  const v = VARIANTS[card.variant];
  const out: string[] = [];
  if (card.cells.length !== v.size * v.size) out.push("tamaño");
  const seen = new Set<number>();
  const f = freeIndex(card.variant);
  card.cells.forEach((n, i) => {
    if (i === f) {
      if (n !== 0) out.push("centro no libre");
      return;
    }
    const col = i % v.size;
    if (!Number.isInteger(n) || n < col * v.span + 1 || n > (col + 1) * v.span) out.push(`fuera de rango ${n} en columna ${col}`);
    if (seen.has(n)) out.push(`repetido ${n}`);
    seen.add(n);
  });
  return out;
}

// ---- Patterns ------------------------------------------------------------------------

/** Every way to complete a pattern on a card of `size`: each is a list of cell indexes. */
export function patternShapes(pattern: PatternId, size: number): number[][] {
  const all = Array.from({ length: size * size }, (_, i) => i);
  const row = (r: number) => Array.from({ length: size }, (_, c) => r * size + c);
  const col = (c: number) => Array.from({ length: size }, (_, r) => r * size + c);
  const diag = Array.from({ length: size }, (_, i) => i * size + i);
  const anti = Array.from({ length: size }, (_, i) => i * size + (size - 1 - i));
  const mid = Math.floor(size / 2);
  switch (pattern) {
    case "linea":
      return [...Array.from({ length: size }, (_, r) => row(r)), ...Array.from({ length: size }, (_, c) => col(c)), diag, anti];
    case "esquinas":
      return [[0, size - 1, size * (size - 1), size * size - 1]];
    case "x":
      return [[...new Set([...diag, ...anti])]];
    case "t":
      return [[...new Set([...row(0), ...col(mid)])]];
    case "marco":
      return [all.filter((i) => i < size || i >= size * (size - 1) || i % size === 0 || i % size === size - 1)];
    case "lleno":
      return [all];
    case "talo": {
      // A talo seen from the front: rounded top, two eyes (left unmarked), a full body.
      if (size !== 5) return [all];
      const mask = [
        ".###.",
        "#.#.#",
        "#####",
        "#####",
        "#####",
      ];
      return [all.filter((i) => mask[Math.floor(i / size)][i % size] === "#")];
    }
  }
}

/** The cells a card counts as marked: what the player marked that was called, plus the free square. */
export function effectiveMarks(card: Card, marks: Iterable<number>, called: ReadonlySet<number>): Set<number> {
  const out = new Set<number>();
  for (const i of marks) {
    const n = card.cells[i];
    if (n !== undefined && n !== 0 && called.has(n)) out.add(i);
  }
  const f = freeIndex(card.variant);
  if (f >= 0) out.add(f);
  return out;
}

/**
 * How many cells are missing to complete the pattern, at best (0 = bingo).
 * `marked` are the cell indexes that count (see `effectiveMarks`).
 */
export function missingFor(pattern: PatternId, size: number, marked: ReadonlySet<number>): number {
  let best = Infinity;
  for (const shape of patternShapes(pattern, size)) {
    let miss = 0;
    for (const i of shape) if (!marked.has(i)) miss++;
    best = Math.min(best, miss);
  }
  return best;
}

/** The pattern shape that's complete (for the cell-by-cell check animation), or null. */
export function winningShape(pattern: PatternId, size: number, marked: ReadonlySet<number>): number[] | null {
  for (const shape of patternShapes(pattern, size)) if (shape.every((i) => marked.has(i))) return shape;
  return null;
}

/** Whether a «¡BINGO!» is right: the pattern done with marks that were all called. */
export function validClaim(card: Card, pattern: PatternId, marks: Iterable<number>, called: ReadonlySet<number>): boolean {
  return missingFor(pattern, VARIANTS[card.variant].size, effectiveMarks(card, marks, called)) === 0;
}

/**
 * How many cells the card is missing if it marked everything called so far
 * (what a perfect player would see): drives «¡A 1!» on the bots and the
 * duel. A person's badge uses their own marks instead.
 */
export function missingIfAllMarked(card: Card, pattern: PatternId, called: ReadonlySet<number>): number {
  const all = card.cells.map((_, i) => i);
  return missingFor(pattern, VARIANTS[card.variant].size, effectiveMarks(card, all, called));
}

// ---- The drum ----------------------------------------------------------------------------

/** A random integer in [0, n) from the browser's CSPRNG (falls back to Math.random only if missing). */
export function secureInt(n: number): number {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (!c?.getRandomValues) return Math.floor(Math.random() * n);
  // Rejection sampling, so every value is equally likely.
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const buf = new Uint32Array(1);
  do c.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % n;
}

/**
 * The next ball: one of those not called yet, picked when it's needed (so
 * the future order exists nowhere). `pick(n)` defaults to the CSPRNG.
 */
export function drawBall(variant: Variant, called: ReadonlySet<number>, pick: (n: number) => number = secureInt): number | null {
  const left: number[] = [];
  for (let b = 1; b <= VARIANTS[variant].balls; b++) if (!called.has(b)) left.push(b);
  return left.length ? left[pick(left.length)] : null;
}

/** The whole order from a seed (the daily challenge: everyone gets the same balls). */
export function seededOrder(variant: Variant, seed: number): number[] {
  const rand = mulberry32((seed ^ 0x5eed_b16) >>> 0);
  const order = Array.from({ length: VARIANTS[variant].balls }, (_, i) => i + 1);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** Today's challenge seed (the UTC day, so it's the same day for everyone). */
export function dailySeed(date = new Date()): number {
  return Number(date.toISOString().slice(0, 10).replace(/-/g, ""));
}

// ---- The caller's lines -------------------------------------------------------------------

/** Short, friendly lines the Talo Locutor says with a ball (picked by the ball, so everyone hears the same). */
const CALLS = [
  "¡{b}, ojo al dato!",
  "¡Sale el {b}!",
  "¡{b}, quién lo tiene!",
  "¡Atención: {b}!",
  "¡Llegó el {b}!",
  "¡{b}, márquenlo!",
  "¡{b}, calentito!",
  "¡Ahí va el {b}!",
];

/** The caller's line for a ball (some numbers have their own joke). */
export function callLine(variant: Variant, ball: number, nth: number): string {
  const b = ballLabel(variant, ball);
  const special: Record<number, string> = {
    1: `¡${b}, el primero de la lista!`,
    11: `¡${b}, las patitas de un talo!`,
    22: `¡${b}, dos patitos!`,
    33: `¡${b}, qué casualidad!`,
    44: `¡${b}, cuatro y cuatro!`,
    55: `¡${b}, doble cinco!`,
    75: `¡${b}, el último de la tómbola!`,
  };
  return special[ball] ?? CALLS[(ball * 7 + nth) % CALLS.length].replace("{b}", b);
}

// ---- Bots --------------------------------------------------------------------------------------

export type BotKind = "veloz" | "despistado" | "teatrero";

export const BOT_KINDS: Record<BotKind, { label: string; hint: string }> = {
  veloz: { label: "Veloz", hint: "Marca rapidísimo y canta apenas completa." },
  despistado: { label: "Despistado", hint: "A veces se le pasa un número y tarda en darse cuenta." },
  teatrero: { label: "Teatrero", hint: "Cuando está a una, a veces canta BINGO antes de tiempo… y se avergüenza." },
};

export interface BotBrain {
  kind: BotKind;
  /** ms to mark a called number of its card. */
  reactMs: [number, number];
  /** Chance of missing a number for a while. */
  missChance: number;
  /** ms to shout once complete. */
  claimMs: [number, number];
  /** Chance per ball, when at one, of a false «¡BINGO!». */
  bluff: number;
}

export function botBrain(kind: BotKind): BotBrain {
  switch (kind) {
    case "veloz":
      return { kind, reactMs: [350, 900], missChance: 0.02, claimMs: [250, 700], bluff: 0 };
    case "despistado":
      return { kind, reactMs: [900, 2600], missChance: 0.22, claimMs: [800, 2400], bluff: 0 };
    case "teatrero":
      return { kind, reactMs: [600, 1600], missChance: 0.06, claimMs: [400, 1300], bluff: 0.35 };
  }
}

/** The bots' mix for `n` bots: a bit of each personality. */
export function botLineup(n: number, rand: () => number): BotKind[] {
  const kinds: BotKind[] = ["veloz", "despistado", "teatrero"];
  return Array.from({ length: n }, (_, i) => (i < 3 ? kinds[i] : kinds[Math.floor(rand() * 3)]));
}

/** A delay in a [min, max] range. */
export const between = ([a, b]: [number, number], rand: () => number) => a + rand() * (b - a);

// ---- Speeds and titles ----------------------------------------------------------------------------

/** Seconds between balls the host can pick. */
export const SPEEDS = [3, 5, 7] as const;

/** Bots in Solo. */
export const BOT_COUNTS = [3, 5, 7] as const;

// ---- Fiesta Talo -----------------------------------------------------------------------------
//
// The variant with extra mechanics (a classic table is always offered next
// to it). 1–4 cards; points are only for the table (cosmetic) and come from
// PRECISION, never from speed: a mark made before the next ball counts in full
// and charges the helpers' meter; a later one counts half. A wrong tap only
// breaks the combo. Helpers only ever touch your own card and only use balls
// already called: none reveals future balls, marks uncalled numbers, changes
// the draw or touches anyone else's card.

export type Special = "estrella" | "estampa" | "hielo";

export const SPECIALS: Record<Special, { label: string; hint: string }> = {
  estrella: { label: "Estrella", hint: "Vale puntos extra." },
  estampa: { label: "Estampa", hint: "Al marcarla sueltas una estampa para tu álbum." },
  hielo: { label: "Escarchada", hint: "Necesita dos toques, o uno si ya marcaste una vecina." },
};

export const FIESTA_POINTS = {
  /** A mark in time (before the next ball). */
  mark: 25,
  /** Extra for a star square. */
  star: 50,
  /** Shared by the right BINGOs of a round. */
  bingo: 300,
  /** The combo multiplier grows every `comboStep` marks in time, up to `maxMult`. */
  comboStep: 3,
  maxMult: 4,
  /** Meter per mark in time; full (100) = one helper charge. */
  meter: 25,
  maxCharges: 3,
};

/** 2 or 3 special squares of a card, fixed by the card and the round's seed (the same on every screen). */
export function specialCells(cells: number[], variant: Variant, seed: number): Record<number, Special> {
  let h = seed >>> 0;
  for (const n of cells) h = Math.imul(h ^ n, 0x9e3779b1) >>> 0;
  const rand = mulberry32(h);
  const f = freeIndex(variant);
  const pool = cells.map((_, i) => i).filter((i) => i !== f);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const kinds: Special[] = ["estrella", "estampa", "hielo"];
  const n = VARIANTS[variant].size === 3 ? 2 : 2 + Math.floor(rand() * 2);
  const out: Record<number, Special> = {};
  for (let k = 0; k < n; k++) out[pool[k]] = kinds[k % 3];
  return out;
}

/** The combo multiplier for `combo` marks in time in a row. */
export function comboMult(combo: number): number {
  return Math.min(FIESTA_POINTS.maxMult, 1 + Math.floor(combo / FIESTA_POINTS.comboStep));
}

/** Points of one mark. */
export function markPoints(inTime: boolean, combo: number, special?: Special): number {
  const base = FIESTA_POINTS.mark * (inTime ? comboMult(combo) : 0.5);
  return Math.round(base + (special === "estrella" ? FIESTA_POINTS.star : 0));
}

/** The squares next to a cell (up, down, left, right). */
export function neighbors(i: number, size: number): number[] {
  const r = Math.floor(i / size);
  const c = i % size;
  const out: number[] = [];
  if (r > 0) out.push(i - size);
  if (r < size - 1) out.push(i + size);
  if (c > 0) out.push(i - 1);
  if (c < size - 1) out.push(i + 1);
  return out;
}

/** Whether a frozen square opens with one tap (a neighbor is already marked, the free square counts). */
export function thawedByNeighbor(i: number, variant: Variant, marks: ReadonlySet<number>): boolean {
  const f = freeIndex(variant);
  return neighbors(i, VARIANTS[variant].size).some((j) => j === f || marks.has(j));
}

export type Helper = "radar" | "doble" | "rompehielos" | "escudo";

export const HELPERS: Record<Helper, { label: string; hint: string; key: string }> = {
  radar: { label: "Talo Radar", hint: "Resalta los números ya cantados que se te pasaron, y el que te deja a una.", key: "Q" },
  doble: { label: "Doble Sello", hint: "Marca dos números ya cantados que tenías pendientes.", key: "W" },
  rompehielos: { label: "Rompehielos", hint: "Descongela tus casillas escarchadas.", key: "E" },
  escudo: { label: "Escudo de Combo", hint: "Tu próximo toque equivocado no corta el combo.", key: "T" },
};

/** Called numbers you have and didn't mark (cell indexes), for the Radar and the Doble Sello. */
export function missedCells(card: Card, marks: ReadonlySet<number>, called: ReadonlySet<number>): number[] {
  const f = freeIndex(card.variant);
  return card.cells.map((n, i) => i).filter((i) => i !== f && !marks.has(i) && called.has(card.cells[i]));
}

/** Of the missed cells, the one that leaves you closest to the pattern (Radar's «te deja a una»). */
export function bestMissed(card: Card, pattern: PatternId, marks: ReadonlySet<number>, called: ReadonlySet<number>): number | null {
  const size = VARIANTS[card.variant].size;
  let best: { i: number; miss: number } | null = null;
  for (const i of missedCells(card, marks, called)) {
    const miss = missingFor(pattern, size, effectiveMarks(card, [...marks, i], called));
    if (!best || miss < best.miss) best = { i, miss };
  }
  return best?.i ?? null;
}
