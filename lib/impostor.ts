import { ref, get, onValue, serverTimestamp, update, type Unsubscribe } from "firebase/database";
import { getDb } from "./firebase";
import { generateRoomCode } from "./ids";
import { makeSeed, mulberry32, seededShuffle } from "./random";
import { serverNow } from "./serverTime";
import { transactState } from "./transact";
import { levenshtein, normalizeText } from "./text";
import { IMPOSTOR_CATEGORIES, type ImpostorCategory } from "./impostorWords";

/**
 * El impostor. Everyone in the round gets the same secret word except the
 * impostor (two from `TWO_IMPOSTORS_FROM` players). They take turns giving a
 * one-word clue (in the app, or out loud), lap after lap, until everyone still
 * in taps «Adivinar»; then they vote, and each one picks «Revelar» or «Seguir
 * con pistas» (more for revealing counts the votes, else the clues go on).
 *
 * The most voted is out. An innocent costs the group one of its chances
 * (`livesFor` the round's size) and the rest decide again: more clues or vote
 * again. A caught impostor is out (with `lastChance`, they first get one try
 * at the word: right, the impostors win). The group wins once every impostor
 * is out; the impostors win when the chances run out, once they're as many
 * as the rest, or with the word. A tie eliminates nobody.
 *
 * The word derives from the round's `seed`; the impostors are stored in the
 * state. Both are readable with DevTools — accepted, there is no backend.
 */

export const MIN_PLAYERS = 3;
export const CLUE_SECONDS = 45;
export const GUESS_SECONDS = 30;
export const MAX_CLUE_LENGTH = 30;
/** From this many players, the round has two impostors. */
export const TWO_IMPOSTORS_FROM = 7;
/** After a reveal, the clues come back on their own after this long (or with «Seguir»). */
export const REVEAL_MS = 9000;
/** Points: every crew member (out or not) when the crew wins; every impostor when they win. */
export const CREW_POINTS = 1;
export const IMPOSTOR_POINTS = 2;

export type ClueMode = "app" | "voz";
/** In the vote: count the votes, or go back to giving clues. */
export type Decision = "revelar" | "pistas";

export interface ImpostorMeta {
  game: "impostor";
  /** Who created the room: starts the game (anyone can if they're away). */
  hostId?: string;
  categories: ImpostorCategory[];
  clueMode: ClueMode;
  /** Old rooms only: clue laps before voting. Now everyone decides with «Adivinar». */
  clueRounds?: number;
  /** The impostor sees the word's category. */
  impostorHint: boolean;
  /** A caught impostor gets one try at the word (right = the impostors win). */
  lastChance?: boolean;
  createdAt: number | object;
}

export type ImpostorStatus = "waiting" | "clues" | "voting" | "reveal" | "guess" | "result";

export interface ImpostorPlayer {
  name: string;
  color: string;
}

export interface Clue {
  by: string;
  /** "" if they ran out of time or weren't there. */
  text: string;
  /** How many votes had been revealed when it was given (groups the log). */
  v: number;
}

/** A revealed vote: who went out ("" = a tie, nobody), whether an impostor, their try at the word. */
export interface Elim {
  id: string;
  imp: boolean;
  guess: string;
  /** Votes each one got in that vote. */
  n: Record<string, number>;
}

export type Outcome = "" | "crew" | "impostor";
/**
 * How the round ended: every impostor out / an impostor guessed the word /
 * the group ran out of lives / the impostors were as many as the rest.
 */
export type EndReason = "" | "caught" | "guessed" | "lives" | "outnumbered";

export interface ImpostorState {
  status: ImpostorStatus;
  seed: number;
  roundNo: number;
  phaseStartedAt: number;
  players: Record<string, ImpostorPlayer>;
  /** This round's players, in speaking order. Whoever joins later watches until the next round. */
  order: string[];
  impostors: string[];
  /** Eliminated this round. */
  out: Record<string, boolean>;
  /** Chances the group still has (an innocent voted out spends one), and how many it started with. */
  lives: number;
  livesMax: number;
  /** Copied from the meta at the round's start. */
  lastChance: boolean;
  /** Clues given so far (app mode). */
  clues: Clue[];
  /** Index of the first clue since the last reveal: turns count from it among those still in. */
  lapStart: number;
  /** Clues phase: who tapped «Adivinar» (wants to vote). */
  toVote: Record<string, boolean>;
  /** voter → who they think is an impostor (can change until it's revealed). */
  votes: Record<string, string>;
  /** Voting phase: what each one wants, reveal the votes or go back to clues. */
  decide: Record<string, Decision>;
  /** The impostor having their try at the word (guess phase). */
  accused: string;
  /** Every revealed vote of the round, in order. */
  elims: Elim[];
  outcome: Outcome;
  endReason: EndReason;
  scores: Record<string, number>;
}

type RawState = Partial<ImpostorState> & { impostor?: string; guess?: string };

function normalizeState(raw: RawState | null): ImpostorState | null {
  if (!raw || !raw.status) return null;
  return {
    status: raw.status,
    seed: raw.seed ?? 0,
    roundNo: raw.roundNo ?? 0,
    phaseStartedAt: raw.phaseStartedAt ?? 0,
    players: raw.players ?? {},
    order: raw.order ?? [],
    impostors: raw.impostors ?? (raw.impostor ? [raw.impostor] : []),
    out: raw.out ?? {},
    lives: raw.lives ?? 1,
    livesMax: raw.livesMax ?? 1,
    lastChance: raw.lastChance ?? true,
    clues: (raw.clues ?? []).map((c) => ({ by: c?.by ?? "", text: c?.text ?? "", v: c?.v ?? 0 })),
    lapStart: raw.lapStart ?? 0,
    toVote: raw.toVote ?? {},
    votes: raw.votes ?? {},
    decide: raw.decide ?? {},
    accused: raw.accused ?? "",
    elims: (raw.elims ?? []).map((x) => ({ id: x?.id ?? "", imp: !!x?.imp, guess: x?.guess ?? "", n: x?.n ?? {} })),
    outcome: raw.outcome ?? "",
    endReason: raw.endReason ?? "",
    scores: raw.scores ?? {},
  };
}

export function normalizeMeta(
  raw: Partial<ImpostorMeta>
): Required<Pick<ImpostorMeta, "categories" | "clueMode" | "impostorHint" | "lastChance">> {
  return {
    categories: raw.categories?.length ? raw.categories : IMPOSTOR_CATEGORIES.map((c) => c.id),
    clueMode: raw.clueMode ?? "app",
    impostorHint: raw.impostorHint ?? true,
    lastChance: raw.lastChance ?? false,
  };
}

/** How many impostors a round of `n` has. */
export function impostorsFor(n: number): number {
  return n >= TWO_IMPOSTORS_FROM ? 2 : 1;
}

/** Chances a round of `n` gets (votes that can go to an innocent before losing): 1 only with 3. */
export function livesFor(n: number): number {
  return n <= 3 ? 1 : n <= 8 ? 2 : 3;
}

/** This round's players still in, in speaking order. */
export function aliveOf(s: Pick<ImpostorState, "order" | "out">): string[] {
  return s.order.filter((id) => !s.out[id]);
}

export function impostorsLeft(s: Pick<ImpostorState, "impostors" | "out">): number {
  return s.impostors.filter((id) => !s.out[id]).length;
}

/** The round's secret word and its category. */
export function secretFor(seed: number, categories: ImpostorCategory[]): { word: string; category: string; emoji: string } {
  const rand = mulberry32(seed);
  const allowed = IMPOSTOR_CATEGORIES.filter((c) => categories.includes(c.id));
  const cat = allowed[Math.floor(rand() * allowed.length)] ?? IMPOSTOR_CATEGORIES[0];
  return { word: cat.words[Math.floor(rand() * cat.words.length)], category: cat.label, emoji: cat.emoji };
}

/** The impostor's guess counts with a typo or two on long words. */
export function guessMatches(guess: string, word: string): boolean {
  const g = normalizeText(guess);
  const w = normalizeText(word);
  if (!g) return false;
  if (g === w) return true;
  return w.length >= 5 && levenshtein(g, w) <= (w.length >= 8 ? 2 : 1);
}

/** A clue can't be (or contain) the secret word. */
export function clueProblem(clue: string, word: string): string | null {
  const c = normalizeText(clue);
  if (!c) return "Escribe una pista.";
  const w = normalizeText(word);
  if (c === w || (w.length >= 4 && c.includes(w))) return "¡No vale decir la palabra!";
  return null;
}

/** Whose clue is number `clueNo`: turns run among those still in, from `lapStart`. */
export function speakerFor(s: Pick<ImpostorState, "order" | "out" | "lapStart">, clueNo: number): string {
  const alive = aliveOf(s);
  return alive.length ? alive[(clueNo - s.lapStart) % alive.length] : "";
}

/** The lap of clues since the last reveal, from 1. */
export function lapOf(s: Pick<ImpostorState, "order" | "out" | "lapStart" | "clues">): number {
  return Math.floor((s.clues.length - s.lapStart) / Math.max(1, aliveOf(s).length)) + 1;
}

/**
 * In app mode the first «Adivinar» opens once everyone gave a clue; after a
 * reveal they can vote again at once, or give more clues first.
 */
export function canAskToVote(s: Pick<ImpostorState, "order" | "out" | "clues" | "elims">, appClues: boolean): boolean {
  return !appClues || s.elims.length > 0 || s.clues.length >= s.order.length;
}

/** Votes per accused player, most voted first. */
export function tally(votes: Record<string, string>): [string, number][] {
  const counts = new Map<string, number>();
  for (const target of Object.values(votes)) counts.set(target, (counts.get(target) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

// ---- Firebase ------------------------------------------------------------

const statePath = (roomId: string) => `rooms/${roomId}/impostor/state`;

function mutate(roomId: string, fn: (state: ImpostorState) => ImpostorState | null) {
  return transactState(statePath(roomId), normalizeState, fn);
}

export async function createImpostorRoom(
  params: { categories: ImpostorCategory[]; clueMode: ClueMode; impostorHint: boolean; lastChance: boolean },
  hostId: string
): Promise<string> {
  const roomId = generateRoomCode();
  const meta: ImpostorMeta = { game: "impostor", hostId, ...params, createdAt: serverTimestamp() };
  const state: Partial<ImpostorState> = { status: "waiting", seed: makeSeed(), roundNo: 0 };
  await update(ref(getDb()), {
    [`rooms/${roomId}/meta`]: meta,
    [statePath(roomId)]: state,
  });
  return roomId;
}

export async function getImpostorMeta(roomId: string): Promise<Partial<ImpostorMeta> | null> {
  const snap = await get(ref(getDb(), `rooms/${roomId}/meta`));
  return snap.exists() ? snap.val() : null;
}

export function subscribeImpostor(roomId: string, cb: (state: ImpostorState | null) => void): Unsubscribe {
  return onValue(ref(getDb(), statePath(roomId)), (snap) => cb(normalizeState(snap.val())));
}

export function joinImpostor(roomId: string, clientId: string, player: ImpostorPlayer) {
  return mutate(roomId, (s) => {
    const known = s.players[clientId];
    if (known?.name === player.name && known?.color === player.color) return null;
    return { ...s, players: { ...s.players, [clientId]: player } };
  });
}

function newRound(s: ImpostorState, participants: string[], seed: number, roundNo: number, lastChance: boolean): ImpostorState {
  const order = seededShuffle(participants, seed);
  const impostors = seededShuffle(order, makeSeed()).slice(0, impostorsFor(order.length));
  const scores = { ...s.scores };
  for (const id of order) scores[id] = scores[id] ?? 0;
  const lives = livesFor(order.length);
  return {
    ...s,
    status: "clues",
    seed,
    roundNo,
    phaseStartedAt: serverNow(),
    order,
    impostors,
    out: {},
    lives,
    livesMax: lives,
    lastChance,
    clues: [],
    lapStart: 0,
    toVote: {},
    votes: {},
    decide: {},
    accused: "",
    elims: [],
    outcome: "",
    endReason: "",
    scores,
  };
}

/** Deals the first round to `participants` (the connected players). */
export function startImpostor(roomId: string, participants: string[], lastChance: boolean) {
  return mutate(roomId, (s) => {
    const ids = participants.filter((id) => s.players[id]);
    if (s.status !== "waiting" || ids.length < MIN_PLAYERS) return null;
    return newRound(s, ids, s.seed, s.roundNo, lastChance);
  });
}

/** A new word and impostors for whoever is connected now; scores are kept. */
export function nextRound(roomId: string, expectedRound: number, participants: string[], lastChance: boolean) {
  return mutate(roomId, (s) => {
    const ids = participants.filter((id) => s.players[id]);
    if (s.status !== "result" || s.roundNo !== expectedRound || ids.length < MIN_PLAYERS) return null;
    return newRound(s, ids, makeSeed(), s.roundNo + 1, lastChance);
  });
}

/** Everyone in `present` (connected players still in) tapped «Adivinar». */
export function everyoneToVote(s: ImpostorState, present: string[]): boolean {
  return present.length > 0 && present.every((id) => s.toVote[id]);
}

/** Everyone in `present` picked «Revelar» (with a vote) or «Seguir con pistas». */
export function everyoneDecided(s: ImpostorState, present: string[]): boolean {
  return present.length > 0 && present.every((id) => s.decide[id] === "pistas" || (s.decide[id] === "revelar" && !!s.votes[id]));
}

/** How many want each thing; revealing needs more than going back (a tie goes back). */
export function decisionCount(s: ImpostorState, present: string[]): { revelar: number; pistas: number } {
  let revelar = 0;
  let pistas = 0;
  for (const id of present) {
    if (s.decide[id] === "revelar" && s.votes[id]) revelar++;
    else if (s.decide[id] === "pistas") pistas++;
  }
  return { revelar, pistas };
}

/** Of `present`, those still in the round. */
const stillIn = (s: ImpostorState, present: string[]) => present.filter((id) => s.order.includes(id) && !s.out[id]);

function toVoting(s: ImpostorState): ImpostorState {
  // Votes from an earlier vote since the last reveal stay, so nobody has to vote again.
  return { ...s, status: "voting", phaseStartedAt: serverNow(), toVote: {}, decide: {} };
}

function backToClues(s: ImpostorState): ImpostorState {
  return { ...s, status: "clues", phaseStartedAt: serverNow(), toVote: {}, decide: {} };
}

/** Everyone decided: reveal with more for it, else more clues. */
function decided(s: ImpostorState, present: string[]): ImpostorState {
  const { revelar, pistas } = decisionCount(s, present);
  return revelar > pistas ? resolve(s) : backToClues(s);
}

/**
 * Records the clue of whoever's turn it is (`expectedClue` = how many clues
 * were given), or an empty one if `text` is "" (time's up or they left).
 */
export function giveClue(roomId: string, expectedClue: number, by: string, text: string) {
  return mutate(roomId, (s) => {
    if (s.status !== "clues" || s.clues.length !== expectedClue || speakerFor(s, expectedClue) !== by) return null;
    const clues = [...s.clues, { by, text: text.trim().slice(0, MAX_CLUE_LENGTH), v: s.elims.length }];
    return { ...s, clues, phaseStartedAt: serverNow() };
  });
}

/** «Adivinar» on or off. Once every connected player still in has it on (`present`), the vote starts. */
export function askToVote(roomId: string, expectedRound: number, clientId: string, on: boolean, present: string[], appClues: boolean) {
  return mutate(roomId, (s) => {
    if (s.status !== "clues" || s.roundNo !== expectedRound || !s.order.includes(clientId) || s.out[clientId]) return null;
    if (on && !canAskToVote(s, appClues)) return null;
    if (!!s.toVote[clientId] === on) return null;
    const toVote = { ...s.toVote };
    if (on) toVote[clientId] = true;
    else delete toVote[clientId];
    const next = { ...s, toVote };
    return everyoneToVote(next, stillIn(next, present)) ? toVoting(next) : next;
  });
}

/** Votes that count: from and for players still in. */
export function liveVotes(s: ImpostorState): Record<string, string> {
  const votes: Record<string, string> = {};
  for (const [voter, target] of Object.entries(s.votes)) if (!s.out[voter] && !s.out[target]) votes[voter] = target;
  return votes;
}

function toReveal(s: ImpostorState, elim: Omit<Elim, "n">, out: Record<string, boolean>, lives: number): ImpostorState {
  const next: ImpostorState = {
    ...s,
    out,
    lives,
    elims: [...s.elims, { ...elim, n: voteCounts(s) }],
    accused: "",
    votes: {},
    toVote: {},
    decide: {},
  };
  if (impostorsLeft(next) === 0) return finish(next, "crew", "caught");
  if (lives <= 0) return finish(next, "impostor", "lives");
  const rest = aliveOf(next).length - impostorsLeft(next);
  if (impostorsLeft(next) >= rest) return finish(next, "impostor", "outnumbered");
  return { ...next, status: "reveal", phaseStartedAt: serverNow() };
}

function voteCounts(s: ImpostorState): Record<string, number> {
  return Object.fromEntries(tally(liveVotes(s)));
}

function resolve(s: ImpostorState): ImpostorState {
  const [first, second] = tally(liveVotes(s));
  if (!first || (second && second[1] === first[1])) return toReveal(s, { id: "", imp: false, guess: "" }, s.out, s.lives);
  const accused = first[0];
  if (s.impostors.includes(accused)) {
    if (s.lastChance) return { ...s, accused, status: "guess", phaseStartedAt: serverNow() };
    return toReveal(s, { id: accused, imp: true, guess: "" }, { ...s.out, [accused]: true }, s.lives);
  }
  return toReveal(s, { id: accused, imp: false, guess: "" }, { ...s.out, [accused]: true }, s.lives - 1);
}

function finish(s: ImpostorState, outcome: Outcome, endReason: EndReason): ImpostorState {
  const scores = { ...s.scores };
  for (const id of s.order) {
    const imp = s.impostors.includes(id);
    if (outcome === "impostor" && imp) scores[id] = (scores[id] ?? 0) + IMPOSTOR_POINTS;
    if (outcome === "crew" && !imp) scores[id] = (scores[id] ?? 0) + CREW_POINTS;
  }
  return { ...s, status: "result", outcome, endReason, scores, accused: "", phaseStartedAt: serverNow() };
}

/** My vote. It can change until it's revealed (changing it takes back my «Revelar»). */
export function castVote(roomId: string, expectedRound: number, voter: string, target: string) {
  return mutate(roomId, (s) => {
    if (s.status !== "voting" || s.roundNo !== expectedRound) return null;
    const alive = aliveOf(s);
    if (!alive.includes(voter) || !alive.includes(target) || voter === target || s.votes[voter] === target) return null;
    const decide = { ...s.decide };
    if (decide[voter] === "revelar") delete decide[voter];
    return { ...s, votes: { ...s.votes, [voter]: target }, decide };
  });
}

/**
 * «Revelar» (only with a vote) or «Seguir con pistas», or null to take it
 * back. Once every connected player still in decided, it's settled.
 */
export function decideVote(roomId: string, expectedRound: number, clientId: string, choice: Decision | null, present: string[]) {
  return mutate(roomId, (s) => {
    if (s.status !== "voting" || s.roundNo !== expectedRound || !aliveOf(s).includes(clientId)) return null;
    if (choice === "revelar" && !s.votes[clientId]) return null;
    if ((s.decide[clientId] ?? null) === choice) return null;
    const decide = { ...s.decide };
    if (choice) decide[clientId] = choice;
    else delete decide[clientId];
    const next = { ...s, decide };
    const here = stillIn(next, present);
    return everyoneDecided(next, here) ? decided(next, here) : next;
  });
}

/**
 * Someone left: if everyone still here already agreed (to vote or to reveal),
 * move on. Any client can call it; it applies once.
 */
export function settlePhase(roomId: string, expectedRound: number, present: string[]) {
  return mutate(roomId, (s) => {
    if (s.roundNo !== expectedRound) return null;
    const here = stillIn(s, present);
    if (s.status === "clues" && everyoneToVote(s, here)) return toVoting(s);
    if (s.status === "voting" && everyoneDecided(s, here)) return decided(s, here);
    return null;
  });
}

/** After a reveal: the clues go on among those still in (`expectedElims` guards it). */
export function continueRound(roomId: string, expectedRound: number, expectedElims: number) {
  return mutate(roomId, (s) =>
    s.status === "reveal" && s.roundNo === expectedRound && s.elims.length === expectedElims
      ? { ...s, status: "clues", phaseStartedAt: serverNow(), lapStart: s.clues.length }
      : null
  );
}

/** The caught impostor's try at the word; `correct` is checked by the caller with `guessMatches`. */
export function submitGuess(roomId: string, expectedRound: number, clientId: string, guess: string, correct: boolean) {
  return mutate(roomId, (s) => {
    if (s.status !== "guess" || s.roundNo !== expectedRound || s.accused !== clientId) return null;
    const elim = { id: clientId, imp: true, guess: guess.trim().slice(0, MAX_CLUE_LENGTH) };
    if (correct) return finish({ ...s, elims: [...s.elims, { ...elim, n: voteCounts(s) }] }, "impostor", "guessed");
    return toReveal(s, elim, { ...s.out, [clientId]: true }, s.lives);
  });
}

/** The impostor ran out of time (or left) without guessing. */
export function guessTimeout(roomId: string, expectedRound: number) {
  return mutate(roomId, (s) =>
    s.status === "guess" && s.roundNo === expectedRound && s.accused
      ? toReveal(s, { id: s.accused, imp: true, guess: "" }, { ...s.out, [s.accused]: true }, s.lives)
      : null
  );
}
