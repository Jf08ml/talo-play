import { get, onValue, push, ref, runTransaction, serverTimestamp, set, update, type Unsubscribe } from "firebase/database";
import { getDb } from "./firebase";
import { generateRoomCode } from "./ids";
import { makeSeed } from "./random";
import { serverNow } from "./serverTime";
import { transactState } from "./transact";
import {
  BOT_KINDS,
  FIESTA_POINTS,
  VARIANTS,
  botLineup,
  drawBall,
  effectiveMarks,
  makeCard,
  missingFor,
  patternsFor,
  validClaim,
  winningShape,
  type BotKind,
  type Card,
  type PatternId,
  type Variant,
} from "./bingo";

/**
 * Bingo Talo rooms with friends (Firebase RTDB, no server of our own; see
 * docs/bingo/PLAN.md §1).
 *
 * - Balls are drawn one at a time inside a transaction (`drawNext`), with the
 *   CSPRNG, when the speed's time is up; any client may do it and the ball
 *   count guards it, so it happens once. The future order exists nowhere.
 * - Cards are dealt at the start (`startBingo`) and kept in the state, so a
 *   player who reloads gets theirs back.
 * - A «¡BINGO!» is a transaction with the player's marks (`claimBingo`):
 *   checked against the dealt card and the balls drawn. Every right claim
 *   before the next ball would come (`tieUntil`) shares first place; points
 *   are split. A wrong one only locks that player for `FALSE_LOCK_MS`.
 * - Marks are local; a snapshot (`marks/g{n}/{id}` = "points;3,7|12", the
 *   cards split by "|") lets the others see «¡A 1!», a reconnecting player
 *   recover them and the podium add everyone's points.
 * - `meta.mode` "fiesta" (Fiesta Talo: combos, special squares, helpers;
 *   specials from `startedAt`, the same on every screen) or "clasico";
 *   `meta.cards` 1–4 cards each.
 * - Bots (filling up to `meta.fill` seats) are run by the bot host, the
 *   connected person with the lowest id, through the same transactions.
 * - Public worlds (`state.online`): rooms `BINGO1…` (an I and an O, which
 *   `generateRoomCode` never makes) chaining rounds by themselves
 *   (`nextOnlineRound` once `nextAt` passes), bots filling to
 *   `ONLINE_FILL` and still shown as bots. Only reactions and set phrases
 *   there (no chat or voice). Anyone may join just to watch (`watch`).
 * - «Seguir jugando juntos»: `followUp` points everyone at a new private
 *   room someone made from the results.
 */

export const FALSE_LOCK_MS = 2000;
export const COUNTDOWN_MS = 3500;
/** The check of the winning cards shows for at least this long. */
export const CHECK_MS = 2800;
export const WIN_POINTS = 100;
/** Classic table: each right mark is worth this on the podium. */
export const MARK_POINTS = 5;

export type BingoMode = "clasico" | "fiesta";
export type BingoView = "celular" | "pantalla";

/** Shared first-place points of a round. */
export const winPointsOf = (mode: BingoMode) => (mode === "fiesta" ? FIESTA_POINTS.bingo : WIN_POINTS);
/** People per room. */
export const MAX_PLAYERS = 12;
/** Seats the bots fill up to (0 = no bots). */
export const FILL_OPTIONS = [0, 4, 6, 8] as const;
/** Predefined reactions and phrases (append only: they travel as an index). The first 8 have keys 1–8. */
export const REACTIONS = ["👏", "😱", "🍀", "😂", "🔥", "🙈", "🎉", "😮‍💨", "¡Suerte a todos!", "¡Uy, casi!", "¡Bien jugado!", "¡Otra ronda!"] as const;

/** Public worlds. */
export const ONLINE_WORLDS = ["BINGO1", "BINGO2", "BINGO3"];
export const ONLINE_MAX_PEOPLE = 12;
/** Bots fill a public round up to this many players. */
export const ONLINE_FILL = 6;
/** Results show this long before the next public round. */
export const ONLINE_BETWEEN_MS = 14_000;

export interface BingoMeta {
  game: "bingo";
  hostId?: string;
  variant: Variant;
  pattern: PatternId;
  speed: number;
  fill: number;
  /** Fiesta Talo or the classic table (absent = classic: rooms from before it). */
  mode?: BingoMode;
  /** Cards per player, 1–4. */
  cards?: number;
  /** Where the round is seen: each on their phone, or a big screen (`/bingo/{id}/pantalla`) with the cards on the phones. */
  view?: BingoView;
  /** A public world. */
  online?: boolean;
  createdAt: number | object;
}

export type BingoSettings = Pick<BingoMeta, "variant" | "pattern" | "speed" | "fill"> & { mode: BingoMode; cards: number; view: BingoView };

export type BingoStatus = "waiting" | "playing" | "finished";

export interface BingoPlayer {
  name: string;
  color: string;
  /** Only watching (they don't get a card in the next rounds). */
  watch?: boolean;
  /** Their friend code, when signed in (for «Agregar a amigos»). */
  code?: string;
}

export interface BingoBot extends BingoPlayer {
  kind: BotKind;
}

export interface BingoClaim {
  ok: boolean;
  /** Server time. */
  at: number;
}

export interface BingoState {
  status: BingoStatus;
  gameNo: number;
  seed: number;
  players: Record<string, BingoPlayer>;
  /** This round's players (people at the start, then bots); latecomers watch. */
  roster: string[];
  bots: Record<string, BingoBot>;
  /** Each roster member's cards (row-major numbers, 0 = free). */
  cards: Record<string, number[][]>;
  variant: Variant;
  mode: BingoMode;
  pattern: PatternId;
  speed: number;
  /** Countdown end = when the first ball comes. */
  startedAt: number;
  balls: number[];
  /** When the last ball came out (server time). */
  lastAt: number;
  claims: Record<string, BingoClaim>;
  falses: Record<string, number>;
  winners: string[];
  /** Each winner's completed shape and which card (the check animation). */
  shapes: Record<string, { card: number; cells: number[] }>;
  /** Right claims until then share first place. */
  tieUntil: number;
  /** When the round closes and the podium shows. */
  endAt: number;
  /** Points of the last round, and rounds won in this room. */
  scores: Record<string, number>;
  wins: Record<string, number>;
  /** A public world: rounds chain by themselves. */
  online: boolean;
  /** Public: when the next round starts. */
  nextAt: number;
  /** «Seguir jugando juntos»: the private room someone made, and who. */
  followUp: { roomId: string; by: string; at: number } | null;
}

export function normalizeMeta(raw: Partial<BingoMeta>): BingoMeta {
  const variant: Variant = raw.variant === "expres" ? "expres" : "clasico";
  const pattern = raw.pattern && patternsFor(variant).includes(raw.pattern) ? raw.pattern : patternsFor(variant)[0];
  return {
    game: "bingo",
    hostId: raw.hostId,
    variant,
    pattern,
    speed: raw.speed ?? 5,
    fill: raw.fill ?? 0,
    mode: raw.mode === "fiesta" ? "fiesta" : "clasico",
    cards: Math.max(1, Math.min(4, raw.cards ?? 1)),
    view: raw.view === "pantalla" ? "pantalla" : "celular",
    online: raw.online ?? false,
    createdAt: raw.createdAt ?? 0,
  };
}

function normalizeState(raw: Partial<BingoState> | null): BingoState | null {
  if (!raw || !raw.status) return null;
  return {
    status: raw.status,
    gameNo: raw.gameNo ?? 0,
    seed: raw.seed ?? 0,
    players: raw.players ?? {},
    roster: raw.roster ?? [],
    bots: raw.bots ?? {},
    cards: Object.fromEntries(
      Object.entries(raw.cards ?? {}).map(([id, c]) => [id, (Array.isArray(c[0]) ? c : [c]) as number[][]])
    ),
    variant: raw.variant ?? "clasico",
    mode: raw.mode === "fiesta" ? "fiesta" : "clasico",
    pattern: raw.pattern ?? "linea",
    speed: raw.speed ?? 5,
    startedAt: raw.startedAt ?? 0,
    balls: raw.balls ?? [],
    lastAt: raw.lastAt ?? 0,
    claims: raw.claims ?? {},
    falses: raw.falses ?? {},
    winners: raw.winners ?? [],
    shapes: Object.fromEntries(
      Object.entries(raw.shapes ?? {}).map(([id, v]) => [
        id,
        Array.isArray(v) ? { card: 0, cells: v as number[] } : { card: v.card ?? 0, cells: v.cells ?? [] },
      ])
    ),
    tieUntil: raw.tieUntil ?? 0,
    endAt: raw.endAt ?? 0,
    scores: raw.scores ?? {},
    wins: raw.wins ?? {},
    online: raw.online ?? false,
    nextAt: raw.nextAt ?? 0,
    followUp: raw.followUp ?? null,
  };
}

/** Name and color of anyone in the room (bots too). */
export function playerInfo(s: BingoState, id: string): BingoPlayer {
  return s.players[id] ?? s.bots[id] ?? { name: "?", color: "#94a3b8" };
}

/** A roster member's cards ([] = not playing this round). */
export const cardsOf = (s: BingoState, id: string): Card[] => (s.cards[id] ?? []).map((cells) => ({ variant: s.variant, cells }));

/** When the next ball is due (server time). */
export function nextBallAt(s: BingoState): number {
  return s.balls.length ? s.lastAt + s.speed * 1000 : s.startedAt;
}

// ---- Firebase ------------------------------------------------------------------

const base = (roomId: string) => `rooms/${roomId}/bingo`;
const statePath = (roomId: string) => `${base(roomId)}/state`;

function mutate(roomId: string, fn: (s: BingoState) => BingoState | null) {
  return transactState(statePath(roomId), normalizeState, fn);
}

export async function createBingoRoom(hostId: string, settings: BingoSettings): Promise<string> {
  const roomId = generateRoomCode();
  const meta: BingoMeta = { game: "bingo", hostId, ...settings, createdAt: serverTimestamp() };
  await update(ref(getDb()), {
    [`rooms/${roomId}/meta`]: meta,
    [statePath(roomId)]: { status: "waiting", gameNo: 0, seed: makeSeed() },
  });
  return roomId;
}

export async function getBingoMeta(roomId: string): Promise<Partial<BingoMeta> | null> {
  const snap = await get(ref(getDb(), `rooms/${roomId}/meta`));
  return snap.exists() ? snap.val() : null;
}

export function subscribeBingo(roomId: string, cb: (s: BingoState | null) => void): Unsubscribe {
  return onValue(ref(getDb(), statePath(roomId)), (snap) => cb(normalizeState(snap.val())));
}

export function joinBingo(roomId: string, clientId: string, player: BingoPlayer) {
  return mutate(roomId, (s) => {
    const known = s.players[clientId];
    const next = { ...known, ...player };
    if (!player.code) delete next.code;
    if (known && JSON.stringify(known) === JSON.stringify(next)) return null;
    return { ...s, players: { ...s.players, [clientId]: next } };
  });
}

/** Just watching, or playing from the next round. */
export function setWatching(roomId: string, clientId: string, watch: boolean) {
  return mutate(roomId, (s) => {
    const p = s.players[clientId];
    if (!p || !!p.watch === watch) return null;
    const next = { ...p };
    if (watch) next.watch = true;
    else delete next.watch;
    return { ...s, players: { ...s.players, [clientId]: next } };
  });
}

/** «Seguir jugando juntos»: tells everyone where the new private room is. */
export function setFollowUp(roomId: string, followRoom: string, by: string) {
  return mutate(roomId, (s) => ({ ...s, followUp: { roomId: followRoom, by, at: serverNow() } }));
}

const BOT_NAMES = ["Rayo", "Pelusa", "Chispa", "Coco", "Mimí", "Tito", "Lola", "Pipo"];
const BOT_COLORS = ["#2D5BFF", "#FF7A1A", "#00B26B", "#FF5FA2", "#8A4DFF", "#06b6d4", "#ef4444", "#a3e635"];

/** A fresh round: the people connected (up to MAX_PLAYERS), bots to fill, everyone's card. */
function newRound(s: BingoState, meta: BingoMeta, connected: string[], gameNo: number): BingoState {
  const people = connected.filter((id) => s.players[id] && !s.players[id].watch).slice(0, MAX_PLAYERS);
  const nBots = Math.max(0, meta.fill - people.length);
  const bots: Record<string, BingoBot> = {};
  const taken = new Set(people.map((id) => s.players[id].name.trim().toLowerCase()));
  const names = BOT_NAMES.filter((n) => !taken.has(n.toLowerCase()));
  botLineup(nBots, Math.random).forEach((kind, i) => {
    bots[`bot${i}`] = { name: names[i % names.length], color: BOT_COLORS[i % BOT_COLORS.length], kind };
  });
  const roster = [...people, ...Object.keys(bots)];
  const cards: Record<string, number[][]> = {};
  const n = Math.max(1, Math.min(4, meta.cards ?? 1));
  for (const id of roster) cards[id] = Array.from({ length: n }, () => makeCard(meta.variant, Math.random).cells);
  return {
    ...s,
    status: "playing",
    gameNo,
    roster,
    bots,
    cards,
    variant: meta.variant,
    mode: meta.mode === "fiesta" ? "fiesta" : "clasico",
    pattern: meta.pattern,
    speed: meta.speed,
    startedAt: serverNow() + COUNTDOWN_MS,
    balls: [],
    lastAt: 0,
    claims: {},
    falses: {},
    winners: [],
    shapes: {},
    tieUntil: 0,
    endAt: 0,
    scores: {},
    nextAt: 0,
  };
}

export function startBingo(roomId: string, meta: BingoMeta, connected: string[]) {
  return mutate(roomId, (s) => (s.status === "waiting" && connected.some((id) => s.players[id]) ? newRound(s, meta, connected, s.gameNo) : null));
}

/** «¡Otra ronda!» without going back to the waiting room. */
export function playAgain(roomId: string, expectedGame: number, meta: BingoMeta, connected: string[]) {
  return mutate(roomId, (s) => (s.status === "finished" && s.gameNo === expectedGame ? newRound(s, meta, connected, s.gameNo + 1) : null));
}

/** The next ball, once it's due and nobody has sung yet (`expected` = balls drawn so far). */
export function drawNext(roomId: string, expected: number) {
  return mutate(roomId, (s) => {
    if (s.status !== "playing" || s.balls.length !== expected || s.winners.length) return null;
    const now = serverNow();
    if (now < nextBallAt(s)) return null;
    const ball = drawBall(s.variant, new Set(s.balls));
    if (ball === null) return { ...s, status: "finished", endAt: now, nextAt: s.online ? now + ONLINE_BETWEEN_MS : 0 };
    return { ...s, balls: [...s.balls, ball], lastAt: now };
  });
}

/** «¡BINGO!» with one of the player's cards: right (and in time to share first place) or a false one. */
export function claimBingo(roomId: string, gameNo: number, id: string, ci: number, marks: number[]) {
  return mutate(roomId, (s) => {
    if (s.status !== "playing" || s.gameNo !== gameNo || !s.roster.includes(id) || s.winners.includes(id)) return null;
    const now = serverNow();
    const card = cardsOf(s, id)[ci];
    if (!card) return null;
    const lastFalse = s.claims[id] && !s.claims[id].ok ? s.claims[id].at : 0;
    if (now - lastFalse < FALSE_LOCK_MS) return null;
    const called = new Set(s.balls);
    if (s.winners.length && now >= s.tieUntil) return null;
    if (!validClaim(card, s.pattern, marks, called)) {
      return { ...s, claims: { ...s.claims, [id]: { ok: false, at: now } }, falses: { ...s.falses, [id]: (s.falses[id] ?? 0) + 1 } };
    }
    const shape = winningShape(s.pattern, VARIANTS[s.variant].size, effectiveMarks(card, marks, called)) ?? [];
    const first = !s.winners.length;
    const tieUntil = first ? Math.max(nextBallAt(s), now + 600) : s.tieUntil;
    return {
      ...s,
      claims: { ...s.claims, [id]: { ok: true, at: now } },
      winners: [...s.winners, id],
      shapes: { ...s.shapes, [id]: { card: ci, cells: shape } },
      tieUntil,
      endAt: Math.max(tieUntil, first ? now + CHECK_MS : s.endAt),
    };
  });
}

/** After the check: the podium. The winners split the points and add a round won. */
export function finishRound(roomId: string, gameNo: number) {
  return mutate(roomId, (s) => {
    if (s.status !== "playing" || s.gameNo !== gameNo || !s.winners.length || serverNow() < s.endAt) return null;
    const share = Math.round(winPointsOf(s.mode) / s.winners.length);
    const scores: Record<string, number> = {};
    for (const id of s.roster) scores[id] = s.winners.includes(id) ? share : 0;
    const wins = { ...s.wins };
    for (const id of s.winners) wins[id] = (wins[id] ?? 0) + 1;
    return { ...s, status: "finished", scores, wins, nextAt: s.online ? serverNow() + ONLINE_BETWEEN_MS : 0 };
  });
}

// ---- Marks snapshots (for «¡A 1!» and reconnecting) ---------------------------------------

const marksRef = (roomId: string, gameNo: number) => ref(getDb(), `${base(roomId)}/marks/g${gameNo}`);

/** A player's marks per card and their round points. */
export interface MarksSnap {
  points: number;
  cards: number[][];
}

/** My marks as "points;3,7|12" (one write; the caller spaces them out). */
export function saveMarks(roomId: string, gameNo: number, id: string, marks: Iterable<number>[], points: number) {
  const lists = marks.map((m) => [...m].sort((x, y) => x - y).join(",")).join("|");
  return set(ref(getDb(), `${base(roomId)}/marks/g${gameNo}/${id}`), `${Math.round(points)};${lists}`).catch(console.error);
}

export function parseMarks(str: string): MarksSnap {
  const [head, rest] = str.includes(";") ? str.split(";") : ["0", str];
  return { points: Number(head) || 0, cards: (rest ?? "").split("|").map((l) => (l ? l.split(",").map(Number) : [])) };
}

export function subscribeMarks(roomId: string, gameNo: number, cb: (marks: Record<string, MarksSnap>) => void): Unsubscribe {
  return onValue(marksRef(roomId, gameNo), (snap) => {
    const raw = (snap.val() ?? {}) as Record<string, string>;
    const out: Record<string, MarksSnap> = {};
    for (const [id, str] of Object.entries(raw)) out[id] = parseMarks(String(str ?? ""));
    cb(out);
  });
}

/** How many a roster member's closest card is missing with their own marks. */
export function missingWith(s: BingoState, id: string, marks: number[][] | undefined): number {
  const cards = cardsOf(s, id);
  if (!cards.length) return 99;
  const called = new Set(s.balls);
  return Math.min(...cards.map((c, ci) => missingFor(s.pattern, VARIANTS[s.variant].size, effectiveMarks(c, marks?.[ci] ?? [], called))));
}

/** The podium: the shared first-place points plus each one's own (Fiesta points, or right marks on the classic table). */
export function podiumScores(s: BingoState, marks: Record<string, MarksSnap>): Record<string, number> {
  const called = new Set(s.balls);
  const out: Record<string, number> = {};
  for (const id of s.roster) {
    const m = marks[id];
    const own =
      s.mode === "fiesta"
        ? (m?.points ?? 0)
        : cardsOf(s, id).reduce((n, c, ci) => n + (m?.cards[ci] ?? []).filter((cell) => called.has(c.cells[cell])).length, 0) * MARK_POINTS;
    out[id] = (s.scores[id] ?? 0) + own;
  }
  return out;
}

/** Clears the marks of old rounds (they aren't needed any more). */
export function clearOldMarks(roomId: string, gameNo: number) {
  const patch: Record<string, null> = {};
  for (let g = Math.max(0, gameNo - 3); g < gameNo; g++) {
    patch[`${base(roomId)}/marks/g${g}`] = null;
    patch[`${base(roomId)}/fx/g${g}`] = null;
  }
  update(ref(getDb()), patch).catch(console.error);
}

// ---- Reactions ----------------------------------------------------------------------

export interface BingoReaction {
  id: string;
  /** Index into REACTIONS. */
  r: number;
  at: number;
}

export function sendReaction(roomId: string, gameNo: number, id: string, r: number) {
  if (r < 0 || r >= REACTIONS.length) return Promise.resolve();
  return set(push(ref(getDb(), `${base(roomId)}/fx/g${gameNo}`)), { id, r, at: serverNow() }).catch(console.error);
}

export function subscribeReactions(roomId: string, gameNo: number, cb: (list: BingoReaction[]) => void): Unsubscribe {
  return onValue(ref(getDb(), `${base(roomId)}/fx/g${gameNo}`), (snap) => {
    const raw = (snap.val() ?? {}) as Record<string, BingoReaction>;
    cb(Object.values(raw).sort((a, b) => a.at - b.at).slice(-20));
  });
}

export const botLabel = (b: BingoBot) => BOT_KINDS[b.kind].label;

// ---- Public worlds ----------------------------------------------------------------------

/**
 * The settings of public round `n`: the quicker patterns take turns (a public
 * round should last 2–4 minutes; «4 esquinas» with 6 cards took about 5 at
 * 5 s a ball), and every fourth round is an Exprés.
 */
export function onlineMeta(n: number): BingoMeta {
  const patterns: PatternId[] = ["linea", "esquinas", "linea", "x"];
  const expres = n % 4 === 3;
  return {
    game: "bingo",
    variant: expres ? "expres" : "clasico",
    pattern: expres ? "lleno" : patterns[n % patterns.length],
    speed: expres ? 3 : 4,
    fill: ONLINE_FILL,
    // Public tables take turns: Fiesta Talo, then a classic one.
    mode: n % 2 === 0 ? "fiesta" : "clasico",
    cards: 1,
    createdAt: 0,
  };
}

/** Makes sure a public world exists (a link to one that was cleaned up brings it back). */
export async function ensureWorld(roomId: string) {
  const db = getDb();
  await runTransaction(ref(db, `rooms/${roomId}/meta`), (cur: Partial<BingoMeta> | null) =>
    cur ? undefined : { ...onlineMeta(0), online: true, createdAt: serverNow() }
  );
  await runTransaction(ref(db, statePath(roomId)), (cur: Partial<BingoState> | null) =>
    cur ? undefined : { status: "finished", online: true, gameNo: 0, seed: makeSeed(), nextAt: 0 }
  );
}

async function worldCrowds(): Promise<{ id: string; people: string[] }[]> {
  const db = getDb();
  return Promise.all(ONLINE_WORLDS.map(async (id) => ({ id, people: Object.keys((await get(ref(db, `rooms/${id}/presence`))).val() ?? {}) })));
}

/** People in the public worlds right now (for the lobby). */
export async function onlineCount(): Promise<number> {
  return (await worldCrowds()).reduce((n, w) => n + w.people.length, 0);
}

/** The busiest public world with room (skipping worlds where someone I blocked is), created if needed. */
export async function enterOnline(blocked: string[] = []): Promise<string> {
  const crowds = await worldCrowds();
  const open = crowds
    .filter((w) => w.people.length < ONLINE_MAX_PEOPLE)
    .sort((a, b) => Number(a.people.some((id) => blocked.includes(id))) - Number(b.people.some((id) => blocked.includes(id))) || b.people.length - a.people.length);
  const id = open[0]?.id ?? ONLINE_WORLDS[0];
  await ensureWorld(id);
  return id;
}

/** The next public round, once the results have shown (any client; guarded by the time). */
export function nextOnlineRound(roomId: string, connected: string[]) {
  return mutate(roomId, (s) => {
    if (!s.online || s.status === "playing" || serverNow() < s.nextAt) return null;
    if (!connected.some((id) => s.players[id] && !s.players[id].watch)) return null;
    const n = s.gameNo + 1;
    return { ...newRound(s, onlineMeta(n), connected, n), followUp: null };
  });
}
