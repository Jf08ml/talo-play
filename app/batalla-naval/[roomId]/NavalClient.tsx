"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { isFirebaseConfigured } from "@/lib/firebase";
import {
  FLEET,
  SEAT_COLORS,
  SIZE,
  allSunk,
  emptyMap,
  fire,
  getNavalMeta,
  isHorizontal,
  isShot,
  isSunk,
  joinNaval,
  leaveSeat,
  otherSeat,
  placeShip,
  randomFleet,
  rematch,
  seatOf,
  shipAt,
  shipCells,
  shotCount,
  startNaval,
  submitFleet,
  subscribeNaval,
  takeSeat,
  unready,
  validFleet,
  type NavalState,
  type Seat,
} from "@/lib/naval";
import type { PresenceMap } from "@/lib/presence";
import { useClientIdentity } from "@/hooks/useClientIdentity";
import { useRoomPresence } from "@/hooks/useRoomPresence";
import NamePrompt from "@/components/NamePrompt";
import WaitingRoom from "@/components/WaitingRoom";
import PlayerBadges from "@/components/PlayerBadges";
import RoomHeader from "@/components/RoomHeader";
import FirebaseSetupNotice from "@/components/FirebaseSetupNotice";
import { RoomLoading, RoomNotFound, RoomError } from "@/components/RoomStatus";
import { CARD, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui";
import { Crosshair, RotateCw, Shuffle } from "lucide-react";
import Board3D, { type BoardPointer } from "@/components/naval/Board3D";
import type { BoardView, LandKind } from "@/lib/naval3d";
import { Confetti } from "@/components/Results";
import { useTurnAlert } from "@/hooks/useTurnAlert";
import { useBotPresence, useBotTurn } from "@/hooks/useBotTurn";
import { navalBotShot } from "@/lib/navalBot";
import { useAwardMatch } from "@/hooks/useAwardMatch";

type Status = "loading" | "not-found" | "ready" | "error";

const SEATS: Seat[] = ["a", "b"];

export default function NavalClient({ roomId }: { roomId: string }) {
  const identity = useClientIdentity();
  const router = useRouter();
  const configured = isFirebaseConfigured();
  const [status, setStatus] = useState<Status>("loading");
  const [state, setState] = useState<NavalState | null>(null);
  const [hostId, setHostId] = useState("");

  const myId = identity.clientId;
  const me = myId && identity.name ? { clientId: myId, name: identity.name, color: identity.color } : null;
  const presence = useRoomPresence(roomId, status === "ready" ? me : null);
  // Presence starts empty: only trust "X isn't here" once I see myself in it.
  const presenceLoaded = !!myId && myId in presence;

  useEffect(() => {
    if (!configured || !identity.clientId || !identity.name) return;
    let cancelled = false;
    let unsub: (() => void) | undefined;

    getNavalMeta(roomId)
      .then((meta) => {
        if (cancelled) return;
        if (!meta) return setStatus("not-found");
        if (meta.game !== "naval") return router.replace(`/sala/${roomId}`);
        setHostId(meta.hostId ?? "");
        unsub = subscribeNaval(roomId, setState);
        setStatus("ready");
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) setStatus("error");
      });

    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [configured, roomId, identity.clientId, identity.name, router]);

  const hasState = state !== null;
  useEffect(() => {
    if (!hasState || !identity.clientId || !identity.name) return;
    joinNaval(roomId, identity.clientId, { name: identity.name, color: identity.color }).catch(console.error);
  }, [hasState, roomId, identity.clientId, identity.name, identity.color]);

  // «Jugar en línea» against a bot: it plays from here and shows as connected while I play.
  const botId = state?.botId ?? "";
  useBotPresence(roomId, botId, botId ? state?.players[botId] : undefined, !!state && !!seatOf(state, myId));
  const botSeat = state?.seats.a === botId ? "a" : "b";
  const botActive = !!botId && !!state?.botLevel;
  // Placing: the bot sets a random fleet, taking about as long as a person would.
  useBotTurn(botActive && state.status === "placing" && !state.ready[botSeat], `place:${state?.gameNo}`, () => submitFleet(roomId, botId, randomFleet()), 5);
  const botShots = state ? shotCount(state.shots[botSeat]) : 0;
  useBotTurn(
    botActive && state.status === "playing" && state.turn === botSeat,
    `fire:${state?.gameNo}:${state ? shotCount(state.shots.a) + shotCount(state.shots.b) : 0}`,
    () => {
      if (!state?.botLevel) return;
      const idx = navalBotShot(state.fleets[otherSeat(botSeat)], state.shots[botSeat], state.botLevel);
      return fire(roomId, botId, idx, botShots);
    },
    0.8
  );

  // Ranking: my result once the game is over (the «en línea» bot counts as a person).
  useAwardMatch(
    "naval",
    roomId,
    state?.gameNo ?? 0,
    state?.status === "finished" && state.winner && seatOf(state, myId)
      ? { place: state.winner === seatOf(state, myId) ? 1 : 2, players: 2 }
      : null
  );

  if (!configured) return <FirebaseSetupNotice />;

  // The bot never leaves (its presence goes when I do).
  const isAway = (id: string) => presenceLoaded && !!id && id !== botId && !(id in presence);
  const mySeat = state ? seatOf(state, myId) : null;

  return (
    <div className="flex min-h-dvh flex-col">
      <RoomHeader
        game="naval"
        roomId={roomId}
        social={!state?.online}
        right={status === "ready" && <PlayerBadges presence={presence} myClientId={myId} />}
      />

      <main className="relative flex flex-1 flex-col">
        {identity.clientId && !identity.name && (
          <NamePrompt onSubmit={identity.setName} submitLabel="Entrar a la sala" invitedTo="naval" />
        )}

        {status === "loading" && <RoomLoading text="Preparando la flota…" />}
        {status === "not-found" && <RoomNotFound />}
        {status === "error" && <RoomError message="No se pudo cargar la sala." />}

        {status === "ready" && state && state.status === "waiting" && (
          <div className="mx-auto w-full max-w-2xl p-4">
            <WaitingRoom
              game="naval"
              roomId={roomId}
              hostId={hostId}
              players={Object.entries(state.players).map(([id, p]) => ({ id, ...p }))}
              presence={presence}
              myId={myId}
              summary="Uno contra uno · mapa de 10 × 10 · cinco barcos"
              onStart={() => startNaval(roomId)}
            >
              <SeatPicker roomId={roomId} state={state} myId={myId} isAway={isAway} />
            </WaitingRoom>
          </div>
        )}

        {status === "ready" && state && state.status === "placing" && (
          <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-4 p-4">
            <PlayersBar roomId={roomId} state={state} myId={myId} isAway={isAway} />
            {mySeat && !state.ready[mySeat] ? (
              <Placement
                key={state.gameNo}
                color={SEAT_COLORS[mySeat].color}
                initial={validFleet(state.fleets[mySeat]) ? state.fleets[mySeat] : null}
                onReady={(fleet) => submitFleet(roomId, myId, fleet).catch(console.error)}
              />
            ) : (
              <div className={`${CARD} flex flex-col items-center gap-3 text-center`}>
                <p className="font-display text-lg font-semibold text-slate-100">
                  {mySeat ? "¡Flota lista!" : "Los capitanes están ubicando sus barcos…"}
                </p>
                <p className="text-sm text-slate-400">
                  {mySeat
                    ? `Esperando a que ${nameOf(state, state.seats[otherSeat(mySeat)], myId)} ubique la suya.`
                    : "En cuanto los dos estén listos, empieza la batalla."}
                </p>
                {mySeat && (
                  <button onClick={() => unready(roomId, myId)} className={`w-full max-w-xs text-sm ${SECONDARY_BUTTON}`}>
                    Cambiar mi flota
                  </button>
                )}
              </div>
            )}
            <Spectators state={state} presence={presence} myId={myId} />
          </div>
        )}

        {status === "ready" && state && (state.status === "playing" || state.status === "finished") && (
          <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 p-4">
            <PlayersBar roomId={roomId} state={state} myId={myId} isAway={isAway} />
            {state.status === "finished" && <ResultBanner roomId={roomId} state={state} myId={myId} />}
            <Battle roomId={roomId} state={state} myId={myId} />
            <Spectators state={state} presence={presence} myId={myId} />
          </div>
        )}
      </main>
    </div>
  );
}

function nameOf(state: NavalState, id: string, myId: string): string {
  if (id === myId) return "tú";
  return state.players[id]?.name ?? "?";
}

function SeatPicker({
  roomId,
  state,
  myId,
  isAway,
}: {
  roomId: string;
  state: NavalState;
  myId: string;
  isAway: (id: string) => boolean;
}) {
  const mySeat = seatOf(state, myId);
  const ready = state.seats.a && state.seats.b;
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2">
        {SEATS.map((seat) => {
          const occupant = state.seats[seat];
          const free = !occupant || isAway(occupant);
          const { label, color } = SEAT_COLORS[seat];
          return (
            <div
              key={seat}
              className="flex flex-col items-center gap-2 rounded-xl border bg-slate-950/40 p-3 text-center"
              style={{ borderColor: `${color}55` }}
            >
              <p className="text-xs uppercase tracking-wide" style={{ color }}>
                {label}
              </p>
              <p className={`text-sm font-medium ${occupant && !isAway(occupant) ? "text-slate-100" : "text-slate-500"}`}>
                {occupant ? (occupant === myId ? "Tú" : nameOf(state, occupant, myId)) : "Libre"}
                {occupant && isAway(occupant) && " (se fue)"}
              </p>
              {occupant !== myId && free && (
                <button
                  onClick={() => takeSeat(roomId, myId, seat, occupant)}
                  className="rounded-md border px-3 py-1 text-xs font-medium"
                  style={{ borderColor: color, color }}
                >
                  Capitanear esta
                </button>
              )}
              {occupant === myId && (
                <button onClick={() => leaveSeat(roomId, myId)} className="text-xs text-slate-500 hover:text-slate-300">
                  Prefiero mirar
                </button>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-center text-xs text-slate-500">
        {!ready
          ? "Falta un capitán: mándale el link a tu rival."
          : mySeat
            ? "Al empezar, cada uno ubica sus barcos."
            : "Los dos lugares están ocupados: vas a mirar la batalla."}
      </p>
    </div>
  );
}

function PlayersBar({
  roomId,
  state,
  myId,
  isAway,
}: {
  roomId: string;
  state: NavalState;
  myId: string;
  isAway: (id: string) => boolean;
}) {
  const mySeat = seatOf(state, myId);
  return (
    <div className="grid grid-cols-2 gap-2">
      {SEATS.map((seat) => {
        const id = state.seats[seat];
        const { color } = SEAT_COLORS[seat];
        const active = state.status === "playing" && state.turn === seat;
        const away = isAway(id);
        const sunk = FLEET.filter((_, i) => isSunk(state.fleets[seat], state.shots[otherSeat(seat)], i)).length;
        const line =
          state.status === "placing"
            ? state.ready[seat]
              ? "Flota lista ✓"
              : "Ubicando barcos…"
            : active
              ? seat === mySeat
                ? "¡Te toca disparar!"
                : "Apuntando…"
              : `${FLEET.length - sunk} de ${FLEET.length} barcos a flote`;
        return (
          <div
            key={seat}
            className={`flex items-center gap-2.5 rounded-xl border bg-slate-900/70 p-3 transition ${
              active || state.status !== "playing" ? "" : "opacity-70"
            }`}
            style={{
              borderColor: active ? color : "#33415580",
              boxShadow: active ? `0 0 20px ${color}66` : undefined,
            }}
          >
            <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: color }} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-slate-100">
                {id ? (id === myId ? "Tú" : nameOf(state, id, myId)) : "—"}
                {away && <span className="font-normal text-slate-500"> (se fue)</span>}
              </p>
              <p className="text-xs text-slate-400">
                {line}
                {(state.wins[id] ?? 0) > 0 && ` · ${state.wins[id]} ganadas`}
              </p>
            </div>
            {away && !mySeat && (
              <button
                onClick={() => takeSeat(roomId, myId, seat, id)}
                className="rounded-md border border-cyan-400/60 px-2 py-1 text-xs text-cyan-300"
              >
                Tomar su lugar
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** A 10×10 map; `cell` draws each square's content and classes. */
function MapGrid({
  cell,
  onCell,
  label,
  small = false,
}: {
  cell: (idx: number) => { className: string; content?: ReactNode; clickable?: boolean };
  onCell?: (idx: number) => void;
  label: ReactNode;
  small?: boolean;
}) {
  return (
    <div className={`flex w-full flex-col gap-1.5 ${small ? "max-w-[17rem]" : "max-w-md"}`}>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <div
        className="grid gap-[2px] rounded-xl bg-sky-950 p-1.5 ring-1 ring-sky-500/30 shadow-[0_0_25px_rgba(14,165,233,0.15)]"
        style={{ gridTemplateColumns: `repeat(${SIZE}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: SIZE * SIZE }, (_, idx) => {
          const c = cell(idx);
          return (
            <button
              key={idx}
              onClick={() => onCell?.(idx)}
              disabled={!c.clickable}
              aria-label={`${String.fromCharCode(65 + Math.floor(idx / SIZE))}${(idx % SIZE) + 1}`}
              className={`relative flex aspect-square items-center justify-center rounded-[3px] text-[10px] ${c.className} ${
                c.clickable ? "cursor-pointer" : "cursor-default"
              }`}
            >
              {c.content}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const MISS_DOT = <span className="h-1.5 w-1.5 rounded-full bg-sky-200/70" />;
const HIT_MARK = <span className="font-bold leading-none text-white">✕</span>;

const cellName = (idx: number) => `${String.fromCharCode(65 + Math.floor(idx / SIZE))}${(idx % SIZE) + 1}`;

/** Where a ship grabbed at its `offset`-th cell would start if dropped on `idx`, kept inside the map. */
function dropCandidate(fleet: string, ship: number, idx: number, offset: number) {
  const horizontal = isHorizontal(fleet, ship);
  const len = FLEET[ship].len;
  let r = Math.floor(idx / SIZE);
  let c = idx % SIZE;
  if (horizontal) c = Math.max(0, Math.min(SIZE - len, c - offset));
  else r = Math.max(0, Math.min(SIZE - len, r - offset));
  const start = r * SIZE + c;
  const cells = Array.from({ length: len }, (_, k) => (horizontal ? start + k : start + k * SIZE));
  return { cells, ok: false, next: placeShip(fleet, ship, start, horizontal) };
}

type Ghost = { cells: number[]; ok: boolean; next: string | null };

function Placement({ initial, color, onReady }: { initial: string | null; color: string; onReady: (fleet: string) => void }) {
  const [fleet, setFleet] = useState<string>(() => initial ?? randomFleet());
  const [selected, setSelected] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ghost, setGhostState] = useState<Ghost | null>(null);
  const ghostRef = useRef<Ghost | null>(null);
  const drag = useRef<{ ship: number; offset: number; from: number; moved: boolean; wasSelected: boolean } | null>(null);
  const setGhost = (g: Ghost | null) => {
    ghostRef.current = g;
    setGhostState(g);
  };

  /** Moves the selected ship so it starts at `idx`, nudged back inside the map if it sticks out. */
  const moveTo = (ship: number, idx: number, horizontal: boolean) => {
    const len = FLEET[ship].len;
    let r = Math.floor(idx / SIZE);
    let c = idx % SIZE;
    if (horizontal) c = Math.min(c, SIZE - len);
    else r = Math.min(r, SIZE - len);
    const next = placeShip(fleet, ship, r * SIZE + c, horizontal);
    if (!next) return false;
    setFleet(next);
    return true;
  };

  const rotate = (ship = selected) => {
    if (ship === null) return;
    setProblem(null);
    if (!moveTo(ship, shipCells(fleet, ship)[0], !isHorizontal(fleet, ship))) {
      setProblem("No hay lugar para girarlo ahí. Muévelo primero.");
    }
  };

  /** Keyboard: 1–5 pick a ship, arrows move it, R turns it, Enter confirms. */
  const nudge = (dr: number, dc: number) => {
    const ship = selected ?? 0;
    if (selected === null) setSelected(0);
    const start = shipCells(fleet, ship)[0];
    const r = Math.floor(start / SIZE) + dr;
    const c = (start % SIZE) + dc;
    if (r < 0 || c < 0 || r >= SIZE || c >= SIZE) return;
    const next = placeShip(fleet, ship, r * SIZE + c, isHorizontal(fleet, ship));
    if (next) {
      setFleet(next);
      setProblem(null);
    } else setProblem("Ahí no entra: choca con otro barco o se sale.");
  };

  const view = useMemo<BoardView>(
    () => ({ fleet, shots: emptyMap(), reveal: true, color, selected, ghost, aim: -1 }),
    [fleet, color, selected, ghost],
  );

  return (
    <div className={`${CARD} flex flex-col items-center gap-3`}>
      <div className="text-center">
        <p className="font-display text-lg font-semibold text-slate-100">Ubica tu flota</p>
        <p className="text-sm text-slate-400">
          {selected === null
            ? "Arrastra un barco para moverlo, tócalo dos veces para girarlo."
            : `${FLEET[selected].name}: arrástralo, toca el agua para llevarlo o tócalo para girarlo.`}
        </p>
      </div>
      <Board3D
        label="Tu mapa: ubica los barcos"
        view={view}
        incoming={null}
        incomingFrom="far"
        className="max-w-xl"
        pointer={{
          down: (idx) => {
            if (idx < 0) return;
            setProblem(null);
            const ship = shipAt(fleet, idx);
            if (ship >= 0) {
              drag.current = { ship, offset: shipCells(fleet, ship).indexOf(idx), from: idx, moved: false, wasSelected: ship === selected };
              setSelected(ship);
            } else if (selected !== null && !moveTo(selected, idx, isHorizontal(fleet, selected))) {
              setProblem("Ahí no entra: choca con otro barco.");
            }
          },
          move: (idx) => {
            const d = drag.current;
            if (!d || idx < 0) return;
            if (idx !== d.from) d.moved = true;
            if (!d.moved) return;
            const g = dropCandidate(fleet, d.ship, idx, d.offset);
            setGhost({ ...g, ok: !!g.next });
          },
          up: () => {
            const d = drag.current;
            drag.current = null;
            if (!d) return;
            const g = ghostRef.current;
            if (d.moved) {
              if (g?.next) setFleet(g.next);
              else if (g) setProblem("Ahí no entra: choca con otro barco.");
            } else if (d.wasSelected) rotate(d.ship);
            setGhost(null);
          },
        }}
        onKey={(e) => {
          const k = e.key;
          if (k >= "1" && k <= String(FLEET.length)) setSelected(Number(k) - 1);
          else if (k === "ArrowUp") nudge(-1, 0);
          else if (k === "ArrowDown") nudge(1, 0);
          else if (k === "ArrowLeft") nudge(0, -1);
          else if (k === "ArrowRight") nudge(0, 1);
          else if (k === "r" || k === "R") rotate();
          else if (k === "Enter") onReady(fleet);
          else return;
          e.preventDefault();
        }}
        fallback={
          <MapGrid
            label="Tu mapa"
            onCell={(idx) => {
              setProblem(null);
              const ship = shipAt(fleet, idx);
              if (ship >= 0) return setSelected(ship === selected ? null : ship);
              if (selected !== null && !moveTo(selected, idx, isHorizontal(fleet, selected))) setProblem("Ahí no entra: choca con otro barco.");
            }}
            cell={(idx) => {
              const ship = shipAt(fleet, idx);
              return {
                clickable: true,
                className: ship < 0 ? "bg-sky-900/60 hover:bg-sky-800/70" : ship === selected ? "bg-talo-hero" : "bg-slate-300 hover:bg-white",
              };
            }}
          />
        }
      />
      <p className="min-h-4 text-xs text-amber-300">{problem}</p>
      <div className="flex w-full max-w-xl flex-wrap justify-center gap-1.5 text-xs">
        {FLEET.map((s, i) => (
          <button
            key={s.name}
            onClick={() => setSelected(i === selected ? null : i)}
            className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 ring-1 transition ${
              i === selected ? "bg-talo-hero/15 text-talo-hero ring-talo-hero" : "text-slate-300 ring-slate-700 hover:ring-slate-500"
            }`}
          >
            <ShipPips len={s.len} color={i === selected ? "#FFD400" : color} />
            {s.name}
          </button>
        ))}
      </div>
      <div className="grid w-full max-w-xl grid-cols-2 gap-2">
        <button
          onClick={() => rotate()}
          disabled={selected === null}
          className={`flex items-center justify-center gap-1.5 text-sm ${SECONDARY_BUTTON}`}
        >
          <RotateCw className="h-4 w-4" /> Girar
        </button>
        <button
          onClick={() => {
            setFleet(randomFleet());
            setSelected(null);
            setProblem(null);
          }}
          className={`flex items-center justify-center gap-1.5 text-sm ${SECONDARY_BUTTON}`}
        >
          <Shuffle className="h-4 w-4" /> Mezclar
        </button>
      </div>
      <button onClick={() => onReady(fleet)} className={`w-full max-w-xl ${PRIMARY_BUTTON}`}>
        ¡Listo!
      </button>
      <p className="hidden text-center text-[11px] text-slate-500 md:block">Teclado: 1–5 elige un barco · flechas lo mueven · R lo gira · Enter, listo</p>
    </div>
  );
}

function ShipPips({ len, color, sunk = false }: { len: number; color: string; sunk?: boolean }) {
  return (
    <span className="flex gap-[2px]" aria-hidden="true">
      {Array.from({ length: len }, (_, i) => (
        <span key={i} className="h-2 w-2 rounded-[2px]" style={{ backgroundColor: sunk ? "#7f1d1d" : color }} />
      ))}
    </span>
  );
}

/**
 * One seat's map as seen by the viewer (the grid used without WebGL): their
 * own ships if `showShips`, otherwise only sunk ones; plus every shot the
 * rival fired on it.
 */
function seatMapCell(state: NavalState, seat: Seat, idx: number, showShips: boolean) {
  const fleet = state.fleets[seat];
  const shots = state.shots[otherSeat(seat)];
  const ship = shipAt(fleet, idx);
  const shot = isShot(shots, idx);
  const sunk = ship >= 0 && isSunk(fleet, shots, ship);
  const last = state.lastShot.by === otherSeat(seat) && state.lastShot.idx === idx;
  const ring = last ? " ring-2 ring-amber-300 z-10" : "";
  const anim = last ? "animate-splash" : "";
  if (shot && ship >= 0) {
    return {
      className: (sunk ? "bg-rose-900" : "bg-rose-500") + ring,
      content: <span className={anim}>{HIT_MARK}</span>,
    };
  }
  if (shot) return { className: "bg-sky-900/40" + ring, content: <span className={anim}>{MISS_DOT}</span> };
  if (ship >= 0 && showShips) return { className: "bg-slate-400/80" };
  return { className: "bg-sky-900/60" };
}

type Toast = { id: number; text: string; tone: "hit" | "miss" | "sunk" };

/** «¡Tocado!», «Agua», «¡Hundido!» over a board when a shell lands. */
function useToast(): [Toast | null, (text: string, tone: Toast["tone"]) => void] {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef(0);
  const show = useCallback((text: string, tone: Toast["tone"]) => {
    window.clearTimeout(timer.current);
    setToast({ id: Date.now(), text, tone });
    timer.current = window.setTimeout(() => setToast(null), tone === "sunk" ? 2200 : 1400);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [toast, show];
}

function ToastView({ toast }: { toast: Toast | null }) {
  if (!toast) return null;
  const style =
    toast.tone === "miss" ? "bg-sky-100 text-sky-900" : toast.tone === "hit" ? "bg-orange-500 text-white" : "bg-rose-600 text-white";
  return (
    <div className="pointer-events-none absolute inset-x-0 top-[38%] flex justify-center">
      <p key={toast.id} className={`animate-celebration-in rounded-2xl px-5 py-2 font-display text-2xl shadow-lg sm:text-3xl ${style}`}>
        {toast.text}
      </p>
    </div>
  );
}

function landText(kind: LandKind, ship: number, mine: boolean): string {
  if (kind === "miss") return "Agua";
  if (kind === "hit") return mine ? "Te dieron" : "¡Tocado!";
  return mine ? `Hundieron tu ${FLEET[ship].name.toLowerCase()}` : `¡Hundido! ${FLEET[ship].name}`;
}

/** The shot that just landed on `seat`'s map, as a key that changes with each shot. */
function incomingOn(state: NavalState, seat: Seat) {
  const by = otherSeat(seat);
  if (state.lastShot.by !== by || state.lastShot.idx < 0) return null;
  return { key: `${state.gameNo}:${by}:${shotCount(state.shots[by])}`, idx: state.lastShot.idx };
}

/** A seat's board: the 3D one, or the grid without WebGL. */
function SeatBoard({
  state,
  seat,
  reveal,
  mine,
  label,
  className,
  aim = -1,
  pointer,
  onKey,
  children,
}: {
  state: NavalState;
  seat: Seat;
  reveal: boolean;
  mine: boolean;
  label: string;
  className?: string;
  aim?: number;
  pointer?: BoardPointer;
  onKey?: (e: KeyboardEvent<HTMLCanvasElement>) => void;
  children?: ReactNode;
}) {
  const [toast, showToast] = useToast();
  const fleet = state.fleets[seat];
  const shots = state.shots[otherSeat(seat)];
  const view = useMemo<BoardView>(
    () => ({ fleet, shots, reveal, color: SEAT_COLORS[seat].color, selected: null, ghost: null, aim }),
    [fleet, shots, seat, reveal, aim],
  );
  return (
    <Board3D
      label={label}
      view={view}
      incoming={incomingOn(state, seat)}
      incomingFrom={mine ? "far" : "near"}
      onLand={(_, kind, ship) => showToast(landText(kind, ship, mine), kind)}
      pointer={pointer}
      onKey={onKey}
      className={className}
      overlay={
        <>
          <ToastView toast={toast} />
          {children}
        </>
      }
      fallback={
        <MapGrid
          label={label}
          onCell={pointer?.down ? (idx) => pointer.down?.(idx, { pointerType: "mouse" } as PointerEvent<HTMLCanvasElement>) : undefined}
          cell={(idx) => {
            const base = seatMapCell(state, seat, idx, reveal);
            const open = !!pointer?.down && !isShot(state.shots[otherSeat(seat)], idx);
            return { ...base, clickable: open, className: base.className + (open ? " hover:bg-talo-hero/40" : "") };
          }}
        />
      }
    />
  );
}

function Battle({ roomId, state, myId }: { roomId: string; state: NavalState; myId: string }) {
  const mySeat = seatOf(state, myId);
  const over = state.status === "finished";
  useTurnAlert(state.status === "playing" && !!mySeat && state.turn === mySeat);
  const [aim, setAim] = useState(-1);
  const [touchAim, setTouchAim] = useState(false);

  if (!mySeat) {
    return (
      <div className="grid gap-4 md:grid-cols-2">
        {SEATS.map((seat) => (
          <div key={seat} className="flex flex-col gap-2">
            <p className="text-xs font-medium uppercase tracking-wide" style={{ color: SEAT_COLORS[seat].color }}>
              Mapa de {nameOf(state, state.seats[seat], myId)}
            </p>
            <SeatBoard state={state} seat={seat} reveal={over} mine={false} label={`Mapa de ${nameOf(state, state.seats[seat], myId)}`} />
            <FleetStatus fleet={state.fleets[seat]} shots={state.shots[otherSeat(seat)]} color={SEAT_COLORS[seat].color} />
          </div>
        ))}
      </div>
    );
  }

  const rival = otherSeat(mySeat);
  const myTurn = state.status === "playing" && state.turn === mySeat;
  const myShots = state.shots[mySeat];
  const open = (idx: number) => idx >= 0 && !isShot(myShots, idx);
  const fireAt = (idx: number) => {
    if (!myTurn || !open(idx)) return;
    fire(roomId, myId, idx, shotCount(myShots)).catch(console.error);
  };
  const shownAim = myTurn && open(aim) ? aim : -1;
  const rivalName = nameOf(state, state.seats[rival], myId);

  return (
    <div className="grid items-start gap-5 md:grid-cols-[3fr_2fr]">
      <div className="flex flex-col gap-2">
        <p className={`flex items-center gap-1.5 text-sm font-semibold ${myTurn ? "text-talo-hero" : "text-slate-400"}`}>
          <Crosshair className="h-4 w-4" />
          {over ? `Mapa de ${rivalName}` : myTurn ? "Tu turno: elige dónde disparar" : `Turno de ${rivalName}…`}
        </p>
        <SeatBoard
          state={state}
          seat={rival}
          reveal={over}
          mine={false}
          label={`Mapa de ${rivalName}`}
          aim={shownAim}
          className={myTurn ? "rounded-2xl ring-2 ring-talo-hero/70" : ""}
          pointer={{
            move: (idx, e) => {
              if (e.pointerType === "mouse") {
                setTouchAim(false);
                setAim(idx);
              }
            },
            down: (idx, e) => {
              if (!myTurn || !open(idx)) return;
              // Mouse: a click fires. Touch: the first tap aims, a second on the same cell fires.
              if (e.pointerType === "mouse" || (touchAim && aim === idx)) fireAt(idx);
              else {
                setTouchAim(true);
                setAim(idx);
              }
            },
            leave: () => {
              if (!touchAim) setAim(-1);
            },
          }}
          onKey={(e) => {
            const cur = aim >= 0 ? aim : 44;
            const r = Math.floor(cur / SIZE);
            const c = cur % SIZE;
            const to = (nr: number, nc: number) => setAim(Math.max(0, Math.min(SIZE - 1, nr)) * SIZE + Math.max(0, Math.min(SIZE - 1, nc)));
            if (e.key === "ArrowUp") to(r - 1, c);
            else if (e.key === "ArrowDown") to(r + 1, c);
            else if (e.key === "ArrowLeft") to(r, c - 1);
            else if (e.key === "ArrowRight") to(r, c + 1);
            else if (e.key === "Enter" || e.key === " ") fireAt(cur);
            else return;
            setTouchAim(true);
            e.preventDefault();
          }}
        />
        {myTurn && touchAim && shownAim >= 0 && (
          <button onClick={() => fireAt(shownAim)} className={`flex items-center justify-center gap-2 ${PRIMARY_BUTTON}`}>
            <Crosshair className="h-5 w-5" /> ¡Fuego a {cellName(shownAim)}!
          </button>
        )}
        {myTurn && !touchAim && (
          <p className="hidden text-center text-[11px] text-slate-500 md:block">Haz clic en una casilla para disparar · o flechas y Enter</p>
        )}
        <FleetStatus title="Flota enemiga" fleet={state.fleets[rival]} shots={myShots} color={SEAT_COLORS[rival].color} />
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-sm font-semibold text-slate-400">Tu flota</p>
        <SeatBoard state={state} seat={mySeat} reveal mine label="Tu flota" />
        <FleetStatus title="Tus barcos" fleet={state.fleets[mySeat]} shots={state.shots[rival]} color={SEAT_COLORS[mySeat].color} />
        {allSunk(state.fleets[mySeat], state.shots[rival]) && <p className="text-xs text-rose-300">Hundieron toda tu flota.</p>}
      </div>
    </div>
  );
}

function FleetStatus({ title, fleet, shots, color }: { title?: string; fleet: string; shots: string; color: string }) {
  const sunk = FLEET.filter((_, i) => isSunk(fleet, shots, i)).length;
  return (
    <div className="flex flex-col gap-1.5">
      {title && (
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          {title} · {FLEET.length - sunk} de {FLEET.length} a flote
        </p>
      )}
      <ul className="flex flex-wrap gap-1.5 text-xs">
        {FLEET.map((s, i) => {
          const down = isSunk(fleet, shots, i);
          return (
            <li
              key={s.name}
              className={`flex items-center gap-1.5 rounded-full px-2 py-0.5 ring-1 ${down ? "text-rose-300/80 line-through ring-rose-500/30" : "text-slate-300 ring-slate-700"}`}
            >
              <ShipPips len={s.len} color={color} sunk={down} />
              {s.name}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ResultBanner({ roomId, state, myId }: { roomId: string; state: NavalState; myId: string }) {
  const mySeat = seatOf(state, myId);
  const winner = state.winner || null;
  const iWon = !!winner && winner === mySeat;
  const winnerName = winner ? nameOf(state, state.seats[winner], myId) : "";
  const loser = winner ? otherSeat(winner) : null;
  // How many shots the winner needed and how many hit.
  const fired = winner ? shotCount(state.shots[winner]) : 0;
  const hits = winner && loser ? [...state.shots[winner]].filter((c, i) => c === "x" && shipAt(state.fleets[loser], i) >= 0).length : 0;
  const title = iWon ? "¡Hundiste toda su flota!" : mySeat ? `Ganó ${winnerName}` : `¡Ganó ${winnerName}!`;
  return (
    <div className="animate-celebration-in flex flex-col items-center gap-3 rounded-2xl border border-white/10 bg-[#1c1c1c] p-4 text-center">
      {iWon && <Confetti />}
      <p className="font-display text-2xl text-slate-100">{title}</p>
      {winner && (
        <p className="text-sm text-slate-400">
          {fired} disparos · {hits} aciertos · {Math.round((hits / Math.max(1, fired)) * 100)}% de puntería
        </p>
      )}
      <p className="text-xs text-slate-500">Ahora se ven los barcos de los dos.</p>
      <button onClick={() => rematch(roomId, state.gameNo)} className={`w-full max-w-xs ${mySeat ? PRIMARY_BUTTON : SECONDARY_BUTTON}`}>
        Revancha
      </button>
    </div>
  );
}

function Spectators({ state, presence, myId }: { state: NavalState; presence: PresenceMap; myId: string }) {
  const watching = Object.keys(presence).filter((id) => !seatOf(state, id));
  if (watching.length === 0) return null;
  return (
    <p className="text-center text-xs text-slate-500">
      Mirando: {watching.map((id) => (id === myId ? "tú" : (presence[id]?.name ?? "?"))).join(", ")}
    </p>
  );
}
