"use client";

import TvModeButton from "@/components/TvModeButton";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Bot, Smartphone, Volume2, VolumeX, X } from "lucide-react";
import { isFirebaseConfigured } from "@/lib/firebase";
import {
  COUNTDOWN_MS,
  getEmpujonesMeta,
  isBot,
  normalizeMeta,
  playAgain,
  playerInfo,
  playersIn,
  startMatch,
  subscribeEmpujones,
  subscribePads,
  type EmpujonesMeta,
  type EmpujonesState,
  type PadWire,
} from "@/lib/empujonesRoom";
import { SHRINK_FROM, SINK_FROM, type PadInput } from "@/lib/empujones";
import { runIsland } from "@/components/empujones/island";
import { subscribePresence, type PresenceMap } from "@/lib/presence";
import { roomPath } from "@/lib/games";
import RoomQR from "@/components/RoomQR";
import { backToWaiting, watchRoomMeta } from "@/lib/roomSettings";
import { installUnlock, isMuted, setMuted, subscribeMuted } from "@/lib/sfx";
import { useServerNow } from "@/hooks/useServerNow";
import { useCountdownTicks } from "@/hooks/useSound";
import { useWakeLock } from "@/components/carreras/Controller";
import FirebaseSetupNotice from "@/components/FirebaseSetupNotice";
import FullscreenButton from "@/components/FullscreenButton";
import GameResults, { rankFrom } from "@/components/Results";
import { TaloMark } from "@/components/TaloLogo";
import { RoomLoading, RoomNotFound, RoomError } from "@/components/RoomStatus";
import { PRIMARY_BUTTON } from "@/components/ui";

/**
 * Empujones' big screen (a computer on a TV or projector). It never joins
 * the room as a player: it runs the island for everyone from the phones'
 * inputs (and the bots), draws it, decides who fell and reports each
 * round's winner. While waiting, whoever is in can already move their talo
 * around to try the controls (falling just puts you back).
 */

type Status = "loading" | "not-found" | "ready" | "error";
const noSubscribe = () => () => {};

/** Keyboard on the screen itself, to try it without phones: the first two people in. */
const KEYS = [
  { up: ["w", "W"], down: ["s", "S"], left: ["a", "A"], right: ["d", "D"], dash: [" "], brace: ["Shift"] },
  { up: ["ArrowUp"], down: ["ArrowDown"], left: ["ArrowLeft"], right: ["ArrowRight"], dash: ["l", "L", "Enter"], brace: ["k", "K"] },
];

interface Note {
  id: number;
  text: string;
  color: string;
  at: number;
}

export default function EmpujonesScreen({ roomId }: { roomId: string }) {
  const router = useRouter();
  const configured = isFirebaseConfigured();
  const [status, setStatus] = useState<Status>("loading");
  const [meta, setMeta] = useState<EmpujonesMeta | null>(null);
  const [state, setState] = useState<EmpujonesState | null>(null);
  const [presence, setPresence] = useState<PresenceMap>({});
  const [alive, setAlive] = useState(0);
  const [feed, setFeed] = useState<Note[]>([]);
  const muted = useSyncExternalStore(subscribeMuted, isMuted, () => false);
  useWakeLock();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef<EmpujonesState | null>(null);
  const presenceRef = useRef<PresenceMap>({});
  const padsRef = useRef<Record<string, PadWire>>({});
  const keysRef = useRef(new Set<string>());

  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    presenceRef.current = presence;
  }, [presence]);
  useEffect(() => installUnlock(), []);

  useEffect(() => {
    if (!configured) return;
    let cancelled = false;
    const unsubs: (() => void)[] = [];
    const unsubMeta = watchRoomMeta<NonNullable<Awaited<ReturnType<typeof getEmpujonesMeta>>>>(
      roomId,
      (raw) => {
        if (cancelled) return;
        if (!raw) return setStatus("not-found");
        if (raw.game !== "empujones") return router.replace(`/sala/${roomId}`);
        setMeta(normalizeMeta(raw));
        if (unsubs.length) return;
        unsubs.push(
          subscribeEmpujones(roomId, setState),
          subscribePresence(roomId, setPresence),
          subscribePads(roomId, (p) => {
            padsRef.current = p;
          })
        );
        setStatus("ready");
      },
      (err) => {
        console.error(err);
        if (!cancelled) setStatus("error");
      }
    );
    return () => {
      cancelled = true;
      unsubMeta();
      unsubs.forEach((u) => u());
    };
  }, [configured, roomId, router]);

  useEffect(() => {
    const keys = keysRef.current;
    const down = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      keys.add(e.key);
      if (e.key.startsWith("Arrow") || e.key === " ") e.preventDefault();
    };
    const up = (e: KeyboardEvent) => keys.delete(e.key);
    const clear = () => keys.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
    };
  }, []);

  // The island loop: fixed-step physics, then a draw, every frame.
  const ready = status === "ready" && !!state;
  // In a room played on the phones, a host phone runs the island: this screen only watches it.
  const watchOnly = meta?.view === "celular";
  useEffect(() => {
    if (!ready || !canvasRef.current) return;
    let noteId = 0;
    const keyDash: Record<number, boolean> = {};
    /** Keyboard pads for the first two people, if they're pressing something. */
    const keyInput = (s: EmpujonesState, id: string): PadInput | null => {
      const people = (s.status === "waiting" ? playersIn(s, Object.keys(presenceRef.current)) : s.roster).filter((p) => !isBot(p));
      const slot = people.indexOf(id);
      const k = KEYS[slot];
      if (!k) return null;
      const keys = keysRef.current;
      const has = (l: string[]) => l.some((key) => keys.has(key));
      const x = (has(k.right) ? 1 : 0) - (has(k.left) ? 1 : 0);
      const y = (has(k.down) ? 1 : 0) - (has(k.up) ? 1 : 0);
      const dashNow = has(k.dash);
      const dash = dashNow && !keyDash[slot];
      keyDash[slot] = dashNow;
      if (!x && !y && !dashNow && !has(k.brace)) return null;
      const n = Math.hypot(x, y) || 1;
      return { x: x / n, y: y / n, dash, brace: has(k.brace) };
    };
    return runIsland({
      canvas: canvasRef.current,
      roomId,
      role: watchOnly ? "view" : "screen",
      myId: "",
      state: () => stateRef.current,
      presence: () => presenceRef.current,
      pads: () => padsRef.current,
      keyInput,
      onAlive: setAlive,
      onNote: (text, color) => {
        const n = { id: ++noteId, text, color, at: Date.now() };
        setFeed((f) => [...f.slice(-3), n]);
        setTimeout(() => setFeed((f) => f.filter((x) => x.id !== n.id)), 3500);
      },
    });
  }, [ready, roomId, watchOnly]);

  const now = useServerNow(state?.status === "playing", 100);
  const playing = state?.status === "playing";
  const left = playing && now ? Math.ceil((state.startedAt - now) / 1000) : 0;
  const counting = playing && left > 0 && left <= COUNTDOWN_MS / 1000;
  const between = playing && !!now && now < state.startedAt - COUNTDOWN_MS && state.lastRound === state.round - 1;
  const roundT = playing && now ? (now - state.startedAt) / 1000 : 0;
  useCountdownTicks(counting ? left : null, 3);

  if (!configured) return <FirebaseSetupNotice />;
  const chip = "pointer-events-auto flex items-center gap-1.5 rounded-xl bg-black/60 px-3 py-2 text-sm font-bold text-white hover:bg-black/75";

  return (
    <div className="fixed inset-0 overflow-hidden bg-[#2D5BFF] text-white">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

      {status === "loading" && <RoomLoading text="Inflando la isla…" />}
      {status === "not-found" && <RoomNotFound />}
      {status === "error" && <RoomError message="No se pudo cargar la sala." />}

      {status === "ready" && state && meta && (
        <>
          {/* Over everything else (the join card and the results take the whole height). */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-3 p-4">
            <div className="flex flex-col items-start gap-2">
              <div className="pointer-events-auto flex items-center gap-1 rounded-xl bg-black/60 p-1">
                <Link href="/" className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-bold text-white hover:bg-white/10">
                  <ArrowLeft className="h-4 w-4" />
                  <TaloMark className="h-6 w-6" />
                  Inicio
                </Link>
                <span className="px-2 font-code text-lg font-bold tracking-widest text-talo-hero">{roomId}</span>
              </div>
              {/* For whoever arrives mid-match. */}
              {state.status !== "waiting" && <RoomQR game="empujones" roomId={roomId} className="h-24 w-24" />}
            </div>
            {state.status !== "waiting" && <Scoreboard state={state} presence={presence} alive={playing ? alive : null} />}
            <div className="flex gap-2">
              <button onClick={() => setMuted(!muted)} className={chip} aria-label={muted ? "Activar sonido" : "Silenciar"}>
                {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
              </button>
              {playing && (
                <button onClick={() => backToWaiting(roomId, "empujones/state", state.gameNo).catch(console.error)} className={chip} aria-label="Terminar la partida" title="Terminar la partida">
                  <X className="h-5 w-5" />
                </button>
              )}
              <TvModeButton className={chip} />
              <FullscreenButton className={chip} iconClassName="h-5 w-5" />
            </div>
          </div>

          {state.status === "waiting" && <JoinCard roomId={roomId} meta={meta} state={state} presence={presence} />}

          {counting && (
            <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-4">
              <span className="rounded-2xl bg-black/60 px-6 py-2 font-display text-3xl">Ronda {state.round + 1}</span>
              <span key={left} className="animate-celebration-in font-display text-[24vmin] leading-none drop-shadow-[0_6px_0_rgba(0,0,0,0.35)]">
                {left}
              </span>
            </div>
          )}

          {between && <RoundBanner state={state} />}

          {playing && !counting && !between && roundT > SHRINK_FROM && roundT < SHRINK_FROM + 2.5 && <Callout text="¡La isla se achica!" />}
          {playing && !counting && !between && roundT > SINK_FROM && roundT < SINK_FROM + 2.5 && <Callout text="¡Se hunde!" />}

          {feed.length > 0 && (
            <div className="pointer-events-none absolute bottom-4 right-4 z-10 flex flex-col items-end gap-2">
              {feed.map((n) => (
                <span key={n.id} className="animate-celebration-in flex items-center gap-2 rounded-2xl bg-black/65 px-4 py-2 text-xl font-bold">
                  <span className="h-4 w-4 rounded-full" style={{ background: n.color }} />
                  {n.text}
                </span>
              ))}
            </div>
          )}

          {state.status === "finished" && (
            <div className="absolute inset-0 z-10 flex items-center justify-center overflow-y-auto bg-black/30 p-6">
              <div className="w-full max-w-lg">
                <GameResults
                  ranking={rankFrom(Object.fromEntries(state.roster.map((id) => [id, playerInfo(state, id)])), state.score, state.roster)}
                  myId=""
                  unit="rondas"
                  celebrate
                  actions={
                    <>
                      <button onClick={() => playAgain(roomId, state.gameNo, Object.keys(presence)).catch(console.error)} className={`w-full text-lg ${PRIMARY_BUTTON}`}>
                        Otra partida
                      </button>
                      <button
                        onClick={() => backToWaiting(roomId, "empujones/state", state.gameNo).catch(console.error)}
                        className="w-full rounded-xl bg-white/10 py-3 text-base font-bold text-white hover:bg-white/15"
                      >
                        Volver a la sala (cambiar bots o rondas)
                      </button>
                    </>
                  }
                />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Callout({ text }: { text: string }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-24 z-10 flex justify-center">
      <span className="animate-celebration-in rounded-2xl bg-[#FF5FA2] px-6 py-3 font-display text-4xl text-talo-ink">{text}</span>
    </div>
  );
}

function RoundBanner({ state }: { state: EmpujonesState }) {
  const w = state.lastWinner;
  const info = w ? playerInfo(state, w) : null;
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/25">
      <div className="animate-celebration-in flex flex-col items-center gap-2 rounded-3xl bg-talo-ink/90 px-10 py-7 text-center">
        <p className="text-xl font-bold text-white/60">Ronda {state.lastRound + 1}</p>
        {info ? (
          <p className="flex items-center gap-3 font-display text-6xl">
            <span className="h-10 w-10 rounded-full" style={{ background: info.color }} />
            ¡Para {info.name}!
          </p>
        ) : (
          <p className="font-display text-5xl">¡Se cayeron todos!</p>
        )}
        <p className="text-lg text-white/60">
          {info ? `Lleva ${state.score[w] ?? 0} de ${state.target}` : "Nadie suma"} · ahora la ronda {state.round + 1}
        </p>
      </div>
    </div>
  );
}

/** Everyone in the match with the rounds they won (pips toward the target). */
function Scoreboard({ state, presence, alive }: { state: EmpujonesState; presence: PresenceMap; alive: number | null }) {
  return (
    <div className="flex max-w-[60vw] flex-col items-center gap-2">
      <div className="flex flex-wrap justify-center gap-1.5">
        {state.roster.map((id) => {
          const info = playerInfo(state, id);
          const won = state.score[id] ?? 0;
          const gone = !isBot(id) && !(id in presence);
          return (
            <span key={id} className={`flex items-center gap-2 rounded-xl bg-black/60 px-3 py-1.5 text-base font-bold ${gone ? "opacity-50" : ""}`}>
              <span className="h-3.5 w-3.5 rounded-full" style={{ background: info.color }} />
              <span className="max-w-32 truncate">{info.name}</span>
              <span className="flex gap-0.5">
                {Array.from({ length: state.target }, (_, i) => (
                  <span key={i} className={`h-2.5 w-2.5 rounded-full ${i < won ? "bg-talo-hero" : "bg-white/20"}`} />
                ))}
              </span>
            </span>
          );
        })}
      </div>
      {alive !== null && (
        <span className="rounded-xl bg-black/60 px-4 py-1 font-display text-xl">
          Ronda {state.round + 1} · quedan {alive}
        </span>
      )}
    </div>
  );
}

function JoinCard({ roomId, meta, state, presence }: { roomId: string; meta: EmpujonesMeta; state: EmpujonesState; presence: PresenceMap }) {
  const host = useSyncExternalStore(noSubscribe, () => window.location.host, () => "");
  const ring = playersIn(state, Object.keys(presence));
  const [busy, setBusy] = useState(false);
  return (
    <div className="absolute inset-y-0 left-0 z-10 flex w-full items-center overflow-y-auto p-4 pt-20 sm:p-8 sm:pt-20 lg:w-[42%]">
      <div className="flex w-full flex-col gap-5 rounded-3xl bg-talo-ink/90 p-6 sm:p-8">
        <div className="flex items-center gap-3 text-white/80">
          <Smartphone className="h-7 w-7 text-talo-hero" />
          <p className="text-xl font-bold">Entra desde tu celular</p>
        </div>
        <div className="flex items-center gap-5">
          <RoomQR game="empujones" roomId={roomId} className="h-40 w-40 shrink-0 sm:h-48 sm:w-48" />
          <p className="text-lg text-white/80">Escanéalo con la cámara del celular y entras directo a la sala.</p>
        </div>
        <div>
          <p className="mb-1 text-sm text-white/50">O escribe esta dirección:</p>
          <p className="break-all font-code text-base text-white/60 sm:text-xl">
            {host}
            {roomPath("empujones", "")}
            <span className="text-talo-hero">{roomId}</span>
          </p>
          <p className="mt-2 font-code text-6xl font-bold tracking-[0.15em] text-talo-hero sm:text-7xl">{roomId}</p>
          <p className="mt-1 text-sm text-white/50">o en la página de Talo: «¿Te invitaron?» y este código</p>
        </div>
        <div>
          <p className="mb-2 text-sm font-bold text-white/50">
            {ring.length ? `En la isla (${ring.length})` : "Todavía no entró nadie"}
            {meta.bots > 0 && ` · más ${meta.bots} ${meta.bots === 1 ? "bot" : "bots"}`}
          </p>
          <div className="flex flex-wrap gap-2">
            {ring.map((id) => (
              <span key={id} className="flex items-center gap-2 rounded-full bg-white/[0.08] px-3 py-1.5 text-lg font-bold">
                <span className="h-4 w-4 rounded-full" style={{ background: playerInfo(state, id).color }} />
                {playerInfo(state, id).name}
              </span>
            ))}
            {meta.bots > 0 && (
              <span className="flex items-center gap-2 rounded-full bg-white/[0.04] px-3 py-1.5 text-lg text-white/50">
                <Bot className="h-4 w-4" /> ×{meta.bots}
              </span>
            )}
          </div>
        </div>
        <button
          disabled={!ring.length || busy}
          onClick={() => {
            setBusy(true);
            startMatch(roomId, Object.keys(presence))
              .catch(console.error)
              .finally(() => setBusy(false));
          }}
          className={`w-full text-lg ${PRIMARY_BUTTON}`}
        >
          {ring.length ? "¡Empezar!" : "Esperando jugadores…"}
        </button>
        <p className="text-sm text-white/50">
          Mientras esperan, cada uno ya puede mover su talo desde el celular. Gana el primero en ganar {meta.target} rondas. Para probar sin
          celulares: WASD + espacio, o flechas + L.
        </p>
      </div>
    </div>
  );
}
