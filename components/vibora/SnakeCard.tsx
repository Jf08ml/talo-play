"use client";

import { useState } from "react";
import { Check, Lock, Palette, X } from "lucide-react";
import { useClientIdentity } from "@/hooks/useClientIdentity";
import { useAccount } from "@/components/AccountProvider";
import {
  EYES,
  HATS,
  PATTERNS,
  dailyMissions,
  levelOf,
  storeProgress,
  titleFor,
  today,
  validLook,
  type LookItem,
  type SnakeLook,
  type ViboraProgress,
} from "@/lib/viboraProgress";
import SnakePreview, { useViboraAccountSync, useViboraProgress } from "./SnakePreview";

/** The lobby's card: my snake, level, today's missions and «Personalizar». */
export default function SnakeCard() {
  const progress = useViboraProgress();
  useViboraAccountSync();
  const { user } = useAccount();
  const { color } = useClientIdentity();
  const [editing, setEditing] = useState(false);
  if (!progress) return null;
  const { level, into, need } = levelOf(progress.xp);
  const look = validLook(progress.look, level);
  const missions = dailyMissions(today());

  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-[#1c1c1c] p-4 ring-1 ring-white/10">
      <div className="h-28 rounded-xl bg-[#0f0e1a]">
        <SnakePreview look={look} color={color} />
      </div>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-display text-lg leading-tight text-white">
            Nivel {level} · <span className="text-talo-hero">{titleFor(level)}</span>
          </p>
          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-talo-hero" style={{ width: `${(into / need) * 100}%` }} />
          </div>
          <p className="mt-1 text-[11px] text-white/45">
            {into}/{need} para el nivel {level + 1}
            {progress.best ? ` · tu récord: ${progress.best}` : ""}
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <p className="text-[11px] font-bold uppercase tracking-wide text-white/40">Misiones de hoy</p>
        {missions.map((m) => {
          const v = progress.missions[m.id] ?? 0;
          const done = progress.done.includes(m.id);
          return (
            <div key={m.id} className="flex items-center gap-2 text-sm">
              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${done ? "bg-talo-hero text-talo-ink" : "bg-white/10"}`}>
                {done && <Check className="h-3 w-3" strokeWidth={3} />}
              </span>
              <span className={`min-w-0 flex-1 truncate ${done ? "text-white/45 line-through" : "text-white/85"}`}>{m.text}</span>
              <span className="shrink-0 font-mono text-xs text-white/45">{m.goal > 1 ? `${Math.min(v, m.goal)}/${m.goal}` : `+${m.xp}`}</span>
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-white/40">
        {user ? "Tu progreso se guarda en tu cuenta de Google." : "Tu progreso se guarda en este dispositivo. Entra con Google para llevarlo a todos lados."}
      </p>
      <button
        onClick={() => setEditing(true)}
        className="flex items-center justify-center gap-1.5 rounded-xl bg-white/[0.08] py-2 text-sm font-bold text-white transition hover:bg-white/[0.14]"
      >
        <Palette className="h-4 w-4" /> Personalizar
      </button>
      {editing && <Customizer progress={progress} level={level} color={color} onClose={() => setEditing(false)} />}
    </div>
  );
}

function Customizer({ progress, level, color, onClose }: { progress: ViboraProgress; level: number; color: string; onClose: () => void }) {
  const look = validLook(progress.look, level);
  const set = (patch: Partial<SnakeLook>) => storeProgress({ ...progress, look: { ...look, ...patch } });
  const row = (title: string, list: LookItem[], value: string, key: keyof SnakeLook) => (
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
              className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-sm font-bold transition ${
                on ? "bg-talo-hero text-talo-ink" : open ? "bg-white/[0.08] text-white hover:bg-white/[0.14]" : "bg-white/[0.03] text-white/30"
              }`}
            >
              {!open && <Lock className="h-3 w-3" />}
              {item.label}
              {!open && <span className="text-[10px] font-normal">Nv {item.level}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div
        className="animate-pop-in flex max-h-[92dvh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-t-3xl bg-[#1c1c1c] p-5 ring-1 ring-white/10 sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <p className="font-display text-xl text-white">Tu víbora</p>
          <button onClick={onClose} aria-label="Cerrar" className="text-white/50 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="h-28 rounded-2xl bg-[#0f0e1a]">
          <SnakePreview look={look} color={color} />
        </div>
        <p className="text-xs text-white/45">El color es el tuyo de Talo. Solo cambia cómo se ve: ninguna opción da ventaja.</p>
        {row("Diseño", PATTERNS, look.p, "p")}
        {row("Ojos", EYES, look.e, "e")}
        {row("En la cabeza", HATS, look.h, "h")}
        <button onClick={onClose} className="rounded-xl bg-talo-hero py-2.5 font-bold text-talo-ink">
          Listo
        </button>
      </div>
    </div>
  );
}
