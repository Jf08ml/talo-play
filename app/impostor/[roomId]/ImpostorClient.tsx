"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { isFirebaseConfigured } from "@/lib/firebase";
import {
  CLUE_SECONDS,
  GUESS_SECONDS,
  MAX_CLUE_LENGTH,
  MIN_PLAYERS,
  REVEAL_MS,
  aliveOf,
  askToVote,
  canAskToVote,
  castVote,
  clueProblem,
  continueRound,
  decideVote,
  decisionCount,
  everyoneDecided,
  everyoneToVote,
  getImpostorMeta,
  giveClue,
  guessMatches,
  guessTimeout,
  impostorsLeft,
  joinImpostor,
  lapOf,
  nextRound,
  normalizeMeta,
  secretFor,
  settlePhase,
  speakerFor,
  startImpostor,
  submitGuess,
  subscribeImpostor,
  type Decision,
  type Elim,
  type ImpostorMeta,
  type ImpostorState,
} from "@/lib/impostor";
import { IMPOSTOR_CATEGORIES } from "@/lib/impostorWords";
import type { PresenceMap } from "@/lib/presence";
import { useClientIdentity } from "@/hooks/useClientIdentity";
import { useRoomPresence } from "@/hooks/useRoomPresence";
import { useServerNow } from "@/hooks/useServerNow";
import NamePrompt from "@/components/NamePrompt";
import WaitingRoom from "@/components/WaitingRoom";
import PlayerBadges from "@/components/PlayerBadges";
import RoomHeader from "@/components/RoomHeader";
import FirebaseSetupNotice from "@/components/FirebaseSetupNotice";
import { RoomLoading, RoomNotFound, RoomError } from "@/components/RoomStatus";
import { BackToRoomButton, RoomSettingsEditor, type RawMeta } from "@/components/RoomSettings";
import { watchRoomMeta } from "@/lib/roomSettings";
import { SETTINGS } from "../settings";
import { PRIMARY_BUTTON, TEXT_INPUT } from "@/components/ui";
import { Check, Eye, EyeOff, Heart, HeartCrack, VenetianMask } from "lucide-react";
import { Talo, type TaloExpr } from "@/components/Talo";
import { playerTalo } from "@/lib/talos";
import { Confetti } from "@/components/Results";
import { playSound } from "@/lib/sfx";
import { useTurnAlert } from "@/hooks/useTurnAlert";
import { useSoundOn } from "@/hooks/useSound";
import { useAwardMatch } from "@/hooks/useAwardMatch";

type Status = "loading" | "not-found" | "ready" | "error";
type Config = Required<Pick<ImpostorMeta, "categories" | "clueMode" | "impostorHint" | "lastChance">> & { hostId: string };

export default function ImpostorClient({ roomId }: { roomId: string }) {
  const identity = useClientIdentity();
  const router = useRouter();
  const configured = isFirebaseConfigured();
  const [status, setStatus] = useState<Status>("loading");
  const [roomMeta, setRoomMeta] = useState<RawMeta | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [state, setState] = useState<ImpostorState | null>(null);
  useSoundOn(state?.status, "flip");

  const myId = identity.clientId;
  const me = myId && identity.name ? { clientId: myId, name: identity.name, color: identity.color } : null;
  const presence = useRoomPresence(roomId, status === "ready" ? me : null);
  // Presence starts empty: only trust "X isn't here" once I see myself in it.
  const presenceLoaded = !!myId && myId in presence;

  useEffect(() => {
    if (!configured || !identity.clientId || !identity.name) return;
    let cancelled = false;
    let unsub: (() => void) | undefined;

    const unsubMeta = watchRoomMeta<NonNullable<Awaited<ReturnType<typeof getImpostorMeta>>>>(
      roomId,
      (meta) => {
        if (cancelled) return;
        setRoomMeta(meta);
        if (!meta) return setStatus("not-found");
        if (meta.game !== "impostor") return router.replace(`/sala/${roomId}`);
        setConfig({ ...normalizeMeta(meta), hostId: meta.hostId ?? "" });
        unsub ??= subscribeImpostor(roomId, setState);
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
      unsub?.();
    };
  }, [configured, roomId, identity.clientId, identity.name, router]);

  const hasState = state !== null;
  useEffect(() => {
    if (!hasState || !identity.clientId || !identity.name) return;
    joinImpostor(roomId, identity.clientId, { name: identity.name, color: identity.color }).catch(console.error);
  }, [hasState, roomId, identity.clientId, identity.name, identity.color]);

  const phase = state?.status;
  const appClues = config?.clueMode === "app";
  // A clue turn, the caught impostor's try and the pause after a reveal have a clock;
  // «Adivinar» and «Revelar» are everyone's call.
  const timed = (phase === "clues" && appClues) || phase === "guess" || phase === "reveal";
  const now = useServerNow(timed);
  const phaseMs = phase === "clues" ? CLUE_SECONDS * 1000 : phase === "reveal" ? REVEAL_MS : GUESS_SECONDS * 1000;
  const deadline = (state?.phaseStartedAt ?? 0) + phaseMs;
  const expired = timed && now > 0 && now >= deadline;

  // Timeouts and absent players. Every client runs these; each transaction is
  // guarded by the round (and clue / reveal) number, so it applies only once.
  const roundNo = state?.roundNo ?? 0;
  const clueNo = state?.clues.length ?? 0;
  const elimNo = state?.elims.length ?? 0;
  const speaker = state ? speakerFor(state, clueNo) : "";
  const speakerGone = presenceLoaded && !!speaker && !(speaker in presence);
  const accused = state?.accused ?? "";
  const accusedGone = presenceLoaded && !!accused && !(accused in presence);
  useEffect(() => {
    if (phase === "clues" && appClues && (expired || speakerGone)) {
      giveClue(roomId, clueNo, speaker, "").catch(console.error);
    } else if (phase === "guess" && (expired || accusedGone)) guessTimeout(roomId, roundNo).catch(console.error);
    else if (phase === "reveal" && expired) continueRound(roomId, roundNo, elimNo).catch(console.error);
  }, [phase, appClues, expired, speakerGone, accusedGone, roomId, clueNo, speaker, roundNo, elimNo]);

  // Someone who hadn't agreed left: if everyone still here did, move on.
  const present = state && presenceLoaded ? aliveOf(state).filter((id) => id in presence) : [];
  const agreed =
    !!state &&
    ((phase === "clues" && everyoneToVote(state, present)) || (phase === "voting" && everyoneDecided(state, present)));
  useEffect(() => {
    if (agreed) settlePhase(roomId, roundNo, present).catch(console.error);
    // `present` is read when `agreed` turns true; it changes identity every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agreed, roomId, roundNo]);

  // Ranking: each round is a whole game (group vs impostors), so it's awarded when its result shows.
  // The seed joins the key because a room sent back to waiting starts again at the same round number.
  useAwardMatch(
    "impostor",
    roomId,
    `${state?.roundNo ?? 0}:${state?.seed ?? 0}`,
    state?.status === "result" && state.outcome && state.order.includes(myId)
      ? { place: state.impostors.includes(myId) === (state.outcome === "impostor") ? 1 : 2, players: 2 }
      : null
  );

  if (!configured) return <FirebaseSetupNotice />;

  const connected = state ? Object.keys(state.players).filter((id) => id in presence) : [];
  const secret = state && config ? secretFor(state.seed, config.categories) : null;
  const left = Math.max(0, deadline - now);
  const total = phaseMs;

  const categoriesLabel =
    config && config.categories.length < IMPOSTOR_CATEGORIES.length
      ? config.categories.map((c) => IMPOSTOR_CATEGORIES.find((x) => x.id === c)?.label).join(", ")
      : "todas las categorías";

  return (
    <div className="flex min-h-dvh flex-col">
      <RoomHeader
        game="impostor"
        roomId={roomId}
        chatLocked={
          (phase === "clues" || phase === "voting" || phase === "reveal" || phase === "guess") &&
          "El chat vuelve al terminar la ronda, así nadie le pasa la palabra al impostor."
        }
        right={status === "ready" && <PlayerBadges presence={presence} myClientId={myId} />}
      />

      <main className="relative flex flex-1 flex-col">
        {identity.clientId && !identity.name && (
          <NamePrompt onSubmit={identity.setName} submitLabel="Entrar a la sala" invitedTo="impostor" />
        )}

        {status === "loading" && <RoomLoading text="Repartiendo las cartas…" />}
        {status === "not-found" && <RoomNotFound />}
        {status === "error" && <RoomError message="No se pudo cargar la sala." />}

        {status === "ready" && state && config && state.status === "waiting" && (
          <div className="mx-auto w-full max-w-2xl p-4">
            <WaitingRoom
              game="impostor"
              roomId={roomId}
              hostId={config.hostId}
              players={Object.entries(state.players).map(([id, p]) => ({ id, ...p }))}
              presence={presence}
              myId={myId}
              summary={`${config.clueMode === "app" ? "Pistas en la app" : "Pistas en voz alta"} · ${categoriesLabel}${config.lastChance ? " · con última chance del impostor" : ""}`}
              settings={<RoomSettingsEditor settings={SETTINGS} roomId={roomId} meta={roomMeta} />}
              minToStart={MIN_PLAYERS}
              onStart={() => startImpostor(roomId, connected, config.lastChance)}
            />
          </div>
        )}

        {status === "ready" && state && config && secret && state.status !== "waiting" && (
          <Game
            roomId={roomId}
            state={state}
            myId={myId}
            presence={presence}
            word={secret.word}
            category={`${secret.emoji} ${secret.category}`}
            hint={config.impostorHint}
            lastChance={config.lastChance}
            appClues={appClues}
            left={left}
            total={total}
            connected={connected}
            hostId={config.hostId}
          />
        )}
      </main>
    </div>
  );
}

/** The shelf's color (Para la fiesta). */
const PINK = "#FF5FA2";
/** How long a reveal («Y era…») holds before showing who. */
const SUSPENSE_MS = 2200;

function nameOf(state: ImpostorState, id: string, myId: string): string {
  return id === myId ? "tú" : (state.players[id]?.name ?? "?");
}

const colorOf = (state: ImpostorState, id: string) => state.players[id]?.color ?? "#94a3b8";

function MiniTalo({ state, id, size = 20 }: { state: ImpostorState; id: string; size?: number }) {
  return <Talo {...playerTalo(id, colorOf(state, id), size)} className="shrink-0" />;
}

/**
 * Everything once the round is on: the phase bar, the table of talos (clues
 * as speech bubbles, votes by tapping a talo, each reveal), my card and the
 * phase's panel.
 */
function Game({
  roomId,
  state,
  myId,
  presence,
  word,
  category,
  hint,
  lastChance,
  appClues,
  left,
  total,
  connected,
  hostId,
}: {
  roomId: string;
  state: ImpostorState;
  myId: string;
  presence: PresenceMap;
  word: string;
  category: string;
  hint: boolean;
  lastChance: boolean;
  appClues: boolean;
  left: number;
  total: number;
  connected: string[];
  hostId: string;
}) {
  const inRound = state.order.includes(myId);
  const imOut = inRound && !!state.out[myId];
  const playing = inRound && !imOut;
  const last = state.elims[state.elims.length - 1];

  // Each reveal (and the result) holds a drumroll first, then shows who it was, everyone at once.
  const revealKey = state.status === "reveal" || state.status === "result" ? `${state.seed}:${state.roundNo}:${state.status}:${state.elims.length}` : "";
  const good = state.status === "result" ? state.outcome === "crew" : !!last?.imp;
  const [revealedKey, setRevealedKey] = useState("");
  useEffect(() => {
    if (!revealKey) return;
    const tick = window.setInterval(() => playSound("tick"), 240);
    const done = window.setTimeout(() => {
      window.clearInterval(tick);
      setRevealedKey(revealKey);
      playSound(good ? "good" : "bad");
    }, SUSPENSE_MS);
    return () => {
      window.clearInterval(tick);
      window.clearTimeout(done);
    };
  }, [revealKey, good]);
  const revealed = !!revealKey && revealedKey === revealKey;

  const present = aliveOf(state).filter((id) => id in presence);
  const vote = (id: string) => {
    castVote(roomId, state.roundNo, myId, id).catch(console.error);
    playSound("place");
  };

  const watchers = Object.keys(state.players).filter((id) => id in presence && !state.order.includes(id));
  const timed = (state.status === "clues" && appClues) || state.status === "guess";

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-3 p-3 sm:p-4">
      <PhaseBar state={state} left={timed ? left : null} total={total} />

      {!inRound && state.status !== "result" && (
        <p className="rounded-2xl bg-white/[0.06] px-4 py-2.5 text-center text-sm text-white/70">
          Llegaste con la ronda empezada: mira cómo juegan y entras en la próxima.
        </p>
      )}
      {imOut && state.status !== "result" && (
        <p className="rounded-2xl bg-white/[0.06] px-4 py-2.5 text-center text-sm text-white/70">
          Quedaste fuera de esta ronda: mira cómo sigue y no le cuentes nada a nadie.
        </p>
      )}

      <Table state={state} myId={myId} presence={presence} appClues={appClues} revealed={revealed} onVote={state.status === "voting" && playing ? vote : null} />

      {watchers.length > 0 && (
        <p className="flex flex-wrap items-center justify-center gap-1.5 text-xs text-white/45">
          Mirando:
          {watchers.map((id) => (
            <span key={id} className="flex items-center gap-1">
              <MiniTalo state={state} id={id} size={14} />
              {nameOf(state, id, myId)}
            </span>
          ))}
        </p>
      )}

      {inRound && state.status !== "result" && (
        <SecretCard
          key={`${state.seed}:${state.roundNo}`}
          isImpostor={state.impostors.includes(myId)}
          impostors={state.impostors.length}
          word={word}
          category={category}
          hint={hint}
        />
      )}

      {state.status === "clues" &&
        (appClues ? (
          <CluesPanel roomId={roomId} state={state} myId={myId} word={word} isImpostor={state.impostors.includes(myId)} />
        ) : (
          <SpokenClues state={state} myId={myId} />
        ))}

      {state.status === "clues" && (
        <AgreeBar
          state={state}
          myId={myId}
          present={present}
          marks={state.toVote}
          on={!!state.toVote[myId]}
          locked={!canAskToVote(state, appClues)}
          title={state.elims.length ? "¿Votan de nuevo o más pistas?" : "¿Listos para votar?"}
          lockedText="Primero, que cada uno dé su pista."
          offText={
            state.elims.length
              ? "Si ya sospechan de alguien, toquen «Adivinar» todos para votar otra vez. Si no, sigan dando pistas."
              : "Den las vueltas de pistas que quieran. Cuando sospeches de alguien, toca «Adivinar»: se vota cuando lo tocan todos."
          }
          onText="Listo: cuando lo toquen todos, empieza la votación. Puedes echarte atrás."
          button="Adivinar"
          onToggle={(on) => askToVote(roomId, state.roundNo, myId, on, present, appClues)}
        />
      )}

      {state.status === "voting" && <VotePanel state={state} myId={myId} />}
      {state.status === "voting" && (
        <DecideBar state={state} myId={myId} present={present} onDecide={(c) => decideVote(roomId, state.roundNo, myId, c, present)} />
      )}

      {state.status === "guess" && <GuessPanel roomId={roomId} state={state} myId={myId} word={word} />}

      {state.status === "reveal" && last && (
        <RevealPanel
          state={state}
          elim={last}
          myId={myId}
          revealed={revealed}
          left={left}
          canGoOn={playing}
          onGoOn={() => continueRound(roomId, state.roundNo, state.elims.length)}
        />
      )}

      {state.status === "result" && (
        <ResultPanel
          state={state}
          myId={myId}
          word={word}
          revealed={revealed}
          canNext={connected.length >= MIN_PLAYERS}
          onNext={() => nextRound(roomId, state.roundNo, connected, lastChance)}
        />
      )}
      {state.status === "result" && revealed && <BackToRoomButton roomId={roomId} stateKey="impostor/state" hostId={hostId} presence={presence} myId={myId} />}

      {appClues && state.clues.length > 0 && <ClueLog state={state} myId={myId} />}
    </div>
  );
}

const STEPS: { id: string; label: string }[] = [
  { id: "clues", label: "Pistas" },
  { id: "voting", label: "Votación" },
  { id: "reveal", label: "Revelación" },
];

/** The round, its three steps and the clock. */
function PhaseBar({ state, left, total }: { state: ImpostorState; left: number | null; total: number }) {
  const at = state.status === "guess" || state.status === "result" ? 2 : STEPS.findIndex((s) => s.id === state.status);
  const lost = state.livesMax - state.lives;
  const secs = left === null ? null : Math.ceil(left / 1000);
  const hurry = secs !== null && secs <= 5;
  return (
    <div className="flex flex-col gap-2 rounded-[20px] bg-[#1c1c1c] p-2.5 ring-1 ring-white/[0.08]">
      <div className="flex items-center gap-2">
        <span className="shrink-0 rounded-xl bg-white/[0.08] px-2.5 py-1 font-display text-sm text-white">Ronda {state.roundNo + 1}</span>
        <ol className="flex min-w-0 flex-1 items-center gap-1">
          {STEPS.map((s, i) => (
            <li
              key={s.id}
              className={`min-w-0 flex-1 truncate rounded-xl px-2 py-1 text-center text-xs font-bold ${
                i === at ? "text-talo-ink" : i < at ? "bg-white/[0.08] text-white/60" : "text-white/30"
              }`}
              style={i === at ? { background: PINK } : undefined}
            >
              {state.status === "guess" && i === 2 ? "Última chance" : state.status === "result" && i === 2 ? "Resultado" : s.label}
            </li>
          ))}
        </ol>
        {secs !== null && state.status !== "reveal" && (
          <span className={`w-12 shrink-0 rounded-xl py-1 text-center font-mono text-base font-bold tabular-nums ${hurry ? "animate-pulse bg-rose-500 text-white" : "bg-talo-hero text-talo-ink"}`}>
            {secs}
          </span>
        )}
      </div>
      {/* The group's chances (an innocent voted out spends one) and the impostors left. */}
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="flex items-center gap-1" aria-label={`Oportunidades del grupo: ${state.lives} de ${state.livesMax}`}>
          <span className="mr-0.5 text-[11px] font-bold text-white/45">Oportunidades</span>
          {Array.from({ length: state.livesMax }, (_, i) =>
            i < state.lives ? (
              <Heart key={i} className="h-4 w-4 fill-rose-500 text-rose-500" />
            ) : (
              <HeartCrack key={i} className={`h-4 w-4 text-white/25 ${i === state.livesMax - lost && state.status === "reveal" ? "animate-pop-in" : ""}`} />
            )
          )}
        </span>
        <span className="flex items-center gap-1 text-[11px] font-bold text-white/45">
          {Array.from({ length: state.impostors.length }, (_, i) => (
            <VenetianMask key={i} className={`h-4 w-4 ${i < impostorsLeft(state) ? "" : "opacity-25"}`} style={{ color: PINK }} />
          ))}
          {state.impostors.length === 1 ? "1 impostor" : `${impostorsLeft(state)} de ${state.impostors.length} impostores`}
        </span>
      </div>
      {left !== null && (
        <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.08]">
          <div
            className={`h-full rounded-full transition-[width] duration-200 ease-linear ${hurry ? "bg-rose-500" : "bg-talo-hero"}`}
            style={{ width: `${Math.min(100, (left / total) * 100)}%` }}
          />
        </div>
      )}
    </div>
  );
}

/**
 * The stage: this round's talos, each on its own podium (name and points). Each says its
 * last clue in a bubble; whoever has the word blinks a «…»; in the vote you
 * tap a talo; in the result the impostor steps forward with the votes on
 * each one. Nothing here shows a role before the result.
 */
function Table({
  state,
  myId,
  presence,
  appClues,
  revealed,
  onVote,
}: {
  state: ImpostorState;
  myId: string;
  presence: PresenceMap;
  appClues: boolean;
  revealed: boolean;
  onVote: ((id: string) => void) | null;
}) {
  const n = state.order.length;
  const size = n <= 4 ? 64 : n <= 6 ? 54 : n <= 8 ? 46 : 40;
  const speaker = state.status === "clues" && appClues ? speakerFor(state, state.clues.length) : "";
  const myVote = state.votes[myId];
  const result = state.status === "result";
  const last = state.elims[state.elims.length - 1];
  // The latest reveal stays hidden during its drumroll.
  const hidingLast = (state.status === "reveal" || result) && !revealed;
  const suspense = hidingLast;
  const knownOut = (id: string) => !!state.out[id] && !(hidingLast && last?.id === id);
  const counts = (state.status === "reveal" || result) && revealed && last ? last.n : {};

  return (
    <div className="relative overflow-hidden rounded-[28px] bg-[#1c1c1c] px-2 pb-3 pt-2 ring-1 ring-white/[0.08]">
      <ul className="relative flex flex-wrap items-end justify-center gap-x-1.5 gap-y-3 sm:gap-x-3">
        {state.order.map((id, i) => {
          const isMe = id === myId;
          const here = id in presence;
          const imp = state.impostors.includes(id);
          const gone = knownOut(id);
          const isImp = imp && ((result && revealed) || gone);
          const justOut = !hidingLast && last?.id === id && (state.status === "reveal" || result);
          const speaking = id === speaker;
          const lastClue = [...state.clues].reverse().find((c) => c.by === id);
          let bubble: ReactNode = null;
          if (speaking) bubble = <TypingDots />;
          else if (state.status === "guess" && id === state.accused) bubble = "¿Cuál es…?";
          else if (justOut && last.guess) bubble = `«${last.guess}»`;
          else if (state.status === "clues" && appClues && lastClue) bubble = lastClue.text || <span className="italic text-talo-ink/50">pasó</span>;
          else if (state.status === "voting" && state.decide[id] === "revelar") bubble = "¡Revelar!";
          else if (state.status === "voting" && state.decide[id] === "pistas") bubble = "Más pistas";
          else if (state.status === "voting" && state.votes[id]) bubble = "Ya votó";

          const expr: TaloExpr = suspense
            ? "sospechoso"
            : result
              ? imp
                ? state.outcome === "crew"
                  ? "triste"
                  : "ganador"
                : state.outcome === "crew"
                  ? "contento"
                  : "sorprendido"
              : gone
                ? "triste"
                : state.status === "guess"
                  ? id === state.accused
                    ? "pensando"
                    : "sospechoso"
              : speaking
                ? "contento"
                : state.status === "voting" && myVote === id
                  ? "sospechoso"
                  : "normal";
          const votes = counts[id] ?? 0;
          const canTap = !!onVote && !isMe && !gone;
          const Seat = canTap ? "button" : "div";

          return (
            <li key={id} className={`flex flex-col items-center ${here ? "" : "opacity-45"} ${gone && !isImp && !justOut ? "opacity-50 grayscale" : ""}`} style={{ width: size + 30 }}>
              <div className="flex h-12 items-end">
                {bubble && (
                  <span
                    key={String(lastClue?.text ?? "") + state.status}
                    className="animate-pop-in relative mb-2 max-w-full rounded-2xl bg-white px-2.5 py-1 text-center text-xs font-bold leading-tight text-talo-ink [overflow-wrap:anywhere]"
                  >
                    {bubble}
                    <span className="absolute -bottom-1 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rotate-45 bg-white" />
                  </span>
                )}
              </div>
              <Seat
                {...(canTap ? { type: "button" as const, onClick: () => onVote(id), "aria-label": `Votar a ${nameOf(state, id, myId)}` } : {})}
                className={`relative flex flex-col items-center rounded-2xl px-1 pt-1 transition ${canTap ? "cursor-pointer hover:-translate-y-1 active:scale-95" : ""} ${
                  myVote === id && state.status === "voting" ? "bg-talo-hero/15 ring-2 ring-talo-hero" : ""
                }`}
              >
                <span
                  className={`${speaking ? "talo-hop" : ""} ${justOut || (isImp && result) ? "animate-celebration-in" : ""} ${suspense && !gone ? "animate-shake" : ""} relative block`}
                  style={suspense && !gone ? { animationDelay: `${i * 90}ms`, animationIterationCount: 4 } : undefined}
                >
                  <Talo {...playerTalo(id, colorOf(state, id), justOut || (isImp && result) ? Math.round(size * 1.2) : size)} expr={expr} blinkDelay={`${i * 0.7}s`} label={nameOf(state, id, myId)} />
                  {isImp && (
                    <span className="absolute -right-2 -top-2 flex h-8 w-8 items-center justify-center rounded-full border-[3px] border-talo-ink bg-talo-ink" style={{ color: PINK }}>
                      <VenetianMask className="h-4 w-4" />
                    </span>
                  )}
                  {votes > 0 && (
                    <span className="animate-pop-in absolute -left-2 -top-2 flex h-7 min-w-7 items-center justify-center rounded-full border-2 border-talo-ink bg-talo-hero px-1 font-mono text-xs font-bold text-talo-ink">
                      {votes}
                    </span>
                  )}
                  {state.status === "clues" && state.toVote[id] && (
                    <span className="animate-pop-in absolute -right-2 -top-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-talo-ink bg-talo-hero text-talo-ink" title="Quiere adivinar">
                      <Check className="h-3.5 w-3.5" strokeWidth={3} />
                    </span>
                  )}
                  {state.status === "voting" && myVote === id && (
                    <span className="absolute -left-3 -top-2 rounded-full bg-talo-hero px-1.5 text-[10px] font-bold text-talo-ink">Tu voto</span>
                  )}
                </span>
              </Seat>
              {/* The podium: name and points. */}
              <span
                className={`flex w-full flex-col items-center gap-0.5 rounded-t-xl rounded-b-md border-b-[5px] border-black/25 px-1 pb-1.5 pt-1 ${isMe ? "ring-2 ring-inset ring-talo-hero" : ""}`}
                style={{ background: isImp ? "#111111" : gone ? "#d4d4d4" : PINK }}
              >
                <span className={`w-full truncate text-center text-xs font-bold ${isImp ? "" : "text-talo-ink"}`} style={isImp ? { color: PINK } : undefined}>
                  {isImp ? "Impostor" : gone ? "Inocente" : isMe ? "Tú" : (state.players[id]?.name ?? "?")}
                </span>
                <span className={`rounded-full px-1.5 font-mono text-[11px] font-bold leading-4 ${isImp ? "bg-white/10 text-talo-hero" : "bg-talo-ink text-talo-hero"}`}>
                  {isImp || gone ? (isMe ? "Tú" : (state.players[id]?.name ?? "?")) + " · " : ""}
                  {state.scores[id] ?? 0}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function TypingDots() {
  return (
    <span className="flex items-center gap-1 px-1 py-1" aria-label="Pensando su pista">
      {[0, 1, 2].map((i) => (
        <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-talo-ink" style={{ animationDelay: `${i * 140}ms` }} />
      ))}
    </span>
  );
}

/** My card, face down until tapped (it flips) so nobody peeks at my screen. */
function SecretCard({
  isImpostor,
  impostors,
  word,
  category,
  hint,
}: {
  isImpostor: boolean;
  impostors: number;
  word: string;
  category: string;
  hint: boolean;
}) {
  const [shown, setShown] = useState(false);
  const face = "absolute inset-0 flex items-center gap-4 overflow-hidden rounded-[22px] border-[3px] border-talo-ink px-5 text-left backface-hidden";
  return (
    <button
      onClick={() => {
        setShown((v) => !v);
        playSound("flip");
      }}
      aria-label={shown ? "Esconder tu carta" : "Ver tu carta"}
      className="mx-auto w-full max-w-md perspective-[900px]"
    >
      <div className={`relative h-32 w-full transition-transform duration-500 transform-3d ${shown ? "rotate-y-180" : ""}`}>
        {/* Back: the same for everyone. */}
        <div className={face} style={{ background: PINK }}>
          <span className="pointer-events-none absolute -right-4 -top-6 font-display text-[9rem] leading-none text-talo-ink/10">?</span>
          <Talo w={58} h={70} color="#111111" radius="29px 29px 12px 12px" expr="pensando" className="shrink-0" />
          <span className="flex flex-col gap-1">
            <span className="font-display text-2xl leading-none text-talo-ink">Tu carta</span>
            <span className="text-sm font-bold text-talo-ink/70">Toca para darla vuelta</span>
            <span className="flex items-center gap-1 text-xs text-talo-ink/60">
              <Eye className="h-3.5 w-3.5" /> Que nadie mire tu pantalla
            </span>
          </span>
        </div>
        {/* Front. */}
        <div className={`${face} rotate-y-180 ${isImpostor ? "bg-talo-ink text-white" : "bg-white text-talo-ink"}`}>
          {isImpostor ? (
            <>
              <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl" style={{ background: PINK }}>
                <VenetianMask className="h-9 w-9 text-talo-ink" />
              </span>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="font-display text-2xl leading-none" style={{ color: PINK }}>
                  Eres el impostor
                </span>
                <span className="text-sm text-white/80">
                  {hint ? `Es de: ${category}. ` : ""}
                  {impostors > 1 ? "Hay otro impostor, pero no sabes quién. " : ""}Disimula y descubre la palabra.
                </span>
              </span>
            </>
          ) : (
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-xs font-bold uppercase tracking-wide text-talo-ink/50">La palabra es</span>
              <span className="truncate font-display text-4xl leading-tight">{word}</span>
              <span className="text-sm text-talo-ink/60">
                {category}
                {impostors > 1 ? " · hay 2 impostores" : ""}
              </span>
            </span>
          )}
          <EyeOff className={`absolute bottom-3 right-3 h-4 w-4 ${isImpostor ? "text-white/40" : "text-talo-ink/30"}`} />
        </div>
      </div>
    </button>
  );
}

function CluesPanel({
  roomId,
  state,
  myId,
  word,
  isImpostor,
}: {
  roomId: string;
  state: ImpostorState;
  myId: string;
  word: string;
  isImpostor: boolean;
}) {
  const [text, setText] = useState("");
  const clueNo = state.clues.length;
  const speaker = speakerFor(state, clueNo);
  const myTurn = speaker === myId;
  useTurnAlert(myTurn);
  // The impostor doesn't know the word, so their clue is never checked against it.
  const problem = text.trim() && !isImpostor ? clueProblem(text, word) : null;
  const lap = lapOf(state);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!myTurn || !text.trim() || problem) return;
    giveClue(roomId, clueNo, myId, text).catch(console.error);
    playSound("place");
    setText("");
  };

  if (myTurn) {
    return (
      <form onSubmit={submit} className="animate-pop-in flex flex-col gap-2 rounded-[22px] bg-talo-hero p-4 text-talo-ink">
        <div className="flex items-baseline justify-between gap-2">
          <p className="font-display text-2xl leading-none">¡Te toca!</p>
          <span className="text-xs font-bold text-talo-ink/60">Vuelta {lap}</span>
        </div>
        <p className="text-sm font-semibold text-talo-ink/75">{isImpostor ? "Di algo que suene a la palabra de los demás, sin que se note." : "Una palabra relacionada, sin regalársela al impostor."}</p>
        <div className="flex gap-2">
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MAX_CLUE_LENGTH}
            placeholder="Tu pista"
            className="min-w-0 flex-1 rounded-[12px] border-[3px] border-talo-ink bg-white px-3 py-2 text-lg font-bold text-talo-ink outline-none placeholder:text-talo-ink/35"
          />
          <button type="submit" disabled={!text.trim() || problem !== null} className="rounded-[12px] bg-talo-ink px-4 font-bold text-white disabled:opacity-40">
            Decir
          </button>
        </div>
        {problem && <p className="text-xs font-bold text-rose-700">{problem}</p>}
      </form>
    );
  }
  return (
    <div className="flex items-center gap-3 rounded-[22px] bg-white/[0.06] px-4 py-3">
      <MiniTalo state={state} id={speaker} size={32} />
      <p className="min-w-0 flex-1 text-sm text-white/70">
        Está pensando su pista <span className="font-bold" style={{ color: colorOf(state, speaker) }}>{nameOf(state, speaker, myId)}</span>…
      </p>
      <span className="shrink-0 text-xs font-bold text-white/40">Vuelta {lap}</span>
    </div>
  );
}

/** Every clue of the round, grouped by the votes in between. */
function ClueLog({ state, myId }: { state: ImpostorState; myId: string }) {
  const groups: { v: number; clues: typeof state.clues }[] = [];
  for (const c of state.clues) {
    if (groups[groups.length - 1]?.v !== c.v) groups.push({ v: c.v, clues: [] });
    groups[groups.length - 1].clues.push(c);
  }
  return (
    <div className="flex flex-col gap-2 rounded-[20px] bg-[#1c1c1c] p-4 ring-1 ring-white/[0.08]">
      <h3 className="text-xs font-bold uppercase tracking-wide text-white/40">Las pistas</h3>
      {groups.map((g) => {
        const elim = state.elims[g.v - 1];
        return (
          <div key={g.v} className="flex flex-wrap items-center gap-1.5">
            {groups.length > 1 && (
              <span className="w-full text-[11px] font-bold text-white/30">
                {g.v === 0 ? "Al principio" : elim?.id ? `Después de que saliera ${nameOf(state, elim.id, myId)}` : "Después del empate"}
              </span>
            )}
            {g.clues.map((c, j) => (
              <span key={j} className="flex items-center gap-1.5 rounded-full bg-white/[0.07] py-1 pl-1 pr-3 text-sm">
                <MiniTalo state={state} id={c.by} size={18} />
                <span className="text-xs text-white/45">{nameOf(state, c.by, myId)}</span>
                {c.text ? <span className="font-bold text-white">{c.text}</span> : <span className="italic text-white/40">pasó</span>}
              </span>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function SpokenClues({ state, myId }: { state: ImpostorState; myId: string }) {
  return (
    <div className="flex flex-col gap-3 rounded-[22px] bg-white/[0.06] p-4">
      <p className="font-display text-xl text-white">Pistas en voz alta</p>
      <p className="text-sm text-white/60">Cada uno dice una palabra relacionada con la suya, en este orden. Den las vueltas que quieran.</p>
      <ol className="flex flex-wrap gap-1.5">
        {aliveOf(state).map((id, i) => (
          <li key={id} className="flex items-center gap-1.5 rounded-full bg-white/[0.07] py-1 pl-2 pr-3 text-sm font-bold text-white">
            <span className="font-mono text-xs text-white/40">{i + 1}</span>
            <MiniTalo state={state} id={id} size={18} />
            {nameOf(state, id, myId)}
          </li>
        ))}
      </ol>
    </div>
  );
}

function VotePanel({ state, myId }: { state: ImpostorState; myId: string }) {
  const canVote = aliveOf(state).includes(myId);
  const myVote = state.votes[myId];
  return (
    <div className="flex items-center gap-3 rounded-[22px] px-4 py-3 text-talo-ink" style={{ background: PINK }}>
      <VenetianMask className="h-8 w-8 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-display text-xl leading-tight">{state.impostors.length > 1 ? "¿Quién es impostor?" : "¿Quién es el impostor?"}</p>
        <p className="text-sm font-semibold text-talo-ink/70">
          {!canVote ? "Están votando…" : myVote ? `Votaste a ${nameOf(state, myVote, myId)}. Toca otro talo para cambiarlo.` : "Toca un talo de la mesa para votarlo."}
        </p>
      </div>
    </div>
  );
}

/**
 * The vote's decision: each one picks «Revelar» (needs a vote) or «Seguir con
 * pistas». When everyone picked, more for revealing counts the votes; else
 * (a tie too) the clues go on, votes kept.
 */
function DecideBar({
  state,
  myId,
  present,
  onDecide,
}: {
  state: ImpostorState;
  myId: string;
  present: string[];
  onDecide: (choice: Decision | null) => Promise<unknown>;
}) {
  const inRound = aliveOf(state).includes(myId);
  const mine = state.decide[myId];
  const voted = !!state.votes[myId];
  const { revelar, pistas } = decisionCount(state, present);
  const missing = present.filter((id) => !state.decide[id]);
  const pick = (c: Decision) => {
    onDecide(mine === c ? null : c).catch(console.error);
    playSound(mine === c ? "flip" : "good");
  };
  const option = (c: Decision, label: string, count: number, disabled: boolean) => {
    const on = mine === c;
    return (
      <button
        type="button"
        disabled={disabled && !on}
        onClick={() => pick(c)}
        className={`flex flex-1 items-center justify-center gap-2 rounded-[14px] border-[3px] px-3 py-2.5 font-bold transition active:scale-95 disabled:opacity-40 ${
          on ? "border-talo-hero bg-talo-hero text-talo-ink" : "border-white/15 text-white hover:border-white/35"
        }`}
      >
        {on && <Check className="h-4 w-4 shrink-0" strokeWidth={3} />}
        <span className="truncate">{label}</span>
        <span className={`shrink-0 rounded-full px-1.5 font-mono text-xs ${on ? "bg-talo-ink text-talo-hero" : "bg-white/10 text-white/70"}`}>{count}</span>
      </button>
    );
  };
  return (
    <div className="flex flex-col gap-3 rounded-[22px] bg-[#1c1c1c] p-4 ring-1 ring-white/[0.08]">
      <div>
        <p className="font-display text-lg leading-tight text-white">¿Revelamos o seguimos?</p>
        <p className="mt-0.5 text-sm text-white/60">
          {!inRound
            ? "Están decidiendo si revelan los votos o siguen con pistas."
            : !voted && mine !== "pistas"
              ? "Vota a alguien para poder revelar, o pide otra vuelta de pistas."
              : mine
                ? "Cuando decidan todos: si ganan los que quieren revelar, se cuentan los votos; si no, siguen las pistas."
                : "Si todavía no están seguros, pueden dar otra vuelta de pistas. Tu voto se guarda."}
        </p>
      </div>
      {inRound && (
        <div className="flex gap-2">
          {option("revelar", "Revelar", revelar, !voted)}
          {option("pistas", "Seguir con pistas", pistas, false)}
        </div>
      )}
      {missing.length > 0 && missing.length < present.length && (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-white/45">
          Falta decidir:
          {missing.map((id) => (
            <span key={id} className="flex items-center gap-1">
              <MiniTalo state={state} id={id} size={14} />
              {nameOf(state, id, myId)}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

/**
 * «Adivinar»: everyone connected in the round has to tap it to
 * move on. Shows who's in and who's missing.
 */
function AgreeBar({
  state,
  myId,
  present,
  marks,
  on,
  locked,
  title,
  lockedText,
  offText,
  onText,
  button,
  onToggle,
}: {
  state: ImpostorState;
  myId: string;
  present: string[];
  marks: Record<string, boolean>;
  on: boolean;
  locked: boolean;
  title: string;
  lockedText: string;
  offText: string;
  onText: string;
  button: string;
  onToggle: (on: boolean) => Promise<unknown>;
}) {
  const inRound = aliveOf(state).includes(myId);
  const done = present.filter((id) => marks[id]).length;
  const missing = present.filter((id) => !marks[id]);
  return (
    <div className={`flex flex-col gap-3 rounded-[22px] p-4 ring-1 transition-colors ${on ? "bg-talo-hero/10 ring-talo-hero/60" : "bg-[#1c1c1c] ring-white/[0.08]"}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-display text-lg leading-tight text-white">{title}</p>
          <p className="mt-0.5 text-sm text-white/60">{!inRound ? `Esperan a que todos toquen «${button}».` : locked ? lockedText : on ? onText : offText}</p>
        </div>
        <span className="shrink-0 rounded-xl bg-talo-hero px-2.5 py-1 text-center font-mono text-sm font-bold text-talo-ink">
          {done}/{present.length}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-white/[0.08]">
        <div className="h-full rounded-full bg-talo-hero transition-[width] duration-300" style={{ width: `${present.length ? (done / present.length) * 100 : 0}%` }} />
      </div>
      {missing.length > 0 && done > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-white/45">
          Falta:
          {missing.map((id) => (
            <span key={id} className="flex items-center gap-1">
              <MiniTalo state={state} id={id} size={14} />
              {nameOf(state, id, myId)}
            </span>
          ))}
        </p>
      )}
      {inRound && (
        <button
          type="button"
          disabled={locked && !on}
          onClick={() => {
            onToggle(!on).catch(console.error);
            playSound(on ? "flip" : "good");
          }}
          className={
            on
              ? "w-full max-w-xs self-center rounded-[14px] border-[3px] border-talo-hero px-4 py-2.5 font-bold text-talo-hero transition active:scale-95"
              : `w-full max-w-xs self-center ${PRIMARY_BUTTON}`
          }
        >
          {on ? (
            <span className="flex items-center justify-center gap-1.5">
              <Check className="h-4 w-4" strokeWidth={3} /> Listo · tocar para echarse atrás
            </span>
          ) : (
            button
          )}
        </button>
      )}
    </div>
  );
}

function GuessPanel({ roomId, state, myId, word }: { roomId: string; state: ImpostorState; myId: string; word: string }) {
  const [text, setText] = useState("");
  const iAmImpostor = state.accused === myId;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    submitGuess(roomId, state.roundNo, myId, text, guessMatches(text, word)).catch(console.error);
  };
  return (
    <div className="animate-pop-in flex flex-col gap-3 rounded-[22px] bg-talo-ink p-4 text-center ring-[3px]" style={{ ["--tw-ring-color" as string]: PINK }}>
      <p className="font-display text-2xl" style={{ color: PINK }}>
        {iAmImpostor ? "¡Te descubrieron!" : `¡${nameOf(state, state.accused, myId)} era impostor!`}
      </p>
      <p className="text-sm text-white/70">{iAmImpostor
          ? `Última chance: si adivinas la palabra, ${state.impostors.length > 1 ? "ganan los impostores" : "ganas igual"}.`
          : "Pero todavía puede ganar si adivina la palabra…"}</p>
      {iAmImpostor && (
        <form onSubmit={submit} className="flex gap-2">
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MAX_CLUE_LENGTH}
            placeholder="¿Cuál era la palabra?"
            className={`min-w-0 flex-1 ${TEXT_INPUT}`}
          />
          <button type="submit" disabled={!text.trim()} className={`px-4 ${PRIMARY_BUTTON}`}>
            Arriesgar
          </button>
        </form>
      )}
    </div>
  );
}

/** After a vote: who went out and what it means, then the clues go on. */
function RevealPanel({
  state,
  elim,
  myId,
  revealed,
  left,
  canGoOn,
  onGoOn,
}: {
  state: ImpostorState;
  elim: Elim;
  myId: string;
  revealed: boolean;
  left: number;
  canGoOn: boolean;
  onGoOn: () => void;
}) {
  if (!elim.id) {
    return (
      <div className="animate-pop-in flex flex-col items-center gap-2 rounded-[22px] bg-[#1c1c1c] px-4 py-5 text-center ring-1 ring-white/[0.08]">
        <p className="font-display text-3xl text-white">¡Empate!</p>
        <p className="text-sm text-white/65">Nadie sale y no gastan una oportunidad. Decidan: más pistas o votar de nuevo.</p>
        <GoOnButton left={left} canGoOn={canGoOn} onGoOn={onGoOn} />
      </div>
    );
  }
  const who = nameOf(state, elim.id, myId);
  if (!revealed) {
    return (
      <div className="flex flex-col items-center gap-1 rounded-[22px] bg-white/[0.06] py-6 text-center">
        <p className="text-sm font-bold text-white/60">{elim.id === myId ? "Te votaron a ti" : `El más votado: ${who}`}</p>
        <p className="animate-pulse font-display text-3xl text-white">Y era…</p>
      </div>
    );
  }
  const left_ = impostorsLeft(state);
  return (
    <div className="animate-celebration-in flex flex-col items-center gap-3 overflow-hidden rounded-[22px] bg-[#1c1c1c] pb-5 text-center ring-1 ring-white/[0.08]">
      <div className={`flex w-full flex-col items-center gap-0.5 px-4 py-4 ${elim.imp ? "bg-emerald-500" : "bg-neutral-300"}`}>
        <p className="font-display text-3xl leading-tight text-talo-ink">{elim.imp ? `¡${who} era impostor!` : `${who} era inocente`}</p>
        <p className="text-sm font-bold text-talo-ink/70">
          {elim.imp
            ? !state.lastChance
              ? "Queda fuera de la ronda."
              : elim.guess
                ? `Arriesgó «${elim.guess}» y no era.`
                : "No adivinó la palabra."
            : `Gastaron una oportunidad: ${state.lives === 1 ? "les queda la última" : `les quedan ${state.lives}`}.`}
        </p>
      </div>
      <p className="px-4 text-white/75">
        {elim.imp
          ? `Queda ${left_ === 1 ? "1 impostor" : `${left_} impostores`} entre ustedes. Decidan: más pistas o votar de nuevo.`
          : state.lives === 1
            ? "Cuidado: si vuelven a votar a un inocente, gana el impostor. Decidan: más pistas o votar de nuevo."
            : "El impostor sigue entre ustedes. Decidan: más pistas o votar de nuevo."}
      </p>
      <GoOnButton left={left} canGoOn={canGoOn} onGoOn={onGoOn} />
    </div>
  );
}

function GoOnButton({ left, canGoOn, onGoOn }: { left: number; canGoOn: boolean; onGoOn: () => void }) {
  const secs = Math.ceil(left / 1000);
  return canGoOn ? (
    <button onClick={onGoOn} className={`w-full max-w-xs ${PRIMARY_BUTTON}`}>
      Continuar{secs > 0 ? ` (${secs})` : ""}
    </button>
  ) : (
    <p className="text-xs text-white/45">Siguen en {secs} s…</p>
  );
}

function ResultPanel({
  state,
  myId,
  word,
  revealed,
  canNext,
  onNext,
}: {
  state: ImpostorState;
  myId: string;
  word: string;
  revealed: boolean;
  canNext: boolean;
  onNext: () => void;
}) {
  const two = state.impostors.length > 1;
  const last = state.elims[state.elims.length - 1];
  if (!revealed) {
    return (
      <div className="flex flex-col items-center gap-1 rounded-[22px] bg-white/[0.06] py-6 text-center">
        {last?.id && <p className="text-sm font-bold text-white/60">{last.id === myId ? "Te votaron a ti" : `El más votado: ${nameOf(state, last.id, myId)}`}</p>}
        <p className="animate-pulse font-display text-3xl text-white">{two ? "Los impostores eran…" : "El impostor era…"}</p>
        <p className="text-sm text-white/50">Redoble de tambores</p>
      </div>
    );
  }
  const crewWon = state.outcome === "crew";
  const meImp = state.impostors.includes(myId);
  const iWon = state.order.includes(myId) && (crewWon ? !meImp : meImp);
  const names = state.impostors.map((id) => nameOf(state, id, myId)).join(" y ");
  const innocents = state.elims.filter((e) => e.id && !e.imp).length;
  const reason =
    state.endReason === "caught"
      ? two
        ? "Descubrieron a los dos impostores."
        : !state.lastChance
          ? `Lo votaron en ${state.elims.filter((e) => e.id).length === 1 ? "la primera" : `la votación ${state.elims.filter((e) => e.id).length}`}.`
          : `Lo descubrieron${last?.guess ? ` y arriesgó «${last.guess}»` : " y no adivinó la palabra"}.`
      : state.endReason === "guessed"
        ? `Descubrieron a ${nameOf(state, last?.id ?? "", myId)}, pero adivinó la palabra («${last?.guess}»).`
        : state.endReason === "lives"
          ? last?.id
            ? `Votaron a ${nameOf(state, last.id, myId)}, que era inocente, y era su última oportunidad.`
            : "Se les acabaron las oportunidades."
          : state.endReason === "outnumbered"
            ? `Quedaron tantos impostores como inocentes${last?.id && !last.imp ? ` cuando salió ${nameOf(state, last.id, myId)}` : ""}.`
            : "";

  return (
    <div className="animate-celebration-in flex flex-col items-center gap-3 overflow-hidden rounded-[22px] bg-[#1c1c1c] pb-5 text-center ring-1 ring-white/[0.08]">
      {iWon && <Confetti />}
      <div className={`flex w-full flex-col items-center gap-0.5 px-4 py-4 ${crewWon ? "bg-emerald-500" : ""}`} style={crewWon ? undefined : { background: PINK }}>
        <p className="font-display text-3xl leading-tight text-talo-ink">
          {crewWon ? (two ? "¡Los atraparon!" : "¡Lo atraparon!") : two ? "¡Ganaron los impostores!" : "¡Ganó el impostor!"}
        </p>
        <p className="text-sm font-bold text-talo-ink/70">
          {two ? "Eran" : "Era"} <span className="text-talo-ink">{names}</span> ·{" "}
          {iWon ? "¡Ganaste!" : state.order.includes(myId) ? "Perdiste esta" : "Miraste esta ronda"}
        </p>
      </div>
      <p className="px-4 text-white/75">{reason}</p>
      {innocents > 0 && (
        <p className="px-4 text-xs text-white/45">
          {innocents === 1 ? "Salió 1 inocente" : `Salieron ${innocents} inocentes`} por el camino.
        </p>
      )}
      <div className="flex items-center gap-2 rounded-2xl bg-white px-4 py-2 text-talo-ink">
        <span className="text-xs font-bold uppercase tracking-wide text-talo-ink/50">La palabra era</span>
        <span className="font-display text-xl">{word}</span>
      </div>
      <p className="px-4 text-xs text-white/40">
        Si gana el grupo, cada uno suma 1 (también los que salieron). Si {two ? "ganan los impostores, cada uno suma" : "gana el impostor, suma"} 2.
      </p>
      {canNext ? (
        <button onClick={onNext} className={`w-full max-w-xs ${PRIMARY_BUTTON}`}>
          Otra ronda
        </button>
      ) : (
        <p className="text-xs text-amber-300/90">Hacen falta al menos {MIN_PLAYERS} jugadores conectados para otra ronda.</p>
      )}
    </div>
  );
}
