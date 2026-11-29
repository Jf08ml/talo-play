"use client";

import { useState, useSyncExternalStore } from "react";
import { Ban, Flag, VolumeX, X } from "lucide-react";
import { sendFeedback } from "@/lib/community";
import { Talo } from "@/components/Talo";
import { playerTalo } from "@/lib/talos";

/**
 * One-tap safety in Bingo rooms: mute (their reactions and phrases don't
 * show for me), block (muted too, and «Jugar en línea» avoids the worlds
 * where they are) and report (a message to Talo's admins, read in the
 * Firebase console like the rest of the feedback). Muting and blocking are
 * kept on this device.
 */

const MUTED_KEY = "bingo.silenciados";
const BLOCKED_KEY = "bingo.bloqueados";
const EVENT = "bingo-moderacion";

function read(key: string): string[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]") as string[];
  } catch {
    return [];
  }
}
function write(key: string, ids: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(ids.slice(-200)));
  } catch {}
  window.dispatchEvent(new Event(EVENT));
}

export const blockedIds = () => read(BLOCKED_KEY);

function useList(key: string): string[] {
  const raw = useSyncExternalStore(
    (cb) => {
      window.addEventListener(EVENT, cb);
      return () => window.removeEventListener(EVENT, cb);
    },
    () => {
      try {
        return localStorage.getItem(key) ?? "[]";
      } catch {
        return "[]";
      }
    },
    () => "[]"
  );
  return JSON.parse(raw) as string[];
}

/** Ids whose reactions I don't want to see (muted or blocked). */
export function useHidden(): Set<string> {
  const muted = useList(MUTED_KEY);
  const blocked = useList(BLOCKED_KEY);
  return new Set([...muted, ...blocked]);
}

/** The sheet for one player: mute, block, report. */
export function PlayerSheet({
  player,
  roomId,
  me,
  onClose,
}: {
  player: { id: string; name: string; color: string };
  roomId: string;
  me: { id: string; name: string };
  onClose: () => void;
}) {
  const muted = useList(MUTED_KEY).includes(player.id);
  const blocked = useList(BLOCKED_KEY).includes(player.id);
  const [reported, setReported] = useState<"" | "sent" | "wait">("");
  const toggle = (key: string, on: boolean) => {
    const list = read(key).filter((id) => id !== player.id);
    write(key, on ? [...list, player.id] : list);
  };
  const report = async () => {
    try {
      const r = await sendFeedback({
        kind: "otro",
        text: `Reporte en Bingo Talo · sala ${roomId}: ${player.name} (${player.id}). Lo reporta ${me.name}.`,
        clientId: me.id,
        name: me.name,
      });
      setReported(r);
    } catch (err) {
      console.error(err);
    }
  };
  const row = "flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 text-left font-bold transition";
  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
      <div className="animate-pop-in flex w-full max-w-sm flex-col gap-2 rounded-t-3xl bg-[#1c1c1c] p-4 text-white ring-1 ring-white/10 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 flex items-center gap-3">
          <Talo {...playerTalo(player.id, player.color, 40)} />
          <p className="min-w-0 flex-1 truncate font-display text-xl">{player.name}</p>
          <button onClick={onClose} aria-label="Cerrar" className="flex h-11 w-11 items-center justify-center rounded-xl hover:bg-white/10">
            <X className="h-5 w-5" />
          </button>
        </div>
        <button onClick={() => toggle(MUTED_KEY, !muted)} className={`${row} ${muted ? "bg-talo-hero text-talo-ink" : "bg-white/[0.06] hover:bg-white/10"}`}>
          <VolumeX className="h-5 w-5" /> {muted ? "Silenciado · tocar para escuchar" : "Silenciar sus reacciones"}
        </button>
        <button onClick={() => toggle(BLOCKED_KEY, !blocked)} className={`${row} ${blocked ? "bg-rose-500 text-white" : "bg-white/[0.06] hover:bg-white/10"}`}>
          <Ban className="h-5 w-5" /> {blocked ? "Bloqueado · tocar para desbloquear" : "Bloquear (no coincidir en salas públicas)"}
        </button>
        <button onClick={report} disabled={reported === "sent"} className={`${row} bg-white/[0.06] hover:bg-white/10 disabled:opacity-60`}>
          <Flag className="h-5 w-5" /> {reported === "sent" ? "Reporte enviado. ¡Gracias!" : reported === "wait" ? "Espera un momento para reportar otra vez" : "Reportar"}
        </button>
        <p className="px-1 text-xs text-white/45">Silenciar y bloquear se guardan en este dispositivo. Los reportes los revisa el equipo de Talo.</p>
      </div>
    </div>
  );
}
