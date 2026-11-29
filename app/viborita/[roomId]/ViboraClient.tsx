"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Smartphone } from "lucide-react";
import { useViboraAccountSync, useViboraProgress } from "@/components/vibora/SnakePreview";
import { RewardLine } from "@/components/vibora/Hud";
import { TEAM_INFO, teamOf, teamTotals, type Team } from "@/lib/vibora";
import { applyLife, levelOf, loadProgress, storeProgress, validLook, type LifeResult } from "@/lib/viboraProgress";
import { isFirebaseConfigured } from "@/lib/firebase";
import {
  getViboraMeta,
  joinVibora,
  normalizeMeta,
  playAgain,
  snakeInfo,
  startVibora,
  subscribeVibora,
  type ViboraMeta,
  type ViboraState,
} from "@/lib/vibora";
import { useClientIdentity } from "@/hooks/useClientIdentity";
import { useRoomPresence } from "@/hooks/useRoomPresence";
import NamePrompt from "@/components/NamePrompt";
import WaitingRoom from "@/components/WaitingRoom";
import PlayerBadges from "@/components/PlayerBadges";
import RoomHeader from "@/components/RoomHeader";
import FirebaseSetupNotice from "@/components/FirebaseSetupNotice";
import GameResults from "@/components/Results";
import { RoomLoading, RoomNotFound, RoomError } from "@/components/RoomStatus";
import { BackToRoomButton, RoomSettingsEditor } from "@/components/RoomSettings";
import { watchRoomMeta } from "@/lib/roomSettings";
import { PRIMARY_BUTTON } from "@/components/ui";
import { SETTINGS } from "../settings";
import { placeIn, useAwardMatch } from "@/hooks/useAwardMatch";

const ViboraGame = dynamic(() => import("@/components/vibora/Game"), { ssr: false });
/** The match's stats live in the game's module (it unmounts when the match ends). */
const statsModule = () => import("@/components/vibora/Game");

type Status = "loading" | "not-found" | "ready" | "error";

function summary(meta: ViboraMeta): string {
  return `${meta.mode === "equipos" ? "Rojo contra azul" : "Todos contra todos"} · ${meta.minutes} min · ${meta.snakes ? `${meta.snakes} víboras en el mapa` : "solo los de la sala"}`;
}

export default function ViboraClient({ roomId }: { roomId: string }) {
  const identity = useClientIdentity();
  const router = useRouter();
  const configured = isFirebaseConfigured();
  const [status, setStatus] = useState<Status>("loading");
  const [meta, setMeta] = useState<ViboraMeta | null>(null);
  const [state, setState] = useState<ViboraState | null>(null);

  const myId = identity.clientId;
  const me = myId && identity.name ? { clientId: myId, name: identity.name, color: identity.color } : null;
  const presence = useRoomPresence(roomId, status === "ready" ? me : null);
  const presenceLoaded = !!myId && myId in presence;

  useEffect(() => {
    if (!configured || !identity.clientId || !identity.name) return;
    let cancelled = false;
    let unsub: (() => void) | undefined;
    const unsubMeta = watchRoomMeta<NonNullable<Awaited<ReturnType<typeof getViboraMeta>>>>(
      roomId,
      (raw) => {
        if (cancelled) return;
        if (!raw) return setStatus("not-found");
        if (raw.game !== "vibora") return router.replace(`/sala/${roomId}`);
        setMeta(normalizeMeta(raw));
        unsub ??= subscribeVibora(roomId, setState);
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
  // My look and level travel with my player, so everyone draws my snake as I set it.
  const progress = useViboraProgress();
  useViboraAccountSync();
  const level = progress ? levelOf(progress.xp).level : 1;
  const lookKey = progress ? JSON.stringify(validLook(progress.look, level)) : "";
  useEffect(() => {
    if (!hasState || !identity.clientId || !identity.name || !lookKey) return;
    joinVibora(roomId, identity.clientId, { name: identity.name, color: identity.color, look: JSON.parse(lookKey), lv: level }).catch(console.error);
  }, [hasState, roomId, identity.clientId, identity.name, identity.color, lookKey, level]);

  // Ranking: my place by final size once a friends' match is over (online worlds never end, so
  // they don't count). The room's settings call its extra snakes bots.
  const awardIds = state ? Object.keys(state.final) : [];
  useAwardMatch(
    "vibora",
    roomId,
    state?.gameNo ?? 0,
    state?.status === "finished" && !state.online && awardIds.includes(myId)
      ? {
          place:
            state.mode === "equipos"
              ? state.winTeam
                ? teamOf(state, myId) === state.winTeam
                  ? 1
                  : 2
                : null
              : placeIn(awardIds.map((id) => ({ id, score: state.final[id] ?? 0 })), myId),
          players: state.mode === "equipos" ? 2 : awardIds.length,
          // Viborita's bots pass for people on purpose (CLAUDE.md): they count like anyone.
        }
      : null
  );

  if (!configured) return <FirebaseSetupNotice />;

  const connected = Object.keys(presence);
  const playing = status === "ready" && state && meta && state.status === "playing";

  return (
    <div className={`flex flex-col ${playing ? "h-dvh overflow-hidden" : "min-h-dvh"}`}>
      <RoomHeader
        game="vibora"
        roomId={roomId}
        social={!meta?.online}
        right={status === "ready" && !playing && <PlayerBadges presence={presence} myClientId={myId} />}
      />

      {identity.clientId && !identity.name && <NamePrompt onSubmit={identity.setName} submitLabel="Entrar a la sala" invitedTo="vibora" />}

      {status === "loading" && <RoomLoading text="Despertando a las víboras…" />}
      {status === "not-found" && <RoomNotFound />}
      {status === "error" && <RoomError message="No se pudo cargar la sala." />}

      {status === "ready" && state && meta && state.status === "waiting" && (
        <main className="mx-auto w-full max-w-2xl p-4">
          <WaitingRoom
            game="vibora"
            roomId={roomId}
            hostId={meta.hostId ?? ""}
            players={Object.entries(state.players).map(([id, p]) => ({ id, ...p }))}
            presence={presence}
            myId={myId}
            summary={summary(meta)}
            settings={<RoomSettingsEditor settings={SETTINGS} roomId={roomId} meta={meta} />}
            onStart={() => startVibora(roomId, meta, connected)}
          >
            <div className="flex gap-2.5 rounded-xl bg-lime-500/10 p-3 text-sm text-lime-100 ring-1 ring-lime-400/20">
              <Smartphone className="mt-0.5 h-5 w-5 shrink-0" />
              <p>
                Cada uno juega desde su teléfono o su computadora. Come bolitas para crecer, agarra poderes y crúzate delante de los demás para
                que choquen contra tu cuerpo{meta.mode === "equipos" ? " (tus compañeros te atraviesan)" : ""}. Si chocas, vuelves chica a los pocos segundos.
              </p>
            </div>
          </WaitingRoom>
        </main>
      )}

      {playing && <ViboraGame roomId={roomId} state={state} myId={myId} presence={presence} presenceLoaded={presenceLoaded} />}

      {status === "ready" && state && meta && state.status === "finished" && (
        <main className="mx-auto flex w-full max-w-2xl flex-col gap-3 p-4">
          <Results roomId={roomId} meta={meta} state={state} myId={myId} connected={connected} />
          <BackToRoomButton roomId={roomId} stateKey="vibora/state" gameNo={state.gameNo} hostId={meta.hostId ?? ""} presence={presence} myId={myId} />
        </main>
      )}
    </div>
  );
}

function Results({
  roomId,
  meta,
  state,
  myId,
  connected,
}: {
  roomId: string;
  meta: ViboraMeta;
  state: ViboraState;
  myId: string;
  connected: string[];
}) {
  const [busy, setBusy] = useState(false);
  const ranking = Object.entries(state.final)
    .map(([id, score]) => ({ id, ...snakeInfo(state, id), score }))
    .sort((a, b) => b.score - a.score);
  const wins = state.wins[myId] ?? 0;
  const teams = state.mode === "equipos";
  const totals = teams ? teamTotals(state, state.final) : null;
  const won = teams ? !!state.winTeam && teamOf(state, myId) === state.winTeam : ranking[0]?.id === myId && (ranking[1]?.score ?? -1) < ranking[0].score;
  const reward = useMatchReward(`${roomId}:${state.gameNo}`, won);
  return (
    <>
    {totals && (
      <div className="flex flex-col items-center gap-2 rounded-[22px] bg-[#1c1c1c] p-4 text-center ring-1 ring-white/[0.08]">
        <p className="font-display text-2xl text-white">
          {state.winTeam ? `¡Ganó el equipo ${TEAM_INFO[state.winTeam].label.toLowerCase()}!` : "¡Empate entre equipos!"}
        </p>
        <div className="flex w-full max-w-sm gap-2">
          {(["red", "blue"] as Team[]).map((t) => (
            <div
              key={t}
              className={`flex flex-1 flex-col items-center rounded-2xl px-3 py-2 ${state.winTeam === t ? "ring-[3px] ring-talo-hero" : ""}`}
              style={{ background: TEAM_INFO[t].color }}
            >
              <span className="text-xs font-bold text-white/85">
                {TEAM_INFO[t].label}
                {teamOf(state, myId) === t ? " · tu equipo" : ""}
              </span>
              <span className="font-display text-3xl text-white">{totals[t]}</span>
            </div>
          ))}
        </div>
      </div>
    )}
    {reward && (
      <div className="rounded-[22px] bg-[#1c1c1c] p-4 ring-1 ring-white/[0.08]">
        <RewardLine reward={reward} />
      </div>
    )}
    <GameResults
      ranking={ranking}
      myId={myId}
      subtitle={wins > 1 ? `Llevas ${wins} partidas ganadas` : undefined}
      actions={
        <button
          disabled={busy}
          onClick={() => {
            setBusy(true);
            playAgain(roomId, state.gameNo, meta, connected)
              .catch(console.error)
              .finally(() => setBusy(false));
          }}
          className={`w-full ${PRIMARY_BUTTON}`}
        >
          Otra partida
        </button>
      }
    />
    </>
  );
}

/**
 * The match's experience, applied once per match (`vibora.ultimaPartida`
 * keeps it, so a reload still shows it).
 */
function useMatchReward(key: string, won: boolean): LifeResult | null {
  const [reward, setReward] = useState<LifeResult | null>(null);
  useEffect(() => {
    let cancelled = false;
    statsModule().then(({ matchStats }) => {
      if (cancelled) return;
      try {
        const saved = JSON.parse(localStorage.getItem("vibora.ultimaPartida") ?? "null") as { key: string; result: LifeResult } | null;
        if (saved?.key === key) return setReward(saved.result);
        const stats = matchStats(key);
        if (!stats) return;
        const { next, result } = applyLife(loadProgress(), { ...stats, won });
        storeProgress(next);
        localStorage.setItem("vibora.ultimaPartida", JSON.stringify({ key, result }));
        setReward(result);
      } catch {}
    });
    return () => {
      cancelled = true;
    };
  }, [key, won]);
  return reward;
}
