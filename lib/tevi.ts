import { get, limitToLast, onChildAdded, onDisconnect, onValue, push, query, ref, remove, runTransaction, serverTimestamp, set, update, type Unsubscribe } from "firebase/database";
import { getDb } from "./firebase";
import { generateRoomCode, PLAYER_COLORS } from "./ids";
import { makeSeed, mulberry32, seededShuffle } from "./random";
import { serverNow } from "./serverTime";
import { transactState } from "./transact";
import { SPOTS, activeContainers, getMap, pickMap, specialSpot } from "./teviMap";
import {
  BOT_NAMES,
  INFECT_MS,
  PREP_MS,
  POINTS,
  REVEAL_MS,
  STAR_RESPAWN_MS,
  normalizeBox,
  phaseAt,
  seekEnd,
  type BoxState,
  type BotLevel,
  type HiderStyle,
  type SeekerStyle,
  type StarTaken,
} from "./teviSim";
import { botLook, type TeviLook } from "./teviProgress";

/**
 * ¡Te vi, Talo! in a room: hide and seek on one of the maps. One seeker, the
 * rest hide in spots (or out in the open). No server of our own and no
 * authority, like El gran golpe: each phone runs its own talo and writes its
 * pose; the bot host (the connected person with the lowest id) runs the bots
 * and anyone away for `GONE_MS`.
 *
 * - `state` (transactions only): the round's cast, map, clock and options
 *   (contagio, huellas, estrellitas, the special spot), who was caught and by
 *   whom, the points, and what carries over between rounds (scores, how many
 *   times each one sought, who found whom).
 * - `box/g{n}/c{i}` (`BoxState`): each lit spot. Hiding (up to the spot's
 *   room), leaving, the decoy, the special spot's shaking and opening are
 *   transactions on that one leaf, so a hider leaving and the seeker opening
 *   at the same instant can't both win. Opening finds everyone inside.
 * - `stars/g{n}/s{i}` (`StarTaken`): star i was taken n times (it shows again
 *   elsewhere `STAR_RESPAWN_MS` later).
 * - `poses/{id}`: position, facing and flags (~10 Hz).
 * - `fx/g{n}`: pushes everyone hears (sonar, openings, the audience's emotes).
 *
 * Everything is readable with DevTools (who is in which spot too) — the same
 * trade as Batalla naval or El impostor, accepted without a backend. The
 * screens and the bots only use what each role may see (lib/teviSim.ts).
 */

export const MAX_PLAYERS = 8;
export const BOT_OPTIONS = [0, 1, 2, 3, 4, 5] as const;
/** Public tables: an I, a 0 and a 1, so `generateRoomCode` never makes them. */
export const ONLINE_WORLDS = ["TEVI01", "TEVI02", "TEVI03", "TEVI04"];
export const ONLINE_MIN_PEOPLE = 4;
export const ONLINE_TABLE = 6;
/** In a public table with too few people, how long before offering «Entrar con IA». */
export const ONLINE_OFFER_MS = 6000;
/** Results on screen before the next public round. */
export const ONLINE_RESULTS_MS = 9000;

export interface TeviMeta {
  game: "tevi";
  hostId?: string;
  /** A map id, or "azar" (a different one each round). */
  map: string;
  /** Seconds of seeking (0 = what the map says). */
  seek: number;
  bots: number;
  botLevel: BotLevel;
  /** A spot with the same hider for 40 s starts to rustle. */
  anticamp: boolean;
  /** The found join the seeker. */
  contagio: boolean;
  /** Walking leaves footprints for a few seconds. */
  huellas: boolean;
  /** Stars to pick up while hiding. */
  estrellitas: boolean;
  /** One golden spot per round: a bonus, if you hold on. */
  especial: boolean;
  online: boolean;
  /** From «Contra bots»: starts by itself, no waiting room. */
  solo: boolean;
  createdAt: number | object;
}

export type TeviSettings = Pick<TeviMeta, "map" | "seek" | "bots" | "botLevel" | "anticamp" | "contagio" | "huellas" | "estrellitas" | "especial">;

export const DEFAULT_SETTINGS: TeviSettings = { map: "azar", seek: 0, bots: 3, botLevel: "medio", anticamp: true, contagio: false, huellas: true, estrellitas: true, especial: true };

export interface TeviPlayer {
  name: string;
  color: string;
  look?: TeviLook;
  lv?: number;
}

export interface TeviBot extends TeviPlayer {
  seekerStyle: SeekerStyle;
  hiderStyle: HiderStyle;
}

export type Winner = "" | "seeker" | "hiders";

export interface TeviState {
  status: "waiting" | "playing" | "finished";
  online: boolean;
  map: string;
  seed: number;
  gameNo: number;
  startedAt: number;
  seekMs: number;
  anticamp: boolean;
  contagio: boolean;
  huellas: boolean;
  estrellitas: boolean;
  /** The round's special spot (−1 = none). */
  special: number;
  botLevel: BotLevel;
  seeker: string;
  /** The hiders of the round (people and bots). */
  hiders: string[];
  players: Record<string, TeviPlayer>;
  bots: Record<string, TeviBot>;
  /** Server time each hider was caught, and by whom. */
  caught: Record<string, number>;
  caughtBy: Record<string, string>;
  /** Who left the round. */
  gone: Record<string, number>;
  /** People played by the bot host while they're away. */
  auto: Record<string, boolean>;
  /** This round's points. */
  points: Record<string, number>;
  near: Record<string, number>;
  bitten: Record<string, number>;
  decoys: Record<string, boolean>;
  /** Stars picked up this round. */
  stars: Record<string, number>;
  /** Times each hider got away from the seeker after being seen. */
  escapes: Record<string, number>;
  /** Who survived in the special spot (set when the round closes). */
  specialWin: Record<string, boolean>;
  /** «¿Quién sobrevive?»: the caught bet on a hider still in. */
  bets: Record<string, string>;
  /** Openings and how many had a hint: measured, not shown. */
  opens: number;
  hinted: number;
  winner: Winner;
  endedAt: number;
  /** Carried over between rounds. */
  scores: Record<string, number>;
  seeks: Record<string, number>;
  /** `{seeker}__{hider}` → times found. */
  found: Record<string, number>;
  wins: Record<string, number>;
  /** Public tables: when the next round may start, and whether someone asked for bots. */
  nextAt: number;
  wantBots: boolean;
}

export interface TeviPose {
  g: number;
  x: number;
  y: number;
  a: number;
  /** Flags: 1 inside a spot, 2 confused, 4 walking, 8 counting (eyes closed), 16 seeking (contagio). */
  f: number;
  /** Spot it's in (−1). */
  c: number;
  t: number;
}

export type TeviFx =
  | { k: "s"; by: string; x: number; y: number; r: number; w: string; at: number }
  | { k: "o"; c: number; r: "empty" | "got" | "decoy"; n: number; at: number }
  | { k: "e"; by: string; e: number; at: number };

/** The audience's emotes (append only: stored by index). */
export const EMOTES = ["👀", "😱", "😂", "🔥", "👏", "🙈"] as const;

export function normalizeMeta(raw: Partial<TeviMeta>): TeviMeta {
  return {
    game: "tevi",
    hostId: raw.hostId,
    map: raw.map ?? DEFAULT_SETTINGS.map,
    seek: raw.seek ?? DEFAULT_SETTINGS.seek,
    bots: raw.bots ?? DEFAULT_SETTINGS.bots,
    botLevel: raw.botLevel ?? DEFAULT_SETTINGS.botLevel,
    anticamp: raw.anticamp ?? DEFAULT_SETTINGS.anticamp,
    contagio: raw.contagio ?? DEFAULT_SETTINGS.contagio,
    huellas: raw.huellas ?? DEFAULT_SETTINGS.huellas,
    estrellitas: raw.estrellitas ?? DEFAULT_SETTINGS.estrellitas,
    especial: raw.especial ?? DEFAULT_SETTINGS.especial,
    online: raw.online ?? false,
    solo: raw.solo ?? false,
    createdAt: raw.createdAt ?? 0,
  };
}

function normalizeState(raw: Partial<TeviState> | null): TeviState | null {
  if (!raw || !raw.status) return null;
  return {
    status: raw.status,
    online: raw.online ?? false,
    map: raw.map ?? "jugueteria",
    seed: raw.seed ?? 0,
    gameNo: raw.gameNo ?? 0,
    startedAt: raw.startedAt ?? 0,
    seekMs: raw.seekMs ?? 80_000,
    anticamp: raw.anticamp ?? true,
    contagio: raw.contagio ?? false,
    huellas: raw.huellas ?? true,
    estrellitas: raw.estrellitas ?? true,
    special: raw.special ?? -1,
    botLevel: raw.botLevel ?? "medio",
    seeker: raw.seeker ?? "",
    hiders: raw.hiders ?? [],
    players: raw.players ?? {},
    bots: raw.bots ?? {},
    caught: raw.caught ?? {},
    caughtBy: raw.caughtBy ?? {},
    gone: raw.gone ?? {},
    auto: raw.auto ?? {},
    points: raw.points ?? {},
    near: raw.near ?? {},
    bitten: raw.bitten ?? {},
    decoys: raw.decoys ?? {},
    stars: raw.stars ?? {},
    escapes: raw.escapes ?? {},
    specialWin: raw.specialWin ?? {},
    bets: raw.bets ?? {},
    opens: raw.opens ?? 0,
    hinted: raw.hinted ?? 0,
    winner: raw.winner ?? "",
    endedAt: raw.endedAt ?? 0,
    scores: raw.scores ?? {},
    seeks: raw.seeks ?? {},
    found: raw.found ?? {},
    wins: raw.wins ?? {},
    nextAt: raw.nextAt ?? 0,
    wantBots: raw.wantBots ?? false,
  };
}

export const isBot = (id: string) => id.startsWith("bot");

export function playerInfo(s: TeviState, id: string): TeviPlayer {
  return s.players[id] ?? s.bots[id] ?? { name: "?", color: "#64748b" };
}

/** A name with the bot tag (bots are always shown as bots). */
export function displayName(s: TeviState, id: string): string {
  const p = playerInfo(s, id);
  return isBot(id) ? `${p.name} · bot` : p.name;
}

export const cast = (s: TeviState) => (s.seeker ? [s.seeker, ...s.hiders] : s.hiders);
/** Hiders still in the round (not caught, not gone). */
export const hidersLeft = (s: TeviState) => s.hiders.filter((id) => !s.caught[id] && !s.gone[id]);
export const timeline = (s: Pick<TeviState, "startedAt" | "seekMs">) => ({ startedAt: s.startedAt, seekMs: s.seekMs });

/** Whether `id` is seeking now: the seeker, or (contagio) a found hider back on their feet. */
export function isSeeking(s: TeviState, id: string, now: number): boolean {
  if (id === s.seeker) return true;
  return s.contagio && !!s.caught[id] && now >= s.caught[id] + INFECT_MS;
}

// ---- Firebase ------------------------------------------------------------------

const base = (roomId: string) => `rooms/${roomId}/tevi`;
const statePath = (roomId: string) => `${base(roomId)}/state`;

function mutate(roomId: string, fn: (s: TeviState) => TeviState | null) {
  return transactState(statePath(roomId), normalizeState, fn);
}

export async function createTeviRoom(hostId: string, settings: TeviSettings, solo = false): Promise<string> {
  const roomId = generateRoomCode();
  const meta: TeviMeta = { game: "tevi", hostId, ...settings, online: false, solo, createdAt: serverTimestamp() };
  await update(ref(getDb()), {
    [`rooms/${roomId}/meta`]: meta,
    [statePath(roomId)]: { status: "waiting", seed: makeSeed(), gameNo: 0, botLevel: settings.botLevel },
  });
  return roomId;
}

export async function getTeviMeta(roomId: string): Promise<Partial<TeviMeta> | null> {
  const snap = await get(ref(getDb(), `rooms/${roomId}/meta`));
  return snap.exists() ? snap.val() : null;
}

export function subscribeTevi(roomId: string, cb: (s: TeviState | null) => void): Unsubscribe {
  return onValue(ref(getDb(), statePath(roomId)), (snap) => cb(normalizeState(snap.val())));
}

/** Enters the room (and comes back from `auto`); `look`/`lv` travel with the player. */
export function joinTevi(roomId: string, id: string, player: TeviPlayer) {
  return mutate(roomId, (s) => {
    const known = s.players[id];
    const back = s.auto[id];
    const same = known?.name === player.name && known?.color === player.color && JSON.stringify(known?.look ?? null) === JSON.stringify(player.look ?? null) && (known?.lv ?? 0) === (player.lv ?? 0);
    if (!back && same) return null;
    const auto = { ...s.auto };
    delete auto[id];
    const clean: TeviPlayer = { name: player.name, color: player.color };
    if (player.look) clean.look = player.look;
    if (player.lv) clean.lv = player.lv;
    return { ...s, players: { ...s.players, [id]: clean }, auto };
  });
}

/**
 * The next seeker: the person who sought least in this room (ties: the
 * seed). Bots take a turn too when there's only one person, so a solo
 * player isn't always the one looking.
 */
function pickSeeker(s: TeviState, people: string[], botIds: string[], seed: number): string {
  const rnd = mulberry32(seed + 11);
  const order = seededShuffle(people, seed + 12);
  const times = (id: string) => s.seeks[id] ?? 0;
  let best = order[0] ?? "";
  for (const id of order) if (times(id) < times(best)) best = id;
  if (botIds.length && (!best || (people.length === 1 && times(best) > (s.seeks.bots ?? 0)))) {
    return botIds[Math.floor(rnd() * botIds.length)];
  }
  return best;
}

function newRound(s: TeviState, settings: TeviSettings, connected: string[], gameNo: number): TeviState {
  const seed = makeSeed();
  const mapId = pickMap(settings.map, seed);
  const map = getMap(mapId);
  const people = connected.filter((id) => s.players[id] && !isBot(id)).slice(0, MAX_PLAYERS);
  const want = s.online ? Math.max(0, ONLINE_TABLE - people.length) : Math.min(settings.bots, MAX_PLAYERS - people.length);
  // Never fewer than three (a seeker and two hiders).
  const botCount = Math.max(want, 3 - people.length);
  const rnd = mulberry32(seed + 1);
  const taken = new Set(people.map((id) => s.players[id]?.name.trim().toLowerCase()));
  const names = seededShuffle(BOT_NAMES, seed).filter((n) => !taken.has(n.toLowerCase()));
  const colors = seededShuffle([...PLAYER_COLORS, "#06b6d4", "#a3e635", "#f43f5e", "#d946ef"], seed + 2);
  const seekerStyles: SeekerStyle[] = ["metodico", "olfato", "apurado"];
  const hiderStyles: HiderStyle[] = ["quieto", "nervioso", "astuto"];
  const bots: Record<string, TeviBot> = {};
  for (let i = 0; i < botCount; i++) {
    bots[`bot${i}`] = {
      name: names[i % names.length],
      color: colors[i % colors.length],
      look: botLook(seed + i * 977),
      seekerStyle: seekerStyles[Math.floor(rnd() * 3)],
      hiderStyle: hiderStyles[Math.floor(rnd() * 3)],
    };
  }
  const botIds = Object.keys(bots);
  const seeker = pickSeeker(s, people, botIds, seed);
  const hiders = seededShuffle(
    [...people, ...botIds].filter((id) => id !== seeker),
    seed + 3
  );
  const seeks = { ...s.seeks };
  if (isBot(seeker)) seeks.bots = (seeks.bots ?? 0) + 1;
  else seeks[seeker] = (seeks[seeker] ?? 0) + 1;
  const active = activeContainers(map, seed);
  return {
    ...s,
    status: "playing",
    seed,
    gameNo,
    map: mapId,
    startedAt: serverNow() + PREP_MS,
    seekMs: (settings.seek || map.seek) * 1000,
    anticamp: settings.anticamp,
    contagio: settings.contagio,
    huellas: settings.huellas,
    estrellitas: settings.estrellitas,
    special: settings.especial ? specialSpot(map, seed, active) : -1,
    botLevel: settings.botLevel,
    seeker,
    hiders,
    bots,
    caught: {},
    caughtBy: {},
    gone: {},
    auto: {},
    points: {},
    near: {},
    bitten: {},
    decoys: {},
    stars: {},
    escapes: {},
    specialWin: {},
    bets: {},
    opens: 0,
    hinted: 0,
    winner: "",
    endedAt: 0,
    seeks,
    nextAt: 0,
    wantBots: false,
  };
}

export function startTevi(roomId: string, settings: TeviSettings, connected: string[]) {
  return mutate(roomId, (s) => (s.status === "waiting" ? newRound(s, settings, connected, s.gameNo) : null)).then((res) => {
    if (res.committed) clearOld(roomId, (res.snapshot.val() as TeviState).gameNo);
    return res;
  });
}

/** «Otra ronda»: the seeker changes (whoever sought least). */
export function playAgain(roomId: string, expected: number, settings: TeviSettings, connected: string[]) {
  return mutate(roomId, (s) => (s.status === "finished" && s.gameNo === expected ? newRound(s, settings, connected, s.gameNo + 1) : null)).then((res) => {
    if (res.committed) clearOld(roomId, (res.snapshot.val() as TeviState).gameNo);
    return res;
  });
}

function clearOld(roomId: string, gameNo: number) {
  const patch: Record<string, null> = {};
  for (let g = Math.max(0, gameNo - 3); g < gameNo; g++) for (const k of ["box", "fx", "stars"]) patch[`${base(roomId)}/${k}/g${g}`] = null;
  update(ref(getDb()), patch).catch(console.error);
}

/** Closes the round: survivors (and those in the special spot) score, the bets pay, the room's tallies add up. */
function finish(s: TeviState, now: number, inSpecial: string[]): TeviState {
  const left = hidersLeft(s);
  const winner: Winner = left.length ? "hiders" : "seeker";
  const points = { ...s.points };
  const add = (id: string, n: number) => (points[id] = (points[id] ?? 0) + n);
  for (const id of left) add(id, POINTS.survive);
  const specialWin: Record<string, boolean> = {};
  for (const id of inSpecial) {
    if (!left.includes(id)) continue;
    add(id, POINTS.special);
    specialWin[id] = true;
  }
  if (winner === "seeker" && s.hiders.length) add(s.seeker, POINTS.allBonus);
  for (const [id, on] of Object.entries(s.bets)) if (left.includes(on)) add(id, POINTS.bet);
  const scores = { ...s.scores };
  for (const [id, n] of Object.entries(points)) if (!isBot(id)) scores[id] = (scores[id] ?? 0) + n;
  const wins = { ...s.wins };
  const winners = winner === "seeker" ? [s.seeker] : s.hiders.filter((id) => !s.gone[id] && !s.caught[id]);
  for (const id of winners) if (!isBot(id)) wins[id] = (wins[id] ?? 0) + 1;
  return { ...s, status: "finished", winner, points, specialWin, scores, wins, endedAt: now, nextAt: s.online ? now + REVEAL_MS + ONLINE_RESULTS_MS : 0 };
}

/**
 * Time's up (or nobody left to find): any client may close it, with who it
 * sees in the special spot (the spots' leaves are the synced truth, so every
 * closer agrees).
 */
export function closeRound(roomId: string, gameNo: number, inSpecial: string[]) {
  return mutate(roomId, (s) => {
    if (s.status !== "playing" || s.gameNo !== gameNo) return null;
    const now = serverNow();
    if (now < seekEnd(timeline(s)) && hidersLeft(s).length) return null;
    return finish(s, now, inSpecial);
  });
}

/**
 * Hiders found (in a spot — everyone inside — or tagged in the open). `by`
 * must be seeking: the seeker or, with contagio, someone found earlier who's
 * back on their feet. Ends the round when nobody's left.
 */
export function capture(roomId: string, gameNo: number, victims: string[], by: string, hinted: boolean) {
  return mutate(roomId, (s) => {
    if (s.status !== "playing" || s.gameNo !== gameNo) return null;
    const now = serverNow();
    if (phaseAt(timeline(s), now) !== "seek" || !isSeeking(s, by, now)) return null;
    const fresh = victims.filter((v) => s.hiders.includes(v) && !s.caught[v] && !s.gone[v] && v !== by);
    if (!fresh.length) return null;
    const caught = { ...s.caught };
    const caughtBy = { ...s.caughtBy };
    const found = { ...s.found };
    for (const v of fresh) {
      caught[v] = now;
      caughtBy[v] = by;
      if (!isBot(by) && !isBot(v)) found[`${by}__${v}`] = (found[`${by}__${v}`] ?? 0) + 1;
    }
    const next: TeviState = {
      ...s,
      caught,
      caughtBy,
      found,
      points: { ...s.points, [by]: (s.points[by] ?? 0) + POINTS.capture * fresh.length },
      hinted: s.hinted + (hinted ? 1 : 0),
    };
    return hidersLeft(next).length ? next : finish(next, now, []);
  });
}

/** An opening that found nothing or a decoy (measured: was there a hint?); a bitten decoy pays its owner. */
export function noteOpen(roomId: string, gameNo: number, hinted: boolean, decoyBy: string) {
  return mutate(roomId, (s) => {
    if (s.status !== "playing" || s.gameNo !== gameNo) return null;
    const next = { ...s, opens: s.opens + 1, hinted: s.hinted + (hinted ? 1 : 0) };
    if (decoyBy && s.hiders.includes(decoyBy)) {
      next.points = { ...s.points, [decoyBy]: (s.points[decoyBy] ?? 0) + POINTS.decoy };
      next.bitten = { ...s.bitten, [decoyBy]: (s.bitten[decoyBy] ?? 0) + 1 };
    }
    return next;
  });
}

/** «¡Casi me encuentra!»: the seeker went right by a hider who stayed hidden. */
export function addNear(roomId: string, gameNo: number, id: string) {
  return mutate(roomId, (s) => {
    if (s.status !== "playing" || s.gameNo !== gameNo || s.caught[id] || !s.hiders.includes(id)) return null;
    if ((s.near[id] ?? 0) >= POINTS.nearMax) return null;
    return { ...s, near: { ...s.near, [id]: (s.near[id] ?? 0) + 1 }, points: { ...s.points, [id]: (s.points[id] ?? 0) + POINTS.near } };
  });
}

/** «¡Escapaste!»: the seeker had this hider in sight and lost it (up to `POINTS.escapeMax` a round). */
export function addEscape(roomId: string, gameNo: number, id: string) {
  return mutate(roomId, (s) => {
    if (s.status !== "playing" || s.gameNo !== gameNo || s.caught[id] || !s.hiders.includes(id)) return null;
    if ((s.escapes[id] ?? 0) >= POINTS.escapeMax) return null;
    return { ...s, escapes: { ...s.escapes, [id]: (s.escapes[id] ?? 0) + 1 }, points: { ...s.points, [id]: (s.points[id] ?? 0) + POINTS.escape } };
  });
}

/** The once-per-round decoy is spent. */
export function spendDecoy(roomId: string, gameNo: number, id: string) {
  return mutate(roomId, (s) => {
    if (s.status !== "playing" || s.gameNo !== gameNo || s.decoys[id] || s.caught[id] || !s.hiders.includes(id)) return null;
    return { ...s, decoys: { ...s.decoys, [id]: true } };
  });
}

/** A caught player's free bet on who survives (once; not with contagio, where they seek). */
export function placeBet(roomId: string, gameNo: number, id: string, on: string) {
  return mutate(roomId, (s) => {
    if (s.status !== "playing" || s.gameNo !== gameNo || s.contagio || !s.caught[id] || s.bets[id] || !hidersLeft(s).includes(on)) return null;
    return { ...s, bets: { ...s.bets, [id]: on } };
  });
}

/** Someone is away: the bot host plays them (`auto`) until they come back (`joinTevi` clears it). */
export function setAuto(roomId: string, gameNo: number, id: string) {
  return mutate(roomId, (s) => {
    if (s.status !== "playing" || s.gameNo !== gameNo || s.auto[id] || !cast(s).includes(id)) return null;
    return { ...s, auto: { ...s.auto, [id]: true } };
  });
}

// ---- Spots -----------------------------------------------------------------------

const boxRef = (roomId: string, gameNo: number, ci: number) => ref(getDb(), `${base(roomId)}/box/g${gameNo}/c${ci}`);

export function subscribeBoxes(roomId: string, gameNo: number, cb: (boxes: Record<number, BoxState>) => void): Unsubscribe {
  return onValue(ref(getDb(), `${base(roomId)}/box/g${gameNo}`), (snap) => {
    const raw = (snap.val() ?? {}) as Record<string, Partial<BoxState>>;
    const out: Record<number, BoxState> = {};
    for (const [k, v] of Object.entries(raw)) out[Number(k.slice(1))] = normalizeBox(v);
    cb(out);
  });
}

/** Gets into a spot if there's room (and no decoy). Resolves whether it worked. */
export async function hideIn(roomId: string, gameNo: number, ci: number, id: string, mapId: string): Promise<boolean> {
  const cap = SPOTS[getMap(mapId).containers[ci].kind].cap;
  const res = await runTransaction(boxRef(roomId, gameNo, ci), (cur: Partial<BoxState> | null) => {
    const b = normalizeBox(cur);
    if (b.d || b.occ[id] || Object.keys(b.occ).length >= cap) return undefined;
    return { ...b, occ: { ...b.occ, [id]: serverNow() } };
  });
  return res.committed;
}

/** Gets out (only if still inside: the seeker may have opened it just now). Resolves whether it worked. */
export async function leaveBox(roomId: string, gameNo: number, ci: number, id: string): Promise<boolean> {
  const res = await runTransaction(boxRef(roomId, gameNo, ci), (cur: Partial<BoxState> | null) => {
    const b = normalizeBox(cur);
    if (!b.occ[id]) return undefined;
    const occ = { ...b.occ };
    delete occ[id];
    return { ...b, occ };
  });
  return res.committed;
}

/** Leaves the decoy in an empty spot. */
export async function putDecoy(roomId: string, gameNo: number, ci: number, id: string): Promise<boolean> {
  const res = await runTransaction(boxRef(roomId, gameNo, ci), (cur: Partial<BoxState> | null) => {
    const b = normalizeBox(cur);
    if (Object.keys(b.occ).length || b.d) return undefined;
    return { ...b, d: id, dat: serverNow() };
  });
  return res.committed;
}

/** The special spot shakes for a while: someone inside didn't hold on. */
export async function shakeSpot(roomId: string, gameNo: number, ci: number, id: string, until: number) {
  await runTransaction(boxRef(roomId, gameNo, ci), (cur: Partial<BoxState> | null) => {
    const b = normalizeBox(cur);
    if (!b.occ[id] || b.loud >= until) return undefined;
    return { ...b, loud: until };
  });
}

/** The slam: these spots shake together for a moment (someone dove into one of them while being chased). */
export function slamAround(roomId: string, gameNo: number, spots: number[], until: number) {
  return Promise.all(
    spots.map((ci) =>
      runTransaction(boxRef(roomId, gameNo, ci), (cur: Partial<BoxState> | null) => {
        const b = normalizeBox(cur);
        if (b.loud >= until) return undefined;
        return { ...b, loud: until };
      })
    )
  );
}

/** Someone seeking opens a spot: who were there (everyone inside) and what it was. */
export async function openBox(roomId: string, gameNo: number, ci: number, by: string): Promise<{ r: "empty" | "got" | "decoy"; who: string[] } | null> {
  let r: "empty" | "got" | "decoy" = "empty";
  let who: string[] = [];
  const res = await runTransaction(boxRef(roomId, gameNo, ci), (cur: Partial<BoxState> | null) => {
    const b = normalizeBox(cur);
    const inside = Object.keys(b.occ);
    r = inside.length ? "got" : b.d ? "decoy" : "empty";
    who = inside.length ? inside : b.d ? [b.d] : [];
    return { ...b, occ: {}, d: "", dat: 0, loud: 0, got: inside.join(","), by, gt: serverNow(), r, n: b.n + 1 };
  });
  if (!res.committed) return null;
  const found = (r as string) === "got";
  sendFx(roomId, gameNo, { k: "o", c: ci, r, n: found ? who.length : 0, at: serverNow() });
  return { r, who };
}

// ---- Stars ---------------------------------------------------------------------------

export function subscribeStars(roomId: string, gameNo: number, cb: (stars: Record<string, StarTaken>) => void): Unsubscribe {
  return onValue(ref(getDb(), `${base(roomId)}/stars/g${gameNo}`), (snap) => cb(snap.val() ?? {}));
}

/** Picks up star i in its `gen`-th life; then the point. Resolves whether I got it. */
export async function takeStar(roomId: string, gameNo: number, i: number, gen: number, id: string): Promise<boolean> {
  const res = await runTransaction(ref(getDb(), `${base(roomId)}/stars/g${gameNo}/s${i}`), (cur: StarTaken | null) => {
    if ((cur?.n ?? 0) !== gen) return undefined;
    if (cur && serverNow() < cur.at + STAR_RESPAWN_MS) return undefined;
    return { n: gen + 1, at: serverNow() };
  });
  if (!res.committed) return false;
  await mutate(roomId, (s) => {
    if (s.status !== "playing" || s.gameNo !== gameNo || s.caught[id] || !s.hiders.includes(id)) return null;
    return { ...s, stars: { ...s.stars, [id]: (s.stars[id] ?? 0) + 1 }, points: { ...s.points, [id]: (s.points[id] ?? 0) + POINTS.star } };
  });
  return true;
}

// ---- Poses and effects ----------------------------------------------------------

export function openPose(roomId: string, id: string) {
  const r = ref(getDb(), `${base(roomId)}/poses/${id}`);
  onDisconnect(r).remove().catch(console.error);
  return {
    send: (pose: TeviPose) => set(r, pose).catch(console.error),
    close: () => {
      onDisconnect(r).cancel().catch(console.error);
      remove(r).catch(console.error);
    },
  };
}

/** Poses the bot host writes for bots and away players; they stay for the next host. */
export function sendHostPoses(roomId: string, poses: Record<string, TeviPose>) {
  const patch: Record<string, TeviPose> = {};
  for (const [id, p] of Object.entries(poses)) patch[`${base(roomId)}/poses/${id}`] = p;
  return update(ref(getDb()), patch).catch(console.error);
}

export function subscribePoses(roomId: string, cb: (poses: Record<string, TeviPose>) => void): Unsubscribe {
  return onValue(ref(getDb(), `${base(roomId)}/poses`), (snap) => cb(snap.val() ?? {}));
}

export function sendFx(roomId: string, gameNo: number, fx: TeviFx) {
  return push(ref(getDb(), `${base(roomId)}/fx/g${gameNo}`), fx).catch(console.error);
}

export function subscribeFx(roomId: string, gameNo: number, cb: (fx: TeviFx) => void): Unsubscribe {
  return onChildAdded(query(ref(getDb(), `${base(roomId)}/fx/g${gameNo}`), limitToLast(20)), (snap) => cb(snap.val() as TeviFx));
}

/** The round's lit spots. */
export function activeOf(s: TeviState): number[] {
  return activeContainers(getMap(s.map), s.seed);
}

// ---- Public tables ------------------------------------------------------------------

/** Public rounds: any map, everything on; every fourth round is a contagio one. */
function onlineSettings(gameNo: number): TeviSettings {
  return { ...DEFAULT_SETTINGS, bots: 0, contagio: gameNo % 4 === 3 };
}

async function ensureWorld(roomId: string) {
  const db = getDb();
  await runTransaction(ref(db, `rooms/${roomId}/meta`), (cur: Partial<TeviMeta> | null) =>
    cur ? undefined : { game: "tevi", ...onlineSettings(0), online: true, solo: false, createdAt: serverNow() }
  );
  await runTransaction(ref(db, statePath(roomId)), (cur: Partial<TeviState> | null) =>
    cur ? undefined : { status: "finished", online: true, seed: makeSeed(), gameNo: 0, nextAt: 0 }
  );
}

async function worldCrowds() {
  const db = getDb();
  return Promise.all(ONLINE_WORLDS.map(async (id) => ({ id, people: (await get(ref(db, `rooms/${id}/presence`))).size })));
}

export async function onlineCount(): Promise<number> {
  return (await worldCrowds()).reduce((s, w) => s + w.people, 0);
}

/** The busiest public table with a free place. */
export async function enterOnline(): Promise<string> {
  const crowds = await worldCrowds();
  const open = crowds.filter((w) => w.people < ONLINE_TABLE).sort((a, b) => b.people - a.people);
  const id = open[0]?.id ?? ONLINE_WORLDS[0];
  await ensureWorld(id);
  return id;
}

/** Someone at a public table chose «Entrar con IA»: the next round starts with bots. */
export function askForBots(roomId: string) {
  return mutate(roomId, (s) => (!s.online || s.status === "playing" || s.wantBots ? null : { ...s, wantBots: true }));
}

/** The next public round, once the results were shown and there are people enough (or bots were asked for). */
export function nextOnlineRound(roomId: string, connected: string[]) {
  return mutate(roomId, (s) => {
    if (!s.online || s.status === "playing" || serverNow() < s.nextAt) return null;
    const people = connected.filter((id) => s.players[id] && !isBot(id));
    if (!people.length) return null;
    if (people.length < ONLINE_MIN_PEOPLE && !s.wantBots) return null;
    const next = newRound(s, onlineSettings(s.gameNo + 1), connected, s.gameNo + 1);
    return { ...next, wantBots: people.length < ONLINE_MIN_PEOPLE };
  });
}
