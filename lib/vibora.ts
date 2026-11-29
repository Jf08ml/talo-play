import { get, onDisconnect, onValue, push, ref, remove, runTransaction, serverTimestamp, set, update, type Unsubscribe } from "firebase/database";
import { getDb } from "./firebase";
import { generateRoomCode, PLAYER_COLORS } from "./ids";
import { makeSeed, seededShuffle } from "./random";
import { serverNow } from "./serverTime";
import { transactState } from "./transact";
import { BOT_NAMES, NET_SEG, SEG, arenaRadius, bodyOf, fieldPellets, foodCount, type Snake } from "./viboraSim";
import { botLook, type SnakeLook } from "./viboraProgress";

/**
 * Viborita: snakes in a round arena, everyone at once, for a few minutes.
 * The biggest at the end wins. No authority, like the arena: each phone runs
 * its own snake and writes its pose (`poses/{id}`, ~10 Hz); the bot host (the
 * connected person with the lowest id) runs the extra snakes.
 *
 * - Pellets are seeded (`pelletAt`); `food/g{gameNo}/f{i}` counts how many
 *   times pellet i was eaten, and eating is a transaction on that count.
 * - A crash (a head into another body, or online the edge) is reported by the
 *   crashed snake's runner at `deaths/g{gameNo}/{id}` (`by` = whose body),
 *   and its remains fall at `drops`.
 * - `state` only holds the match: the players, the extra snakes, the clock
 *   and, once any client closes it, the `final` sizes.
 *
 * Two ways to play: a friends' room (a timed match, bots optional) or online
 * (`state.online`): public worlds `MUNDO1…` (codes with an O, which
 * `generateRoomCode` never makes) that never end, where the bot host lets
 * bots come and go so the map always has company, and a daily top
 * (`top/d{day}` in the first world) instead of a winner.
 *
 * A friends' room can be `equipos` (`meta.mode`): red vs blue, fixed at the
 * start (`state.teams`), teammates pass through each other and the team with
 * more total size wins (`winTeam`). Power-ups are eaten like pellets, at
 * `food/g{gameNo}/p{i}`.
 *
 * The arena grows and shrinks with the snakes on it: `state.radius` is the
 * size it's heading to, reached at `RESIZE_SPEED` from `radiusFrom` since
 * `radiusAt` (server time), so every client works out the same edge
 * (`arenaRadiusAt`). Pellets and power-ups are seeded over `maxRadius` and
 * only the ones inside the current edge count, so the food grows with the map.
 */

export const COUNTDOWN_MS = 3500;
export const ONLINE_WORLDS = ["MUNDO1", "MUNDO2", "MUNDO3", "MUNDO4", "MUNDO5", "MUNDO6"];
/** People per world before the next one opens. */
export const ONLINE_MAX_PEOPLE = 20;
/** Snakes the bot host aims for in a world, people included. */
export const ONLINE_CROWD = [10, 18] as const;
/** The most snakes a map is laid out for (its pellet field). */
export const MAX_SNAKES = 26;
/** How fast the edge moves when the arena grows or shrinks (map units per second). */
export const RESIZE_SPEED = 22;
/** A change smaller than this isn't worth moving the edge for. */
const RESIZE_STEP = 70;
const TOP_SIZE = 10;
/** After the clock, how long until any client closes the match. */
export const CLOSE_GRACE_MS = 1200;
export const MINUTE_OPTIONS = [2, 3, 5] as const;
/** Snakes on the map: 0 = just the people in the room. */
export const SNAKE_OPTIONS = [0, 6, 10, 15, 20] as const;

export type ViboraMode = "todos" | "equipos";
export type Team = "red" | "blue";
export const TEAM_INFO: Record<Team, { label: string; color: string }> = {
  red: { label: "Rojo", color: "#ef4444" },
  blue: { label: "Azul", color: "#3b82f6" },
};

export interface ViboraMeta {
  game: "vibora";
  hostId?: string;
  minutes: number;
  snakes: number;
  mode: ViboraMode;
  /** A public world (no host, no clock). */
  online: boolean;
  createdAt: number | object;
}

export type ViboraSettings = Pick<ViboraMeta, "minutes" | "snakes" | "mode">;

export type ViboraStatus = "waiting" | "playing" | "finished";

export interface ViboraPlayer {
  name: string;
  color: string;
  /** Pattern, eyes and hat (absent = the default look). */
  look?: SnakeLook;
  /** Level, shown on the name tag. */
  lv?: number;
}

export interface ViboraState {
  status: ViboraStatus;
  /** A public world: always playing, no clock. */
  online: boolean;
  seed: number;
  gameNo: number;
  startedAt: number;
  endsAt: number;
  /** Where the edge is heading (see `arenaRadiusAt`). */
  radius: number;
  /** The edge when it started moving there, and when (server time; 0 = already there). */
  radiusFrom: number;
  radiusAt: number;
  /** The pellet field: pellets and power-ups are seeded over this radius. */
  maxRadius: number;
  pellets: number;
  players: Record<string, ViboraPlayer>;
  /** The extra snakes of this match (ids `bot…`). */
  bots: Record<string, ViboraPlayer>;
  /** Mass per snake when the match closed. */
  final: Record<string, number>;
  /** Matches won per id. */
  wins: Record<string, number>;
  /** `equipos`: the match's mode and everyone's team (late joiners: `teamOf`). */
  mode: ViboraMode;
  teams: Record<string, Team>;
  /** `equipos`: the team that won ("" = tie). */
  winTeam: Team | "";
}

/** What each runner publishes about its snake. */
export interface ViboraPose {
  /** Game number, so a pose from the last match is ignored. */
  g: number;
  x: number;
  y: number;
  a: number;
  m: number;
  /** Boosting (1) / burning on the edge (2) / magnet (4) / free turbo (8), bit flags. */
  f: number;
  /** Body points after the head, every NET_SEG: "x,y,x,y…". */
  p: string;
  /** Server time until which it can't be cut. */
  sh: number;
  /** Unused (it was the last cut applied); kept so older clients read the pose. */
  c: number;
  /** Server time it was sent. */
  t: number;
}

export function normalizeMeta(raw: Partial<ViboraMeta>): ViboraMeta {
  return {
    game: "vibora",
    hostId: raw.hostId,
    minutes: raw.minutes ?? 3,
    snakes: raw.snakes ?? 8,
    mode: raw.mode === "equipos" ? "equipos" : "todos",
    online: raw.online ?? false,
    createdAt: raw.createdAt ?? 0,
  };
}

function normalizeState(raw: Partial<ViboraState> | null): ViboraState | null {
  if (!raw || !raw.status) return null;
  return {
    status: raw.status,
    online: raw.online ?? false,
    seed: raw.seed ?? 0,
    gameNo: raw.gameNo ?? 0,
    startedAt: raw.startedAt ?? 0,
    endsAt: raw.endsAt ?? 0,
    radius: raw.radius ?? arenaRadius(4),
    radiusFrom: raw.radiusFrom ?? raw.radius ?? arenaRadius(4),
    radiusAt: raw.radiusAt ?? 0,
    maxRadius: raw.maxRadius ?? raw.radius ?? arenaRadius(4),
    pellets: raw.pellets ?? foodCount(4),
    players: raw.players ?? {},
    bots: raw.bots ?? {},
    final: raw.final ?? {},
    wins: raw.wins ?? {},
    mode: raw.mode === "equipos" ? "equipos" : "todos",
    teams: raw.teams ?? {},
    winTeam: raw.winTeam ?? "",
  };
}

export const isBot = (id: string) => id.startsWith("bot");

/** The edge right now: moving from `radiusFrom` to `radius` at `RESIZE_SPEED`. */
export function arenaRadiusAt(s: Pick<ViboraState, "radius" | "radiusFrom" | "radiusAt">, now: number): number {
  if (!s.radiusAt || s.radiusFrom === s.radius) return s.radius;
  const gone = (Math.max(0, now - s.radiusAt) / 1000) * RESIZE_SPEED;
  const span = s.radius - s.radiusFrom;
  return Math.abs(span) <= gone ? s.radius : s.radiusFrom + Math.sign(span) * gone;
}

/** The size for `snakes` snakes, within the pellet field. */
export function radiusFor(s: Pick<ViboraState, "maxRadius">, snakes: number): number {
  return Math.min(s.maxRadius - 40, arenaRadius(snakes));
}

/**
 * The bot host moves the edge toward the size for the snakes there now
 * (the first move starts from where the edge is at that moment).
 */
export function resizeArena(roomId: string, snakes: number) {
  return mutate(roomId, (s) => {
    if (s.status !== "playing") return null;
    const target = Math.round(radiusFor(s, snakes));
    if (Math.abs(target - s.radius) < RESIZE_STEP) return null;
    const now = serverNow();
    return { ...s, radiusFrom: Math.round(arenaRadiusAt(s, now)), radius: target, radiusAt: now };
  });
}

/** A public world laid out before (a smaller field, or less food): bring it up to date. */
export function upgradeWorld(roomId: string) {
  const maxRadius = arenaRadius(MAX_SNAKES);
  return mutate(roomId, (s) =>
    s.online && (s.maxRadius < maxRadius || s.pellets < fieldPellets(maxRadius))
      ? { ...s, maxRadius, pellets: fieldPellets(maxRadius), radiusFrom: s.maxRadius < maxRadius ? s.radius : s.radiusFrom }
      : null
  );
}

/** Whether a world needs `upgradeWorld`. */
export const worldOutdated = (s: Pick<ViboraState, "online" | "maxRadius" | "pellets">) =>
  s.online && (s.maxRadius < arenaRadius(MAX_SNAKES) || s.pellets < fieldPellets(arenaRadius(MAX_SNAKES)));

/** A snake's team in an `equipos` match (someone who came in later gets one from their id). */
export function teamOf(state: Pick<ViboraState, "teams">, id: string): Team {
  const t = state.teams[id];
  if (t) return t;
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return h & 1 ? "blue" : "red";
}

/** Total size per team. */
export function teamTotals(state: ViboraState, sizes: Record<string, number>): Record<Team, number> {
  const out: Record<Team, number> = { red: 0, blue: 0 };
  for (const [id, m] of Object.entries(sizes)) out[teamOf(state, id)] += Math.floor(m);
  return out;
}

/** Name and color of any snake of the match. */
export function snakeInfo(state: ViboraState, id: string): ViboraPlayer {
  return state.players[id] ?? state.bots[id] ?? { name: "?", color: "#64748b" };
}

export function encodeBody(s: Snake): string {
  const body = bodyOf(s, NET_SEG / SEG);
  const out: number[] = [];
  for (let i = 2; i < body.length; i++) out.push(Math.round(body[i]));
  return out.join(",");
}

export function decodeBody(p: string): number[] {
  if (!p) return [];
  return p.split(",").map(Number);
}

// ---- Firebase ------------------------------------------------------------

const base = (roomId: string) => `rooms/${roomId}/vibora`;
const statePath = (roomId: string) => `${base(roomId)}/state`;

function mutate(roomId: string, fn: (state: ViboraState) => ViboraState | null) {
  return transactState(statePath(roomId), normalizeState, fn);
}

export async function createViboraRoom(hostId: string, settings: ViboraSettings): Promise<string> {
  const roomId = generateRoomCode();
  const meta: ViboraMeta = { game: "vibora", hostId, ...settings, online: false, createdAt: serverTimestamp() };
  const state: Partial<ViboraState> = { status: "waiting", seed: makeSeed(), gameNo: 0 };
  await update(ref(getDb()), {
    [`rooms/${roomId}/meta`]: meta,
    [statePath(roomId)]: state,
  });
  return roomId;
}

export async function getViboraMeta(roomId: string): Promise<Partial<ViboraMeta> | null> {
  const snap = await get(ref(getDb(), `rooms/${roomId}/meta`));
  return snap.exists() ? snap.val() : null;
}

export function subscribeVibora(roomId: string, cb: (state: ViboraState | null) => void): Unsubscribe {
  return onValue(ref(getDb(), statePath(roomId)), (snap) => cb(normalizeState(snap.val())));
}

export function joinVibora(roomId: string, clientId: string, player: ViboraPlayer) {
  return mutate(roomId, (s) => {
    const known = s.players[clientId];
    if (JSON.stringify(known ?? null) === JSON.stringify(player)) return null;
    return { ...s, players: { ...s.players, [clientId]: player } };
  });
}

/** A fresh match: the clock, the arena's size and the extra snakes to reach `meta.snakes`. */
function newMatch(s: ViboraState, meta: ViboraSettings, connected: string[], gameNo: number): ViboraState {
  const people = connected.filter((id) => s.players[id]);
  const seed = makeSeed();
  const taken = new Set(people.map((id) => s.players[id].name.trim().toLowerCase()));
  const names = seededShuffle(BOT_NAMES, seed).filter((n) => !taken.has(n.toLowerCase()));
  const colors = seededShuffle([...PLAYER_COLORS, "#06b6d4", "#a3e635", "#f43f5e", "#d946ef"], seed + 1);
  const bots: Record<string, ViboraPlayer> = {};
  for (let i = 0; i < Math.max(0, meta.snakes - people.length); i++) {
    bots[`bot${i}`] = { name: names[i % names.length], color: colors[i % colors.length], look: botLook(seed + i * 977) };
  }
  const total = people.length + Object.keys(bots).length;
  // Teams: people shuffled and alternated, then the bots fill the smaller side.
  const teams: Record<string, Team> = {};
  if (meta.mode === "equipos") {
    let red = 0;
    let blue = 0;
    for (const id of [...seededShuffle(people, seed + 2), ...Object.keys(bots)]) {
      const t: Team = red <= blue ? "red" : "blue";
      teams[id] = t;
      if (t === "red") red++;
      else blue++;
    }
  }
  const startedAt = serverNow() + COUNTDOWN_MS;
  return {
    ...s,
    status: "playing",
    seed,
    gameNo,
    startedAt,
    endsAt: startedAt + meta.minutes * 60_000,
    radius: arenaRadius(total),
    radiusFrom: arenaRadius(total),
    radiusAt: 0,
    // Room for everyone who might come in later (the map grows when they do).
    maxRadius: arenaRadius(Math.max(total + 6, 12)),
    pellets: fieldPellets(arenaRadius(Math.max(total + 6, 12))),
    bots,
    final: {},
    mode: meta.mode,
    teams,
    winTeam: "",
  };
}

export function startVibora(roomId: string, meta: ViboraSettings, connected: string[]) {
  return mutate(roomId, (s) => (s.status === "waiting" ? newMatch(s, meta, connected, s.gameNo) : null)).then((res) => {
    if (res.committed) clearOld(roomId, (res.snapshot.val() as ViboraState).gameNo);
    return res;
  });
}

export function playAgain(roomId: string, expectedGame: number, meta: ViboraSettings, connected: string[]) {
  return mutate(roomId, (s) =>
    s.status === "finished" && s.gameNo === expectedGame ? newMatch(s, meta, connected, s.gameNo + 1) : null
  ).then((res) => {
    if (res.committed) clearOld(roomId, (res.snapshot.val() as ViboraState).gameNo);
    return res;
  });
}

/** Pellets and cuts of earlier matches aren't needed anymore. */
function clearOld(roomId: string, gameNo: number) {
  const patch: Record<string, null> = {};
  for (let g = Math.max(0, gameNo - 3); g < gameNo; g++) {
    patch[`${base(roomId)}/food/g${g}`] = null;
    patch[`${base(roomId)}/deaths/g${g}`] = null;
  }
  update(ref(getDb()), patch).catch(console.error);
}

/** Closes the match with the sizes this client sees (the first to close wins). */
export function closeVibora(roomId: string, gameNo: number, sizes: Record<string, number>) {
  return mutate(roomId, (s) => {
    if (s.status !== "playing" || s.gameNo !== gameNo || serverNow() < s.endsAt) return null;
    const final: Record<string, number> = {};
    for (const [id, m] of Object.entries(sizes)) final[id] = Math.floor(m);
    const wins = { ...s.wins };
    if (s.mode === "equipos") {
      const totals = teamTotals(s, final);
      const winTeam: Team | "" = totals.red > totals.blue ? "red" : totals.blue > totals.red ? "blue" : "";
      if (winTeam) for (const id of Object.keys(final)) if (teamOf(s, id) === winTeam) wins[id] = (wins[id] ?? 0) + 1;
      return { ...s, status: "finished", final, wins, winTeam };
    }
    const best = Math.max(0, ...Object.values(final));
    const top = Object.keys(final).filter((id) => final[id] === best);
    if (top.length === 1 && best > 0) wins[top[0]] = (wins[top[0]] ?? 0) + 1;
    return { ...s, status: "finished", final, wins };
  });
}

// ---- Pellets, cuts and poses ---------------------------------------------------

export function subscribeFood(roomId: string, gameNo: number, cb: (eaten: Record<string, number>) => void): Unsubscribe {
  return onValue(ref(getDb(), `${base(roomId)}/food/g${gameNo}`), (snap) => cb(snap.val() ?? {}));
}

/** Grabs power-up `i` in its `gen`-th life; resolves true if this client got it. */
export async function eatPower(roomId: string, gameNo: number, i: number, gen: number): Promise<boolean> {
  const res = await runTransaction(ref(getDb(), `${base(roomId)}/food/g${gameNo}/p${i}`), (cur: number | null) =>
    (cur ?? 0) === gen ? gen + 1 : undefined
  );
  return res.committed;
}

/** Eats pellet `i` in its `gen`-th life; resolves true if this client got it. */
export async function eatPellet(roomId: string, gameNo: number, i: number, gen: number): Promise<boolean> {
  const res = await runTransaction(ref(getDb(), `${base(roomId)}/food/g${gameNo}/f${i}`), (cur: number | null) =>
    (cur ?? 0) === gen ? gen + 1 : undefined
  );
  return res.committed;
}

/** This client's own pose; removed when it disconnects. */
export function openPose(roomId: string, id: string) {
  const r = ref(getDb(), `${base(roomId)}/poses/${id}`);
  onDisconnect(r).remove().catch(console.error);
  return {
    send: (pose: ViboraPose) => set(r, pose).catch(console.error),
    /** Off the map for now (crashed), still removed on disconnect. */
    clear: () => remove(r).catch(console.error),
    close: () => {
      onDisconnect(r).cancel().catch(console.error);
      remove(r).catch(console.error);
    },
  };
}

/** A bot's pose off the map (it crashed and comes back later). */
export function clearPose(roomId: string, id: string) {
  return remove(ref(getDb(), `${base(roomId)}/poses/${id}`)).catch(console.error);
}

/** The bot host's poses, in one write; they stay for the next bot host. */
export function sendBotPoses(roomId: string, poses: Record<string, ViboraPose>) {
  const patch: Record<string, ViboraPose> = {};
  for (const [id, p] of Object.entries(poses)) patch[`${base(roomId)}/poses/${id}`] = p;
  return update(ref(getDb()), patch).catch(console.error);
}

export function subscribePoses(roomId: string, cb: (poses: Record<string, ViboraPose>) => void): Unsubscribe {
  return onValue(ref(getDb(), `${base(roomId)}/poses`), (snap) => cb(snap.val() ?? {}));
}

// ---- Online worlds -------------------------------------------------------------

/** Makes sure a public world exists (its meta and an always-on state). */
async function ensureWorld(roomId: string) {
  const db = getDb();
  await runTransaction(ref(db, `rooms/${roomId}/meta`), (cur: Partial<ViboraMeta> | null) =>
    cur ? undefined : { game: "vibora", minutes: 0, snakes: 0, online: true, createdAt: serverNow() }
  );
  await runTransaction(ref(db, statePath(roomId)), (cur: Partial<ViboraState> | null) =>
    cur
      ? undefined
      : {
          status: "playing",
          online: true,
          seed: makeSeed(),
          gameNo: 0,
          startedAt: 0,
          endsAt: 0,
          radius: arenaRadius(ONLINE_CROWD[0]),
          radiusFrom: arenaRadius(ONLINE_CROWD[0]),
          radiusAt: 0,
          maxRadius: arenaRadius(MAX_SNAKES),
          pellets: fieldPellets(arenaRadius(MAX_SNAKES)),
        }
  );
}

/** People connected per world (worlds nobody opened yet count 0). */
async function worldCrowds(): Promise<{ id: string; people: number; bots: number }[]> {
  const db = getDb();
  return Promise.all(
    ONLINE_WORLDS.map(async (id) => {
      const [presence, bots] = await Promise.all([
        get(ref(db, `rooms/${id}/presence`)),
        get(ref(db, `${statePath(id)}/bots`)),
      ]);
      return { id, people: presence.size, bots: bots.size };
    })
  );
}

/** Snakes moving in the worlds right now, for the lobby. */
export async function onlineCount(): Promise<number> {
  const crowds = await worldCrowds();
  return crowds.reduce((sum, w) => sum + (w.people ? w.people + w.bots : 0), 0);
}

/** The world to join: the busiest one with room left, so people meet each other. */
export async function enterOnline(): Promise<string> {
  const crowds = await worldCrowds();
  const open = crowds.filter((w) => w.people < ONLINE_MAX_PEOPLE).sort((a, b) => b.people - a.people);
  const id = open[0]?.id ?? ONLINE_WORLDS[0];
  await ensureWorld(id);
  return id;
}

/** The bot host lets one more snake in, with a name nobody has right now. */
export function addOnlineBot(roomId: string, busyNames: string[]) {
  return mutate(roomId, (s) => {
    if (!s.online) return null;
    const taken = new Set([...busyNames, ...Object.values(s.bots).map((b) => b.name)].map((n) => n.trim().toLowerCase()));
    const free = BOT_NAMES.filter((n) => !taken.has(n.toLowerCase()));
    if (!free.length) return null;
    const colors = [...PLAYER_COLORS, "#06b6d4", "#a3e635", "#f43f5e", "#d946ef"];
    const id = `bot${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    const bot = {
      name: free[Math.floor(Math.random() * free.length)],
      color: colors[Math.floor(Math.random() * colors.length)],
      look: botLook(Math.floor(Math.random() * 2 ** 31)),
    };
    return { ...s, bots: { ...s.bots, [id]: bot } };
  });
}

/** A bot "leaves" the world: out of the state and its pose gone. */
export async function removeOnlineBot(roomId: string, id: string) {
  const res = await mutate(roomId, (s) => {
    if (!s.online || !s.bots[id]) return null;
    const bots = { ...s.bots };
    delete bots[id];
    return { ...s, bots };
  });
  if (res.committed) {
    await update(ref(getDb()), {
      [`${base(roomId)}/poses/${id}`]: null,
    });
  }
}

// ---- Today's top (online) ----------------------------------------------------------

export interface TopEntry extends ViboraPlayer {
  best: number;
}

/** Today (UTC), so the top resets at midnight UTC for everyone. */
function today(): string {
  return new Date(serverNow()).toISOString().slice(0, 10).replace(/-/g, "");
}

const topRef = () => ref(getDb(), `${base(ONLINE_WORLDS[0])}/top/d${today()}`);

export function subscribeTop(cb: (top: TopEntry[]) => void): Unsubscribe {
  return onValue(topRef(), (snap) => {
    const raw = (snap.val() ?? {}) as Record<string, TopEntry>;
    cb(Object.values(raw).sort((a, b) => b.best - a.best));
  });
}

export async function getTop(): Promise<TopEntry[]> {
  const snap = await get(topRef());
  return Object.values((snap.val() ?? {}) as Record<string, TopEntry>).sort((a, b) => b.best - a.best);
}

/** Records a size if it's this snake's best today and makes the top 10. */
export function submitBest(id: string, player: ViboraPlayer, best: number) {
  return runTransaction(topRef(), (cur: Record<string, TopEntry> | null) => {
    const top = { ...(cur ?? {}) };
    if ((top[id]?.best ?? 0) >= best) return undefined;
    top[id] = { name: player.name, color: player.color, best };
    const keep = Object.entries(top)
      .sort((a, b) => b[1].best - a[1].best)
      .slice(0, TOP_SIZE);
    if (!keep.some(([k]) => k === id)) return undefined;
    return Object.fromEntries(keep);
  });
}

// ---- Crashes and remains (online) ------------------------------------------------

/** Remains last this long on the floor. */
export const DROP_LIFE_MS = 45_000;
/** A turbo leaves part of what it burns behind the tail, as food that lasts less. */
export const BOOST_DROP_SHARE = 0.75;
export const BOOST_DROP_LIFE_MS = 20_000;
export const BOOST_DROP_EVERY_MS = 350;

/** How long a remain stays on the floor. */
export const dropLife = (d: Pick<ViboraDrop, "l">) => d.l ?? DROP_LIFE_MS;
/** Share of a crashed snake that falls as remains. */
export const CRASH_DROP_SHARE = 0.8;

export interface ViboraDeath {
  n: number;
  name: string;
  /** Who it crashed into ("" = the edge), and their name. */
  by: string;
  byName: string;
  /** Its size when it crashed. */
  m: number;
  at: number;
}

export interface ViboraDrop {
  x: number;
  y: number;
  v: number;
  /** The color of the snake it came from. */
  c: string;
  at: number;
  /** Its life on the floor, if not `DROP_LIFE_MS` (a turbo trail). */
  l?: number;
}

/** A snake's runner says it crashed. */
export function reportCrash(roomId: string, gameNo: number, id: string, name: string, by: string, byName: string, mass: number) {
  return runTransaction(ref(getDb(), `${base(roomId)}/deaths/g${gameNo}/${id}`), (cur: ViboraDeath | null) => ({
    n: (cur?.n ?? 0) + 1,
    name,
    by,
    byName,
    m: Math.floor(mass),
    at: serverNow(),
  }));
}

export function subscribeCrashes(roomId: string, gameNo: number, cb: (deaths: Record<string, ViboraDeath>) => void): Unsubscribe {
  return onValue(ref(getDb(), `${base(roomId)}/deaths/g${gameNo}`), (snap) => cb(snap.val() ?? {}));
}

/** Leaves remains on the floor, in one write. */
export function dropRemains(roomId: string, drops: { x: number; y: number; v: number }[], color: string, life?: number) {
  if (!drops.length) return Promise.resolve();
  const at = serverNow();
  const patch: Record<string, ViboraDrop> = {};
  for (const d of drops) {
    const key = push(ref(getDb(), `${base(roomId)}/drops`)).key!;
    patch[`${base(roomId)}/drops/${key}`] = { x: Math.round(d.x), y: Math.round(d.y), v: d.v, c: color, at, ...(life ? { l: life } : {}) };
  }
  return update(ref(getDb()), patch).catch(console.error);
}

export function subscribeDrops(roomId: string, cb: (drops: Record<string, ViboraDrop>) => void): Unsubscribe {
  return onValue(ref(getDb(), `${base(roomId)}/drops`), (snap) => cb(snap.val() ?? {}));
}

/** Eats a remain; resolves true if this client got it. */
export async function eatDrop(roomId: string, key: string): Promise<boolean> {
  const res = await runTransaction(ref(getDb(), `${base(roomId)}/drops/${key}`), (cur: ViboraDrop | null) => (cur ? null : undefined));
  return res.committed;
}

/** Sweeps away remains nobody ate in time. */
export function clearDrops(roomId: string, keys: string[]) {
  if (!keys.length) return;
  const patch: Record<string, null> = {};
  for (const k of keys) patch[`${base(roomId)}/drops/${k}`] = null;
  update(ref(getDb()), patch).catch(console.error);
}
