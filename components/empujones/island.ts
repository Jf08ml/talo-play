import {
  COUNTDOWN_MS,
  isBot,
  localPads,
  playerInfo,
  playersIn,
  reportRound,
  subscribeWorld,
  writeLive,
  writeWorld,
  type EmpWorld,
  type EmpujonesState,
  type PadWire,
} from "@/lib/empujonesRoom";
import {
  ISLAND_R,
  SHRINK_FROM,
  SINK_FROM,
  botInput,
  islandRadius,
  newBody,
  newBrain,
  onIsland,
  pusherOf,
  spawnBodies,
  stepWorld,
  type Body,
  type BotBrain,
  type PadInput,
} from "@/lib/empujones";
import { IslandPainter, type DrawBody } from "@/lib/empujonesDraw";
import { mulberry32 } from "@/lib/random";
import type { PresenceMap } from "@/lib/presence";
import { serverNow } from "@/lib/serverTime";
import { playSound } from "@/lib/sfx";

/**
 * The island's loop, shared by the big screen and the phones:
 * - "screen": the big screen runs every talo (people from their pads, bots
 *   with their brain), decides falls and reports rounds.
 * - "host": the same on the host phone ("celular" view), which also
 *   publishes the world for the other phones and reads its own pad locally.
 *   It carries on from the last published world if the round is the same
 *   (it took over from another host).
 * - "view": the other phones draw the published world, eased, and make
 *   their own splashes, bumps and sounds from what changed.
 */

export type IslandRole = "screen" | "host" | "view";

const STEP = 1 / 120;
/** After the last fall, how long until the round's result is reported. */
const END_DELAY_MS = 1100;
const WORLD_MS = 50;

export interface IslandOptions {
  canvas: HTMLCanvasElement;
  roomId: string;
  role: IslandRole;
  /** My id on a phone ("" on the screen): my talo gets the «tú» marker. */
  myId: string;
  state: () => EmpujonesState | null;
  presence: () => PresenceMap;
  pads: () => Record<string, PadWire>;
  /** The screen's own keyboard, for testing. */
  keyInput?: (s: EmpujonesState, id: string) => PadInput | null;
  onNote: (text: string, color: string) => void;
  onAlive: (n: number) => void;
}

interface Engine {
  key: string;
  bodies: Body[];
  brains: Record<string, BotBrain>;
  /** Dash presses already used, per player. */
  dashSeen: Record<string, number>;
  /** Round time (s) the island has run. */
  t: number;
  /** Server time the island got down to one (or none), 0 before. */
  endAt: number;
  reported: boolean;
  /** Waiting: when each fallen talo comes back. */
  respawn: Record<string, number>;
}

/** Islands are rebuilt when this changes: a new round (from its countdown on), or a new waiting room. */
export function engineKey(s: EmpujonesState, now: number, current: string | null): string {
  if (s.status === "waiting") return `w${s.gameNo}`;
  const key = `p${s.gameNo}r${s.round}`;
  // During the last round's result it stays on screen.
  if (current && current.startsWith(`p${s.gameNo}r`) && now < s.startedAt - COUNTDOWN_MS) return current;
  return key;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

function packBody(b: Body): (string | number)[] {
  return [b.id, r3(b.x), r3(b.y), r3(b.vx), r3(b.vy), r3(b.face), r3(b.dashT), r3(b.stunT), r3(b.cool), b.bracing ? 1 : 0, r3(b.grip), r3(b.falling), b.out ? 1 : 0, b.lastBy, r3(b.lastAt), b.hits];
}

function unpackBody(a: (string | number)[]): Body {
  const n = (i: number) => Number(a[i]) || 0;
  return {
    id: String(a[0]),
    x: n(1),
    y: n(2),
    vx: n(3),
    vy: n(4),
    face: n(5),
    dashT: n(6),
    stunT: n(7),
    cool: n(8),
    bracing: n(9) === 1,
    grip: n(10),
    falling: n(11),
    out: n(12) === 1,
    lastBy: String(a[13] ?? ""),
    lastAt: Number(a[14] ?? -99),
    hits: n(15),
  };
}

/** Starts the loop; returns its cleanup. */
export function runIsland(o: IslandOptions): () => void {
  const painter = new IslandPainter(o.canvas);
  let engine: Engine | null = null;
  let frame = 0;
  let last = performance.now();
  let acc = 0;
  let liveKey = "";
  let liveAt = 0;
  let worldAt = 0;
  let aliveShown = -1;
  let lastWhoosh = 0;
  const startedAt = performance.now();

  // The published world: viewers draw it; a new host starts from it.
  let world: EmpWorld | null = null;
  let worldSeen = false;
  let worldGotAt = 0;
  let prevWorld: Map<string, Body> | null = null;
  let prevKey = "";
  const shown = new Map<string, { x: number; y: number }>();
  const unsubWorld =
    o.role === "screen"
      ? () => {}
      : subscribeWorld(o.roomId, (w) => {
          worldSeen = true;
          if (o.role === "host" && w?.by === o.myId) return;
          world = w;
          worldGotAt = performance.now();
          if (o.role === "view" && w) viewEvents(w);
        });

  const ids = (s: EmpujonesState) => (s.status === "waiting" ? playersIn(s, Object.keys(o.presence())) : s.roster);

  const fallNote = (s: EmpujonesState, b: Body, t: number) => {
    const by = pusherOf(b, t);
    const victim = playerInfo(s, b.id);
    o.onNote(by ? `${playerInfo(s, by).name} tiró a ${victim.name}` : `${victim.name} se cayó solo`, by ? playerInfo(s, by).color : victim.color);
  };

  /** A viewer's effects, from what changed between two snapshots. */
  function viewEvents(w: EmpWorld) {
    const s = o.state();
    const bodies = new Map(w.b.map((a) => [String(a[0]), unpackBody(a)]));
    if (w.k !== prevKey) {
      painter.reset();
      prevKey = w.k;
      prevWorld = bodies;
      return;
    }
    const before = prevWorld;
    prevWorld = bodies;
    if (!before || !s) return;
    let dashed = false;
    for (const [id, b] of bodies) {
      const p = before.get(id);
      if (!p) continue;
      if (b.hits > p.hits) {
        painter.bump(b.x, b.y, true);
        playSound("capture");
      }
      if (b.dashT > 0 && p.dashT === 0) dashed = true;
      if (b.falling > 0 && p.falling === 0 && !w.k.startsWith("w")) fallNote(s, b, w.t);
      if (b.out && !p.out) {
        painter.splash(b.x, b.y, playerInfo(s, id).color);
        playSound("bad");
      }
    }
    if (dashed && performance.now() - lastWhoosh > 150) {
      lastWhoosh = performance.now();
      playSound("whoosh");
    }
  }

  const build = (s: EmpujonesState, key: string): Engine => {
    const list = ids(s);
    const rand = mulberry32(s.seed + s.round * 101);
    const brains: Record<string, BotBrain> = {};
    for (const id of list) if (isBot(id)) brains[id] = newBrain(s.botLevel, mulberry32(Math.floor(rand() * 1e9)));
    const dashSeen: Record<string, number> = {};
    for (const id of list) dashSeen[id] = o.pads()[id]?.d ?? 0;
    painter.reset();
    // Taking over from another host in the same round: carry on from its world.
    if (o.role === "host" && world && world.k === key) {
      return { key, bodies: world.b.map(unpackBody), brains, dashSeen, t: world.t, endAt: world.e, reported: false, respawn: {} };
    }
    return { key, bodies: spawnBodies(list), brains, dashSeen, t: 0, endAt: 0, reported: false, respawn: {} };
  };

  const padOf = (id: string): PadWire | undefined => (o.role === "host" && id === o.myId ? localPads.get(`${o.roomId}/${id}`) : undefined) ?? o.pads()[id];

  const drawBodies = (s: EmpujonesState, bodies: Body[]): DrawBody[] => {
    const here = o.presence();
    return bodies.map((b) => {
      const info = playerInfo(s, b.id);
      return {
        id: b.id,
        x: b.x,
        y: b.y,
        face: b.face,
        color: info.color,
        name: b.id === o.myId ? "Tú" : info.name,
        bracing: b.bracing,
        dashing: b.dashT > 0,
        stunned: b.stunT > 0,
        falling: b.falling,
        out: b.out,
        away: !isBot(b.id) && !(b.id in here),
        me: !!o.myId && b.id === o.myId,
      };
    });
  };

  const showAlive = (bodies: Body[]) => {
    const n = bodies.filter(onIsland).length;
    if (n !== aliveShown) {
      aliveShown = n;
      o.onAlive(n);
    }
  };

  /** Viewer: the last snapshot, moved on a touch by its speed and eased. */
  const viewFrame = (s: EmpujonesState, dt: number) => {
    const w = world;
    if (!w) {
      painter.draw([], ISLAND_R, false, dt);
      return;
    }
    const age = Math.min(0.15, (performance.now() - worldGotAt) / 1000);
    const bodies = w.b.map(unpackBody);
    const k = Math.min(1, dt * 18);
    for (const b of bodies) {
      const tx = b.falling > 0 || b.out ? b.x + b.vx * age * 0.5 : b.x + b.vx * age;
      const ty = b.falling > 0 || b.out ? b.y + b.vy * age * 0.5 : b.y + b.vy * age;
      const p = shown.get(b.id);
      if (!p || Math.hypot(p.x - tx, p.y - ty) > 3) shown.set(b.id, { x: tx, y: ty });
      else {
        p.x += (tx - p.x) * k;
        p.y += (ty - p.y) * k;
      }
      const q = shown.get(b.id)!;
      b.x = q.x;
      b.y = q.y;
    }
    const waiting = w.k.startsWith("w");
    const running = !waiting && !w.e && s.status === "playing" && serverNow() >= s.startedAt;
    const t = running ? w.t + age : w.t;
    if (!waiting) showAlive(bodies);
    const warn = running && ((t > SHRINK_FROM - 2 && t < SHRINK_FROM) || (t > SINK_FROM - 2 && t < SINK_FROM));
    painter.draw(drawBodies(s, bodies), waiting ? ISLAND_R : islandRadius(t), warn, dt);
  };

  const tick = (ts: number) => {
    frame = requestAnimationFrame(tick);
    const dt = Math.min(0.1, (ts - last) / 1000);
    last = ts;
    const s = o.state();
    if (!s) return;
    if (o.role === "view") return viewFrame(s, dt);
    // A new host waits a moment for the last world, to carry on from it.
    if (o.role === "host" && !worldSeen && ts - startedAt < 800) return;

    const now = serverNow();
    const key = engineKey(s, now, engine?.key ?? null);
    if (!engine || engine.key !== key) engine = build(s, key);
    const e = engine;
    const waiting = s.status === "waiting";

    // Waiting: talos come and go with the people in the room; the fallen come back.
    if (waiting) {
      const list = ids(s);
      e.bodies = e.bodies.filter((b) => list.includes(b.id));
      for (const id of list) {
        if (e.bodies.some((b) => b.id === id)) continue;
        const a = Math.random() * Math.PI * 2;
        e.bodies.push(newBody(id, Math.cos(a) * 3, Math.sin(a) * 3));
        e.dashSeen[id] = padOf(id)?.d ?? 0;
      }
      for (const b of e.bodies) {
        if (b.out && !e.respawn[b.id]) e.respawn[b.id] = now + 1500;
        if (b.out && e.respawn[b.id] && now >= e.respawn[b.id]) {
          const a = Math.random() * Math.PI * 2;
          Object.assign(b, newBody(b.id, Math.cos(a) * 2, Math.sin(a) * 2));
          delete e.respawn[b.id];
        }
      }
    }

    const live = s.status === "playing" && e.key === `p${s.gameNo}r${s.round}` && now >= s.startedAt;
    const moving = waiting || live || (s.status !== "waiting" && e.endAt > 0);
    const radius = waiting ? ISLAND_R : islandRadius(e.t);

    if (moving) {
      acc += dt;
      while (acc >= STEP) {
        acc -= STEP;
        const inputs: Record<string, PadInput> = {};
        for (const b of e.bodies) {
          if (!onIsland(b)) continue;
          if (isBot(b.id)) {
            inputs[b.id] = botInput(b, e.bodies, e.brains[b.id], radius, STEP);
            continue;
          }
          const kb = o.keyInput?.(s, b.id);
          if (kb) {
            inputs[b.id] = kb;
            continue;
          }
          const w = padOf(b.id);
          if (!w) continue;
          // A count that went down is a reloaded phone: catch up without dashing.
          const d = w.d ?? 0;
          const dash = d > (e.dashSeen[b.id] ?? 0);
          if (d !== e.dashSeen[b.id]) e.dashSeen[b.id] = d;
          inputs[b.id] = { x: w.x ?? 0, y: w.y ?? 0, dash, brace: !!w.b };
        }
        const ev = stepWorld(e.bodies, inputs, e.t, STEP, radius);
        if (live && !e.endAt) e.t += STEP;
        for (const bump of ev.bumps) {
          if (bump.dash || bump.power > 4) painter.bump(bump.x, bump.y, bump.dash);
          if (bump.dash) playSound("capture");
        }
        if (ev.dashes.length && performance.now() - lastWhoosh > 150) {
          lastWhoosh = performance.now();
          playSound("whoosh");
        }
        for (const sp of ev.splashes) {
          painter.splash(sp.x, sp.y, playerInfo(s, sp.id).color);
          playSound("bad");
        }
        if (!waiting) for (const id of ev.falls) fallNote(s, e.bodies.find((x) => x.id === id)!, e.t);
      }
    } else {
      acc = 0;
    }

    // Down to one (or none) on the island: report it a moment later, once.
    if (live && !e.reported) {
      const standing = e.bodies.filter(onIsland);
      const sinking = e.bodies.some((b) => b.falling > 0 && !b.out);
      if (standing.length <= 1 && !sinking && !e.endAt) e.endAt = now;
      if (e.endAt && now - e.endAt >= END_DELAY_MS) {
        e.reported = true;
        const winner = e.bodies.filter(onIsland)[0]?.id ?? "";
        playSound(winner ? "good" : "end");
        reportRound(o.roomId, s.gameNo, s.round, winner).catch(console.error);
      }
    }

    // What the phones need: who fell, and dash hits (they buzz).
    if (!waiting) {
      const out = e.bodies.filter((b) => b.out || b.falling > 0).map((b) => b.id).join(",");
      const hits: Record<string, number> = {};
      for (const b of e.bodies) if (b.hits && !isBot(b.id)) hits[b.id] = b.hits;
      const lk = `${s.gameNo}:${s.round}:${out}:${JSON.stringify(hits)}`;
      if (lk !== liveKey && performance.now() - liveAt > 120) {
        liveKey = lk;
        liveAt = performance.now();
        writeLive(o.roomId, { g: s.gameNo, r: s.round, out, hits });
      }
      showAlive(e.bodies);
    }

    if (o.role === "host" && ts - worldAt >= WORLD_MS) {
      worldAt = ts;
      writeWorld(o.roomId, { k: e.key, t: r3(e.t), e: e.endAt, by: o.myId, b: e.bodies.map(packBody) });
    }

    const warn = live && ((e.t > SHRINK_FROM - 2 && e.t < SHRINK_FROM) || (e.t > SINK_FROM - 2 && e.t < SINK_FROM));
    painter.draw(drawBodies(s, e.bodies), radius, warn, dt);
  };

  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    unsubWorld();
  };
}
