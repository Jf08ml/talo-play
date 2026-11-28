"use client";

import { useEffect, useMemo, useState } from "react";
import { get, onValue, orderByValue, query, ref, startAt, type Unsubscribe } from "firebase/database";
import { Activity, Eye, Gamepad2, MonitorPlay, Smartphone, Users, X } from "lucide-react";
import { useAccount } from "@/components/AccountProvider";
import { GAMES, type GameId } from "@/lib/games";
import { getDb } from "@/lib/firebase";
import { isAdmin } from "@/lib/community";
import type { PresenceMap } from "@/lib/presence";

const CARD = "rounded-[24px] border-2 border-talo-ink bg-white p-4 sm:p-6";
const ACTIVE_WINDOW_MS = 45 * 60_000;
const REFRESH_MS = 15_000;

interface LiveRoom {
  game: string;
  view?: string;
  mode?: string;
  players: PresenceMap;
}

function roomView(game: string, room: LiveRoom): "Pantalla grande" | "Dispositivo celular" | null {
  if (game === "empujones" || game === "carreras") return "Pantalla grande";
  if (game === "carreras3d") return room.mode === "telefono" ? "Dispositivo celular" : "Pantalla grande";
  if (["arena", "fuego", "tronco"].includes(game)) {
    if (room.view === "pantalla") return "Pantalla grande";
    if (room.view === "telefono") return "Dispositivo celular";
  }
  return null;
}

function joinedLabel(value: number | object | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "Conectado";
  return `Desde ${new Date(value).toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" })}`;
}

/** Live view of rooms backed by the existing activity index and room presence. */
export default function LiveRooms() {
  const { user } = useAccount();
  const uid = user?.uid;
  const [adminUid, setAdminUid] = useState<string | null>(null);
  const [rooms, setRooms] = useState<Record<string, LiveRoom>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [spectatingRoomId, setSpectatingRoomId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    if (!uid) return () => { alive = false; };
    isAdmin(uid).then((ok) => { if (alive) setAdminUid(ok ? uid : null); });
    return () => { alive = false; };
  }, [uid]);

  const admin = !!uid && adminUid === uid;

  useEffect(() => {
    if (!admin) return;
    let stopped = false;
    const watched = new Map<string, { stop: Unsubscribe[]; active: boolean }>();

    const watchRoom = (roomId: string) => {
      if (watched.has(roomId)) return;
      const entry = { stop: [] as Unsubscribe[], active: true };
      watched.set(roomId, entry);
      const patchRoom = (patch: Partial<LiveRoom>) => {
        if (!entry.active || stopped) return;
        setRooms((current) => ({
          ...current,
          [roomId]: { game: current[roomId]?.game ?? "", players: current[roomId]?.players ?? {}, ...patch },
        }));
      };
      entry.stop.push(onValue(ref(getDb(), `rooms/${roomId}/presence`), (snap) => patchRoom({ players: snap.val() ?? {} })));
      entry.stop.push(onValue(ref(getDb(), `rooms/${roomId}/meta`), (snap) => {
        const meta = snap.val() as { game?: string; view?: string; mode?: string } | null;
        patchRoom({ game: meta?.game ?? "", view: meta?.view, mode: meta?.mode });
      }));
    };

    const refresh = async () => {
      try {
        const recent = await get(query(ref(getDb(), "rooms/_index"), orderByValue(), startAt(Date.now() - ACTIVE_WINDOW_MS)));
        if (stopped) return;
        const ids = Object.keys((recent.val() ?? {}) as Record<string, unknown>).filter((id) => !id.startsWith("_")).sort();
        const keep = new Set(ids);
        for (const [roomId, entry] of watched) {
          if (keep.has(roomId)) continue;
          entry.active = false;
          entry.stop.forEach((stop) => stop());
          watched.delete(roomId);
          setRooms((current) => {
            if (!(roomId in current)) return current;
            const next = { ...current };
            delete next[roomId];
            return next;
          });
        }
        ids.forEach(watchRoom);
        setError(false);
        setLoading(false);
        setUpdatedAt(Date.now());
      } catch {
        if (!stopped) {
          setError(true);
          setLoading(false);
        }
      }
    };

    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      for (const entry of watched.values()) {
        entry.active = false;
        entry.stop.forEach((stop) => stop());
      }
    };
  }, [admin]);

  const activeRooms = useMemo(
    () => Object.entries(rooms)
      .map(([id, room]) => ({ id, ...room, playerIds: Object.keys(room.players ?? {}) }))
      .filter((room) => room.playerIds.length > 0)
      .sort((a, b) => (GAMES[a.game as GameId]?.title ?? a.game).localeCompare(GAMES[b.game as GameId]?.title ?? b.game, "es")),
    [rooms]
  );
  const activePlayers = useMemo(() => new Set(activeRooms.flatMap((room) => room.playerIds)).size, [activeRooms]);

  if (!admin) return null;

  return (
    <section className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-5 w-5" aria-hidden />
            <h2 className="font-display text-[24px] leading-[1.05] sm:text-[28px]">Actividad en vivo</h2>
          </div>
          <p className="mt-2 text-sm text-talo-text-2">Salas con jugadores conectados ahora. Se actualiza cada 15 segundos.</p>
        </div>
        {updatedAt && <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">En vivo · {new Date(updatedAt).toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>}
      </div>

      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl bg-talo-hero/35 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-talo-text-2"><Gamepad2 className="h-4 w-4" />Salas activas</p>
          <p className="mt-1 font-display text-4xl tabular-nums">{loading ? "—" : activeRooms.length}</p>
        </div>
        <div className="rounded-2xl bg-talo-hero/35 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-talo-text-2"><Users className="h-4 w-4" />Jugadores conectados</p>
          <p className="mt-1 font-display text-4xl tabular-nums">{loading ? "—" : activePlayers}</p>
          <p className="mt-1 text-xs text-talo-text-2">Dispositivos únicos; si uno está en varias salas, cuenta una vez.</p>
        </div>
      </div>

      {error ? (
        <p className="mt-4 rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-800">No se pudo actualizar la actividad en vivo.</p>
      ) : loading ? (
        <p className="mt-4 text-sm text-talo-text-2">Buscando salas activas…</p>
      ) : activeRooms.length === 0 ? (
        <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-talo-text-2">No hay jugadores conectados en este momento.</p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-xl border border-talo-line">
          <table className="w-full min-w-[660px] text-left text-sm">
            <thead className="bg-talo-hero/35 text-xs uppercase tracking-wide text-talo-text-2">
              <tr><th className="px-3 py-2.5">Juego</th><th className="px-3 py-2.5">Sala</th><th className="px-3 py-2.5">Vista</th><th className="px-3 py-2.5 text-right">Jugadores</th><th className="px-3 py-2.5 text-right"> </th></tr>
            </thead>
            <tbody className="divide-y divide-talo-line">
              {activeRooms.map((room) => (
                <tr key={room.id}>
                  <td className="px-3 py-3 font-bold">{(GAMES[room.game as GameId]?.title ?? room.game) || "Juego"}</td>
                  <td className="px-3 py-3 font-mono font-semibold tracking-wider">{room.id}</td>
                  <td className="px-3 py-3">
                    {roomView(room.game, room) ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                        {roomView(room.game, room) === "Pantalla grande" ? <MonitorPlay className="h-3.5 w-3.5" aria-hidden /> : <Smartphone className="h-3.5 w-3.5" aria-hidden />}
                        {roomView(room.game, room)}
                      </span>
                    ) : <span className="text-talo-text-2">—</span>}
                  </td>
                  <td className="px-3 py-3 text-right font-bold tabular-nums">{room.playerIds.length}</td>
                  <td className="px-3 py-3 text-right">
                    <button type="button" onClick={() => setSpectatingRoomId(room.id)} className="inline-flex items-center gap-1.5 rounded-lg border border-talo-line px-2.5 py-1.5 text-xs font-bold hover:bg-talo-hero/40">
                      <Eye className="h-3.5 w-3.5" aria-hidden /> Observar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {spectatingRoomId && admin && (
        <AdminSpectator
          roomId={spectatingRoomId}
          room={rooms[spectatingRoomId]}
          onClose={() => setSpectatingRoomId(null)}
        />
      )}
    </section>
  );
}

function AdminSpectator({ roomId, room, onClose }: { roomId: string; room?: LiveRoom; onClose: () => void }) {
  const game = room?.game ?? "";
  const players = Object.entries(room?.players ?? {});
  const view = roomView(game, room ?? { game, players: {} });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <button type="button" aria-label="Cerrar espectador admin" onClick={onClose} className="absolute inset-0 bg-slate-950/70" />
      <section role="dialog" aria-modal="true" aria-labelledby="admin-spectator-title" className="relative z-10 max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-3xl border-2 border-talo-ink bg-white p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800"><Eye className="h-3.5 w-3.5" /> Solo lectura</span>
            <h3 id="admin-spectator-title" className="mt-3 font-display text-3xl">Espectador admin</h3>
            <p className="mt-1 text-sm text-talo-text-2">{GAMES[game as GameId]?.title ?? game ?? "Sala"} · sala <span className="font-mono font-bold tracking-wider">{roomId}</span></p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-full p-2 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 font-semibold"><Activity className="h-4 w-4" />{players.length ? "Sala activa" : "Sin jugadores conectados"}</span>
          {view && <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 font-semibold">{view === "Pantalla grande" ? <MonitorPlay className="h-4 w-4" /> : <Smartphone className="h-4 w-4" />}{view}</span>}
          <span className="rounded-full bg-slate-100 px-3 py-1.5 font-semibold">{players.length} {players.length === 1 ? "jugador" : "jugadores"}</span>
        </div>
        <h4 className="mt-6 text-sm font-extrabold uppercase tracking-wide text-talo-text-2">Conectados ahora</h4>
        {players.length ? (
          <ul className="mt-2 divide-y divide-talo-line rounded-2xl border border-talo-line">
            {players.map(([id, player]) => (
              <li key={id} className="flex items-center gap-3 px-3 py-3">
                <span className="h-3 w-3 shrink-0 rounded-full ring-2 ring-black/10" style={{ background: player.color || "#64748b" }} />
                <span className="min-w-0 flex-1 truncate font-bold">{player.name || "Jugador"}</span>
                {player.team && <span className="text-xs font-semibold capitalize text-talo-text-2">{player.team}</span>}
                <span className="text-xs tabular-nums text-talo-text-2">{joinedLabel(player.joinedAt)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 rounded-2xl bg-slate-50 p-4 text-sm text-talo-text-2">La sala dejó de tener presencia activa. Cierra esta ventana para volver al listado.</p>
        )}
        <p className="mt-4 text-xs leading-relaxed text-talo-text-2">Este observador no se une a la sala ni modifica la partida. Aquí puedes revisar quién está conectado; el tablero del juego no se muestra.</p>
      </section>
    </div>
  );
}
