"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { MonitorPlay, Trophy, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { useAccount } from "@/components/AccountProvider";
import { addFriendByCode, signInWithGoogle } from "@/lib/account";
import { useServerNow } from "@/hooks/useServerNow";
import { serverNow } from "@/lib/serverTime";
import { isFirebaseConfigured } from "@/lib/firebase";
import { PATTERNS, VARIANTS } from "@/lib/bingo";
import {
  ONLINE_WORLDS,
  clearOldMarks,
  createBingoRoom,
  ensureWorld,
  getBingoMeta,
  nextOnlineRound,
  setFollowUp,
  joinBingo,
  missingWith,
  podiumScores,
  subscribeMarks,
  type MarksSnap,
  normalizeMeta,
  playAgain,
  playerInfo,
  startBingo,
  subscribeBingo,
  type BingoMeta,
  type BingoState,
} from "@/lib/bingoRoom";
import { useClientIdentity } from "@/hooks/useClientIdentity";
import { useRoomPresence } from "@/hooks/useRoomPresence";
import NamePrompt from "@/components/NamePrompt";
import WaitingRoom, { startPermission } from "@/components/WaitingRoom";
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
import type { PresenceMap } from "@/lib/presence";
import { PrefsPanel } from "@/components/bingo/prefs";
import { winnersTitle } from "@/lib/bingoSolo";
import RewardPanel from "@/components/bingo/Rewards";
import { roundStatsCache } from "@/components/bingo/roundStats";
import { useBingoAccountSync, useBingoProgress } from "@/components/bingo/useBingoProgress";
import { applyRound, loadProgress, storeProgress, type RoundReward } from "@/lib/bingoProgress";

const RoomGame = dynamic(() => import("@/components/bingo/RoomGame"), { ssr: false });

type Status = "loading" | "not-found" | "ready" | "error";

function summary(meta: BingoMeta): string {
  const pattern = meta.variant === "clasico" ? ` · ${PATTERNS[meta.pattern].label}` : "";
  const mode = meta.mode === "fiesta" ? "Fiesta Talo · " : "";
  const cards = (meta.cards ?? 1) > 1 ? ` · ${meta.cards} cartones` : "";
  const where = meta.view === "pantalla" ? "En pantalla grande · " : "";
  return `${where}${mode}${VARIANTS[meta.variant].label}${pattern}${cards} · una bola cada ${meta.speed} s${meta.fill ? ` · bots hasta ${meta.fill}` : ""}`;
}

export default function BingoClient({ roomId }: { roomId: string }) {
  const identity = useClientIdentity();
  const router = useRouter();
  const configured = isFirebaseConfigured();
  const [status, setStatus] = useState<Status>("loading");
  const [meta, setMeta] = useState<BingoMeta | null>(null);
  const [state, setState] = useState<BingoState | null>(null);
  const { profile } = useAccount();
  const code = profile?.code;

  const myId = identity.clientId;
  const me = myId && identity.name ? { clientId: myId, name: identity.name, color: identity.color } : null;
  const presence = useRoomPresence(roomId, status === "ready" ? me : null);
  const presenceLoaded = !!myId && myId in presence;

  useBingoAccountSync();

  useEffect(() => {
    if (!configured || !identity.clientId || !identity.name) return;
    let cancelled = false;
    let unsub: (() => void) | undefined;
    const unsubMeta = watchRoomMeta<NonNullable<Awaited<ReturnType<typeof getBingoMeta>>>>(
      roomId,
      (raw) => {
        if (cancelled) return;
        // A public world nobody had opened (or that was cleaned up) is made on the spot.
        if (!raw && ONLINE_WORLDS.includes(roomId)) {
          ensureWorld(roomId).catch(() => !cancelled && setStatus("not-found"));
          return;
        }
        if (!raw) return setStatus("not-found");
        if (raw.game !== "bingo") return router.replace(`/sala/${roomId}`);
        setMeta(normalizeMeta(raw));
        unsub ??= subscribeBingo(roomId, setState);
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
    // «?mirar=1» (the lobby's «Solo mirar»): in as a watcher, without a card.
    const watch = new URLSearchParams(window.location.search).get("mirar") === "1";
    joinBingo(roomId, identity.clientId, { name: identity.name, color: identity.color, ...(watch ? { watch: true } : {}), ...(code ? { code } : {}) }).catch(console.error);
  }, [hasState, roomId, identity.clientId, identity.name, identity.color, code]);

  // Public worlds: the next round starts by itself once the results have shown.
  const online = !!state?.online;
  const waitingNext = online && !!state && state.status !== "playing" && presenceLoaded;
  const nextAt = state?.nextAt ?? 0;
  const connectedKey = Object.keys(presence).sort().join(",");
  useEffect(() => {
    if (!waitingNext) return;
    const wait = Math.max(0, nextAt - serverNow()) + Math.random() * 500;
    const t = setTimeout(() => nextOnlineRound(roomId, connectedKey.split(",")).catch(console.error), wait);
    return () => clearTimeout(t);
  }, [waitingNext, nextAt, roomId, connectedKey]);

  // Old rounds' marks and reactions aren't needed any more.
  const gameNo = state?.gameNo ?? 0;
  useEffect(() => {
    if (gameNo > 0) clearOldMarks(roomId, gameNo);
  }, [roomId, gameNo]);

  // Ranking: a round is a match; bots are shown as bots here.
  useAwardMatch(
    "bingo",
    roomId,
    `${state?.gameNo ?? 0}:${state?.startedAt ?? 0}`,
    state?.status === "finished" && state.roster.includes(myId) && state.winners.length
      ? {
          place: placeIn(state.roster.map((id) => ({ id, score: state.scores[id] ?? 0 })), myId),
          players: state.roster.length,
          vsBotsOnly: state.roster.every((id) => id === myId || id in state.bots),
        }
      : null
  );

  if (!configured) return <FirebaseSetupNotice />;
  const connected = Object.keys(presence);

  return (
    // While playing the page is exactly the screen: the game scrolls inside it and «¡BINGO!» stays at the bottom.
    <div className={`flex flex-col bg-talo-ink ${state?.status === "playing" ? "h-dvh overflow-hidden" : "min-h-dvh"}`}>
      {/* Public worlds: reactions and set phrases only (no chat or voice with strangers). */}
      <RoomHeader game="bingo" roomId={roomId} social={!online} right={status === "ready" && <PlayerBadges presence={presence} myClientId={myId} />} />
      {identity.clientId && !identity.name && <NamePrompt onSubmit={identity.setName} submitLabel="Entrar a la sala" invitedTo="bingo" />}

      {status === "loading" && <RoomLoading text="Girando la tómbola…" />}
      {status === "not-found" && <RoomNotFound />}
      {status === "error" && <RoomError message="No se pudo cargar la sala." />}

      {status === "ready" && state && meta && state.status === "waiting" && !online && (
        <main className="mx-auto w-full max-w-2xl p-4">
          <WaitingRoom
            game="bingo"
            roomId={roomId}
            hostId={meta.hostId ?? ""}
            players={Object.entries(state.players).map(([id, p]) => ({ id, ...p }))}
            presence={presence}
            myId={myId}
            summary={summary(meta)}
            settings={<RoomSettingsEditor settings={SETTINGS} roomId={roomId} meta={meta} />}
            onStart={() => startBingo(roomId, meta, connected)}
          >
            <a
              href={`/bingo/${roomId}/pantalla`}
              target="_blank"
              rel="noopener"
              className="flex items-center gap-3 rounded-xl bg-white/[0.06] p-3 text-sm text-white ring-1 ring-white/10 hover:bg-white/[0.1]"
            >
              <MonitorPlay className="h-6 w-6 shrink-0 text-talo-hero" />
              {meta.view === "pantalla" ? (
                <span>
                  <span className="block font-bold">Esta sala se juega con pantalla grande</span>
                  <span className="block text-white/60">
                    La tómbola y el locutor van en la tele. Si la cerraron, ábrela de nuevo desde aquí en la computadora conectada. Tú juegas tus cartones en este celular.
                  </span>
                </span>
              ) : (
                <span>
                  <span className="block font-bold">¿Están juntos? Fiesta presencial</span>
                  <span className="block text-white/60">Abre la sala en una tele o un proyector: ahí van la tómbola y el locutor, y cada uno juega su cartón desde el celular.</span>
                </span>
              )}
            </a>
            <details className="rounded-xl bg-white/[0.04] px-3 py-2 text-white ring-1 ring-white/10">
              <summary className="min-h-9 cursor-pointer py-1.5 text-sm font-bold">Voz, vibración y accesibilidad</summary>
              <div className="mt-2">
                <PrefsPanel />
              </div>
            </details>
          </WaitingRoom>
        </main>
      )}

      {status === "ready" && state && state.status === "playing" && (
        <RoomGame roomId={roomId} state={state} myId={myId} presence={presence} presenceLoaded={presenceLoaded} />
      )}

      {status === "ready" && state && meta && state.status === "finished" &&
        (online && !state.roster.length ? (
          <RoomLoading text="Preparando la primera ronda…" />
        ) : (
          <Final roomId={roomId} meta={meta} state={state} myId={myId} connected={connected} presence={presence} />
        ))}
    </div>
  );
}

function Final({
  roomId,
  meta,
  state,
  myId,
  connected,
  presence,
}: {
  roomId: string;
  meta: BingoMeta;
  state: BingoState;
  myId: string;
  connected: string[];
  presence: PresenceMap;
}) {
  const [busy, setBusy] = useState(false);
  const [marks, setMarks] = useState<Record<string, MarksSnap>>({});
  useEffect(() => subscribeMarks(roomId, state.gameNo, setMarks), [roomId, state.gameNo]);
  const scores = podiumScores(state, marks);
  const ranking = state.roster
    .map((id) => ({ id, ...playerInfo(state, id), name: state.bots[id] ? `${playerInfo(state, id).name} (bot)` : playerInfo(state, id).name, score: scores[id] ?? 0 }))
    .sort((a, b) => Number(state.winners.includes(b.id)) - Number(state.winners.includes(a.id)) || b.score - a.score);
  const reward = useRoomReward(roomId, state, myId, marks);
  const progress = useBingoProgress();
  const canStart = !state.online && startPermission(meta.hostId ?? "", undefined, presence, myId).canStart;
  const router = useRouter();
  const followUp = async () => {
    setBusy(true);
    try {
      const id = await createBingoRoom(myId, { variant: state.variant, pattern: state.pattern, speed: state.speed, fill: 0, mode: state.mode, cards: meta.cards ?? 1, view: "celular" });
      await setFollowUp(roomId, id, myId);
      router.push(`/bingo/${id}`);
    } catch (err) {
      console.error(err);
      setBusy(false);
    }
  };
  const falses = Object.entries(state.falses).sort((a, b) => b[1] - a[1])[0];
  const wins = state.wins[myId] ?? 0;
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-3 p-4">
      <GameResults
        ranking={ranking}
        myId={myId}
        title={winnersTitle(state.winners.map((id) => (id === myId ? "Tú" : playerInfo(state, id).name)))}
        subtitle={wins > 1 ? `Llevas ${wins} rondas ganadas en esta sala` : undefined}
        actions={
          state.online ? (
            <NextRound nextAt={state.nextAt} />
          ) : canStart ? (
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
              ¡Otra ronda!
            </button>
          ) : (
            <p className="text-sm text-white/50">Esperando a que el anfitrión arranque otra ronda…</p>
          )
        }
      >
        {falses && falses[1] > 0 && (
          <span className="mx-auto flex w-fit items-center gap-1.5 rounded-full bg-talo-hero px-3 py-1 text-sm font-bold text-talo-ink">
            <Trophy className="h-4 w-4" /> Rey del drama: {falses[0] === myId ? "tú" : playerInfo(state, falses[0]).name}
          </span>
        )}
      </GameResults>
      {reward && <RewardPanel reward={reward} progress={progress} />}
      <Together state={state} myId={myId} busy={busy} onFollowUp={followUp} />
      {!state.online && <BackToRoomButton roomId={roomId} stateKey="bingo/state" gameNo={state.gameNo} hostId={meta.hostId ?? ""} presence={presence} myId={myId} />}
    </main>
  );
}

/**
 * The progress of a round I played, applied once (this device remembers the
 * last round it applied, so a reload shows the same reward instead of a new one).
 */
const LAST_KEY = "bingo.ultimaRonda";
function useRoomReward(roomId: string, state: BingoState, myId: string, marks: Record<string, MarksSnap>): RoundReward | null {
  const [reward, setReward] = useState<RoundReward | null>(null);
  const key = `${roomId}:${state.gameNo}:${state.startedAt}`;
  const mine = state.roster.includes(myId);
  const ready = mine && state.status === "finished" && myId in marks;
  useEffect(() => {
    if (!ready) return;
    try {
      const last = JSON.parse(localStorage.getItem(LAST_KEY) ?? "null") as { key: string; reward: RoundReward } | null;
      if (last?.key === key) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the reward already applied for this round
        setReward(last.reward);
        return;
      }
    } catch {}
    const cache = roundStatsCache.get(`${roomId}:${state.gameNo}`);
    const snap = marks[myId];
    const won = state.winners.includes(myId);
    const p = loadProgress();
    const { next, reward: r } = applyRound(p, {
      variant: state.variant,
      pattern: state.pattern,
      fiesta: state.mode === "fiesta",
      cards: cache?.cards ?? (state.cards[myId]?.length || 1),
      won,
      tie: won && state.winners.length > 1,
      rightMarks: cache?.rightMarks ?? snap.cards.reduce((n, l) => n + l.length, 0),
      wrongTaps: cache?.wrongTaps ?? 0,
      falseClaims: state.falses[myId] ?? 0,
      maxCombo: cache?.maxCombo ?? 0,
      helpers: cache?.helpers ?? [],
      stampsDropped: cache?.stamps ?? 0,
      nearMiss: !won && state.winners.length > 0 && missingWith(state, myId, snap.cards) === 1,
      brindis: state.winners.length > 0,
      people: state.roster.filter((id) => !state.bots[id]).length,
      online: state.online,
      daily: false,
      wonAtBall: won ? state.balls.length : 0,
      theme: p.theme,
    });
    storeProgress(next);
    try {
      localStorage.setItem(LAST_KEY, JSON.stringify({ key, reward: r }));
    } catch {}
    setReward(r);
    // Once per round: `key` stands for it; `marks` only needs to have arrived.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, key]);
  return reward;
}

function NextRound({ nextAt }: { nextAt: number }) {
  const now = useServerNow(true, 500);
  const left = now ? Math.max(0, Math.ceil((nextAt - now) / 1000)) : 0;
  return (
    <div className="flex w-full flex-col items-center gap-2">
      <p className="text-sm font-bold text-talo-hero">{left > 0 ? `La próxima ronda empieza en ${left} s` : "Empezando la próxima ronda…"}</p>
      <Link href="/bingo" className="text-xs text-white/50 underline-offset-2 hover:text-white hover:underline">
        Salir
      </Link>
    </div>
  );
}

/**
 * After a round: «Agregar a amigos» (people with a Google account) and
 * «Seguir jugando juntos» (a new private room everyone here sees).
 */
function Together({ state, myId, busy, onFollowUp }: { state: BingoState; myId: string; busy: boolean; onFollowUp: () => void }) {
  const { user, profile } = useAccount();
  const [sent, setSent] = useState<Record<string, string>>({});
  const people = state.roster.filter((id) => id !== myId && !state.bots[id]);
  if (!people.length) return null;
  const add = async (id: string, friendCode: string) => {
    if (!user) return;
    try {
      const r = await addFriendByCode(user.uid, friendCode);
      setSent((s) => ({ ...s, [id]: r === "sent" ? "Solicitud enviada" : r === "friends" || r === "already" ? "Ya son amigos" : r === "accepted" ? "¡Ahora son amigos!" : "No se pudo" }));
    } catch (err) {
      console.error(err);
    }
  };
  const fu = state.followUp;
  return (
    <div className="flex flex-col gap-3 rounded-[22px] bg-[#1c1c1c] p-4 ring-1 ring-white/10">
      {fu && fu.by !== myId && serverNow() - fu.at < 120_000 && (
        <Link href={`/bingo/${fu.roomId}`} className={`flex items-center justify-center gap-2 ${PRIMARY_BUTTON}`}>
          <Users className="h-5 w-5" /> {playerInfo(state, fu.by).name} armó una sala: unirme
        </Link>
      )}
      <button onClick={onFollowUp} disabled={busy} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white/[0.08] px-4 font-bold text-white hover:bg-white/[0.14] disabled:opacity-50">
        <Users className="h-5 w-5" /> Seguir jugando juntos (sala privada)
      </button>
      <div className="flex flex-col gap-1.5">
        <p className="text-xs font-bold uppercase tracking-wide text-white/40">Agregar a amigos</p>
        {people.map((id) => {
          const p = state.players[id];
          return (
            <div key={id} className="flex items-center gap-2 text-sm text-white">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: p?.color }} />
              <span className="min-w-0 flex-1 truncate">{p?.name ?? "?"}</span>
              {sent[id] ? (
                <span className="text-xs font-bold text-talo-hero">{sent[id]}</span>
              ) : !p?.code ? (
                <span className="text-xs text-white/40">Sin cuenta</span>
              ) : user && profile ? (
                <button onClick={() => add(id, p.code!)} className="flex min-h-9 items-center gap-1 rounded-lg bg-talo-hero px-3 text-xs font-bold text-talo-ink">
                  <UserPlus className="h-4 w-4" /> Agregar
                </button>
              ) : (
                <button onClick={() => signInWithGoogle().catch(console.error)} className="min-h-9 rounded-lg bg-white/[0.08] px-3 text-xs font-bold">
                  Entra con Google
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
