"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Box, Eye, Square } from "lucide-react";
import { isFirebaseConfigured } from "@/lib/firebase";
import {
  ONLINE_MIN_PEOPLE,
  ONLINE_OFFER_MS,
  askForBots,
  cast,
  displayName,
  getTeviMeta,
  isBot,
  joinTevi,
  nextOnlineRound,
  normalizeMeta,
  playAgain,
  playerInfo,
  startTevi,
  subscribeTevi,
  type TeviMeta,
  type TeviState,
} from "@/lib/tevi";
import { REVEAL_MS, seekEnd, hideEnd } from "@/lib/teviSim";
import { useClientIdentity } from "@/hooks/useClientIdentity";
import { useRoomPresence } from "@/hooks/useRoomPresence";
import { useServerNow } from "@/hooks/useServerNow";
import { useQuality } from "@/hooks/useQuality";
import { serverNow } from "@/lib/serverTime";
import { trackEvent } from "@/lib/analytics";
import NamePrompt from "@/components/NamePrompt";
import WaitingRoom from "@/components/WaitingRoom";
import PlayerBadges from "@/components/PlayerBadges";
import RoomHeader from "@/components/RoomHeader";
import FirebaseSetupNotice from "@/components/FirebaseSetupNotice";
import GameResults from "@/components/Results";
import QualityButton from "@/components/QualityButton";
import { RoomLoading, RoomNotFound, RoomError } from "@/components/RoomStatus";
import { BackToRoomButton, RoomSettingsEditor } from "@/components/RoomSettings";
import { watchRoomMeta } from "@/lib/roomSettings";
import { PRIMARY_BUTTON } from "@/components/ui";
import { SETTINGS } from "../settings";
import { placeIn, useAwardMatch } from "@/hooks/useAwardMatch";
import { MAPS } from "@/lib/teviMap";
import { applyRound, levelOf, loadProgress, storeProgress, titleFor, validLook, type RoundResult } from "@/lib/teviProgress";
import { useTeviAccountSync, useTeviProgress } from "@/components/tevi/TeviCard";
import type { TeviView } from "@/components/tevi/Game";

const TeviGame = dynamic(() => import("@/components/tevi/Game"), { ssr: false });

type Status = "loading" | "not-found" | "ready" | "error";

const LEVEL_LABEL = { facil: "fáciles", medio: "medios", dificil: "difíciles" } as const;
const VIEW_KEY = "tevi.vista";

function summary(meta: TeviMeta): string {
  const bots = meta.bots ? `${meta.bots} ${meta.bots === 1 ? "bot" : "bots"} ${LEVEL_LABEL[meta.botLevel]}` : "sin bots";
  const map = MAPS[meta.map]?.name ?? "mapa al azar";
  const extras = [meta.huellas && "huellas", meta.estrellitas && "estrellitas", meta.especial && "escondite especial", meta.contagio && "contagio", meta.anticamp && "escondites que se delatan"].filter(Boolean);
  return `${map} · ${meta.seek ? `${meta.seek} s para buscar` : "tiempo según el mapa"} · ${bots}${extras.length ? ` · ${extras.join(", ")}` : ""}`;
}

/**
 * 3D or 2D, remembered on this device. Until picked: 3D with a mouse, or on a
 * phone with memory and cores to spare; the flat view on modest phones. The
 * game drops to 2D by itself if 3D runs slow.
 */
function useTeviView() {
  const [view, setView] = useState<TeviView | null>(null);
  const [quality, toggleQuality] = useQuality("tevi.calidad");
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(VIEW_KEY);
    } catch {
      // Not remembered.
    }
    const nav = navigator as Navigator & { deviceMemory?: number };
    const strong = window.matchMedia("(pointer: fine)").matches || ((nav.deviceMemory ?? 4) >= 4 && (navigator.hardwareConcurrency ?? 4) >= 6);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the device after mounting.
    setView(saved === "2d" || saved === "3d" ? saved : strong ? "3d" : "2d");
  }, []);
  const choose = (next: TeviView) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Not remembered.
    }
  };
  return { view: view ?? "2d", ready: view !== null, choose, quality, toggleQuality };
}

export default function TeviClient({ roomId }: { roomId: string }) {
  const identity = useClientIdentity();
  const router = useRouter();
  const configured = isFirebaseConfigured();
  const [status, setStatus] = useState<Status>("loading");
  const [meta, setMeta] = useState<TeviMeta | null>(null);
  const [state, setState] = useState<TeviState | null>(null);
  const view = useTeviView();

  const myId = identity.clientId;
  const me = myId && identity.name ? { clientId: myId, name: identity.name, color: identity.color } : null;
  const presence = useRoomPresence(roomId, status === "ready" ? me : null);
  const presenceLoaded = !!myId && myId in presence;
  const now = useServerNow(status === "ready", 400);

  useEffect(() => {
    if (!configured || !identity.clientId || !identity.name) return;
    let cancelled = false;
    let unsub: (() => void) | undefined;
    const unsubMeta = watchRoomMeta<NonNullable<Awaited<ReturnType<typeof getTeviMeta>>>>(
      roomId,
      (raw) => {
        if (cancelled) return;
        if (!raw) return setStatus("not-found");
        if (raw.game !== "tevi") return router.replace(`/sala/${roomId}`);
        setMeta(normalizeMeta(raw));
        unsub ??= subscribeTevi(roomId, setState);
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

  // My look and level travel with me (cosmetics only).
  useTeviAccountSync();
  const progress = useTeviProgress();
  const myLevel = progress ? levelOf(progress.xp).level : 1;
  const lookKey = progress ? JSON.stringify(validLook(progress.look, myLevel)) : "";
  const hasState = state !== null;
  const iAmAuto = !!state?.auto[myId];
  useEffect(() => {
    if (!hasState || !identity.clientId || !identity.name) return;
    const look = lookKey ? JSON.parse(lookKey) : undefined;
    joinTevi(roomId, identity.clientId, { name: identity.name, color: identity.color, look, lv: myLevel }).catch(console.error);
  }, [hasState, iAmAuto, roomId, identity.clientId, identity.name, identity.color, lookKey, myLevel]);

  // The kinds of spots I hid in this round (for the missions), fresh each round.
  const hidKinds = useRef(new Set<string>());
  const roundKey = `${state?.gameNo ?? 0}:${state?.seed ?? 0}`;
  useEffect(() => {
    hidKinds.current = new Set();
  }, [roundKey]);

  // «Contra bots»: no waiting room, it starts as soon as I'm in.
  const autoStarted = useRef(false);
  const soloReady = !!meta?.solo && state?.status === "waiting" && presenceLoaded && !!state.players[myId] && meta.hostId === myId;
  useEffect(() => {
    if (!soloReady || !meta || autoStarted.current) return;
    autoStarted.current = true;
    startTevi(roomId, meta, [myId]).catch(console.error);
  }, [soloReady, meta, roomId, myId]);

  // Public tables: the next round starts by itself once there are people enough (or bots were asked for).
  const online = !!state?.online;
  const connectedKey = Object.keys(presence).sort().join(",");
  const waitingNext = online && !!state && state.status !== "playing" && presenceLoaded && !!state.players[myId];
  const nextAt = state?.nextAt ?? 0;
  const wantBots = !!state?.wantBots;
  const peopleHere = Object.keys(presence).filter((id) => !isBot(id) && state?.players[id]).length;
  useEffect(() => {
    if (!waitingNext) return;
    if (peopleHere < ONLINE_MIN_PEOPLE && !wantBots) return;
    const wait = Math.max(0, nextAt - serverNow()) + Math.random() * 400;
    const t = setTimeout(() => nextOnlineRound(roomId, connectedKey.split(",")).catch(console.error), wait);
    return () => clearTimeout(t);
  }, [waitingNext, nextAt, roomId, connectedKey, wantBots, peopleHere]);

  // Ranking once the round is decided: the winning side (seeker alone, or the hiders) first.
  const finished = state?.status === "finished" && state.gameNo >= 0 && !!state.winner;
  const inCast = !!state && cast(state).includes(myId);
  const winnerSide = state?.winner === "seeker" ? [state.seeker] : (state?.hiders ?? []);
  useAwardMatch(
    "tevi",
    roomId,
    `${state?.gameNo ?? 0}:${state?.seed ?? 0}`,
    finished && inCast && state
      ? {
          // Contagio: by points (everyone ends up seeking); otherwise the winning side first.
          place: state.contagio ? placeIn(cast(state).map((id) => ({ id, score: state.points[id] ?? 0 })), myId) : winnerSide.includes(myId) ? 1 : 2,
          players: state.contagio ? cast(state).length : 2,
          vsBotsOnly: !state.online && cast(state).every((id) => id === myId || isBot(id)),
        }
      : null
  );

  // What Fase 0 measures (GA, production only): survival, hinted openings, dead time, the seeker's catch.
  const measured = useRef("");
  useEffect(() => {
    if (!finished || !state || !inCast) return;
    const key = `${roomId}:${state.gameNo}:${state.seed}`;
    if (measured.current === key) return;
    measured.current = key;
    const seeker = state.seeker === myId;
    const seekMs = Math.max(1, seekEnd(state) - hideEnd(state));
    const caughtAt = state.caught[myId];
    const dead = caughtAt ? Math.min(1, Math.max(0, (state.endedAt - caughtAt) / seekMs)) : 0;
    const totalOpens = state.opens + Object.keys(state.caught).length;
    trackEvent("tevi_round_end", {
      game: "tevi",
      role: seeker ? "buscador" : "escondido",
      won: (state.winner === "seeker" ? [state.seeker] : state.hiders).includes(myId),
      survived: !seeker && !caughtAt,
      captures: Object.keys(state.caught).length,
      hiders: state.hiders.length,
      dead_pct: Math.round(dead * 100),
      opens: totalOpens,
      hinted_pct: totalOpens ? Math.round((state.hinted / totalOpens) * 100) : 0,
      online: state.online,
      bots: cast(state).filter(isBot).length,
    });
  }, [finished, state, inCast, myId, roomId]);

  // Experience and missions, once per round (a reload shows the same reward).
  const [reward, setReward] = useState<RoundResult | null>(null);
  useEffect(() => {
    if (!finished || !state || !inCast) return;
    const key = `${roomId}:${state.gameNo}:${state.seed}`;
    let last: { key?: string; result?: RoundResult } = {};
    try {
      last = JSON.parse(localStorage.getItem("tevi.ultimaRonda") ?? "{}");
    } catch {
      // Nothing saved.
    }
    if (last.key === key) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- shows the reward already given for this round.
      if (last.result) setReward(last.result);
      return;
    }
    const seeker = state.seeker === myId;
    const { next, result } = applyRound(loadProgress(), {
      seeker,
      won: seeker ? state.winner === "seeker" : state.winner === "hiders" && !state.caught[myId],
      survived: !seeker && !state.caught[myId] && !state.gone[myId],
      captures: Object.values(state.caughtBy).filter((by) => by === myId).length,
      stars: state.stars[myId] ?? 0,
      near: state.near[myId] ?? 0,
      bitten: state.bitten[myId] ?? 0,
      special: !!state.specialWin[myId],
      escapes: state.escapes[myId] ?? 0,
      kinds: [...hidKinds.current],
    });
    storeProgress(next);
    try {
      localStorage.setItem("tevi.ultimaRonda", JSON.stringify({ key, result }));
    } catch {
      // Not remembered.
    }
    setReward(result);
  }, [finished, state, inCast, myId, roomId]);

  if (!configured) return <FirebaseSetupNotice />;
  const connected = Object.keys(presence);
  const revealing = !!state && state.status === "finished" && state.endedAt > 0 && now > 0 && now < state.endedAt + REVEAL_MS;
  const playing = status === "ready" && !!state && !!meta && (state.status === "playing" || revealing);
  const social = !online && !meta?.solo;

  return (
    <div className={`flex flex-col bg-talo-ink ${playing ? "h-dvh overflow-hidden" : "min-h-dvh"}`}>
      <RoomHeader
        game="tevi"
        roomId={roomId}
        social={social}
        chatLocked={playing ? "Durante la ronda el chat se cierra, para que nadie sople dónde están." : false}
        right={
          status === "ready" &&
          (playing ? (
            <span className="flex items-center gap-1.5">
              {view.view === "3d" && <QualityButton quality={view.quality} onToggle={view.toggleQuality} />}
              <button
                onClick={() => view.choose(view.view === "3d" ? "2d" : "3d")}
                aria-label={view.view === "3d" ? "Ver en 2D" : "Ver en 3D"}
                title={view.view === "3d" ? "Ver desde arriba (2D, más liviano)" : "Ver en 3D"}
                className="flex items-center gap-1 rounded-xl bg-slate-950/60 px-2 py-2 text-xs font-bold text-white ring-1 ring-white/10"
              >
                {view.view === "3d" ? <Square className="h-4 w-4" /> : <Box className="h-4 w-4" />} {view.view === "3d" ? "2D" : "3D"}
              </button>
            </span>
          ) : (
            <PlayerBadges presence={presence} myClientId={myId} />
          ))
        }
      />
      {identity.clientId && !identity.name && <NamePrompt onSubmit={identity.setName} submitLabel="Entrar a la sala" invitedTo="tevi" />}

      {status === "loading" && <RoomLoading text="Abriendo la juguetería…" />}
      {status === "not-found" && <RoomNotFound />}
      {status === "error" && <RoomError message="No se pudo cargar la sala." />}

      {status === "ready" && state && meta && state.status === "waiting" && !online &&
        (meta.solo ? (
          <RoomLoading text="Escondiendo los juguetes…" />
        ) : (
          <main className="mx-auto w-full max-w-2xl p-4">
            <WaitingRoom
              game="tevi"
              roomId={roomId}
              hostId={meta.hostId ?? ""}
              players={Object.entries(state.players).map(([id, p]) => ({ id, ...p }))}
              presence={presence}
              myId={myId}
              summary={summary(meta)}
              settings={<RoomSettingsEditor settings={SETTINGS} roomId={roomId} meta={meta} />}
              onStart={() => startTevi(roomId, meta, connected)}
            >
              <div className="flex gap-2.5 rounded-xl bg-[#FF5FA2]/10 p-3 text-sm text-pink-50 ring-1 ring-[#FF5FA2]/25">
                <Eye className="mt-0.5 h-5 w-5 shrink-0" />
                <p>Cada uno juega desde su celular o su computadora. En cada ronda busca el que menos buscó; los demás tienen 12 segundos para esconderse.</p>
              </div>
            </WaitingRoom>
          </main>
        ))}

      {playing && state && view.ready && (
        <TeviGame
          roomId={roomId}
          state={state}
          myId={myId}
          presence={presence}
          presenceLoaded={presenceLoaded}
          view={view.view}
          shadows={view.quality === "alta"}
          onSlow={() => view.choose("2d")}
          hidKinds={hidKinds}
        />
      )}

      {status === "ready" && state && meta && state.status === "finished" && !revealing && (
        <main className="mx-auto flex w-full max-w-md flex-col gap-3 p-4">
          {state.gameNo > 0 || state.winner ? (
            <RoundResults state={state} myId={myId} reward={reward} />
          ) : (
            <OnlineWait state={state} roomId={roomId} people={peopleHere} />
          )}
          {online ? (
            state.winner && <NextRound state={state} roomId={roomId} people={peopleHere} />
          ) : (
            <>
              <AgainButton roomId={roomId} meta={meta} state={state} connected={connected} />
              {!meta.solo && <BackToRoomButton roomId={roomId} stateKey="tevi/state" gameNo={state.gameNo} hostId={meta.hostId ?? ""} presence={presence} myId={myId} />}
              {meta.solo && (
                <Link href="/te-vi-talo" className="text-center text-xs text-white/50 underline-offset-2 hover:text-white hover:underline">
                  Salir
                </Link>
              )}
            </>
          )}
        </main>
      )}
    </div>
  );
}

function RoundResults({ state, myId, reward }: { state: TeviState; myId: string; reward: RoundResult | null }) {
  const ids = cast(state).filter((id) => !state.gone[id]);
  const ranking = ids
    .map((id) => ({ id, name: displayName(state, id), color: playerInfo(state, id).color, score: state.points[id] ?? 0 }))
    .sort((a, b) => b.score - a.score);
  const seekerName = state.seeker === myId ? "Tú" : displayName(state, state.seeker);
  const title = state.winner === "seeker" ? (state.seeker === myId ? "¡Encontraste a todos!" : `¡${seekerName} encontró a todos!`) : "¡Ganaron los escondidos!";
  const winners = state.winner === "seeker" ? [state.seeker] : state.hiders;
  // Rivalries with a name: who found whom more than once in this room.
  const rivalries = Object.entries(state.found)
    .filter(([key, n]) => n >= 2 && key.split("__").includes(myId))
    .map(([key, n]) => {
      const [by, victim] = key.split("__");
      const name = (id: string) => state.players[id]?.name ?? "?";
      return by === myId ? `Encontraste a ${name(victim)} ${n} veces` : `${name(by)} te encontró ${n} veces`;
    });
  const totals = Object.entries(state.scores)
    .filter(([id]) => state.players[id])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  return (
    <GameResults ranking={ranking} myId={myId} unit="puntos" title={title} subtitle="Puntos de esta ronda" celebrate={winners.includes(myId)}>
      <div className="flex flex-col gap-2 text-sm">
        {reward && reward.gained > 0 && (
          <div className="rounded-xl bg-talo-hero/15 px-3 py-2 text-center text-talo-hero">
            <p className="font-bold">+{reward.gained} XP · Nivel {reward.level}{reward.levelsUp > 0 ? ` · ¡Subiste! Ahora eres ${titleFor(reward.level)}` : ""}</p>
            {reward.completed.map((m) => (
              <p key={m.id} className="text-xs text-white/80">Misión cumplida: {m.text} (+{m.xp})</p>
            ))}
          </div>
        )}
        {rivalries.map((r) => (
          <p key={r} className="rounded-xl bg-[#FF5FA2]/15 px-3 py-2 text-center font-bold text-pink-100">
            {r}
          </p>
        ))}
        {totals.length > 1 && (
          <div className="rounded-xl bg-white/5 p-3">
            <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-white/50">En esta sala</p>
            {totals.map(([id, n]) => (
              <p key={id} className="flex justify-between text-white/85">
                <span>{id === myId ? "Tú" : state.players[id]?.name}</span>
                <span className="font-mono">{n}</span>
              </p>
            ))}
          </div>
        )}
      </div>
    </GameResults>
  );
}

function AgainButton({ roomId, meta, state, connected }: { roomId: string; meta: TeviMeta; state: TeviState; connected: string[] }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      disabled={busy}
      onClick={() => {
        setBusy(true);
        trackEvent("tevi_rematch", { game: "tevi", round: state.gameNo + 1 });
        playAgain(roomId, state.gameNo, meta, connected)
          .catch(console.error)
          .finally(() => setBusy(false));
      }}
      className={`w-full ${PRIMARY_BUTTON}`}
    >
      Otra ronda (cambia el buscador)
    </button>
  );
}

/** A public table between rounds: the countdown, or waiting for people with the bots offer. */
function NextRound({ state, roomId, people }: { state: TeviState; roomId: string; people: number }) {
  const now = useServerNow(true, 500);
  const left = now ? Math.max(0, Math.ceil((state.nextAt - now) / 1000)) : 0;
  const enough = people >= ONLINE_MIN_PEOPLE || state.wantBots;
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      {enough ? <p className="text-sm text-white/70">{left > 0 ? `La próxima ronda arranca en ${left} s` : "Arrancando la próxima ronda…"}</p> : <OnlineWait state={state} roomId={roomId} people={people} compact />}
      <Link href="/te-vi-talo" className="text-xs text-white/50 underline-offset-2 hover:text-white hover:underline">
        Salir
      </Link>
    </div>
  );
}

/** Waiting for people at a public table; after a few seconds, «Entrar con IA» or «Esperar humanos». */
function OnlineWait({ state, roomId, people, compact = false }: { state: TeviState; roomId: string; people: number; compact?: boolean }) {
  const [shownAt] = useState(() => Date.now());
  const [offer, setOffer] = useState(false);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOffer(true), Math.max(0, ONLINE_OFFER_MS - (Date.now() - shownAt)));
    return () => clearTimeout(t);
  }, [shownAt]);
  if (state.wantBots) return <RoomLoading text="Llamando a los bots…" />;
  return (
    <div className={`flex flex-col items-center gap-3 text-center ${compact ? "" : "rounded-[20px] border border-white/[0.08] bg-[#1c1c1c] p-5"}`}>
      <p className="font-display text-lg text-white">Esperando gente</p>
      <p className="text-sm text-white/60">
        {people} de {ONLINE_MIN_PEOPLE} para empezar. La ronda arranca sola cuando haya suficientes.
      </p>
      {offer && !waiting && (
        <div className="grid w-full grid-cols-2 gap-2">
          <button onClick={() => askForBots(roomId).catch(console.error)} className={PRIMARY_BUTTON}>
            Entrar con IA
          </button>
          <button onClick={() => setWaiting(true)} className="rounded-2xl border border-white/20 px-4 py-3 text-sm font-bold text-white hover:border-white/40">
            Esperar humanos
          </button>
        </div>
      )}
      {offer && (
        <p className="text-xs text-white/45">Los bots siempre se ven como bots. {waiting ? "Puedes llamarlos cuando quieras." : ""}</p>
      )}
      {waiting && (
        <button onClick={() => askForBots(roomId).catch(console.error)} className="text-xs font-bold text-talo-hero underline-offset-2 hover:underline">
          Mejor entrar con IA
        </button>
      )}
    </div>
  );
}
