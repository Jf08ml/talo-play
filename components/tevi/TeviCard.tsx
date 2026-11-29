"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Check, Lock, Palette, X } from "lucide-react";
import { useClientIdentity } from "@/hooks/useClientIdentity";
import { useAccount } from "@/components/AccountProvider";
import { Talo } from "@/components/Talo";
import { playerTalo } from "@/lib/talos";
import {
  HATS,
  PRINTS,
  PROGRESS_EVENT,
  dailyMissions,
  levelOf,
  loadProgress,
  storeProgress,
  titleFor,
  today,
  validLook,
  type LookItem,
  type TeviLook,
  type TeviProgress,
} from "@/lib/teviProgress";
import { pushProgress, syncProgress } from "@/lib/teviProgressSync";

/** Signed in with Google: brings the account's progress here once, then sends every change up. */
export function useTeviAccountSync() {
  const { user } = useAccount();
  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let timer = 0;
    let ready = false;
    syncProgress(uid)
      .then(() => (ready = true))
      .catch(console.error);
    const changed = () => {
      if (!ready) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => pushProgress(uid, loadProgress()), 1200);
    };
    window.addEventListener(PROGRESS_EVENT, changed);
    return () => {
      window.removeEventListener(PROGRESS_EVENT, changed);
      if (timer) {
        window.clearTimeout(timer);
        pushProgress(uid, loadProgress());
      }
    };
  }, [uid]);
}

/** The saved progress, kept in sync with `storeProgress`. */
export function useTeviProgress(): TeviProgress | null {
  const raw = useSyncExternalStore(
    (cb) => {
      window.addEventListener(PROGRESS_EVENT, cb);
      window.addEventListener("storage", cb);
      return () => {
        window.removeEventListener(PROGRESS_EVENT, cb);
        window.removeEventListener("storage", cb);
      };
    },
    () => {
      try {
        return localStorage.getItem("tevi.progreso") ?? "{}";
      } catch {
        return "{}";
      }
    },
    () => ""
  );
  return useMemo(() => (raw === "" ? null : loadProgress()), [raw]);
}

const HAT_EMOJI: Record<string, string> = {
  ninguno: "",
  gorro: "🧶",
  mono: "🎀",
  flor: "🌼",
  auriculares: "🎧",
  corona: "👑",
  copa: "🎩",
  vikingo: "⚔️",
  helice: "🌀",
  aureola: "😇",
};
const PRINT_EMOJI: Record<string, string> = { patitas: "🐾", zapatillas: "👟", estrellas: "⭐", corazones: "💗", rayos: "⚡", flores: "🌸" };

/** My talo with its hat on top (the lobby and «Personalizar»). */
function TaloPreview({ id, color, look }: { id: string; color: string; look: TeviLook }) {
  const t = playerTalo(id || "yo", color, 72);
  return (
    <div className="relative flex h-28 items-end justify-center rounded-xl bg-[#2A2140] pb-3">
      <span className="absolute bottom-2 left-3 text-lg opacity-70">{PRINT_EMOJI[look.f]}</span>
      <div className="relative">
        {HAT_EMOJI[look.h] && <span className="absolute -top-6 left-1/2 -translate-x-1/2 text-3xl">{HAT_EMOJI[look.h]}</span>}
        <Talo w={t.w} h={t.h} radius={t.radius} color={color} expr="contento" />
      </div>
    </div>
  );
}

/** The lobby's card: my talo, level, today's missions and «Personalizar». */
export default function TeviCard() {
  const progress = useTeviProgress();
  useTeviAccountSync();
  const { user } = useAccount();
  const { clientId, color } = useClientIdentity();
  const [editing, setEditing] = useState(false);
  if (!progress) return null;
  const { level, into, need } = levelOf(progress.xp);
  const look = validLook(progress.look, level);
  const missions = dailyMissions(today());
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-[#1c1c1c] p-4 ring-1 ring-white/10">
      <TaloPreview id={clientId} color={color} look={look} />
      <div>
        <p className="font-display text-lg leading-tight text-white">
          Nivel {level} · <span className="text-talo-hero">{titleFor(level)}</span>
        </p>
        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-talo-hero" style={{ width: `${(into / need) * 100}%` }} />
        </div>
        <p className="mt-1 text-[11px] text-white/45">
          {into}/{need} para el nivel {level + 1}
          {progress.rounds ? ` · ${progress.rounds} rondas · ${progress.found} encontrados · ${progress.stars} estrellitas` : ""}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <p className="text-[11px] font-bold uppercase tracking-wide text-white/40">Misiones de hoy</p>
        {missions.map((m) => {
          const v = progress.missions[m.id] ?? 0;
          const done = progress.done.includes(m.id);
          return (
            <div key={m.id} className="flex items-center gap-2 text-sm">
              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${done ? "bg-talo-hero text-talo-ink" : "bg-white/10"}`}>{done && <Check className="h-3 w-3" strokeWidth={3} />}</span>
              <span className={`min-w-0 flex-1 truncate ${done ? "text-white/45 line-through" : "text-white/85"}`}>{m.text}</span>
              <span className="shrink-0 font-mono text-xs text-white/45">{m.goal > 1 ? `${Math.min(v, m.goal)}/${m.goal}` : `+${m.xp}`}</span>
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-white/40">{user ? "Tu progreso se guarda en tu cuenta de Google." : "Tu progreso se guarda en este dispositivo. Entra con Google para llevarlo a todos lados."}</p>
      <button onClick={() => setEditing(true)} className="flex items-center justify-center gap-1.5 rounded-xl bg-white/[0.08] py-2 text-sm font-bold text-white transition hover:bg-white/[0.14]">
        <Palette className="h-4 w-4" /> Personalizar
      </button>
      {editing && <Customizer progress={progress} level={level} id={clientId} color={color} onClose={() => setEditing(false)} />}
    </div>
  );
}

function Customizer({ progress, level, id, color, onClose }: { progress: TeviProgress; level: number; id: string; color: string; onClose: () => void }) {
  const look = validLook(progress.look, level);
  const set = (patch: Partial<TeviLook>) => storeProgress({ ...progress, look: { ...look, ...patch } });
  const row = (title: string, list: LookItem[], value: string, key: keyof TeviLook, emoji: Record<string, string>) => (
    <div className="flex flex-col gap-1.5">
      <p className="text-[11px] font-bold uppercase tracking-wide text-white/40">{title}</p>
      <div className="flex flex-wrap gap-1.5">
        {list.map((item) => {
          const open = item.level <= level;
          const on = value === item.id;
          return (
            <button
              key={item.id}
              disabled={!open}
              onClick={() => set({ [key]: item.id })}
              className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-sm font-bold transition ${on ? "bg-talo-hero text-talo-ink" : open ? "bg-white/[0.08] text-white hover:bg-white/[0.14]" : "bg-white/[0.03] text-white/30"}`}
            >
              {!open && <Lock className="h-3 w-3" />}
              {emoji[item.id] && <span>{emoji[item.id]}</span>}
              {item.label}
              {!open && <span className="text-[10px] font-normal">Nv {item.level}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onClick={onClose}>
      <div className="animate-pop-in flex max-h-[92dvh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-t-3xl bg-[#1c1c1c] p-5 ring-1 ring-white/10 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <p className="font-display text-xl text-white">Tu talo</p>
          <button onClick={onClose} aria-label="Cerrar" className="text-white/50 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>
        <TaloPreview id={id} color={color} look={look} />
        <p className="text-xs text-white/45">La forma y el color son los tuyos de Talo. Solo cambia cómo te ves: nada da ventaja (las huellas de todos se ven igual de oscuras; solo cambia el dibujo).</p>
        {row("En la cabeza", HATS, look.h, "h", HAT_EMOJI)}
        {row("Tus huellas", PRINTS, look.f, "f", PRINT_EMOJI)}
        <button onClick={onClose} className="rounded-xl bg-talo-hero py-2.5 font-bold text-talo-ink">
          Listo
        </button>
      </div>
    </div>
  );
}
