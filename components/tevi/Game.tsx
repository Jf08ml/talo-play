"use client";

import { useEffect, useRef, useState, type MutableRefObject } from "react";
import {
  EMOTES,
  activeOf,
  addEscape,
  addNear,
  capture,
  cast,
  closeRound,
  displayName,
  hidersLeft,
  hideIn,
  isBot,
  isSeeking,
  leaveBox,
  noteOpen,
  openBox,
  openPose,
  placeBet,
  playerInfo,
  putDecoy,
  sendFx,
  sendHostPoses,
  setAuto,
  shakeSpot,
  slamAround,
  spendDecoy,
  subscribeBoxes,
  subscribeFx,
  subscribePoses,
  subscribeStars,
  takeStar,
  timeline,
  type TeviPose,
  type TeviState,
} from "@/lib/tevi";
import { SPOTS, exitSpot, getMap, sees, starAt, type TeviMap } from "@/lib/teviMap";
import {
  CONFUSE_MS,
  DECOY_CONFUSE_MS,
  DECOY_REACH,
  ESCAPE_LOST_MS,
  ESCAPE_SEEN_MS,
  SEEN_ALERT_MS,
  SLAM_MS,
  SLAM_RECENT_MS,
  GONE_MS,
  HIDER_SPEED,
  HOLD_NEED_MS,
  HOLD_WINDOW_MS,
  LOUD_MS,
  NEAR_COOLDOWN_MS,
  NEAR_R,
  POINTS,
  PRINT_MS,
  REHIDE_MS,
  SEEKER_SPEED,
  SONAR_COOLDOWN_MS,
  SONAR_SHOW_MS,
  STAR_REACH,
  STAR_RESPAWN_MS,
  TAG_R,
  VIEW_R,
  botHolds,
  botPace,
  containerTaken,
  hideEnd,
  hiderObservation,
  holdWindowAt,
  nearestContainer,
  newHiderBrain,
  newMover,
  newSeekerBrain,
  occupants,
  phaseAt,
  prunePrints,
  rustleAt,
  seekEnd,
  seekerObservation,
  seekerPace,
  sightOf,
  slamSpots,
  startDash,
  sonarHint,
  startSpot,
  stepMover,
  tellShows,
  thinkHider,
  thinkSeeker,
  trackPrints,
  wantsOut,
  type BoxState,
  type HiderBrain,
  type Mover,
  type Print,
  type SeekerBrain,
  type StarTaken,
} from "@/lib/teviSim";
import { knownLook } from "@/lib/teviProgress";
import type { BoxDraw, FrameView, PrintDraw, TaloDraw, TaloMood } from "@/lib/teviView";
import { serverNow } from "@/lib/serverTime";
import { playSound } from "@/lib/sfx";
import { lidPop, murmur, rustle as rustleSound, setChase, sonarPing } from "@/lib/teviAudio";
import type { PresenceMap } from "@/lib/presence";
import { useCountdownTicks } from "@/hooks/useSound";
import { useWakeLock } from "@/components/carreras/Controller";
import { useFinePointer } from "@/components/arena/Controls";
import { Confetti } from "@/components/Results";
import Hud, { type FeedItem, type Floater, type HudData } from "./Hud";

interface Controls {
  joy: { id: number; ox: number; oy: number; x: number; y: number } | null;
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  primary: number;
  secondary: number;
  /** The big button (or Space) held down: «¡Aguanta!». */
  holding: boolean;
}

interface Actor {
  id: string;
  m: Mover;
  /** Seeking now (the seeker, or with contagio a found hider back on their feet). */
  seeker: boolean;
  /** null = me (played from the controls). */
  brain: SeekerBrain | HiderBrain | null;
  busy: boolean;
  lastNear: number;
  sonarAt: number;
  sonar: { x: number; y: number; r: number; until: number } | null;
  decoyUsed: boolean;
  primarySeen: number;
  secondarySeen: number;
  /** «¡Aguanta!»: the window being handled, how long held in it, and whether it's settled. */
  holdWin: number;
  held: number;
  holdDone: boolean;
  /** Chases: since when the seeker sees this hider now (0 = it doesn't), the last time it did, and whether an escape is on the line. */
  seenSince: number;
  lastSeenAt: number;
  escapeArmed: boolean;
  lastAlert: number;
}

const POSE_EVERY_MS = 100;
const FEED_MS = 3600;
const JOY_R = 52;
const SCARED_R = 3.6;

export type TeviView = "2d" | "3d";

export default function TeviGame({
  roomId,
  state,
  myId,
  presence,
  presenceLoaded,
  view,
  shadows,
  onSlow,
  hidKinds,
}: {
  roomId: string;
  state: TeviState;
  myId: string;
  presence: PresenceMap;
  presenceLoaded: boolean;
  view: TeviView;
  shadows: boolean;
  /** 3D is too slow here (or WebGL failed): switch to 2D. */
  onSlow: () => void;
  /** The kinds of spots I hid in this round (for the daily missions). */
  hidKinds?: MutableRefObject<Set<string>>;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const joyRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  const presenceRef = useRef({ presence, presenceLoaded });
  const controlsRef = useRef<Controls>({ joy: null, up: false, down: false, left: false, right: false, primary: 0, secondary: 0, holding: false });
  const onSlowRef = useRef(onSlow);
  const kindsRef = useRef(hidKinds);
  const emoteRef = useRef<(i: number) => void>(() => {});
  // The bodies this phone runs, kept across a renderer change (2D ↔ 3D, shadows): the loop
  // restarts then, and respawning from poses would find none yet (the subscription is new and
  // the old loop removed my pose), sending a hidden player back to the start.
  const keepRef = useRef<{ key: string; actors: Map<string, Actor> } | null>(null);
  const [hud, setHud] = useState<HudData | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [floaters, setFloaters] = useState<Floater[]>([]);
  const [confetti, setConfetti] = useState(false);
  const touch = !useFinePointer();
  const touchRef = useRef(touch);

  useWakeLock();
  useEffect(() => {
    touchRef.current = touch;
    onSlowRef.current = onSlow;
    kindsRef.current = hidKinds;
  }, [touch, onSlow, hidKinds]);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    presenceRef.current = { presence, presenceLoaded };
  }, [presence, presenceLoaded]);
  useCountdownTicks(hud && (hud.phase === "hide" || hud.phase === "seek") ? hud.secondsLeft : null, hud?.phase === "seek" ? 10 : 5);

  // Controls: a floating joystick where the finger lands; WASD / arrows; Space or E = the big
  // button (held: «¡Aguanta!»), Q = the small one; 1–6 = the audience's emotes.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const c = controlsRef.current;
    const local = (e: PointerEvent) => {
      const r = wrap.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const showJoy = () => {
      const j = joyRef.current;
      const k = knobRef.current;
      if (!j || !k) return;
      if (!c.joy) {
        j.style.display = "none";
        return;
      }
      j.style.display = "block";
      j.style.transform = `translate(${c.joy.ox - JOY_R}px, ${c.joy.oy - JOY_R}px)`;
      const dx = c.joy.x - c.joy.ox;
      const dy = c.joy.y - c.joy.oy;
      const d = Math.hypot(dx, dy);
      const s = d > JOY_R ? JOY_R / d : 1;
      k.style.transform = `translate(${JOY_R - 22 + dx * s}px, ${JOY_R - 22 + dy * s}px)`;
    };
    const down = (e: PointerEvent) => {
      if ((e.target as Element).closest("[data-control]")) return;
      if (c.joy) return;
      const p = local(e);
      c.joy = { id: e.pointerId, ox: p.x, oy: p.y, x: p.x, y: p.y };
      showJoy();
    };
    const move = (e: PointerEvent) => {
      if (!c.joy || c.joy.id !== e.pointerId) return;
      const p = local(e);
      c.joy.x = p.x;
      c.joy.y = p.y;
      showJoy();
    };
    const up = (e: PointerEvent) => {
      if (c.joy?.id !== e.pointerId) return;
      c.joy = null;
      showJoy();
    };
    const key = (e: KeyboardEvent, on: boolean) => {
      if ((e.target as Element | null)?.closest?.("input, textarea")) return;
      const k = e.key.toLowerCase();
      if (k === "arrowup" || k === "w") c.up = on;
      else if (k === "arrowdown" || k === "s") c.down = on;
      else if (k === "arrowleft" || k === "a") c.left = on;
      else if (k === "arrowright" || k === "d") c.right = on;
      else if (k === " " || k === "e" || k === "enter") {
        c.holding = on;
        if (on && !e.repeat) c.primary++;
      } else if (k === "q") {
        if (on && !e.repeat) c.secondary++;
      } else if (on && !e.repeat && /^[1-6]$/.test(k)) {
        emoteRef.current(Number(k) - 1);
      } else return;
      e.preventDefault();
    };
    const kd = (e: KeyboardEvent) => key(e, true);
    const ku = (e: KeyboardEvent) => key(e, false);
    const blur = () => {
      c.up = c.down = c.left = c.right = c.holding = false;
      c.joy = null;
      showJoy();
    };
    wrap.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    window.addEventListener("blur", blur);
    return () => {
      wrap.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
      window.removeEventListener("blur", blur);
    };
  }, []);

  const gameNo = state.gameNo;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const s0 = stateRef.current;
    const map: TeviMap = getMap(s0.map);
    const active = activeOf(s0);
    const tl = timeline(s0);
    const seekStart = hideEnd(tl);
    const special = s0.special;

    // ---- The renderer: 3D, or the flat 2D view ----
    let scene3d: import("@/lib/tevi3d").TeviScene | null = null;
    let painter: import("@/lib/teviDraw").Painter2D | null = null;
    let disposed = false;
    if (view === "3d") {
      import("@/lib/tevi3d")
        .then(({ TeviScene }) => {
          if (disposed) return;
          try {
            scene3d = new TeviScene(canvas, map, { shadows });
            scene3d.onSlow = () => onSlowRef.current();
          } catch (err) {
            console.error(err);
            onSlowRef.current();
          }
        })
        .catch(() => onSlowRef.current());
    } else {
      const ctx = canvas.getContext("2d");
      if (ctx) import("@/lib/teviDraw").then(({ Painter2D }) => !disposed && (painter = new Painter2D(ctx, map)));
    }

    // ---- What everyone shares ----
    let poses: Record<string, TeviPose> = {};
    let boxes: Record<number, BoxState> = {};
    let boxesLoaded = false;
    let stars: Record<string, StarTaken> = {};
    const unsubPoses = subscribePoses(roomId, (p) => (poses = p));
    const unsubBoxes = subscribeBoxes(roomId, gameNo, (b) => {
      boxes = b;
      boxesLoaded = true;
    });
    const unsubStars = subscribeStars(roomId, gameNo, (s) => (stars = s));
    const myPose = openPose(roomId, myId);

    let pendingFeed: FeedItem[] = [];
    let feedKey = 0;
    const say = (text: string, tone: FeedItem["tone"] = null) => pendingFeed.push({ key: ++feedKey, text, tone });
    let floaterKey = 0;
    const reactions: number[] = [];
    let sonarView: { x: number; y: number; r: number; until: number; w: string; by: string } | null = null;
    const openAnim = new Map<number, number>();
    const happyUntil = new Map<string, number>();
    const unsubFx = subscribeFx(roomId, gameNo, (fx) => {
      const now = serverNow();
      if (!fx || fx.at < now - 4000) return;
      if (fx.k === "o") {
        openAnim.set(fx.c, fx.at);
        lidPop(fx.r === "got");
      } else if (fx.k === "s") {
        sonarPing();
        sonarView = { x: fx.x, y: fx.y, r: fx.r, until: fx.at + SONAR_SHOW_MS, w: fx.w, by: fx.by };
        const st = stateRef.current;
        if (!isSeeking(st, myId, now) && cast(st).includes(myId) && !st.caught[myId]) say("¡El buscador usó el sonar!");
      } else if (fx.k === "e") {
        const emoji = EMOTES[fx.e];
        if (!emoji) return;
        reactions.push(now);
        while (reactions.length && reactions[0] < now - 3000) reactions.shift();
        murmur(reactions.length);
        const key = ++floaterKey;
        setFloaters((f) => [...f.slice(-8), { key, emoji, x: 10 + Math.random() * 70 }]);
        setTimeout(() => setFloaters((f) => f.filter((x) => x.key !== key)), 1900);
      }
    });

    // ---- The bodies this phone runs: mine, and (bot host) the bots and the away ones ----
    const keepKey = `${roomId}|${gameNo}|${myId}`;
    const actors = keepRef.current?.key === keepKey ? keepRef.current.actors : new Map<string, Actor>();
    keepRef.current = { key: keepKey, actors };
    const drawn = new Map<string, { x: number; y: number; a: number }>();
    const absentSince = new Map<string, number>();
    const autoAsked = new Set<string>();
    const rustleSeen = new Map<number, number>();
    const rustleWas = new Map<number, number>();
    const prints: Print[] = [];
    const printLast = new Map<string, { x: number; y: number; side: 0 | 1 }>();
    const taking = new Set<string>();
    const rnd = Math.random;

    const solidFor = (m: Mover) => (m.inBox >= 0 ? active.filter((c) => c !== m.inBox) : active);
    const spawn = (id: string, seeker: boolean, brain: Actor["brain"]): Actor => {
      const st = stateRef.current;
      const p = poses[id];
      let m: Mover;
      if (p && p.g === gameNo) {
        m = newMover(p.x, p.y, p.a);
        m.inBox = p.c ?? -1;
        if (m.inBox >= 0 && boxesLoaded && !boxes[m.inBox]?.occ[id]) m.inBox = -1;
      } else {
        const idx = st.hiders.indexOf(id);
        const [x, y] = startSpot(map, idx, st.hiders.length, seeker);
        m = newMover(x, y, seeker ? Math.PI / 2 : Math.atan2(y - map.start.y, x - map.start.x));
      }
      const c = controlsRef.current;
      return { id, m, seeker, brain, busy: false, lastNear: 0, sonarAt: -SONAR_COOLDOWN_MS, sonar: null, decoyUsed: !!st.decoys[id], primarySeen: c.primary, secondarySeen: c.secondary, holdWin: 0, held: 0, holdDone: false, seenSince: 0, lastSeenAt: -1e9, escapeArmed: false, lastAlert: -1e9 };
    };

    const poseFlags = (a: Actor, now: number) => {
      const ph = phaseAt(tl, now);
      return (a.m.inBox >= 0 ? 1 : 0) | (now < a.m.stunUntil ? 2 : 0) | (a.m.moving ? 4 : 0) | (a.id === stateRef.current.seeker && (ph === "prep" || ph === "hide") ? 8 : 0) | (a.seeker ? 16 : 0);
    };
    /** Where someone is right now (the body I run, or their smoothed pose). */
    const posOf = (id: string): { x: number; y: number; a: number; inBox: number; flags: number } | null => {
      const a = actors.get(id);
      if (a) return { x: a.m.x, y: a.m.y, a: a.m.a, inBox: a.m.inBox, flags: poseFlags(a, serverNow()) };
      const p = poses[id];
      const d = drawn.get(id);
      if (!p || p.g !== gameNo || !d) return null;
      return { x: d.x, y: d.y, a: d.a, inBox: p.c ?? -1, flags: p.f };
    };
    const poseOf = (a: Actor, now: number): TeviPose => ({
      g: gameNo,
      x: Math.round(a.m.x * 100) / 100,
      y: Math.round(a.m.y * 100) / 100,
      a: Math.round(a.m.a * 100) / 100,
      f: poseFlags(a, now),
      c: a.m.inBox,
      t: now,
    });

    // ---- Actions (all through transactions) ----
    const hideAction = (a: Actor, ci: number) => {
      a.busy = true;
      hideIn(roomId, gameNo, ci, a.id, map.id)
        .then((ok) => {
          if (ok) {
            const c = map.containers[ci];
            a.m.inBox = ci;
            a.m.x = c.x;
            a.m.y = c.y;
            if (a.id === myId) {
              kindsRef.current?.current.add(c.kind);
              playSound("whoosh");
              navigator.vibrate?.(40);
              if (ci === special) say("¡Escondite especial! Si sobrevives, +4. Cuando diga «¡Aguanta!», mantén apretado el botón.", "good");
            }
            // The slam: diving in while being chased shakes the spots around too, so the seeker can't tell which.
            const now = serverNow();
            if (now - a.lastSeenAt < SLAM_RECENT_MS && phaseAt(tl, now) === "seek") {
              slamAround(roomId, gameNo, slamSpots(map, active, ci), now + SLAM_MS).catch(console.error);
              if (a.id === myId) say("¡Portazo! Los escondites de al lado también se sacuden", "good");
            }
          } else {
            if (a.brain?.kind === "hider") containerTaken(a.brain, ci);
            if (a.id === myId) {
              say("¡Ya no hay lugar ahí! Busca otro", "bad");
              playSound("bad");
            }
          }
        })
        .catch(console.error)
        .finally(() => (a.busy = false));
    };
    const leaveAction = (a: Actor, spot: [number, number]) => {
      const ci = a.m.inBox;
      a.busy = true;
      leaveBox(roomId, gameNo, ci, a.id)
        .then((ok) => {
          if (!ok) return;
          a.m.inBox = -1;
          [a.m.x, a.m.y] = spot;
          a.m.leftAt = serverNow();
          const dashed = startDash(a.m, a.m.leftAt);
          if (a.id === myId) playSound(dashed ? "whoosh" : "place");
        })
        .catch(console.error)
        .finally(() => (a.busy = false));
    };
    const decoyAction = (a: Actor, ci: number) => {
      a.busy = true;
      a.decoyUsed = true;
      putDecoy(roomId, gameNo, ci, a.id)
        .then((ok) => {
          if (ok) {
            spendDecoy(roomId, gameNo, a.id).catch(console.error);
            if (a.id === myId) {
              say("Señuelo listo: va a moverse solo", "good");
              playSound("good");
            }
          } else {
            a.decoyUsed = false;
            if (a.id === myId) say("Ahí ya hay algo: prueba en otro", "bad");
          }
        })
        .catch(console.error)
        .finally(() => (a.busy = false));
    };
    const hintedAt = (a: Actor, ci: number, now: number) => {
      const c = map.containers[ci];
      const sonar = a.sonar && now < a.sonar.until ? a.sonar : null;
      const inSonar = !!sonar && Math.hypot(c.x - sonar.x, c.y - sonar.y) <= sonar.r + 0.5;
      const rustled = now - (rustleSeen.get(ci) ?? -1e9) < 6000;
      const told = tellShows(map, ci, boxes[ci], a.m.x, a.m.y);
      const sus = a.brain?.kind === "seeker" && a.brain.suspicious.has(ci);
      return inSonar || rustled || told || sus;
    };
    const openAction = (a: Actor, ci: number, now: number) => {
      a.busy = true;
      const hinted = hintedAt(a, ci, now);
      openBox(roomId, gameNo, ci, a.id)
        .then((res) => {
          if (!res) return;
          if (res.r === "got") {
            capture(roomId, gameNo, res.who, a.id, hinted).catch(console.error);
            happyUntil.set(a.id, serverNow() + 1600);
          } else {
            noteOpen(roomId, gameNo, hinted, res.r === "decoy" ? res.who[0] : "").catch(console.error);
            a.m.stunUntil = serverNow() + (res.r === "decoy" ? DECOY_CONFUSE_MS : CONFUSE_MS);
            if (a.id === myId) {
              say(res.r === "decoy" ? "¡Era un señuelo!" : "Vacío…", "bad");
              playSound("boing");
            }
          }
        })
        .catch(console.error)
        .finally(() => (a.busy = false));
    };
    const tagAction = (a: Actor, victim: string) => {
      a.busy = true;
      capture(roomId, gameNo, [victim], a.id, true)
        .then(() => happyUntil.set(a.id, serverNow() + 1600))
        .catch(console.error)
        .finally(() => (a.busy = false));
    };
    /** Every hider of the round, where they are. */
    const hiderViews = () => {
      const st = stateRef.current;
      const now = serverNow();
      return st.hiders
        .filter((id) => !st.gone[id])
        .map((id) => {
          const p = posOf(id);
          return p ? { id, x: p.x, y: p.y, inBox: p.inBox, caught: !!st.caught[id] || isSeeking(st, id, now) } : null;
        })
        .filter((v): v is NonNullable<typeof v> => !!v);
    };
    const sonarAction = (a: Actor, now: number) => {
      a.sonarAt = now;
      const views = hiderViews();
      const hidden = views.filter((h) => !h.caught && (h.inBox >= 0 || !sees(map, a.m.x, a.m.y, h.x, h.y, VIEW_R)));
      const hint = sonarHint(a.m, hidden, rnd);
      if (!hint) {
        if (a.id === myId) say("El sonar no encontró a nadie");
        return;
      }
      a.sonar = { x: hint.x, y: hint.y, r: hint.r, until: now + SONAR_SHOW_MS };
      const word = hint.warmth === "caliente" ? "¡caliente!" : hint.warmth === "tibio" ? "tibio" : "frío";
      sendFx(roomId, gameNo, { k: "s", by: a.id, x: Math.round(hint.x * 10) / 10, y: Math.round(hint.y * 10) / 10, r: hint.r, w: word, at: now });
    };

    const rustleOf = (ci: number, now: number) => rustleAt(boxes[ci], now, stateRef.current.anticamp, seekStart);
    /** Stars out on the floor now (Estrellitas, while seeking). */
    const floorStars = (now: number) => {
      const st = stateRef.current;
      const out: { i: number; gen: number; x: number; y: number; fade: number }[] = [];
      if (!st.estrellitas || phaseAt(tl, now) !== "seek") return out;
      for (let i = 0; i < map.stars; i++) {
        const t = stars[`s${i}`];
        const gen = t?.n ?? 0;
        const since = t ? now - t.at - STAR_RESPAWN_MS : now - seekStart;
        if (since < 0 || taking.has(`${i}:${gen}`)) continue;
        const p = starAt(map, st.seed, i, gen);
        out.push({ i, gen, x: p.x, y: p.y, fade: Math.min(1, since / 500) });
      }
      return out;
    };

    // ---- The loop ----
    let raf = 0;
    let last = performance.now();
    let lastPose = 0;
    let lastHud = 0;
    let closeTried = 0;
    let dpr = 1;
    let prevCaught = new Set(Object.keys(s0.caught));
    let prevBitten: Record<string, number> = { ...s0.bitten };
    let prevPhase = "";
    let confettiShown = false;
    /** The last time I was in a chase (seen as a hider, or seeing someone as the seeker). */
    let chaseAt = -1e9;
    let chasing = false;

    const fit = () => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      if (scene3d) scene3d.resize(w, h);
      else if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      return { w, h };
    };

    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      const st = stateRef.current;
      if (st.gameNo !== gameNo) return;
      const now = serverNow();
      const phase = phaseAt(tl, now);
      const running = st.status === "playing";
      const reveal = st.status === "finished";
      const ids = cast(st);
      const { presence: pres, presenceLoaded: loaded } = presenceRef.current;
      const people = Object.keys(pres).filter((id) => !isBot(id)).sort();
      const host = loaded && people[0] === myId;

      // Phase changes and what happened, for everyone.
      if (phase !== prevPhase && running) {
        if (phase === "hide") {
          say(st.seeker === myId ? "Cuenta hasta 12…" : "¡A esconderse!", "good");
          playSound("go");
        } else if (phase === "seek") {
          say(st.seeker === myId ? "¡Listos o no, allá voy!" : `¡${displayName(st, st.seeker)} sale a buscar!`, st.seeker === myId ? "good" : null);
          if (st.contagio) say("Ronda contagio: los que encuentre, salen a buscar con él");
          playSound("turn");
          navigator.vibrate?.(60);
        }
        prevPhase = phase;
      }
      for (const v of Object.keys(st.caught)) {
        if (prevCaught.has(v)) continue;
        const by = st.caughtBy[v] || st.seeker;
        const times = st.found[`${by}__${v}`] ?? 0;
        const again = times >= 2 ? ` (${times}ª vez en esta sala)` : "";
        if (v === myId) {
          say(`¡${displayName(st, by)} te encontró!${again}${st.contagio ? " Ahora buscas tú" : ""}`, "bad");
          playSound("bad");
          navigator.vibrate?.([80, 60, 160]);
        } else if (by === myId) {
          say(`¡Te vi, ${displayName(st, v)}! +${POINTS.capture}`, "good");
          playSound("capture");
          navigator.vibrate?.(70);
        } else {
          say(`${displayName(st, by)} encontró a ${displayName(st, v)}${again}`);
          playSound("capture");
        }
      }
      prevCaught = new Set(Object.keys(st.caught));
      for (const [id, n] of Object.entries(st.bitten)) {
        if (n <= (prevBitten[id] ?? 0)) continue;
        if (id === myId) {
          say(`¡Mordió tu señuelo! +${POINTS.decoy}`, "good");
          playSound("win");
        } else say(`¡Mordieron un señuelo!`);
      }
      prevBitten = { ...st.bitten };

      // ---- Who this phone runs ----
      const meIn = ids.includes(myId) && !st.gone[myId];
      if (running && meIn && !st.auto[myId] && !actors.has(myId)) actors.set(myId, spawn(myId, st.seeker === myId, null));
      if (actors.has(myId) && (!running || st.auto[myId])) actors.delete(myId);
      const hosted = running && host ? ids.filter((id) => id !== myId && (isBot(id) || st.auto[id]) && !st.gone[id]) : [];
      for (const id of hosted) {
        if (actors.has(id)) continue;
        const seeker = isSeeking(st, id, now);
        const bot = st.bots[id];
        const brain = seeker ? newSeekerBrain(st.botLevel, rnd) : newHiderBrain(st.botLevel, rnd);
        if (bot) {
          if (brain.kind === "seeker") brain.style = bot.seekerStyle;
          else brain.style = bot.hiderStyle;
        }
        actors.set(id, spawn(id, seeker, brain));
      }
      for (const id of [...actors.keys()]) if (id !== myId && !hosted.includes(id)) actors.delete(id);
      // Contagio: a found hider stands up to seek.
      for (const a of actors.values()) {
        if (a.seeker || !isSeeking(st, a.id, now)) continue;
        a.seeker = true;
        a.m.inBox = -1;
        if (a.brain) a.brain = newSeekerBrain(st.botLevel, rnd);
        if (a.id === myId) say("¡A buscar! Encuentra a los que quedan", "good");
      }

      // The bot host notices people gone for too long and plays them meanwhile.
      if (host && running) {
        for (const id of ids) {
          if (isBot(id) || id === myId || st.auto[id] || (st.caught[id] && !st.contagio) || st.gone[id]) continue;
          if (pres[id]) {
            absentSince.delete(id);
            autoAsked.delete(id);
            continue;
          }
          const since = absentSince.get(id) ?? now;
          absentSince.set(id, since);
          if (now - since > GONE_MS && !autoAsked.has(id)) {
            autoAsked.add(id);
            setAuto(roomId, gameNo, id).catch(console.error);
          }
        }
      }

      // Remote poses, smoothed.
      for (const id of ids) {
        if (actors.has(id)) continue;
        const p = poses[id];
        if (!p || p.g !== gameNo) continue;
        let d = drawn.get(id);
        if (!d || Math.hypot(d.x - p.x, d.y - p.y) > 2.5) d = { x: p.x, y: p.y, a: p.a };
        const k = Math.min(1, dt * 12);
        d = { x: d.x + (p.x - d.x) * k, y: d.y + (p.y - d.y) * k, a: p.a };
        drawn.set(id, d);
      }

      // Footprints of hiders walking in the open (Huellas).
      if (st.huellas && running) {
        for (const id of st.hiders) {
          if (st.caught[id] || st.gone[id]) continue;
          const p = posOf(id);
          if (!p) continue;
          trackPrints(prints, printLast, id, p.x, p.y, p.a, now, p.inBox < 0 && !!(p.flags & 4));
        }
        prunePrints(prints, now);
      }

      // ---- Step what I run ----
      const seekerPos = posOf(st.seeker);
      const c = controlsRef.current;
      let myStick: [number, number] = [(c.right ? 1 : 0) - (c.left ? 1 : 0), (c.down ? 1 : 0) - (c.up ? 1 : 0)];
      if (c.joy) {
        const dx = c.joy.x - c.joy.ox;
        const dy = c.joy.y - c.joy.oy;
        const d = Math.hypot(dx, dy);
        if (d > 6) myStick = [dx / Math.max(d, JOY_R), dy / Math.max(d, JOY_R)];
      }
      const hv = hiderViews();
      const openedNow = active.filter((ci) => now - Math.max(openAnim.get(ci) ?? 0, boxes[ci]?.gt ?? 0) < 600);
      const onFloor = floorStars(now);
      for (const a of actors.values()) {
        const caught = !!st.caught[a.id];
        const mine = a.id === myId;
        const pressedPrimary = mine && c.primary !== a.primarySeen;
        const pressedSecondary = mine && c.secondary !== a.secondarySeen;
        if (mine) {
          a.primarySeen = c.primary;
          a.secondarySeen = c.secondary;
        }
        if (!running) continue;
        // Caught (and not seeking yet): out of the spot, lying next to it.
        if (caught && !a.seeker) {
          if (a.m.inBox >= 0) {
            [a.m.x, a.m.y] = exitSpot(map, a.m.inBox, a.m.x - map.start.x, a.m.y - map.start.y, active);
            a.m.inBox = -1;
          }
          a.m.moving = false;
          continue;
        }
        // My spot was opened with me inside: I'm found (the seeker's phone writes it too).
        if (a.m.inBox >= 0 && boxesLoaded) {
          const b = boxes[a.m.inBox];
          if (b && b.r === "got" && b.got.split(",").includes(a.id) && !a.busy) capture(roomId, gameNo, [a.id], b.by, true).catch(console.error);
        }
        if (a.seeker) {
          if (phase !== "seek") {
            if (a.id === st.seeker) {
              a.m.x = map.start.x;
              a.m.y = map.start.y;
            }
            a.m.moving = false;
            continue;
          }
          let stick: [number, number] = mine ? myStick : [0, 0];
          const obs = seekerObservation(
            map,
            a.m,
            hv,
            active,
            (ci) => rustleOf(ci, now),
            a.sonar && now < a.sonar.until ? a.sonar : null,
            now,
            (ci) => tellShows(map, ci, boxes[ci], a.m.x, a.m.y),
            st.huellas ? prints : []
          );
          for (const ci of obs.rustling) rustleSeen.set(ci, now);
          if (mine && obs.visible.length) {
            chaseAt = now;
            if (now - a.lastAlert > SEEN_ALERT_MS && a.lastSeenAt < now - 1500) say("¡Ahí hay uno! ¡Atrápalo!", "good");
            if (now - a.lastAlert > SEEN_ALERT_MS) a.lastAlert = now;
            a.lastSeenAt = now;
          }
          let open = -1;
          let tag = "";
          let sonar = false;
          const canSonar = a.id === st.seeker;
          if (a.brain?.kind === "seeker") {
            const d = thinkSeeker(map, a.brain, obs, canSonar && now - a.sonarAt >= SONAR_COOLDOWN_MS, rnd);
            stick = d.stick;
            open = d.open;
            tag = d.tag;
            sonar = d.sonar;
          } else if (mine) {
            if (pressedPrimary) {
              const near = obs.visible.find((v) => Math.hypot(v.x - a.m.x, v.y - a.m.y) <= TAG_R);
              if (near) tag = near.id;
              else open = nearestContainer(map, active, a.m.x, a.m.y);
            }
            sonar = pressedSecondary && canSonar;
          }
          const stunned = now < a.m.stunUntil;
          if (!a.busy && !stunned) {
            if (tag) tagAction(a, tag);
            else if (open >= 0) openAction(a, open, now);
          }
          if (sonar && now - a.sonarAt >= SONAR_COOLDOWN_MS) sonarAction(a, now);
          stepMover(map, a.m, stick[0], stick[1], SEEKER_SPEED * (a.brain ? seekerPace(a.brain.level) : 1), dt, active, now);
          continue;
        }
        // A hider.
        if (phase === "prep") continue;
        let stick: [number, number] = mine ? myStick : [0, 0];
        let hide = -1;
        let decoy = -1;
        if (a.brain?.kind === "hider") {
          const seen = onFloor.map((s) => ({ i: s.i, x: s.x, y: s.y }));
          const d = thinkHider(map, a.m, a.brain, hiderObservation(map, a.m, seekerPos, active, now, openedNow, seen), phase, rnd);
          stick = d.stick;
          hide = d.hide;
          decoy = d.decoy;
        } else if (mine) {
          if (pressedPrimary && a.m.inBox < 0) hide = nearestContainer(map, active, a.m.x, a.m.y);
          if (pressedSecondary && !a.decoyUsed && !st.decoys[a.id]) decoy = nearestContainer(map, active, a.m.x, a.m.y, DECOY_REACH, (ci) => ci === a.m.inBox);
        }
        if (!a.busy) {
          if (a.m.inBox >= 0) {
            const out = wantsOut(map, a.m, stick[0], stick[1], now, active);
            if (out) leaveAction(a, out);
          } else if (hide >= 0 && now >= a.m.leftAt + REHIDE_MS) hideAction(a, hide);
          if (decoy >= 0 && !a.busy && !a.decoyUsed && !st.decoys[a.id]) decoyAction(a, decoy);
        }
        stepMover(map, a.m, stick[0], stick[1], HIDER_SPEED * (a.brain ? botPace(a.brain.level) : 1), dt, solidFor(a.m), now);
        // Estrellitas: walking over a star picks it up.
        if (a.m.inBox < 0 && phase === "seek") {
          for (const s of onFloor) {
            if (Math.hypot(s.x - a.m.x, s.y - a.m.y) > STAR_REACH) continue;
            const key = `${s.i}:${s.gen}`;
            if (taking.has(key)) continue;
            taking.add(key);
            takeStar(roomId, gameNo, s.i, s.gen, a.id)
              .then((ok) => {
                if (ok && a.id === myId) {
                  say(`¡Estrellita! +${POINTS.star}`, "good");
                  playSound("flip");
                }
              })
              .catch(console.error)
              .finally(() => setTimeout(() => taking.delete(key), 1500));
          }
        }
        // The special spot: «¡Aguanta!» windows.
        if (a.m.inBox === special && special >= 0 && phase === "seek") {
          const win = holdWindowAt(st.seed, seekStart, now);
          if (win && win !== a.holdWin) {
            a.holdWin = win;
            a.held = 0;
            a.holdDone = false;
            if (mine) {
              playSound("tick");
              navigator.vibrate?.([40, 40, 40]);
            } else if (a.brain) {
              a.holdDone = true;
              if (!botHolds(a.brain.level, rnd)) shakeSpot(roomId, gameNo, special, a.id, now + LOUD_MS).catch(console.error);
            }
          }
          if (mine && a.holdWin && !a.holdDone) {
            if (c.holding) a.held += dt * 1000;
            if (a.held >= HOLD_NEED_MS) {
              a.holdDone = true;
              say("¡Aguantaste!", "good");
              playSound("good");
            } else if (now >= a.holdWin + HOLD_WINDOW_MS) {
              a.holdDone = true;
              say("¡No aguantaste: el escondite se sacude!", "bad");
              playSound("bad");
              shakeSpot(roomId, gameNo, special, a.id, now + LOUD_MS).catch(console.error);
            }
          }
        }
        // Chases: the seeker sees me in the open → «¡Te vio!»; lose it for a while → «¡Escapaste!».
        if (phase === "seek" && seekerPos) {
          const seenNow = a.m.inBox < 0 && sees(map, seekerPos.x, seekerPos.y, a.m.x, a.m.y, VIEW_R);
          if (seenNow) {
            if (!a.seenSince) {
              a.seenSince = now;
              if (mine && now - a.lastAlert > SEEN_ALERT_MS) {
                a.lastAlert = now;
                say("¡Te vio! ¡Corre!", "bad");
                navigator.vibrate?.([60, 40, 60]);
              }
            }
            a.lastSeenAt = now;
            if (now - a.seenSince >= ESCAPE_SEEN_MS) a.escapeArmed = true;
            if (mine) chaseAt = now;
          } else {
            a.seenSince = 0;
            if (a.escapeArmed && now - a.lastSeenAt >= ESCAPE_LOST_MS && (st.escapes[a.id] ?? 0) < POINTS.escapeMax) {
              a.escapeArmed = false;
              addEscape(roomId, gameNo, a.id).catch(console.error);
              if (mine) {
                say(`¡Escapaste! +${POINTS.escape}`, "good");
                playSound("win");
              }
            }
          }
        }
        // «¡Casi me encuentra!»: the seeker right by me while I stay unseen.
        if (phase === "seek" && seekerPos && now - a.lastNear > NEAR_COOLDOWN_MS && (st.near[a.id] ?? 0) < POINTS.nearMax) {
          const d = Math.hypot(seekerPos.x - a.m.x, seekerPos.y - a.m.y);
          const unseen = a.m.inBox >= 0 || !sees(map, seekerPos.x, seekerPos.y, a.m.x, a.m.y, VIEW_R);
          if (d < NEAR_R && unseen) {
            a.lastNear = now;
            addNear(roomId, gameNo, a.id).catch(console.error);
            if (mine) {
              say(`¡Casi me encuentra! +${POINTS.near}`, "good");
              navigator.vibrate?.(30);
            }
          }
        }
      }

      // The chase music: on while it lasts, off a moment after.
      const chaseNow = running && phase === "seek" && now - chaseAt < 1200;
      if (chaseNow !== chasing) {
        chasing = chaseNow;
        setChase(chaseNow);
      }

      // ---- Publish ----
      if (running && t - lastPose > POSE_EVERY_MS) {
        lastPose = t;
        const mine = actors.get(myId);
        if (mine) myPose.send(poseOf(mine, now));
        const out: Record<string, TeviPose> = {};
        for (const a of actors.values()) if (a.id !== myId) out[a.id] = poseOf(a, now);
        if (Object.keys(out).length) sendHostPoses(roomId, out);
      }

      // ---- Closing ----
      if (running && (phase === "over" || (phase === "seek" && hidersLeft(st).length === 0)) && t - closeTried > 2500) {
        closeTried = t;
        closeRound(roomId, gameNo, special >= 0 ? occupants(boxes[special]) : []).catch(console.error);
      }

      // ---- What I see ----
      const myActor = actors.get(myId);
      const meOut = !!st.caught[myId] && !(myActor?.seeker ?? false);
      const spectator = !myActor || meOut;
      const watchingSeeker = spectator && !reveal;
      let eye: FrameView["eye"] = null;
      let focus = { x: map.w / 2, y: map.h / 2 };
      if (!reveal) {
        if (myActor && !meOut) {
          eye = { x: myActor.m.x, y: myActor.m.y, r: myActor.seeker ? VIEW_R : sightOf(map, myActor.m.inBox) };
          focus = { x: myActor.m.x, y: myActor.m.y };
        } else if (seekerPos) {
          eye = { x: seekerPos.x, y: seekerPos.y, r: VIEW_R };
          focus = { x: seekerPos.x, y: seekerPos.y };
        }
      }
      const iSeek = myActor?.seeker ?? false;
      const blind = running && (phase === "prep" || phase === "hide") && (st.seeker === myId || watchingSeeker);
      const revealK = reveal ? (now - st.endedAt) / 900 : 0;

      for (const ci of active) {
        const r = rustleOf(ci, now);
        const was = rustleWas.get(ci) ?? 0;
        if (r > 0.5 && was <= 0.5 && eye) {
          const cc = map.containers[ci];
          const d = Math.hypot(cc.x - eye.x, cc.y - eye.y);
          if (d < VIEW_R) rustleSound(1 - d / VIEW_R);
        }
        rustleWas.set(ci, r);
      }

      const talos: TaloDraw[] = [];
      for (const id of ids) {
        if (st.gone[id]) continue;
        const p = posOf(id);
        if (!p) continue;
        const seeking = isSeeking(st, id, now);
        const caught = !!st.caught[id] && !seeking;
        const me = id === myId;
        const inBox = p.inBox >= 0 && !st.caught[id];
        let visible = me || reveal;
        if (!visible && eye && !inBox) visible = sees(map, eye.x, eye.y, p.x, p.y, eye.r);
        if (!visible && id === st.seeker && watchingSeeker) visible = true;
        if (!visible) continue;
        let x = p.x;
        let y = p.y;
        let pop = 0;
        if (reveal && inBox) {
          pop = Math.min(1, Math.max(0, revealK));
          if (pop >= 1) {
            const cc = map.containers[p.inBox];
            const k = occupants(boxes[p.inBox]).indexOf(id);
            x = cc.x + (cc.x < map.w / 2 ? 1 : -1) * (1 + Math.max(0, k) * 0.7);
            y = cc.y;
          }
        }
        let mood: TaloMood = "normal";
        if (caught) mood = "atrapado";
        else if (seeking) {
          if (running && (phase === "prep" || phase === "hide")) mood = "contando";
          else if (p.flags & 2) mood = "mareado";
          else if ((happyUntil.get(id) ?? 0) > now || (reveal && st.winner === "seeker")) mood = "contento";
        } else if (reveal) mood = st.winner === "hiders" ? "contento" : "normal";
        else if (seekerPos && phase === "seek" && Math.hypot(seekerPos.x - p.x, seekerPos.y - p.y) < SCARED_R) mood = "asustado";
        const info = playerInfo(st, id);
        talos.push({
          id,
          name: displayName(st, id),
          color: info.color,
          x,
          y,
          a: p.a,
          moving: !!(p.flags & 4),
          seeker: seeking,
          me,
          mood,
          pop,
          ghost: me && inBox && !reveal,
          hat: knownLook(info.look).h,
        });
      }

      const myTarget = (() => {
        if (!myActor || meOut || !running) return -1;
        if (myActor.seeker) return phase === "seek" ? nearestContainer(map, active, myActor.m.x, myActor.m.y) : -1;
        return myActor.m.inBox < 0 && (phase === "hide" || phase === "seek") ? nearestContainer(map, active, myActor.m.x, myActor.m.y) : -1;
      })();
      const boxDraws: BoxDraw[] = active.map((ci) => {
        const b = boxes[ci];
        const cc = map.containers[ci];
        const inSight = reveal || !eye || sees(map, eye.x, eye.y, cc.x, cc.y, eye.r + 1);
        const openedAt = Math.max(openAnim.get(ci) ?? 0, b?.gt ?? 0);
        let open = openedAt ? Math.max(0, 1 - (now - openedAt) / 1600) : 0;
        open = open > 0 ? Math.min(1, open * 2.2) : 0;
        if (reveal && (occupants(b).length || b?.d)) open = Math.min(1, Math.max(0, revealK));
        const inside = occupants(b);
        const tell = !reveal && eye && inSight && !inside.includes(myId) && tellShows(map, ci, b, eye.x, eye.y) ? SPOTS[cc.kind].tell : "";
        return {
          ci,
          rustle: inSight && !reveal ? rustleOf(ci, now) : 0,
          open,
          mine: !!myActor && (myActor.m.inBox === ci || b?.d === myId),
          target: ci === myTarget,
          tell,
          tellColor: tell && inside[0] ? playerInfo(st, inside[0]).color : "#ffffff",
          special: ci === special && !reveal,
        };
      });
      const printDraws: PrintDraw[] = [];
      if (st.huellas && !reveal) {
        for (const p of prints) {
          if (eye && !sees(map, eye.x, eye.y, p.x, p.y, eye.r)) continue;
          printDraws.push({ x: p.x, y: p.y, a: p.a, side: p.side, life: Math.max(0, 1 - (now - p.t) / PRINT_MS), style: knownLook(playerInfo(st, p.id).look).f });
        }
      }
      const starDraws = reveal ? [] : onFloor.filter((s) => !eye || sees(map, eye.x, eye.y, s.x, s.y, eye.r)).map((s) => ({ x: s.x, y: s.y, fade: s.fade }));
      const sv = sonarView && now < sonarView.until && (iSeek || watchingSeeker) && (sonarView.by === myId || watchingSeeker) ? sonarView : null;
      const frameView: FrameView = {
        time: t / 1000,
        talos,
        boxes: boxDraws,
        prints: printDraws,
        stars: starDraws,
        eye,
        focus,
        blind,
        sonar: sv ? { x: sv.x, y: sv.y, r: sv.r, life: (sv.until - now) / SONAR_SHOW_MS } : null,
        reveal,
      };
      const { w, h } = fit();
      if (scene3d) scene3d.render(frameView);
      else if (painter) painter.draw(frameView, w, h, dpr);

      if (reveal && !confettiShown) {
        confettiShown = true;
        const won = st.winner === "seeker" ? st.seeker === myId : st.hiders.includes(myId) && !st.caught[myId];
        if (won) setConfetti(true);
        playSound(won ? "win" : "end");
        playSound("drumroll");
      }

      // ---- HUD ----
      if (t - lastHud > 150) {
        lastHud = t;
        const left = hidersLeft(st).map((id) => ({ id, name: displayName(st, id), color: playerInfo(st, id).color }));
        const secondsLeft = Math.max(0, Math.ceil(((phase === "prep" ? tl.startedAt : phase === "hide" ? seekStart : phase === "seek" ? seekEnd(tl) : now) - now) / 1000));
        let primary: HudData["primary"] = null;
        let secondary: HudData["secondary"] = null;
        let exitHint = false;
        let spotHint: string | null = null;
        let hold: HudData["hold"] = null;
        if (myActor && !meOut && running) {
          const m = myActor.m;
          if (myActor.seeker) {
            const stunned = now < m.stunUntil;
            const visibleNear = hv.some((v) => !v.caught && v.inBox < 0 && Math.hypot(v.x - m.x, v.y - m.y) <= TAG_R && sees(map, m.x, m.y, v.x, v.y, VIEW_R));
            const can = phase === "seek" && !stunned && !myActor.busy;
            primary = stunned
              ? { label: "Mareado…", enabled: false }
              : visibleNear
                ? { label: "¡Te vi!", enabled: can }
                : { label: myTarget >= 0 ? SPOTS[map.containers[myTarget].kind].verb : "Abrir", enabled: can && myTarget >= 0 };
            if (myActor.id === st.seeker) {
              const ready = Math.min(1, (now - myActor.sonarAt) / SONAR_COOLDOWN_MS);
              secondary = { label: "Sonar", enabled: phase === "seek" && ready >= 1, ready };
            }
          } else {
            const canPlay = phase === "hide" || phase === "seek";
            if (m.inBox >= 0) {
              const inSpecial = m.inBox === special;
              const window = inSpecial && myActor.holdWin && !myActor.holdDone && now < myActor.holdWin + HOLD_WINDOW_MS;
              if (window) {
                primary = { label: "¡Aguanta!", enabled: true, hold: true };
                hold = { k: Math.min(1, myActor.held / HOLD_NEED_MS), left: Math.max(0, myActor.holdWin + HOLD_WINDOW_MS - now) / HOLD_WINDOW_MS };
              } else primary = { label: "Escondido", enabled: false };
              exitHint = !window;
              spotHint = `${SPOTS[map.containers[m.inBox].kind].label}${inSpecial ? " · ¡especial!" : ""}`;
            } else {
              primary = { label: "Esconderse", enabled: canPlay && myTarget >= 0 && now >= m.leftAt + REHIDE_MS && !myActor.busy };
              if (myTarget >= 0) {
                const info = SPOTS[map.containers[myTarget].kind];
                spotHint = `${info.label}${info.cap > 1 ? ` · caben ${info.cap}` : ""}${myTarget === special ? " · ¡especial!" : ""}`;
              }
            }
            const used = myActor.decoyUsed || !!st.decoys[myId];
            const spot = nearestContainer(map, active, m.x, m.y, DECOY_REACH, (ci) => ci === m.inBox);
            secondary = { label: used ? "Usado" : "Señuelo", enabled: canPlay && !used && spot >= 0 && !myActor.busy };
          }
        }
        const role: HudData["role"] = myActor && !meOut ? (myActor.seeker ? "seeker" : "hider") : "spectator";
        const winnerTitle = st.winner === "seeker" ? `¡${displayName(st, st.seeker)} encontró a todos!` : "¡Ganaron los escondidos!";
        const survivors = st.hiders.filter((id) => !st.caught[id] && !st.gone[id]);
        const lines: string[] = [];
        if (reveal) {
          if (survivors.length) lines.push(`Sobrevivieron: ${survivors.map((id) => (id === myId ? "tú" : displayName(st, id))).join(", ")}`);
          for (const id of Object.keys(st.specialWin)) lines.push(`Escondite especial: ${id === myId ? "¡tú!" : displayName(st, id)} +${POINTS.special}`);
          const caughtN = Object.keys(st.caught).length;
          if (caughtN) lines.push(`Encontrados: ${caughtN} de ${st.hiders.length}`);
          const starBest = Object.entries(st.stars).sort((p, q) => q[1] - p[1])[0];
          if (starBest) lines.push(`Más estrellitas: ${starBest[0] === myId ? "tú" : displayName(st, starBest[0])} (${starBest[1]})`);
          const runner = Object.entries(st.escapes).sort((p, q) => q[1] - p[1])[0];
          if (runner) lines.push(`Se escapó: ${runner[0] === myId ? "tú" : displayName(st, runner[0])}${runner[1] > 1 ? ` ×${runner[1]}` : ""}`);
          for (const [id, n] of Object.entries(st.bitten)) lines.push(`Señuelo mordido: ${id === myId ? "el tuyo" : displayName(st, id)}${n > 1 ? ` ×${n}` : ""}`);
        }
        const mineWin = st.winner === "seeker" ? st.seeker === myId : st.hiders.includes(myId) && !st.caught[myId];
        setHud({
          phase: reveal ? "over" : phase,
          secondsLeft,
          role,
          inBox: !!myActor && myActor.m.inBox >= 0,
          caught: meOut,
          blind,
          left,
          total: st.hiders.length,
          primary,
          secondary,
          points: st.points[myId] ?? 0,
          stars: st.stars[myId] ?? 0,
          warmth: sv ? sv.w : null,
          bet: meOut && running && phase === "seek" && !st.contagio ? { options: left, on: st.bets[myId] ?? null } : null,
          watching: !ids.includes(myId),
          reveal: reveal ? { title: winnerTitle, lines: lines.slice(0, 5), mine: mineWin } : null,
          exitHint,
          spotHint,
          hold,
          contagio: st.contagio && myActor?.seeker === true && myActor.id !== st.seeker,
          touch: touchRef.current,
        });
        if (pendingFeed.length) {
          const add = pendingFeed;
          pendingFeed = [];
          setFeed((f) => [...f, ...add].slice(-3));
          for (const item of add) setTimeout(() => setFeed((f) => f.filter((x) => x.key !== item.key)), FEED_MS);
        }
      }
    };

    // The audience's emotes (rate-limited).
    let lastEmote = 0;
    emoteRef.current = (i: number) => {
      const st = stateRef.current;
      const now = serverNow();
      const out = !!st.caught[myId] && !isSeeking(st, myId, now);
      const inRound = cast(st).includes(myId) && !out;
      if (inRound || st.status !== "playing") return;
      if (now - lastEmote < 1200) return;
      lastEmote = now;
      sendFx(roomId, gameNo, { k: "e", by: myId, e: i, at: now });
    };

    raf = requestAnimationFrame(frame);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      unsubPoses();
      unsubBoxes();
      unsubStars();
      unsubFx();
      myPose.close();
      scene3d?.dispose();
      setChase(false);
      emoteRef.current = () => {};
    };
  }, [roomId, gameNo, myId, view, shadows]);

  return (
    <div ref={wrapRef} className="relative flex-1 touch-none select-none overflow-hidden bg-[#1E1830]" onContextMenu={(e) => e.preventDefault()}>
      <canvas key={`${view}-${shadows}`} ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <div ref={joyRef} className="pointer-events-none absolute left-0 top-0 hidden" style={{ width: JOY_R * 2, height: JOY_R * 2 }}>
        <div className="absolute inset-0 rounded-full bg-white/10 ring-2 ring-white/30" />
        <div ref={knobRef} className="absolute left-0 top-0 h-11 w-11 rounded-full bg-white/50" />
      </div>
      <Hud
        hud={hud}
        feed={feed}
        floaters={floaters}
        onPrimary={() => controlsRef.current.primary++}
        onHold={(on) => (controlsRef.current.holding = on)}
        onSecondary={() => controlsRef.current.secondary++}
        onEmote={(i) => emoteRef.current(i)}
        onBet={(id) => placeBet(roomId, gameNo, myId, id).catch(console.error)}
      />
      {confetti && <Confetti />}
    </div>
  );
}

