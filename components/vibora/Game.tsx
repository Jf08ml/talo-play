"use client";

import { useEffect, useRef, useState } from "react";
import {
  CLOSE_GRACE_MS,
  CRASH_DROP_SHARE,
  BOOST_DROP_EVERY_MS,
  BOOST_DROP_LIFE_MS,
  BOOST_DROP_SHARE,
  dropLife,
  clearDrops,
  dropRemains,
  eatDrop,
  reportCrash,
  subscribeCrashes,
  subscribeDrops,
  type ViboraDeath,
  type ViboraDrop,
  ONLINE_CROWD,
  addOnlineBot,
  arenaRadiusAt,
  resizeArena,
  upgradeWorld,
  worldOutdated,
  removeOnlineBot,
  submitBest,
  subscribeTop,
  type TopEntry,
  closeVibora,
  decodeBody,
  eatPellet,
  eatPower,
  encodeBody,
  teamOf,
  TEAM_INFO,
  isBot,
  openPose,
  clearPose,
  sendBotPoses,
  snakeInfo,
  subscribeFood,
  subscribePoses,
  type ViboraPose,
  type ViboraState,
} from "@/lib/vibora";
import {
  BOOST_COST,
  BOOST_MIN,
  BOOST_SPEED,
  RESPAWN_MS,
  MAGNET_REACH,
  POWERS,
  STAR_MASS,
  powerAt,
  powerCount,
  powerReach,
  type Power,
  type PowerKind,
  SEG,
  SPEED,
  bodyOf,
  eatReach,
  findCrash,
  newBrain,
  pelletAt,
  radiusOf,
  spawnSnake,
  spreadDrops,
  stepSnake,
  thinkBot,
  type BotBrain,
  type BotView,
  type Pellet,
  type Snake,
} from "@/lib/viboraSim";
import { serverNow } from "@/lib/serverTime";
import { playSound } from "@/lib/sfx";
import type { PresenceMap } from "@/lib/presence";
import { useCountdownTicks } from "@/hooks/useSound";
import { useWakeLock } from "@/components/carreras/Controller";
import { useFinePointer } from "@/components/arena/Controls";
import { Painter, type Mood } from "@/lib/viboraDraw";
import { EMPTY_STATS, applyLife, knownLook, loadProgress, storeProgress, type LifeResult, type LifeStats, type SnakeLook } from "@/lib/viboraProgress";
import Hud, { type Crash, type FeedItem, type HudData } from "./Hud";
import { useViboraView } from "./view";
import type { ViboraScene, World3D } from "@/lib/vibora3d";

/**
 * A friends' match's stats for the results screen (the game unmounts when
 * the match ends): `room:gameNo` and what I did.
 */
let lastMatch: { key: string; stats: LifeStats } | null = null;
export const matchStats = (key: string): LifeStats | null => (lastMatch?.key === key ? lastMatch.stats : null);

/** Adds a finished online life to the progress. */
function settleLife(stats: LifeStats): LifeResult {
  const { next, result } = applyLife(loadProgress(), stats);
  storeProgress(next);
  return result;
}

/** A snake as drawn and hit this frame: local (mine, my bots) or from its pose. */
interface View {
  id: string;
  name: string;
  color: string;
  /** Head first, flat. */
  body: number[];
  a: number;
  mass: number;
  r: number;
  shielded: boolean;
  boosting: boolean;
  burning: boolean;
  look: SnakeLook;
  magnet: boolean;
  level: number;
}

interface Particle {
  x: number;
  y: number;
  /** Flies to this snake's head (or just fades when null). */
  to: string | null;
  color: string;
  life: number;
  vx: number;
  vy: number;
}

interface Controls {
  mouse: { x: number; y: number } | null;
  joy: { id: number; ox: number; oy: number; x: number; y: number } | null;
  /** Last direction from the joystick, kept after letting go. */
  joyAngle: number | null;
  mouseBoost: boolean;
  keyBoost: boolean;
  buttonBoost: boolean;
  left: boolean;
  right: boolean;
}

const POSE_EVERY_MS = 100;
/** A turbo sheds its food at most this far behind the head, so it's seen. */
const SHED_BEHIND = 170;
const FEED_MS = 3800;

/** A snake rebuilt from its pose (a new bot host takes over the bots). */
function snakeFromPose(p: ViboraPose): Snake {
  const pts = [p.x, p.y, ...decodeBody(p.p)];
  const trail: number[] = [];
  // Resample the polyline every SEG.
  let need = SEG;
  for (let i = 2; i + 1 < pts.length; i += 2) {
    let ax = pts[i - 2];
    let ay = pts[i - 1];
    const bx = pts[i];
    const by = pts[i + 1];
    let len = Math.hypot(bx - ax, by - ay);
    while (len >= need) {
      ax += ((bx - ax) * need) / len;
      ay += ((by - ay) * need) / len;
      trail.push(ax, ay);
      len -= need;
      need = SEG;
    }
    need -= len;
  }
  return { x: p.x, y: p.y, a: p.a, mass: p.m, trail, boosting: false, burning: false, shieldUntil: p.sh };
}

/** The match full screen: canvas, HUD and the controls. */
export default function ViboraGame({
  roomId,
  state,
  myId,
  presence,
  presenceLoaded,
}: {
  roomId: string;
  state: ViboraState;
  myId: string;
  presence: PresenceMap;
  presenceLoaded: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  const presenceRef = useRef({ presence, presenceLoaded });
  const controlsRef = useRef<Controls>({
    mouse: null,
    joy: null,
    joyAngle: null,
    mouseBoost: false,
    keyBoost: false,
    buttonBoost: false,
    left: false,
    right: false,
  });
  const [hud, setHud] = useState<HudData | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [top, setTop] = useState<TopEntry[]>([]);
  const [hint, setHint] = useState(true);
  const [crashed, setCrashed] = useState<Crash | null>(null);
  const respawnRef = useRef(false);
  const touch = !useFinePointer();
  // 3D or the light 2D: the loop reads them from refs (switching never restarts the match).
  const viewState = useViboraView();
  const viewRef = useRef(viewState.view);
  const qualityRef = useRef(viewState.quality);
  const [notice, setNotice] = useState<string | null>(null);
  const setViewRef = useRef(viewState.setView);
  useEffect(() => {
    viewRef.current = viewState.view;
    qualityRef.current = viewState.quality;
    setViewRef.current = viewState.setView;
  });
  /** The loop asks for 2D when 3D is too slow here (or can't start). */
  const fallbackRef = useRef((why: "lento" | "sin3d") => {
    setViewRef.current("2d");
    setNotice(why === "lento" ? "Pasamos a 2D para que vaya más fluido en este equipo." : "Este equipo no puede mostrar el 3D: seguimos en 2D.");
    window.setTimeout(() => setNotice(null), 5000);
  });

  useWakeLock();
  useCountdownTicks(hud?.countdown ?? (hud && hud.secondsLeft !== null && hud.secondsLeft <= 10 ? hud.secondsLeft : null), 10);
  const online = state.online;
  useEffect(() => (online ? subscribeTop(setTop) : undefined), [online]);
  // Online there's no countdown to show the controls on: a few seconds at the start.
  useEffect(() => {
    const t = setTimeout(() => setHint(false), 9000);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    presenceRef.current = { presence, presenceLoaded };
  }, [presence, presenceLoaded]);

  // Controls: the mouse points (click or space boosts); a finger drags a
  // joystick from wherever it lands; arrows / A-D turn.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const c = controlsRef.current;
    const local = (e: PointerEvent) => {
      const r = wrap.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const down = (e: PointerEvent) => {
      // Buttons over the map are their own controls.
      if ((e.target as Element).closest("[data-control]")) return;
      const p = local(e);
      if (e.pointerType === "mouse") {
        c.mouse = p;
        if (e.button === 0) c.mouseBoost = true;
      } else if (!c.joy) {
        c.joy = { id: e.pointerId, ox: p.x, oy: p.y, x: p.x, y: p.y };
      }
    };
    const move = (e: PointerEvent) => {
      const p = local(e);
      if (e.pointerType === "mouse") c.mouse = p;
      else if (c.joy && c.joy.id === e.pointerId) {
        c.joy.x = p.x;
        c.joy.y = p.y;
        if (Math.hypot(p.x - c.joy.ox, p.y - c.joy.oy) > 8) c.joyAngle = Math.atan2(p.y - c.joy.oy, p.x - c.joy.ox);
      }
    };
    const up = (e: PointerEvent) => {
      if (e.pointerType === "mouse") c.mouseBoost = false;
      else if (c.joy?.id === e.pointerId) c.joy = null;
    };
    const key = (e: KeyboardEvent, on: boolean) => {
      const k = e.key.toLowerCase();
      if (k === " ") c.keyBoost = on;
      else if (k === "arrowleft" || k === "a") c.left = on;
      else if (k === "arrowright" || k === "d") c.right = on;
      else if (k === "arrowup" || k === "w") c.keyBoost = on;
      else return;
      e.preventDefault();
    };
    const kd = (e: KeyboardEvent) => key(e, true);
    const ku = (e: KeyboardEvent) => key(e, false);
    const leave = () => (c.mouseBoost = false);
    wrap.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    window.addEventListener("blur", leave);
    return () => {
      wrap.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
      window.removeEventListener("blur", leave);
    };
  }, []);

  const gameNo = state.gameNo;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const s0 = stateRef.current;
    const { seed } = s0;
    /** The edge this frame (it moves when the arena grows or shrinks), and the pellet field. */
    let radius = arenaRadiusAt(s0, serverNow());
    let fieldR = s0.maxRadius;
    let pelletCount = s0.pellets;
    const painter = new Painter(ctx);
    const popups: { x: number; y: number; text: string; color: string; life: number }[] = [];
    let look = 0;

    let poses: Record<string, ViboraPose> = {};
    const decoded = new Map<string, { t: number; at: number; body: number[] }>();
    let eaten: Record<string, number> = {};

    const unsubPoses = subscribePoses(roomId, (p) => (poses = p));
    const unsubFood = subscribeFood(roomId, gameNo, (e) => (eaten = e));
    const myPose = openPose(roomId, myId);
    let crashes: Record<string, ViboraDeath> = {};
    let crashesLoaded = false;
    const crashSeen = new Map<string, number>();
    const unsubCrashes = subscribeCrashes(roomId, gameNo, (c) => {
      if (!crashesLoaded) for (const [id, d] of Object.entries(c)) crashSeen.set(id, d.n);
      crashesLoaded = true;
      crashes = c;
    });
    let drops: Record<string, ViboraDrop> = {};
    const unsubDrops = subscribeDrops(roomId, (d) => (drops = d));

    // Pellets and power-ups are seeded over the whole field; only those inside the edge are on the map.
    const cache: (Pellet & { gen: number; born: number; d: number })[] = [];
    const pellet = (i: number) => {
      const gen = eaten[`f${i}`] ?? 0;
      let p = cache[i];
      if (!p || p.gen !== gen) {
        const at = pelletAt(seed, i, gen, fieldR);
        p = { ...at, gen, born: p ? performance.now() : 0, d: Math.hypot(at.x, at.y) };
        cache[i] = p;
      }
      return p;
    };
    let powerTotal = powerCount(fieldR);
    const powerCache: (Power & { gen: number; born: number; d: number })[] = [];
    const power = (i: number) => {
      const gen = eaten[`p${i}`] ?? 0;
      let q = powerCache[i];
      if (!q || q.gen !== gen) {
        const at = powerAt(seed, i, gen, fieldR);
        q = { ...at, gen, born: q ? performance.now() : 0, d: Math.hypot(at.x, at.y) };
        powerCache[i] = q;
      }
      return q;
    };
    /** Inside the edge (with a margin), so it can be eaten and is drawn. */
    const onMap = (d: number) => d < radius - 30;
    let nextResize = 0;
    let upgraded = false;
    const eating = new Set<string>();

    let me: Snake | null = null;
    /** Online: I crashed and haven't asked to play again. */
    let out = false;
    let life = { start: 0, best: 0, cuts: 0, rank: 0, powers: 0, food: 0, leader: false, boostS: 0 };
    const statsOf = (now: number, won = false): LifeStats => ({
      ...EMPTY_STATS,
      best: Math.floor(Math.max(life.best, me?.mass ?? 0)),
      cuts: life.cuts,
      powers: life.powers,
      food: Math.floor(life.food),
      leader: life.leader,
      boostSeconds: life.boostS,
      seconds: Math.round((now - life.start) / 1000),
      won,
    });
    let lastEat = 0;
    /** Mass a paid turbo has burned and not dropped yet, per snake I run. */
    const burned = new Map<string, { m: number; at: number; side?: number }>();
    /** After a step: a paid turbo drops part of what it burned at the tail, every so often. */
    const boostTrail = (id: string, s: Snake, free: boolean, dt: number, t: number) => {
      if (!s.boosting || free) return;
      const b = burned.get(id) ?? { m: 0, at: t };
      burned.set(id, b);
      b.m += BOOST_COST * dt;
      if (t - b.at < BOOST_DROP_EVERY_MS || b.m < 1) return;
      // Out of the body at most SHED_BEHIND behind the head (the tail of a short
      // snake; on a long one the tail is off screen), to one side and the other.
      let i = 0;
      while (i + 3 < s.trail.length && (i / 2 + 1) * SEG < SHED_BEHIND) i += 2;
      const px = s.trail[i] ?? s.x;
      const py = s.trail[i + 1] ?? s.y;
      const qx = s.trail[i + 2] ?? px - Math.cos(s.a);
      const qy = s.trail[i + 3] ?? py - Math.sin(s.a);
      const along = Math.atan2(py - qy, px - qx);
      b.side = -(b.side ?? 1);
      const off = radiusOf(s.mass) + 8;
      const x = px + Math.cos(along + Math.PI / 2) * off * b.side;
      const y = py + Math.sin(along + Math.PI / 2) * off * b.side;
      const v = Math.round(b.m * BOOST_DROP_SHARE * 10) / 10;
      b.m = 0;
      b.at = t;
      dropRemains(roomId, [{ x, y, v }], colorFor(id, snakeInfo(stateRef.current, id).color), BOOST_DROP_LIFE_MS);
    };
    /** With friends: when my snake (or a bot I run) comes back after crashing (local ms). */
    let backAt = 0;
    const botBack = new Map<string, number>();
    let lastDanger = 0;
    let lastFocus = { x: 0, y: 0 };
    let lastSweep = 0;
    const bots = new Map<string, { s: Snake; brain: BotBrain }>();
    /** Bots that crashed, so they aren't rebuilt before they leave the state. */
    const gone = new Set<string>();
    const runnersNow = (): [string, Snake][] => [
      ...(me ? [[myId, me] as [string, Snake]] : []),
      ...[...bots].map(([id, b]) => [id, b.s] as [string, Snake]),
    ];
    const particles: Particle[] = [];
    const odometer = new Map<string, { x: number; y: number; d: number }>();
    let feedKey = 0;
    let pendingFeed: FeedItem[] = [];
    let cutFlash = 0;

    let raf = 0;
    let last = performance.now();
    let lastPose = 0;
    let lastHud = 0;
    let lastEatSound = 0;
    let closeTried = 0;
    // Online: how many snakes the world wants (a random walk) and when to look again.
    let crowd = ONLINE_CROWD[0] + 1 + Math.floor(Math.random() * 3);
    let nextCrowd = 0;
    let lastTop = 0;
    const bestSent = new Map<string, number>();
    let cam = { x: 0, y: 0, zoom: 0 };
    let dpr = 1;
    /** The 2D canvas's resolution: lowered on slow devices, never under 1. */
    let dprCap = Math.min(2, window.devicePixelRatio || 1);
    let frameMs = 16;
    let slowSince = 0;

    // ---- The 3D view (loaded only when picked) ----
    let scene3d: ViboraScene | null = null;
    let canvas3d: HTMLCanvasElement | null = null;
    let loading3d = false;
    let failed3d = false;
    let q3 = "";
    let since3d = 0;
    let stopped = false;
    const drop3d = () => {
      scene3d?.dispose();
      scene3d = null;
      canvas3d?.remove();
      canvas3d = null;
    };
    /** Keeps the 3D scene in step with the picked view and quality; true when it draws this frame. */
    const sync3d = (t: number): boolean => {
      const want = viewRef.current === "3d" && !failed3d;
      const q = qualityRef.current ?? "baja";
      if (scene3d && (!want || q !== q3)) drop3d();
      if (want && !scene3d && !loading3d) {
        loading3d = true;
        import("@/lib/vibora3d")
          .then((m) => {
            loading3d = false;
            if (stopped || viewRef.current !== "3d") return;
            try {
              canvas3d = document.createElement("canvas");
              canvas3d.className = "absolute inset-0 h-full w-full";
              canvas.parentElement?.insertBefore(canvas3d, canvas);
              scene3d = new m.ViboraScene(canvas3d, q === "alta" ? "alta" : "baja");
              q3 = q;
              since3d = performance.now();
              slowSince = 0;
            } catch (err) {
              console.error(err);
              drop3d();
              failed3d = true;
              fallbackRef.current("sin3d");
            }
          })
          .catch((err) => {
            console.error(err);
            loading3d = false;
            failed3d = true;
          });
      }
      if (!scene3d || !want) return false;
      // Too slow for a while (after the first seconds of loading): 2D.
      if (frameMs > 38 && t - since3d > 4000) {
        slowSince ||= t;
        if (t - slowSince > 5000) {
          failed3d = true;
          drop3d();
          fallbackRef.current("lento");
          return false;
        }
      } else slowSince = 0;
      return true;
    };
    let last3d = false;

    const fitCanvas = () => {
      dpr = dprCap;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
    };

    const poseOf = (s: Snake, c: number, now: number): ViboraPose => ({
      g: gameNo,
      x: Math.round(s.x * 10) / 10,
      y: Math.round(s.y * 10) / 10,
      a: Math.round(s.a * 1000) / 1000,
      m: Math.round(s.mass * 10) / 10,
      f: (s.boosting ? 1 : 0) | (s.burning ? 2 : 0) | (now < (s.magnetUntil ?? 0) ? 4 : 0) | (now < (s.turboUntil ?? 0) ? 8 : 0),
      p: encodeBody(s),
      sh: s.shieldUntil,
      c,
      t: now,
    });

    const st0 = stateRef.current;
    const teams = !st0.online && st0.mode === "equipos";
    /** In teams the body is the team's color. */
    const colorFor = (id: string, own: string) => (teams ? TEAM_INFO[teamOf(stateRef.current, id)].color : own);
    const localView = (id: string, s: Snake, now: number): View => {
      const info = snakeInfo(stateRef.current, id);
      return {
        id,
        name: info.name,
        color: colorFor(id, info.color),
        look: knownLook(info.look),
        magnet: now < (s.magnetUntil ?? 0),
        level: info.lv ?? 0,
        body: bodyOf(s),
        a: s.a,
        mass: s.mass,
        r: radiusOf(s.mass),
        shielded: now < s.shieldUntil,
        boosting: s.boosting,
        burning: s.burning,
      };
    };

    /**
     * A snake I run crashed: its remains fall. Online that life is over; with
     * friends it comes back small in a few seconds.
     */
    const crash = (id: string, s: Snake, by: string, now: number, t: number) => {
      const st = stateRef.current;
      const info = snakeInfo(st, id);
      const body = bodyOf(s);
      dropRemains(roomId, spreadDrops(body, s.mass * CRASH_DROP_SHARE, 40), info.color);
      reportCrash(roomId, gameNo, id, info.name, by, by ? snakeInfo(st, by).name : "", s.mass).catch(console.error);
      for (let i = 0; i + 1 < body.length && particles.length < 500; i += 6) {
        const a = Math.random() * Math.PI * 2;
        const sp = 60 + Math.random() * 160;
        particles.push({ x: body[i], y: body[i + 1], to: null, color: info.color, life: 1, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp });
      }
      const online = st.online;
      if (id === myId) cutFlash = t;
      if (id === myId && !online) {
        me = null;
        backAt = t + RESPAWN_MS;
        myPose.clear();
        setCrashed({ by: by ? snakeInfo(st, by).name : "", best: 0, seconds: 0, cuts: 0, bestRank: 0, reward: null, backIn: RESPAWN_MS });
        playSound("bad");
      } else if (!online) {
        bots.delete(id);
        botBack.set(id, t + RESPAWN_MS);
        clearPose(roomId, id);
      } else if (id === myId) {
        const best = Math.floor(Math.max(life.best, s.mass));
        if (best >= 20) submitBest(id, info, best).catch(console.error);
        const reward = settleLife(statsOf(now));
        me = null;
        out = true;
        myPose.clear();
        setCrashed({
          by: by ? snakeInfo(st, by).name : "",
          best,
          seconds: Math.round((now - life.start) / 1000),
          cuts: life.cuts,
          bestRank: life.rank,
          reward,
          backIn: 0,
        });
        playSound("capture");
        playSound("end");
      } else {
        bots.delete(id);
        gone.add(id);
        removeOnlineBot(roomId, id).catch(console.error);
      }
    };

    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      frameMs = frameMs * 0.95 + dt * 1000 * 0.05;
      // 2D on a slow device: fewer pixels before anything else.
      if (!last3d && frameMs > 28 && dprCap > 1) {
        slowSince ||= t;
        if (t - slowSince > 3000) {
          dprCap = Math.max(1, dprCap - 0.25);
          slowSince = 0;
        }
      } else if (!last3d) slowSince = 0;
      const st = stateRef.current;
      if (st.gameNo !== gameNo) return;
      const now = serverNow();
      radius = arenaRadiusAt(st, now);
      if (st.maxRadius !== fieldR || st.pellets !== pelletCount) {
        fieldR = st.maxRadius;
        pelletCount = st.pellets;
        powerTotal = powerCount(fieldR);
        cache.length = 0;
        powerCache.length = 0;
      }
      const open = st.online || now < st.endsAt;
      const live = st.status === "playing" && now >= st.startedAt && open;
      const running = st.status === "playing" && open;

      fitCanvas();
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;

      // ---- Remote snakes ----
      const views: View[] = [];
      for (const [id, p] of Object.entries(poses)) {
        if (p.g !== gameNo || id === myId || bots.has(id) || !(st.players[id] || st.bots[id])) continue;
        let d = decoded.get(id);
        if (!d || d.t !== p.t) {
          d = { t: p.t, at: t, body: decodeBody(p.p) };
          decoded.set(id, d);
        }
        // Moved on a bit from the last pose, so it doesn't stutter.
        const ahead = (Math.min(250, t - d.at) / 1000) * (p.f & 8 ? BOOST_SPEED * 1.08 : p.f & 1 ? BOOST_SPEED : SPEED);
        const info = snakeInfo(st, id);
        views.push({
          id,
          name: info.name,
          color: colorFor(id, info.color),
          look: knownLook(info.look),
          magnet: !!(p.f & 4),
          level: info.lv ?? 0,
          body: [p.x + Math.cos(p.a) * ahead, p.y + Math.sin(p.a) * ahead, p.x, p.y, ...d.body],
          a: p.a,
          mass: p.m,
          r: radiusOf(p.m),
          shielded: now < p.sh,
          boosting: !!(p.f & 1),
          burning: !!(p.f & 2),
        });
      }

      // ---- My snake ----
      if (!me && running && st.players[myId] && (!out || respawnRef.current) && t >= backAt) {
        me = spawnSnake(radius, views.map((v) => ({ x: v.body[0], y: v.body[1] })), now);
        out = false;
        respawnRef.current = false;
        backAt = 0;
        life = { start: now, best: me.mass, cuts: 0, rank: 0, powers: 0, food: 0, leader: false, boostS: 0 };
        setCrashed(null);
        cam = { x: me.x, y: me.y, zoom: cam.zoom };
      }
      if (me && live) {
        const c = controlsRef.current;
        let target: number | null = null;
        if (c.left || c.right) target = me.a + (c.right ? 1.2 : 0) - (c.left ? 1.2 : 0);
        else if (c.joy || (c.joyAngle !== null && !c.mouse)) target = c.joyAngle;
        else if (c.mouse && last3d && scene3d) {
          const at = scene3d.screenToWorld(c.mouse.x, c.mouse.y);
          if (at && Math.hypot(at.x - me.x, at.y - me.y) > 6) target = Math.atan2(at.y - me.y, at.x - me.x);
        } else if (c.mouse) {
          const sx = (me.x - cam.x) * cam.zoom + w / 2;
          const sy = (me.y - cam.y) * cam.zoom + h / 2;
          if (Math.hypot(c.mouse.x - sx, c.mouse.y - sy) > 6) target = Math.atan2(c.mouse.y - sy, c.mouse.x - sx);
        }
        stepSnake(me, target, c.mouseBoost || c.keyBoost || c.buttonBoost, dt, radius, now < (me.turboUntil ?? 0));
        boostTrail(myId, me, now < (me.turboUntil ?? 0), dt, t);
        if (me.boosting) life.boostS += dt;
        look = target ?? me.a;
      }

      // ---- Bots: the connected person with the lowest id runs them ----
      const { presence: pres, presenceLoaded: loaded } = presenceRef.current;
      const people = Object.keys(pres).filter((id) => !isBot(id)).sort();
      const botHost = loaded && people[0] === myId && running;
      if (botHost) {
        for (const id of Object.keys(st.bots)) {
          if (bots.has(id) || gone.has(id) || t < (botBack.get(id) ?? 0)) continue;
          const p = poses[id];
          const fromPose = p && p.g === gameNo && !botBack.has(id);
          botBack.delete(id);
          const s = fromPose ? snakeFromPose(p) : spawnSnake(radius, views.map((v) => ({ x: v.body[0], y: v.body[1] })), now);
          bots.set(id, { s, brain: newBrain(id) });
          const at = views.findIndex((v) => v.id === id);
          if (at >= 0) views.splice(at, 1);
        }
        for (const id of [...bots.keys()]) if (!st.bots[id]) bots.delete(id);
        // The arena follows how many snakes there are (people here + bots).
        if (!upgraded && worldOutdated(st)) {
          upgraded = true;
          upgradeWorld(roomId).catch(console.error);
        }
        if (t > nextResize) {
          nextResize = t + 4000;
          const snakes = people.filter((id) => st.players[id]).length + Object.keys(st.bots).length;
          resizeArena(roomId, Math.max(4, snakes)).catch(console.error);
        }
        // Online, bots come and go like people, keeping the world lively.
        if (st.online && t > nextCrowd) {
          nextCrowd = t + 6000 + Math.random() * 14000;
          crowd = Math.max(ONLINE_CROWD[0], Math.min(ONLINE_CROWD[1], crowd + Math.round(Math.random() * 2 - 1)));
          const want = Math.max(0, crowd - people.length);
          const have = Object.keys(st.bots);
          if (have.length < want) {
            // A few at a time, and sooner while the world is filling up.
            const names = people.map((id) => pres[id]?.name ?? "");
            (async () => {
              for (let k = 0; k < Math.min(3, want - have.length); k++) await addOnlineBot(roomId, names);
            })().catch(console.error);
            if (want - have.length > 3) nextCrowd = t + 1500;
          } else if (have.length && (have.length > want || Math.random() < 0.12)) {
            const leaving = have.reduce((a, b) => ((bots.get(a)?.s.mass ?? 0) <= (bots.get(b)?.s.mass ?? 0) ? a : b));
            removeOnlineBot(roomId, leaving).catch(console.error);
          }
        }
      } else if (bots.size) {
        bots.clear();
      }

      // Everybody, for hits and drawing.
      if (me) views.push(localView(myId, me, now));
      for (const [id, b] of bots) views.push(localView(id, b.s, now));

      if (live && bots.size) {
        const near: Pellet[] = [];
        for (let i = 0; i < pelletCount; i++) {
          const p = pellet(i);
          if (onMap(p.d)) near.push(p);
        }
        // Bots go for power-ups like for a big pellet, and love remains.
        for (let i = 0; i < powerTotal; i++) {
          const q = power(i);
          if (onMap(q.d)) near.push({ x: q.x, y: q.y, v: 8, hue: 0 });
        }
        for (const d of Object.values(drops)) if (now - d.at < dropLife(d)) near.push({ x: d.x, y: d.y, v: d.v * 1.6, hue: 0 });
        const others: BotView[] = views.map((v) => ({ id: v.id, body: v.body, mass: v.mass, r: v.r, shielded: v.shielded }));
        for (const [id, b] of bots) {
          thinkBot(b.s, b.brain, id, others, near, radius, t);
          stepSnake(b.s, b.brain.target, b.brain.boost, dt, radius, now < (b.s.turboUntil ?? 0));
          boostTrail(id, b.s, now < (b.s.turboUntil ?? 0), dt, t);
        }
      }

      if (crashesLoaded) {
        for (const [id, d] of Object.entries(crashes)) {
          if (d.n <= (crashSeen.get(id) ?? 0)) continue;
          crashSeen.set(id, d.n);
          if (id === myId) continue;
          const text = !d.by ? `${d.name} chocó contra el borde` : d.by === myId ? `¡${d.name} chocó contra ti!` : `${d.name} chocó contra ${d.byName}`;
          pendingFeed.push({ key: ++feedKey, text, tone: d.by === myId ? "good" : null, kind: "crash" });
          if (d.by === myId && me) {
            life.cuts++;
            popups.push({ x: me.x, y: me.y, text: "¡Eliminado!", color: "#bef264", life: 1 });
            playSound("capture");
            playSound("good");
          }
        }
      }

      // ---- Crashes: a head into another body (teammates pass through), or online the edge ----
      if (live) {
        for (const [id, s] of runnersNow()) {
          if (now < s.shieldUntil) continue;
          if (s.burning && st.online) {
            crash(id, s, "", now, t);
            continue;
          }
          const r = radiusOf(s.mass);
          const hit = views.find(
            (v) => v.id !== id && !v.shielded && !(teams && teamOf(st, v.id) === teamOf(st, id)) && findCrash(s.x, s.y, r, s.mass, v)
          );
          if (hit) crash(id, s, hit.id, now, t);
        }
        if (me) life.best = Math.max(life.best, me.mass);
      }

      // ---- Eating, for the snakes I run ----
      if (live) {
        for (const [id, s] of runnersNow()) {
          const r = radiusOf(s.mass);
          const mag = now < (s.magnetUntil ?? 0) ? MAGNET_REACH : 1;
          const box = 80 * mag;
          /** Food eaten: mass, my stats, a crumb flying into the mouth and a sound. */
          const ate = (x: number, y: number, v: number, color: string) => {
            s.mass += v;
            if (id !== myId) return;
            life.food += v;
            lastEat = performance.now();
            if (mag > 1 && particles.length < 500) particles.push({ x, y, to: myId, color, life: 1, vx: 0, vy: 0 });
            if (performance.now() - lastEatSound > 90) {
              lastEatSound = performance.now();
              playSound("flip");
            }
          };
          for (const [key, d] of Object.entries(drops)) {
            if (eating.has(key) || now - d.at > dropLife(d)) continue;
            if (Math.abs(d.x - s.x) > box || Math.abs(d.y - s.y) > box) continue;
            if (Math.hypot(d.x - s.x, d.y - s.y) > eatReach(r, d.v) * mag) continue;
            eating.add(key);
            eatDrop(roomId, key)
              .then((ok) => ok && ate(d.x, d.y, d.v, d.c))
              .catch(console.error);
          }
          for (let i = 0; i < pelletCount; i++) {
            const p = pellet(i);
            if (Math.abs(p.x - s.x) > box || Math.abs(p.y - s.y) > box || !onMap(p.d)) continue;
            if (Math.hypot(p.x - s.x, p.y - s.y) > eatReach(r, p.v) * mag) continue;
            const k = `${i}:${p.gen}`;
            if (eating.has(k)) continue;
            eating.add(k);
            eatPellet(roomId, gameNo, i, p.gen)
              .then((ok) => ok && ate(p.x, p.y, p.v, `hsl(${p.hue},100%,65%)`))
              .catch(console.error);
          }
          for (let i = 0; i < powerTotal; i++) {
            const q = power(i);
            if (Math.abs(q.x - s.x) > 60 || Math.abs(q.y - s.y) > 60 || !onMap(q.d)) continue;
            if (Math.hypot(q.x - s.x, q.y - s.y) > powerReach(r)) continue;
            const k = `p${i}:${q.gen}`;
            if (eating.has(k)) continue;
            eating.add(k);
            const kind: PowerKind = q.kind;
            eatPower(roomId, gameNo, i, q.gen)
              .then((ok) => {
                if (!ok) return;
                const until = serverNow() + POWERS[kind].ms;
                if (kind === "iman") s.magnetUntil = until;
                else if (kind === "escudo") s.shieldUntil = Math.max(s.shieldUntil, until);
                else if (kind === "turbo") s.turboUntil = until;
                else s.mass += STAR_MASS;
                if (id !== myId) return;
                life.powers++;
                popups.push({ x: s.x, y: s.y, text: kind === "estrella" ? `+${STAR_MASS}` : POWERS[kind].label, color: POWERS[kind].color, life: 1 });
                for (let k2 = 0; k2 < 14; k2++) {
                  const ang = (k2 / 14) * Math.PI * 2;
                  particles.push({ x: q.x, y: q.y, to: null, color: POWERS[kind].color, life: 0.8, vx: Math.cos(ang) * 180, vy: Math.sin(ang) * 180 });
                }
                playSound("good");
              })
              .catch(console.error);
          }
        }
      }

      // ---- Publish ----
      if (running && t - lastPose > POSE_EVERY_MS) {
        lastPose = t;
        if (me) myPose.send(poseOf(me, 0, now));
        if (bots.size) {
          const out: Record<string, ViboraPose> = {};
          for (const [id, b] of bots) out[id] = poseOf(b.s, 0, now);
          sendBotPoses(roomId, out);
        }
      }

      // ---- Closing ----
      // Remains nobody ate go away (the bot host sweeps them).
      if (botHost && t - lastSweep > 10_000) {
        lastSweep = t;
        clearDrops(roomId, Object.keys(drops).filter((k) => now - drops[k].at > dropLife(drops[k])));
      }

      // ---- Today's top (online) ----
      if (st.online && live && t - lastTop > 5000) {
        lastTop = t;
        for (const [id, s] of runnersNow()) {
          const m = Math.floor(s.mass);
          if (m < 20 || m < (bestSent.get(id) ?? 0) + 5) continue;
          bestSent.set(id, m);
          submitBest(id, snakeInfo(st, id), m).catch(console.error);
        }
      }

      if (!st.online && me && now >= st.endsAt) lastMatch = { key: `${roomId}:${gameNo}`, stats: statsOf(now) };
      if (!st.online && st.status === "playing" && now > st.endsAt + CLOSE_GRACE_MS && t - closeTried > 3000) {
        closeTried = t;
        const sizes: Record<string, number> = {};
        for (const v of views) sizes[v.id] = v.mass;
        closeVibora(roomId, gameNo, sizes).catch(console.error);
      }

      // ---- Draw ----
      for (const v of views) {
        const o = odometer.get(v.id);
        if (!o) odometer.set(v.id, { x: v.body[0], y: v.body[1], d: 0 });
        else {
          o.d += Math.min(60, Math.hypot(v.body[0] - o.x, v.body[1] - o.y));
          o.x = v.body[0];
          o.y = v.body[1];
        }
      }
      if (me) lastFocus = { x: me.x, y: me.y };
      const fx = lastFocus.x;
      const fy = lastFocus.y;
      const span = 720 + Math.min(1100, (me?.mass ?? 0) * 1.8);
      const zoomGoal = Math.min(w, h) / span;
      if (!cam.zoom) cam = { x: fx, y: fy, zoom: zoomGoal };
      cam.x += (fx - cam.x) * Math.min(1, dt * 7);
      cam.y += (fy - cam.y) * Math.min(1, dt * 7);
      cam.zoom += (zoomGoal - cam.zoom) * Math.min(1, dt * 1.5);
      const z = cam.zoom;

      // Online, the hard part of a snake near my head lights up red: that's what you must not hit.
      const leader = views.reduce<View | null>((a, v) => (!a || v.mass > a.mass ? v : a), null);
      const order = [...views].sort((a, b) => (a.id === myId ? 1 : b.id === myId ? -1 : a.mass - b.mass));
      const dangerOf = (v: View) =>
        st.online && me && v.id !== myId && !v.shielded ? Math.max(0, Math.min(1, (430 - Math.hypot(v.body[0] - me.x, v.body[1] - me.y)) / 260)) : 0;
      if (Math.max(0, ...views.map(dangerOf)) > 0.75) lastDanger = t;
      const moodOf = (v: View): Mood => {
        if (v.id === myId) {
          if (t - cutFlash < 700) return "dolor";
          if (t - lastDanger < 500 || v.burning) return "susto";
          if (performance.now() - lastEat < 300) return "feliz";
        }
        return v.boosting ? "turbo" : "normal";
      };
      // Edge sparks.
      for (const v of views) {
        if (!v.burning || Math.random() > 0.6) continue;
        const a = Math.random() * Math.PI * 2;
        particles.push({ x: v.body[0], y: v.body[1], to: null, color: "#fb7185", life: 0.6, vx: Math.cos(a) * 160, vy: Math.sin(a) * 160 });
      }
      // Particles and popups move the same in both views.
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        const target = p.to ? views.find((v) => v.id === p.to) : null;
        if (target) {
          const dx = target.body[0] - p.x;
          const dy = target.body[1] - p.y;
          const d = Math.hypot(dx, dy);
          p.vx += (dx / (d || 1)) * 900 * dt;
          p.vy += (dy / (d || 1)) * 900 * dt;
          p.vx *= 1 - Math.min(1, dt * 2.5);
          p.vy *= 1 - Math.min(1, dt * 2.5);
          p.life -= dt * 0.45;
          if (d < target.r) p.life = 0;
        } else {
          p.life -= dt * 1.6;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.life <= 0) particles.splice(i, 1);
      }
      for (let i = popups.length - 1; i >= 0; i--) {
        popups[i].life -= dt * 0.8;
        if (popups[i].life <= 0) popups.splice(i, 1);
      }

      const use3d = sync3d(t);
      last3d = use3d;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (use3d && scene3d) {
        // ---- 3D: the scene, then tags, popups and particles over it ----
        const s3 = scene3d;
        s3.setArena(radius, seed);
        s3.setCamera(cam.x, cam.y, z, w, h, Math.min(qualityRef.current === "alta" ? 1.5 : 1, window.devicePixelRatio || 1));
        const bb = s3.bounds();
        const inView = (x: number, y: number, m = 0) => x > bb.minX - m && x < bb.maxX + m && y > bb.minY - m && y < bb.maxY + m;
        const world: World3D = { snakes: [], pellets: [], drops: [], powers: [], deadly: st.online };
        for (const v of order) {
          if (!inView(v.body[0], v.body[1], lengthGuess(v))) continue;
          world.snakes.push({
            id: v.id,
            color: v.color,
            body: v.body,
            a: v.a,
            r: v.r,
            look: v.look,
            mood: moodOf(v),
            lookAt: v.id === myId ? look : v.a,
            shielded: v.shielded,
            boosting: v.boosting,
            magnet: v.magnet,
            danger: dangerOf(v),
            odo: odometer.get(v.id)?.d ?? 0,
          });
        }
        for (let i = 0; i < pelletCount; i++) {
          const p = pellet(i);
          if (!onMap(p.d) || !inView(p.x, p.y) || eating.has(`${i}:${p.gen}`)) continue;
          world.pellets.push({ x: p.x, y: p.y, v: p.v, hue: p.hue, grow: p.born ? Math.min(1, (t - p.born) / 400) : 1, i });
        }
        for (let i = 0; i < powerTotal; i++) {
          const q = power(i);
          if (!onMap(q.d) || !inView(q.x, q.y) || eating.has(`p${i}:${q.gen}`)) continue;
          world.powers.push({ x: q.x, y: q.y, kind: q.kind, i, grow: q.born ? Math.min(1, (t - q.born) / 400) : 1 });
        }
        for (const [key, d] of Object.entries(drops)) {
          const age = now - d.at;
          if (age > dropLife(d) || eating.has(key) || !inView(d.x, d.y)) continue;
          world.drops.push({ x: d.x, y: d.y, v: d.v, c: d.c, alpha: Math.min(1, (dropLife(d) - age) / 6000) });
        }
        s3.render(world, t);
        ctx.clearRect(0, 0, w, h);
        const k = s3.scaleAt(cam.x, cam.y);
        ctx.globalCompositeOperation = "lighter";
        for (const p of particles) {
          const at = s3.project(p.x, p.y, 10);
          ctx.globalAlpha = Math.min(1, p.life * 1.5);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(at.x, at.y, (p.to ? 5 : 3.5) * k, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = 1;
        for (const v of world.snakes) {
          if (v.id === myId) continue;
          const full = views.find((x) => x.id === v.id)!;
          const at = s3.project(v.body[0], v.body[1], v.r * 2.2);
          painter.nameTag({ ...full, body: [at.x, at.y], r: v.r * k * 0.6 }, 1, v.id === leader?.id && views.length > 1, full.level, teams ? TEAM_INFO[teamOf(st, v.id)].color : undefined);
        }
        for (const p of popups) {
          const at = s3.project(p.x, p.y, 20);
          painter.popup(at.x, at.y, p.text, p.color, p.life, 1);
        }
      } else {
        ctx.fillStyle = "#05040a";
        ctx.fillRect(0, 0, w, h);
        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.scale(z, z);
        ctx.translate(-cam.x, -cam.y);
        painter.arena(radius, t, st.online);

        const halfW = w / 2 / z + 40;
        const halfH = h / 2 / z + 40;
        for (let i = 0; i < pelletCount; i++) {
          const p = pellet(i);
          if (!onMap(p.d) || Math.abs(p.x - cam.x) > halfW || Math.abs(p.y - cam.y) > halfH) continue;
          if (eating.has(`${i}:${p.gen}`)) continue;
          painter.pellet(p.x, p.y, p.v, p.hue, p.born ? Math.min(1, (t - p.born) / 400) : 1, t, i);
        }
        for (let i = 0; i < powerTotal; i++) {
          const q = power(i);
          if (!onMap(q.d) || Math.abs(q.x - cam.x) > halfW || Math.abs(q.y - cam.y) > halfH) continue;
          if (eating.has(`p${i}:${q.gen}`)) continue;
          if (q.born && t - q.born < 400) {
            ctx.save();
            ctx.translate(q.x, q.y);
            const k = (t - q.born) / 400;
            ctx.scale(k, k);
            ctx.translate(-q.x, -q.y);
            painter.power(q.x, q.y, q.kind, t, i);
            ctx.restore();
          } else painter.power(q.x, q.y, q.kind, t, i);
        }
        for (const [key, d] of Object.entries(drops)) {
          const age = now - d.at;
          if (age > dropLife(d) || eating.has(key)) continue;
          if (Math.abs(d.x - cam.x) > halfW || Math.abs(d.y - cam.y) > halfH) continue;
          painter.drop(d.x, d.y, d.v, d.c, Math.min(1, (dropLife(d) - age) / 6000), t);
        }

        // Snakes: the small ones under, mine on top.
        for (const v of order) {
          const b = v.body;
          if (Math.abs(b[0] - cam.x) > halfW + lengthGuess(v) || Math.abs(b[1] - cam.y) > halfH + lengthGuess(v)) continue;
          painter.snake(v, t, odometer.get(v.id)?.d ?? 0, dangerOf(v), v.id === myId ? look : v.a, moodOf(v));
        }
        // Crumbs flying into a mouth, and crash debris.
        ctx.globalCompositeOperation = "lighter";
        for (const p of particles) {
          ctx.globalAlpha = Math.min(1, p.life * 1.5);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.to ? 5 : 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = 1;
        for (const v of views)
          if (v.id !== myId) painter.nameTag(v, z, v.id === leader?.id && views.length > 1, v.level, teams ? TEAM_INFO[teamOf(st, v.id)].color : undefined);
        for (const p of popups) painter.popup(p.x, p.y, p.text, p.color, p.life, z);
        ctx.restore();
      }

      // Screen space: vignette (red near the edge), minimap, joystick.
      const edgeNear = me ? Math.max(0, Math.min(1, (Math.hypot(me.x, me.y) - (radius - 320)) / 300)) : 0;
      painter.vignette(w, h, edgeNear);
      const mm = Math.min(54, Math.max(38, Math.min(w, h) * 0.11));
      painter.minimap(views, radius, myId, leader?.id ?? null, { x: 14 + mm, y: h - 14 - mm, size: mm }, { x: cam.x, y: cam.y, w: w / z, h: h / z });
      const joy = controlsRef.current.joy;
      if (joy) {
        ctx.beginPath();
        ctx.arc(joy.ox, joy.oy, 44, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255,255,255,0.06)";
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.28)";
        ctx.lineWidth = 2;
        ctx.stroke();
        const d = Math.hypot(joy.x - joy.ox, joy.y - joy.oy);
        const k = d > 44 ? 44 / d : 1;
        ctx.beginPath();
        ctx.arc(joy.ox + (joy.x - joy.ox) * k, joy.oy + (joy.y - joy.oy) * k, 19, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255,255,255,0.4)";
        ctx.fill();
      }

      // ---- HUD, a few times a second ----
      if (t - lastHud > 200) {
        lastHud = t;
        const ranked = [...views].sort((a, b) => b.mass - a.mass);
        const rank = ranked.findIndex((v) => v.id === myId) + 1;
        if (rank && (!life.rank || rank < life.rank)) life.rank = rank;
        if (rank === 1 && ranked.length > 1) life.leader = true;
        const powers: HudData["powers"] = [];
        if (me) {
          for (const [kind, until] of [
            ["iman", me.magnetUntil ?? 0],
            ["escudo", me.shieldUntil],
            ["turbo", me.turboUntil ?? 0],
          ] as [PowerKind, number][]) {
            if (until > now && (kind !== "escudo" || until - now > 0)) powers.push({ kind, left: Math.min(1, (until - now) / (POWERS[kind].ms || 1)) });
          }
        }
        const teamSum = { red: 0, blue: 0 };
        if (teams) for (const v of views) teamSum[teamOf(st, v.id)] += Math.floor(v.mass);
        setHud({
          mass: Math.floor(me?.mass ?? 0),
          rank,
          total: ranked.length,
          top: ranked.slice(0, 5).map((v) => ({ id: v.id, name: v.id === myId ? "Tú" : v.name, color: v.color, mass: Math.floor(v.mass) })),
          leaderId: ranked[0]?.id ?? null,
          gap: me && rank > 1 ? Math.floor(ranked[rank - 2].mass - me.mass) + 1 : null,
          secondsLeft: st.online ? null : Math.max(0, Math.ceil((st.endsAt - now) / 1000)),
          countdown: now < st.startedAt ? Math.ceil((st.startedAt - now) / 1000) : null,
          edge: edgeNear,
          hurt: t - cutFlash < 600,
          boostReady: !!me && (me.mass >= BOOST_MIN || now < (me.turboUntil ?? 0)),
          boosting: !!me?.boosting,
          powers,
          arena: st.radius < radius - 4 ? "achica" : st.radius > radius + 4 ? "crece" : null,
          teams: teams ? teamSum : null,
          myTeam: teams ? teamOf(st, myId) : null,
        });
        if (pendingFeed.length) {
          const add = pendingFeed;
          pendingFeed = [];
          setFeed((f) => [...f, ...add].slice(-4));
          for (const item of add) setTimeout(() => setFeed((f) => f.filter((x) => x.key !== item.key)), FEED_MS);
        }
      }
    };

    const lengthGuess = (v: View) => v.mass * 5 + 120;

    // Development only: `__vibora.grow(n)` adds length to my snake, `__vibora.drops()` counts the remains (for testing).
    if (process.env.NODE_ENV !== "production") {
      (window as unknown as { __vibora?: unknown }).__vibora = {
        grow: (n = 50) => me && (me.mass += n),
        drops: () => Object.values(drops).map((d) => ({ v: d.v, l: d.l, age: Math.round(serverNow() - d.at) })),
      };
    }
    raf = requestAnimationFrame(frame);
    return () => {
      stopped = true;
      drop3d();
      if (stateRef.current.online && me) settleLife(statsOf(serverNow()));
      cancelAnimationFrame(raf);
      unsubPoses();
      unsubFood();
      unsubCrashes();
      unsubDrops();
      myPose.close();
    };
  }, [roomId, gameNo, myId]);

  return (
    <div ref={wrapRef} className="relative flex-1 touch-none select-none overflow-hidden bg-[#05040a]" onContextMenu={(e) => e.preventDefault()}>
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <Hud
        hud={hud}
        feed={feed}
        online={online}
        myId={myId}
        top={top}
        crashed={crashed}
        touch={touch}
        hint={online && hint}
        view={viewState.view ?? "2d"}
        quality={viewState.quality}
        notice={notice}
        onToggleView={() => viewState.setView(viewState.view === "3d" ? "2d" : "3d")}
        onToggleQuality={viewState.toggleQuality}
        onBoost={(on) => {
          controlsRef.current.buttonBoost = on;
        }}
        onRespawn={() => {
          respawnRef.current = true;
        }}
      />
    </div>
  );
}
