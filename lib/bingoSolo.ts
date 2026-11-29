import { get, ref, runTransaction } from "firebase/database";
import { getDb } from "./firebase";
import {
  BOT_KINDS,
  VARIANTS,
  between,
  botBrain,
  botLineup,
  drawBall,
  effectiveMarks,
  freeIndex,
  makeCard,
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

/**
 * A Bingo Talo match that runs in this browser only (Solo against bots, and
 * the daily challenge). Time-driven: the screen calls `step(game, now)` every
 * frame and plays the events it returns. Nothing here goes over the network
 * except the daily top 10.
 */

export const COUNTDOWN_MS = 3000;
/** After a false «¡BINGO!», how long the button waits. */
export const FALSE_LOCK_MS = 2000;
/** Points shared by whoever sings a right BINGO first (ties split them). */
export const WIN_POINTS = 100;
/** A right mark is worth this (participation, also for who didn't win). */
export const MARK_POINTS = 5;

export interface SoloOptions {
  variant: Variant;
  pattern: PatternId;
  /** Seconds between balls. */
  speed: number;
  bots: number;
  /** The daily challenge: no bots, today's seeded card, balls and pattern. */
  daily: boolean;
  autoMark: boolean;
}

export interface SoloPlayer {
  id: string;
  name: string;
  color: string;
  bot: BotKind | null;
  card: Card;
  /** Marked cell indexes (people mark by hand; bots by their brain). */
  marks: Set<number>;
  /** «¡BINGO!» is locked until then (after a false one). */
  lockUntil: number;
  /** A bot's pending marks: cell → when. */
  pending: Map<number, number>;
  /** A bot's shout: when, and whether it's a bluff. */
  shout: { at: number; bluff: boolean } | null;
  falseClaims: number;
  /** Right marks made (points and «Ojo de lince»). */
  rightMarks: number;
  brain: BotBrain | null;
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
  /** Right claims in the window of the current ball (they share first place). */
  winners: string[];
  /** The winning shape per winner, for the cell-by-cell check. */
  winShapes: Record<string, number[]>;
  /** When the check ends and the podium shows. */
  doneAt: number;
  /** Daily: the seeded order. */
  order: number[] | null;
  /** Ball count when the first right bingo came (daily score). */
  bingoBall: number;
  /** ms from the completing ball to my claim (daily tie-break). */
  claimMs: number;
  lastBallAt: number;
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

export function createSolo(opts: SoloOptions, me: { id: string; name: string; color: string }, now: number, daySeed: number): SoloGame {
  const rand = Math.random;
  const card = opts.daily ? seededCard(opts.variant, daySeed) : makeCard(opts.variant, rand);
  const players: SoloPlayer[] = [
    { id: me.id, name: me.name, color: me.color, bot: null, card, marks: new Set(), lockUntil: 0, pending: new Map(), shout: null, falseClaims: 0, rightMarks: 0, brain: null },
  ];
  if (!opts.daily) {
    botLineup(opts.bots, rand).forEach((kind, i) => {
      players.push({
        id: `bot${i}`,
        name: `${BOT_NAMES[i % BOT_NAMES.length]} · ${BOT_KINDS[kind].label}`,
        color: BOT_COLORS[i % BOT_COLORS.length],
        bot: kind,
        card: makeCard(opts.variant, rand),
        marks: new Set(),
        lockUntil: 0,
        pending: new Map(),
        shout: null,
        falseClaims: 0,
        rightMarks: 0,
        brain: botBrain(kind),
      });
    });
  }
  return {
    opts,
    status: "countdown",
    startAt: now + COUNTDOWN_MS,
    called: [],
    calledSet: new Set(),
    nextAt: now + COUNTDOWN_MS,
    players,
    winners: [],
    winShapes: {},
    doneAt: 0,
    order: opts.daily ? seededOrder(opts.variant, daySeed) : null,
    bingoBall: 0,
    claimMs: 0,
    lastBallAt: 0,
  };
}

export const meOf = (g: SoloGame) => g.players[0];

/** How many cells a player is missing with their own marks (people) — what «¡A 1!» shows. */
export function missingOf(g: SoloGame, p: SoloPlayer): number {
  return missingFor(g.opts.pattern, VARIANTS[g.opts.variant].size, effectiveMarks(p.card, p.marks, g.calledSet));
}

/** Toggles a mark on my card. Only called numbers can be marked (others: false, a gentle «todavía no»). */
export function toggleMark(g: SoloGame, cell: number): "on" | "off" | "no" {
  const me = meOf(g);
  const n = me.card.cells[cell];
  if (g.status !== "playing" || n === undefined || cell === freeIndex(g.opts.variant)) return "no";
  if (me.marks.has(cell)) {
    me.marks.delete(cell);
    return "off";
  }
  if (!g.calledSet.has(n)) return "no";
  me.marks.add(cell);
  me.rightMarks++;
  return "on";
}

/** «¡BINGO!» from a player; returns whether it was right. */
export function claim(g: SoloGame, id: string, now: number): boolean | null {
  const p = g.players.find((x) => x.id === id);
  if (!p || (g.status !== "playing" && g.status !== "checking") || now < p.lockUntil || g.winners.includes(id)) return null;
  // Only within the current ball's window once someone already won.
  if (g.status === "checking" && now >= g.nextAt) return null;
  const marks = p.bot ? [...p.marks] : p.marks;
  const ok = validClaim(p.card, g.opts.pattern, marks, g.calledSet);
  if (!ok) {
    p.falseClaims++;
    p.lockUntil = now + FALSE_LOCK_MS;
    return false;
  }
  g.winners.push(id);
  g.winShapes[id] = winningShape(g.opts.pattern, VARIANTS[g.opts.variant].size, effectiveMarks(p.card, marks, g.calledSet)) ?? [];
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
    const before = new Map(g.players.map((p) => [p.id, missingIfAllMarked(p.card, g.opts.pattern, g.calledSet)]));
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
    // Auto-mark (accessibility) marks it for me at once.
    const me = meOf(g);
    if (g.opts.autoMark) {
      const cell = me.card.cells.indexOf(ball);
      if (cell >= 0 && !me.marks.has(cell)) {
        me.marks.add(cell);
        me.rightMarks++;
      }
    }
    // Bots plan their marks.
    for (const p of g.players) {
      if (!p.brain) continue;
      const cell = p.card.cells.indexOf(ball);
      if (cell < 0) continue;
      const late = Math.random() < p.brain.missChance ? g.opts.speed * 1000 * (1 + Math.random() * 2) : 0;
      p.pending.set(cell, now + between(p.brain.reactMs, Math.random) + late);
    }
    // «¡A 1!» and the final duel, as everyone would be with every number marked.
    const atOne: string[] = [];
    for (const p of g.players) {
      const miss = missingIfAllMarked(p.card, g.opts.pattern, g.calledSet);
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
  for (const p of g.players) {
    if (!p.brain) continue;
    for (const [cell, at] of p.pending) {
      if (now < at) continue;
      p.pending.delete(cell);
      p.marks.add(cell);
      p.rightMarks++;
      ev.push({ type: "mark", id: p.id, cell });
    }
    if (g.winners.includes(p.id)) continue;
    const miss = missingOf(g, p);
    if (!p.shout) {
      if (miss === 0) p.shout = { at: now + between(p.brain.claimMs, Math.random), bluff: false };
      else if (miss === 1 && p.brain.bluff > 0 && now >= p.lockUntil && Math.random() < p.brain.bluff / 300) {
        // Checked every frame (~60 a second): now and then while it stays at one.
        p.shout = { at: now + between(p.brain.claimMs, Math.random), bluff: true };
      }
    }
    if (p.shout && now >= p.shout.at) {
      p.shout = null;
      const ok = claim(g, p.id, now);
      if (ok !== null) ev.push({ type: "claim", id: p.id, ok });
    }
  }
}

/** Points for the podium: the winners share `WIN_POINTS`; everyone adds their right marks. */
export function scoresOf(g: SoloGame): { id: string; name: string; color: string; score: number }[] {
  const share = g.winners.length ? Math.round(WIN_POINTS / g.winners.length) : 0;
  return g.players
    .map((p) => ({ id: p.id, name: p.name, color: p.color, score: (g.winners.includes(p.id) ? share : 0) + p.rightMarks * MARK_POINTS }))
    .sort((a, b) => b.score - a.score);
}

/** Funny titles for the end (only the ones that apply). */
export function titlesOf(g: SoloGame): { id: string; title: string }[] {
  const out: { id: string; title: string }[] = [];
  const humans = g.players;
  const lynx = [...humans].sort((a, b) => b.rightMarks - a.rightMarks)[0];
  if (lynx && lynx.rightMarks > 0) out.push({ id: lynx.id, title: "Ojo de lince" });
  const drama = humans.find((p) => p.falseClaims > 0);
  if (drama) out.push({ id: drama.id, title: "Rey del drama" });
  const close = humans.find((p) => !g.winners.includes(p.id) && missingOf(g, p) === 1);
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
