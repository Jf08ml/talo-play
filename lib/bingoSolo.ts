import { get, ref, runTransaction } from "firebase/database";
import { getDb } from "./firebase";
import {
  BOT_KINDS,
  FIESTA_POINTS,
  VARIANTS,
  between,
  botBrain,
  botLineup,
  comboMult,
  drawBall,
  effectiveMarks,
  makeCard,
  markPoints,
  missingFor,
  missingIfAllMarked,
  patternsFor,
  seededCard,
  seededOrder,
  validClaim,
  winningShape,
  type BotBrain,
  type BotKind,
  type Card,
  type PatternId,
  type Variant,
} from "./bingo";
import { createMyCards, tap, type MyCards } from "./bingoFiesta";

/**
 * A Bingo Talo match that runs in this browser only (Solo against bots, and
 * the daily challenge). Time-driven: the screen calls `step(game, now)` every
 * frame and plays the events it returns. Nothing here goes over the network
 * except the daily top 10.
 *
 * My cards are a `MyCards` (`lib/bingoFiesta.ts`, also used by the rooms);
 * the screen hands every change back with `setMine`. Bots play as many
 * cards as I do, mark by their brain and, in Fiesta Talo, keep a combo.
 */

export const COUNTDOWN_MS = 3000;
/** After a false «¡BINGO!», how long the button waits. */
export const FALSE_LOCK_MS = 2000;
/** Classic table: points shared by whoever sings a right BINGO first (ties split them). */
export const WIN_POINTS = 100;
/** Classic table: a right mark is worth this (participation, also for who didn't win). */
export const MARK_POINTS = 5;

export type Mode = "clasico" | "fiesta";

export interface SoloOptions {
  variant: Variant;
  pattern: PatternId;
  /** Seconds between balls. */
  speed: number;
  bots: number;
  /** The daily challenge: no bots, today's seeded card, balls and pattern (always classic, one card). */
  daily: boolean;
  autoMark: boolean;
  /** Fiesta Talo (combos, special squares, helpers) or the classic table. */
  mode: Mode;
  /** Cards per player, 1–4. */
  cards: number;
}

export interface SoloPlayer {
  id: string;
  name: string;
  color: string;
  bot: BotKind | null;
  cards: Card[];
  /** Marked cells per card (mine mirror `SoloGame.my`; bots mark by their brain). */
  marks: Set<number>[];
  /** «¡BINGO!» is locked until then (after a false one). */
  lockUntil: number;
  /** A bot's pending marks: "card:cell" → when, and the ball it answers. */
  pending: Map<string, { at: number; ball: number }>;
  /** A bot's shout: when, whether it's a bluff, and with which card. */
  shout: { at: number; bluff: boolean; card: number } | null;
  falseClaims: number;
  /** Right marks made (points and «Ojo de lince»). */
  rightMarks: number;
  brain: BotBrain | null;
  /** Fiesta: points, current combo and the best one. */
  points: number;
  combo: number;
  bestCombo: number;
}

export type SoloStatus = "countdown" | "playing" | "checking" | "done";

export interface SoloGame {
  opts: SoloOptions;
  status: SoloStatus;
  /** Countdown end = first ball. */
  startAt: number;
  called: number[];
  calledSet: Set<number>;
  /** When the next ball comes out. */
  nextAt: number;
  players: SoloPlayer[];
  /** My cards, combo, helpers… (the screen replaces it with `setMine`). */
  my: MyCards;
  /** Right claims in the window of the current ball (they share first place). */
  winners: string[];
  /** The winning shape per winner, for the cell-by-cell check. */
  winShapes: Record<string, { card: number; cells: number[] }>;
  /** When the check ends and the podium shows. */
  doneAt: number;
  /** Daily: the seeded order. */
  order: number[] | null;
  /** Ball count when the first right bingo came (daily score). */
  bingoBall: number;
  /** ms from the completing ball to my claim (daily tie-break). */
  claimMs: number;
  lastBallAt: number;
  /** The round's seed (the special squares). */
  seed: number;
  /** Helpers I used this round (for the progress). */
  helpersUsed: string[];
}

export type SoloEvent =
  | { type: "start" }
  | { type: "ball"; ball: number }
  | { type: "mark"; id: string; cell: number }
  | { type: "near"; id: string; missing: number }
  | { type: "duel"; ids: string[] }
  | { type: "claim"; id: string; ok: boolean }
  | { type: "end" };

const BOT_NAMES = ["Rayo", "Pelusa", "Chispa", "Coco", "Mimí", "Tito", "Lola", "Pipo"];
const BOT_COLORS = ["#2D5BFF", "#FF7A1A", "#00B26B", "#FF5FA2", "#8A4DFF", "#06b6d4", "#ef4444", "#a3e635"];

/** The daily challenge's pattern (rotates by day). */
export function dailyPattern(seed: number): PatternId {
  const list = patternsFor("clasico");
  return list[seed % list.length];
}

const fresh = (p: Omit<SoloPlayer, "marks" | "lockUntil" | "pending" | "shout" | "falseClaims" | "rightMarks" | "points" | "combo" | "bestCombo">): SoloPlayer => ({
  ...p,
  marks: p.cards.map(() => new Set<number>()),
  lockUntil: 0,
  pending: new Map(),
  shout: null,
  falseClaims: 0,
  rightMarks: 0,
  points: 0,
  combo: 0,
  bestCombo: 0,
});

export function createSolo(opts0: SoloOptions, me: { id: string; name: string; color: string }, now: number, daySeed: number): SoloGame {
  const opts: SoloOptions = opts0.daily ? { ...opts0, mode: "clasico", cards: 1 } : { ...opts0, cards: Math.max(1, Math.min(4, opts0.cards || 1)) };
  const rand = Math.random;
  const seed = Math.floor(rand() * 2 ** 31);
  const deal = () => Array.from({ length: opts.cards }, () => makeCard(opts.variant, rand));
  const myCards = opts.daily ? [seededCard(opts.variant, daySeed)] : deal();
  const players: SoloPlayer[] = [fresh({ id: me.id, name: me.name, color: me.color, bot: null, cards: myCards, brain: null })];
  if (!opts.daily) {
    botLineup(opts.bots, rand).forEach((kind, i) => {
      players.push(
        fresh({
          id: `bot${i}`,
          name: `${BOT_NAMES[i % BOT_NAMES.length]} · ${BOT_KINDS[kind].label}`,
          color: BOT_COLORS[i % BOT_COLORS.length],
          bot: kind,
          cards: deal(),
          brain: botBrain(kind),
        })
      );
    });
  }
  const my = createMyCards(myCards, seed, opts.mode === "fiesta");
  players[0].marks = my.marks;
  return {
    opts,
    status: "countdown",
    startAt: now + COUNTDOWN_MS,
    called: [],
    calledSet: new Set(),
    nextAt: now + COUNTDOWN_MS,
    players,
    my,
    winners: [],
    winShapes: {},
    doneAt: 0,
    order: opts.daily ? seededOrder(opts.variant, daySeed) : null,
    bingoBall: 0,
    claimMs: 0,
    lastBallAt: 0,
    seed,
    helpersUsed: [],
  };
}

export const meOf = (g: SoloGame) => g.players[0];

/** My cards changed (a tap, a helper): the match keeps them. */
export function setMine(g: SoloGame, my: MyCards, helper?: string) {
  g.my = my;
  const me = meOf(g);
  me.marks = my.marks;
  me.rightMarks = my.rightMarks;
  me.points = my.points;
  me.combo = my.combo;
  me.bestCombo = Math.max(me.bestCombo, my.combo);
  if (helper && !g.helpersUsed.includes(helper)) g.helpersUsed.push(helper);
}

/** How many cells a player's closest card is missing, with their own marks — what «¡A 1!» shows. */
export function missingOf(g: SoloGame, p: SoloPlayer): number {
  const size = VARIANTS[g.opts.variant].size;
  return Math.min(...p.cards.map((c, ci) => missingFor(g.opts.pattern, size, effectiveMarks(c, p.marks[ci], g.calledSet))));
}

/** The same if every called number were marked (the table's «¡A 1!» and the duel). */
function missingAll(g: SoloGame, p: SoloPlayer): number {
  return Math.min(...p.cards.map((c) => missingIfAllMarked(c, g.opts.pattern, g.calledSet)));
}

/** «¡BINGO!» from a player with one of their cards; returns whether it was right. */
export function claim(g: SoloGame, id: string, now: number, ci = 0): boolean | null {
  const p = g.players.find((x) => x.id === id);
  if (!p || (g.status !== "playing" && g.status !== "checking") || now < p.lockUntil || g.winners.includes(id)) return null;
  // Only within the current ball's window once someone already won.
  if (g.status === "checking" && now >= g.nextAt) return null;
  const card = p.cards[ci];
  const marks = p.marks[ci];
  const ok = !!card && validClaim(card, g.opts.pattern, marks, g.calledSet);
  if (!ok) {
    p.falseClaims++;
    p.lockUntil = now + FALSE_LOCK_MS;
    return false;
  }
  g.winners.push(id);
  g.winShapes[id] = { card: ci, cells: winningShape(g.opts.pattern, VARIANTS[g.opts.variant].size, effectiveMarks(card, marks, g.calledSet)) ?? [] };
  if (g.status === "playing") {
    g.status = "checking";
    g.bingoBall = g.called.length;
    if (id === meOf(g).id) g.claimMs = Math.max(0, now - g.lastBallAt);
    // Others still share first place if they sing before the next ball would have come out.
    g.doneAt = Math.max(g.nextAt, now + 2600);
  }
  return true;
}

/** Advances the match to `now`; returns what happened (for sounds and animations). */
export function step(g: SoloGame, now: number): SoloEvent[] {
  const ev: SoloEvent[] = [];
  if (g.status === "done") return ev;
  if (g.status === "countdown") {
    if (now < g.startAt) return ev;
    g.status = "playing";
    ev.push({ type: "start" });
  }
  if (g.status === "checking") {
    botsAct(g, now, ev);
    if (now >= g.doneAt) {
      g.status = "done";
      ev.push({ type: "end" });
    }
    return ev;
  }

  // The next ball.
  if (now >= g.nextAt) {
    const before = new Map(g.players.map((p) => [p.id, missingAll(g, p)]));
    const ball = g.order ? g.order[g.called.length] : drawBall(g.opts.variant, g.calledSet);
    if (ball === undefined || ball === null) {
      // Out of balls (only if nobody sang): it ends.
      g.status = "done";
      ev.push({ type: "end" });
      return ev;
    }
    g.called.push(ball);
    g.calledSet.add(ball);
    g.lastBallAt = now;
    g.nextAt = now + g.opts.speed * 1000;
    ev.push({ type: "ball", ball });
    // Auto-mark (accessibility) taps it for me at once, on every card (twice on a frozen square).
    if (g.opts.autoMark) {
      let my = g.my;
      my.cards.forEach((c, ci) => {
        const cell = c.cells.indexOf(ball);
        for (let k = 0; k < 2 && cell >= 0 && !my.marks[ci].has(cell); k++) my = tap(my, ci, cell, g.calledSet, ball)[0];
      });
      setMine(g, my);
    }
    // Bots plan their marks.
    for (const p of g.players) {
      if (!p.brain) continue;
      p.cards.forEach((c, ci) => {
        const cell = c.cells.indexOf(ball);
        if (cell < 0) return;
        // More cards, a bit slower per card.
        const late = Math.random() < p.brain!.missChance ? g.opts.speed * 1000 * (1 + Math.random() * 2) : 0;
        p.pending.set(`${ci}:${cell}`, { at: now + between(p.brain!.reactMs, Math.random) * (1 + ci * 0.25) + late, ball });
      });
    }
    // «¡A 1!» and the final duel, as everyone would be with every number marked.
    const atOne: string[] = [];
    for (const p of g.players) {
      const miss = missingAll(g, p);
      if (miss <= 2 && miss < (before.get(p.id) ?? 99)) ev.push({ type: "near", id: p.id, missing: miss });
      if (miss === 1) atOne.push(p.id);
    }
    if (atOne.length >= 2) ev.push({ type: "duel", ids: atOne });
  }
  botsAct(g, now, ev);
  return ev;
}

/** Bots mark what's due and sing when they're done (or the Teatrero bluffs). */
function botsAct(g: SoloGame, now: number, ev: SoloEvent[]) {
  const last = g.called[g.called.length - 1];
  const fiesta = g.opts.mode === "fiesta";
  for (const p of g.players) {
    if (!p.brain) continue;
    for (const [key, due] of p.pending) {
      if (now < due.at) continue;
      p.pending.delete(key);
      const [ci, cell] = key.split(":").map(Number);
      p.marks[ci].add(cell);
      p.rightMarks++;
      if (fiesta) {
        const inTime = due.ball === last;
        p.points += markPoints(inTime, p.combo);
        if (inTime) p.combo++;
        else p.combo = 0;
        p.bestCombo = Math.max(p.bestCombo, p.combo);
      }
      ev.push({ type: "mark", id: p.id, cell });
    }
    if (g.winners.includes(p.id)) continue;
    const size = VARIANTS[g.opts.variant].size;
    const misses = p.cards.map((c, ci) => missingFor(g.opts.pattern, size, effectiveMarks(c, p.marks[ci], g.calledSet)));
    const miss = Math.min(...misses);
    const card = misses.indexOf(miss);
    if (!p.shout) {
      if (miss === 0) p.shout = { at: now + between(p.brain.claimMs, Math.random), bluff: false, card };
      else if (miss === 1 && p.brain.bluff > 0 && now >= p.lockUntil && Math.random() < p.brain.bluff / 300) {
        // Checked every frame (~60 a second): now and then while it stays at one.
        p.shout = { at: now + between(p.brain.claimMs, Math.random), bluff: true, card };
      }
    }
    if (p.shout && now >= p.shout.at) {
      const ci = p.shout.card;
      p.shout = null;
      const ok = claim(g, p.id, now, ci);
      if (ok !== null) ev.push({ type: "claim", id: p.id, ok });
    }
  }
}

/** Shared first-place points of the round (classic 100, Fiesta 300). */
export const winPoints = (mode: Mode) => (mode === "fiesta" ? FIESTA_POINTS.bingo : WIN_POINTS);

/**
 * Points for the podium: the winners share the round's points; everyone adds
 * their marks (classic) or their Fiesta points. Whoever sang a right BINGO
 * goes first (Fiesta's points can add up past the BINGO's), then by points.
 */
export function scoresOf(g: SoloGame): { id: string; name: string; color: string; score: number }[] {
  const share = g.winners.length ? Math.round(winPoints(g.opts.mode) / g.winners.length) : 0;
  return g.players
    .map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      score: (g.winners.includes(p.id) ? share : 0) + (g.opts.mode === "fiesta" ? p.points : p.rightMarks * MARK_POINTS),
    }))
    .sort((a, b) => Number(g.winners.includes(b.id)) - Number(g.winners.includes(a.id)) || b.score - a.score);
}

/** The results' title: who sang BINGO. */
export function winnersTitle(names: string[]): string | undefined {
  if (!names.length) return "¡Se acabaron las bolas!";
  return names.length === 1 ? `¡BINGO de ${names[0]}!` : `¡BINGO compartido: ${names.join(" y ")}!`;
}

/** Funny titles for the end (only the ones that apply). */
export function titlesOf(g: SoloGame): { id: string; title: string }[] {
  const out: { id: string; title: string }[] = [];
  const all = g.players;
  const lynx = [...all].sort((a, b) => b.rightMarks - a.rightMarks)[0];
  if (lynx && lynx.rightMarks > 0) out.push({ id: lynx.id, title: "Ojo de lince" });
  if (g.opts.mode === "fiesta") {
    const king = [...all].sort((a, b) => b.bestCombo - a.bestCombo)[0];
    if (king && comboMult(king.bestCombo) > 1) out.push({ id: king.id, title: "Rey del combo" });
  }
  const drama = all.find((p) => p.falseClaims > 0);
  if (drama) out.push({ id: drama.id, title: "Rey del drama" });
  const close = all.find((p) => !g.winners.includes(p.id) && missingOf(g, p) === 1);
  if (close) out.push({ id: close.id, title: "Por un pelito" });
  return out;
}

// ---- Daily challenge: top 10 -------------------------------------------------------------

export interface DailyEntry {
  name: string;
  color: string;
  /** Balls it took to sing a right BINGO (fewer is better). */
  balls: number;
  /** ms from that ball to the shout (faster breaks ties). */
  ms: number;
}

const dailyRef = (day: number) => ref(getDb(), `rooms/_bingo/dia/d${day}`);
const better = (a: DailyEntry, b: DailyEntry) => a.balls - b.balls || a.ms - b.ms;

export async function getDaily(day: number): Promise<DailyEntry[]> {
  const snap = await get(dailyRef(day));
  return Object.values((snap.val() ?? {}) as Record<string, DailyEntry>).sort(better);
}

/** My result today, if it makes the top 10. A false BINGO costs a ball. */
export function submitDaily(day: number, id: string, player: { name: string; color: string }, balls: number, ms: number) {
  return runTransaction(dailyRef(day), (cur: Record<string, DailyEntry> | null) => {
    const top = { ...(cur ?? {}) };
    const mine = { name: player.name, color: player.color, balls, ms: Math.round(ms) };
    if (top[id] && better(top[id], mine) <= 0) return undefined;
    top[id] = mine;
    const keep = Object.entries(top)
      .sort((a, b) => better(a[1], b[1]))
      .slice(0, 10);
    if (!keep.some(([k]) => k === id)) return undefined;
    return Object.fromEntries(keep);
  });
}

/** Whether I already played today's challenge on this device (one try a day). */
export const DAILY_KEY = "bingo.dia";
