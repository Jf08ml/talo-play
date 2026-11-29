"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { isFirebaseConfigured } from "@/lib/firebase";
import { subscribePresence, type PresenceMap } from "@/lib/presence";
import { watchRoomMeta } from "@/lib/roomSettings";
import { installUnlock, isMuted, playSound, setMuted, subscribeMuted } from "@/lib/sfx";
import { useServerNow } from "@/hooks/useServerNow";
import { PATTERNS, VARIANTS, callLine } from "@/lib/bingo";
import {
  missingWith,
  nextBallAt,
  normalizeMeta,
  playAgain,
  playerInfo,
  podiumScores,
  startBingo,
  subscribeBingo,
  subscribeMarks,
  type BingoMeta,
  type BingoState,
  type MarksSnap,
} from "@/lib/bingoRoom";
import { calmClass, speak, useBingoPrefs } from "@/components/bingo/prefs";
import { winnersTitle } from "@/lib/bingoSolo";
import { Ball, ClockRing, Drum, Locutor, PatternMap, TableStrip, type Seat } from "@/components/bingo/parts";
import { useBingoClock } from "@/components/bingo/RoomGame";
import RoomQR from "@/components/RoomQR";
import GameResults, { Confetti } from "@/components/Results";
import FirebaseSetupNotice from "@/components/FirebaseSetupNotice";
import { RoomLoading, RoomNotFound } from "@/components/RoomStatus";
import { Talo } from "@/components/Talo";
import { playerTalo } from "@/lib/talos";
import { PRIMARY_BUTTON } from "@/components/ui";

/**
 * Fiesta presencial (Bingo Talo's big screen): the drum, the caller with a
 * giant ball, the table and the QR for everyone at the party; each phone
 * enters by the QR and plays its own card. The screen never joins the
 * room's presence (it isn't a player); it keeps the clock going like any
 * client, and the phones run the bots.
 */
/** Everyone's marks of the round (the table's «¡A 1!» and the podium's points). */
function useMarks(roomId: string, gameNo: number) {
  const [marks, setMarks] = useState<Record<string, MarksSnap>>({});
  useEffect(() => subscribeMarks(roomId, gameNo, setMarks), [roomId, gameNo]);
  return marks;
}

export default function ScreenClient({ roomId }: { roomId: string }) {
  const configured = isFirebaseConfigured();
  const [meta, setMeta] = useState<BingoMeta | null>(null);
  const [state, setState] = useState<BingoState | null>(null);
  const [presence, setPresence] = useState<PresenceMap>({});
  const [status, setStatus] = useState<"loading" | "ready" | "not-found">("loading");
  const muted = useSyncExternalStore(subscribeMuted, isMuted, () => false);

  useEffect(() => installUnlock(), []);
  useEffect(() => {
    if (!configured) return;
    let unsub: (() => void) | undefined;
    const unsubMeta = watchRoomMeta<Partial<BingoMeta>>(
      roomId,
      (raw) => {
        if (!raw || raw.game !== "bingo") return setStatus("not-found");
        setMeta(normalizeMeta(raw));
        unsub ??= subscribeBingo(roomId, setState);
        setStatus("ready");
      },
      () => setStatus("not-found")
    );
    const unsubPresence = subscribePresence(roomId, setPresence);
    return () => {
      unsubMeta();
      unsub?.();
      unsubPresence();
    };
  }, [configured, roomId]);

  const prefs = useBingoPrefs();
  const roundMarks = useMarks(roomId, state?.gameNo ?? 0);

  if (!configured) return <FirebaseSetupNotice />;
  if (status === "not-found") return <RoomNotFound />;
  if (!state || !meta) return <RoomLoading text="Preparando la pantalla grande…" />;

  const connected = Object.keys(presence);
  const podium = podiumScores(state, roundMarks);
  const finalRanking = state.roster.map((id) => ({ id, ...playerInfo(state, id), score: podium[id] ?? 0 })).sort((a, b) => Number(state.winners.includes(b.id)) - Number(state.winners.includes(a.id)) || b.score - a.score);
  return (
    <div className={`flex min-h-dvh flex-col bg-talo-ink text-white ${calmClass(prefs)}`}>
      <div className="flex items-center gap-3 px-6 py-4">
        <span className="font-display text-2xl text-talo-hero">Bingo Talo</span>
        <span className="rounded-xl bg-white/10 px-3 py-1 font-code text-xl tracking-[0.3em]">{roomId}</span>
        <span className="flex-1" />
        <button
          onClick={() => setMuted(!muted)}
          aria-label={muted ? "Activar el sonido" : "Silenciar"}
          className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/10 hover:bg-white/20"
        >
          {muted ? <VolumeX className="h-6 w-6" /> : <Volume2 className="h-6 w-6" />}
        </button>
      </div>
      {state.status === "waiting" && <Waiting roomId={roomId} meta={meta} state={state} presence={presence} onStart={() => startBingo(roomId, meta, connected)} />}
      {state.status === "playing" && <Stage roomId={roomId} state={state} marks={roundMarks} calm={prefs.reduceMotion} />}
      {state.status === "finished" && (
        <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-4 p-6">
          <GameResults
            ranking={finalRanking}
            myId=""
            title={winnersTitle(state.winners.map((id) => playerInfo(state, id).name))}
            celebrate={state.winners.length > 0}
            actions={
              <button onClick={() => playAgain(roomId, state.gameNo, meta, connected)} className={`w-full ${PRIMARY_BUTTON}`}>
                ¡Otra ronda!
              </button>
            }
          />
          <div className="flex items-center gap-4 rounded-3xl bg-white p-3 text-talo-ink">
            <RoomQR game="bingo" roomId={roomId} className="h-28 w-28" />
            <p className="max-w-[16rem] text-sm font-bold">¿Llegó alguien? Que escanee el código y entra en la próxima ronda.</p>
          </div>
        </div>
      )}
    </div>
  );
}

function Waiting({ roomId, meta, state, presence, onStart }: { roomId: string; meta: BingoMeta; state: BingoState; presence: PresenceMap; onStart: () => void }) {
  const here = Object.keys(presence).filter((id) => state.players[id]);
  return (
    <div className="mx-auto grid w-full max-w-6xl flex-1 items-center gap-10 p-8 md:grid-cols-2">
      <div className="flex flex-col items-center gap-5 rounded-[32px] bg-white p-8 text-center text-talo-ink">
        <p className="font-display text-4xl">¡Escanea y juega!</p>
        <RoomQR game="bingo" roomId={roomId} className="h-72 w-72" />
        <p className="text-lg font-bold">
          O entra a <span className="font-code">taloplay.com</span> y escribe el código <span className="font-code tracking-widest">{roomId}</span>
        </p>
      </div>
      <div className="flex flex-col gap-6">
        <div>
          <p className="font-display text-5xl">Fiesta presencial</p>
          <p className="mt-2 text-xl text-white/70">
            Cada uno juega su cartón desde el celular; la tómbola y el locutor van aquí.
          </p>
          <p className="mt-3 flex items-center gap-3 text-lg font-bold">
            <PatternMap pattern={meta.pattern} variant={meta.variant} size={40} />
            {meta.mode === "fiesta" ? "Fiesta Talo · " : ""}
            {VARIANTS[meta.variant].label}
            {meta.variant === "clasico" ? ` · ${PATTERNS[meta.pattern].label}` : ""} · una bola cada {meta.speed} s
            {(meta.cards ?? 1) > 1 ? ` · ${meta.cards} cartones cada uno` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-4">
          {here.length ? (
            here.map((id, i) => (
              <div key={id} className="flex w-24 flex-col items-center gap-1">
                <span className="talo-hop" style={{ animationDelay: `${i * 0.15}s` }}>
                  <Talo {...playerTalo(id, state.players[id].color, 60)} expr="contento" />
                </span>
                <span className="w-full truncate text-center font-bold">{state.players[id].name}</span>
              </div>
            ))
          ) : (
            <p className="text-lg text-white/50">Todavía no entró nadie…</p>
          )}
        </div>
        <button onClick={onStart} disabled={!here.length} className={`${PRIMARY_BUTTON} min-h-16 text-2xl`}>
          ¡Empezar!
        </button>
      </div>
    </div>
  );
}

/** The round for the whole room: big caller and ball, last balls, the table, a small QR. */
function Stage({ roomId, state, marks, calm }: { roomId: string; state: BingoState; marks: Record<string, MarksSnap>; calm: boolean }) {
  const now = useServerNow(true, 150);
  const [line, setLine] = useState("¡Bienvenidos a Bingo Talo!");
  const [brindis, setBrindis] = useState(false);
  const seen = useRef(-1);
  useBingoClock(roomId, state);

  // «¡Brindis Talo!» a moment after the first right BINGO.
  const won = state.winners.length > 0;
  useEffect(() => {
    if (!won) return;
    playSound("fanfare");
    const t = window.setTimeout(() => {
      playSound("clink");
      setBrindis(true);
    }, 1400);
    return () => {
      window.clearTimeout(t);
      setBrindis(false);
    };
  }, [won]);

  // The caller speaks each ball (the screen is where the party listens).
  useEffect(() => {
    const n = state.balls.length;
    if (seen.current === n) return;
    const first = seen.current < 0;
    seen.current = n;
    const last = state.balls[n - 1];
    if (first || !last) return;
    playSound("drum");
    const text = callLine(state.variant, last, n);
    setLine(text);
    // The screen is where the party listens: it always speaks (unless muted).
    if (!isMuted()) speak(text);
  }, [state.balls, state.variant]);

  const last = state.balls[state.balls.length - 1];
  const recent = state.balls.slice(-9, -1).reverse();
  const checking = state.winners.length > 0;
  const counting = state.startedAt > now ? Math.ceil((state.startedAt - now) / 1000) : 0;
  const seats: Seat[] = state.roster.map((id, i) => {
    const info = playerInfo(state, id);
    const miss = missingWith(state, id, marks[id]?.cards);
    return {
      id,
      name: info.name,
      color: info.color,
      bot: state.bots[id] ? "bot" : null,
      missing: miss,
      expr: checking ? (state.winners.includes(id) ? "ganador" : "contento") : miss === 1 ? "sorprendido" : "pensando",
      hop: false,
      shake: false,
      bubble: checking && state.winners.includes(id) ? { key: 1, text: "¡BINGO!", tone: "good" } : null,
      blink: i * 0.6,
    };
  });
  return (
    <div className="relative mx-auto grid w-full max-w-7xl flex-1 gap-6 p-6 lg:grid-cols-[1.3fr_1fr]">
      <div className="flex flex-col items-center justify-center gap-6 rounded-[32px] bg-[#1c1c1c] p-6 ring-1 ring-white/10">
        <div className="flex w-full items-center gap-4">
          <Locutor size={90} talking={!!last && now - state.lastAt < 1500} />
          <p className="min-w-0 flex-1 rounded-3xl bg-white px-6 py-4 font-display text-3xl text-talo-ink">{line}</p>
        </div>
        <div className="flex items-center gap-10">
          <Drum spinKey={state.balls.length} size={180} />
          {last ? (
            <span key={last} className="animate-ball-out">
              <Ball variant={state.variant} ball={last} size={280} />
            </span>
          ) : (
            <span className="flex h-[280px] w-[280px] items-center justify-center rounded-full border-4 border-dashed border-white/25 text-2xl font-bold text-white/50">Ya empieza</span>
          )}
          <div className="flex flex-col items-center gap-2">
            <span className="scale-150">
              <ClockRing left={checking || counting ? 0 : Math.max(0, nextBallAt(state) - now)} total={state.speed * 1000} />
            </span>
            <span className="mt-4 text-lg font-bold text-white/60">
              {state.balls.length}/{VARIANTS[state.variant].balls}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          {recent.map((b) => (
            <Ball key={b} variant={state.variant} ball={b} size={64} />
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-6">
        <div className="flex items-center gap-4 rounded-[28px] bg-[#1c1c1c] p-5 ring-1 ring-white/10">
          <PatternMap pattern={state.pattern} variant={state.variant} size={110} />
          <div>
            <p className="text-sm font-bold uppercase tracking-wide text-white/50">Para ganar</p>
            <p className="font-display text-4xl">{state.variant === "clasico" ? PATTERNS[state.pattern].label : "Cartón lleno"}</p>
            <p className="mt-1 text-white/60">{PATTERNS[state.pattern].hint}</p>
          </div>
        </div>
        <TableStrip seats={seats} myId="" wide playing={!checking && !counting} />
        <div className="mt-auto flex items-center gap-4 self-end rounded-3xl bg-white p-3 text-talo-ink">
          <RoomQR game="bingo" roomId={roomId} className="h-24 w-24" />
          <p className="max-w-[10rem] text-sm font-bold">Escanea para jugar en la próxima ronda</p>
        </div>
      </div>
      {counting > 0 && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-black/40">
          <span key={counting} className="animate-celebration-in font-display text-[16rem] leading-none text-talo-hero [text-shadow:0_10px_0_#111]">
            {counting}
          </span>
        </div>
      )}
      {checking && (
        <>
          <div className="pointer-events-none fixed inset-x-0 top-1/3 z-40 flex justify-center">
            <span className="animate-celebration-in rounded-[32px] border-4 border-talo-ink bg-talo-hero px-10 py-5 font-display text-6xl text-talo-ink">
              {brindis ? "¡Brindis Talo!" : `¡BINGO de ${state.winners.map((w) => playerInfo(state, w).name).join(" y ")}!`}
            </span>
          </div>
          {!calm && <Confetti />}
        </>
      )}
    </div>
  );
}
