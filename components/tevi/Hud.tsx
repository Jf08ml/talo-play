"use client";

import { EyeOff, Hand, Package, Radar, Search, Sparkles, Star } from "lucide-react";
import { Talo } from "@/components/Talo";
import { playerTalo } from "@/lib/talos";
import { EMOTES } from "@/lib/tevi";

export interface FeedItem {
  key: number;
  text: string;
  tone: "good" | "bad" | null;
}

export interface Floater {
  key: number;
  emoji: string;
  x: number;
}

export interface ButtonState {
  label: string;
  enabled: boolean;
  /** 0–1 while recharging (1 = ready). */
  ready?: number;
  /** A button to hold down («¡Aguanta!»), not tap. */
  hold?: boolean;
}

export interface HudData {
  phase: "prep" | "hide" | "seek" | "over";
  /** Seconds left in the current phase. */
  secondsLeft: number;
  role: "seeker" | "hider" | "spectator";
  inBox: boolean;
  caught: boolean;
  /** Seeker during the hiding phase: eyes closed. */
  blind: boolean;
  /** Hiders still in / in the round. */
  left: { id: string; name: string; color: string }[];
  total: number;
  primary: ButtonState | null;
  secondary: ButtonState | null;
  points: number;
  /** Stars I picked up this round. */
  stars: number;
  /** The spot I'm in or next to (and how many fit). */
  spotHint: string | null;
  /** «¡Aguanta!» in the special spot: how much held (0–1) and time left (0–1). */
  hold: { k: number; left: number } | null;
  /** Contagio: I was found and now I seek too. */
  contagio: boolean;
  /** The sonar's word (seeker and audience). */
  warmth: string | null;
  /** Caught: the bet («¿Quién sobrevive?»). */
  bet: { options: { id: string; name: string; color: string }[]; on: string | null } | null;
  /** Joined late or not in this round: watching. */
  watching: boolean;
  reveal: { title: string; lines: string[]; mine: boolean } | null;
  /** «Empuja el joystick para salir» while inside. */
  exitHint: boolean;
  touch: boolean;
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export default function Hud({
  hud,
  feed,
  floaters,
  onPrimary,
  onHold,
  onSecondary,
  onEmote,
  onBet,
}: {
  hud: HudData | null;
  feed: FeedItem[];
  floaters: Floater[];
  onPrimary: () => void;
  onHold: (on: boolean) => void;
  onSecondary: () => void;
  onEmote: (i: number) => void;
  onBet: (id: string) => void;
}) {
  if (!hud) return null;
  const phaseLabel =
    hud.phase === "prep" ? "Preparados…" : hud.phase === "hide" ? "¡A esconderse!" : hud.phase === "seek" ? (hud.role === "seeker" ? "¡A buscar!" : "Te están buscando") : "¡Se terminó!";
  const audience = hud.role === "spectator" && hud.phase !== "over";
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col">
      {/* Top: the phase, the clock and who's still hidden. */}
      <div className="flex items-start justify-between gap-2 p-2.5 sm:p-3">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2 rounded-2xl bg-talo-ink/85 px-3 py-2 text-white ring-1 ring-white/10">
            <span className={`text-sm font-bold ${hud.phase === "hide" ? "text-talo-hero" : ""}`}>{phaseLabel}</span>
            {hud.phase !== "over" && <span className={`font-mono text-lg font-bold tabular-nums ${hud.secondsLeft <= 10 && hud.phase === "seek" ? "text-[#FF5FA2]" : "text-white"}`}>{hud.phase === "seek" ? fmt(hud.secondsLeft) : hud.secondsLeft}</span>}
          </div>
          <div className="flex items-center gap-1 rounded-2xl bg-talo-ink/85 px-2.5 py-1.5 ring-1 ring-white/10">
            <span className="mr-1 text-xs font-bold text-white/70">
              Escondidos {hud.left.length}/{hud.total}
            </span>
            {hud.left.map((p) => {
              const look = playerTalo(p.id, p.color, 18);
              return <Talo key={p.id} w={look.w} h={look.h} radius={look.radius} color={p.color} label={p.name} />;
            })}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <div className="rounded-2xl bg-talo-ink/85 px-3 py-2 text-right ring-1 ring-white/10">
            <span className="block text-[10px] font-bold uppercase tracking-wide text-white/50">{hud.contagio ? "Contagiado: buscas" : hud.role === "seeker" ? "Buscador" : hud.role === "hider" ? "Escondido" : "Público"}</span>
            <span className="font-display text-xl text-talo-hero">{hud.points}</span>
            <span className="ml-1 text-xs text-white/60">pts</span>
            {hud.stars > 0 && (
              <span className="ml-2 inline-flex items-center gap-0.5 text-xs font-bold text-talo-hero">
                <Star className="h-3.5 w-3.5 fill-current" /> {hud.stars}
              </span>
            )}
          </div>
          {hud.warmth && <span className="rounded-full bg-talo-hero px-3 py-1 text-xs font-bold text-talo-ink">Sonar: {hud.warmth}</span>}
        </div>
      </div>

      {/* Toasts. */}
      <div className="mt-1 flex flex-col items-center gap-1.5 px-4">
        {feed.map((f) => (
          <span
            key={f.key}
            className={`tevi-pop rounded-full px-4 py-1.5 text-sm font-bold ring-1 ${f.tone === "good" ? "bg-talo-hero text-talo-ink ring-talo-hero" : f.tone === "bad" ? "bg-[#FF5FA2] text-talo-ink ring-[#FF5FA2]" : "bg-talo-ink/90 text-white ring-white/10"}`}
          >
            {f.text}
          </span>
        ))}
      </div>

      {/* The audience's emotes floating up. */}
      {floaters.map((f) => (
        <span key={f.key} className="tevi-float absolute bottom-24 text-3xl" style={{ left: `${f.x}%` }}>
          {f.emoji}
        </span>
      ))}

      {/* Seeker with eyes closed. */}
      {hud.blind && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0B0816] text-center">
          <EyeOff className="h-12 w-12 text-talo-hero" />
          <p className="font-display text-7xl text-white tabular-nums">{hud.secondsLeft}</p>
          <p className="max-w-xs px-4 text-base font-bold text-white">Eres el buscador. Cierra los ojos mientras los demás se esconden…</p>
          <p className="text-sm text-white/60">Cuando termine la cuenta, ábrelos y encuéntralos a todos.</p>
        </div>
      )}

      {/* The reveal. */}
      {hud.reveal && (
        <div className="absolute inset-x-0 top-1/4 flex flex-col items-center gap-2 px-4 text-center">
          <p className={`tevi-pop rounded-3xl px-6 py-3 font-display text-3xl sm:text-4xl ${hud.reveal.mine ? "bg-talo-hero text-talo-ink" : "bg-talo-ink/90 text-white"}`}>{hud.reveal.title}</p>
          <div className="flex flex-col gap-1">
            {hud.reveal.lines.map((l) => (
              <span key={l} className="rounded-full bg-talo-ink/85 px-4 py-1 text-sm font-bold text-white">
                {l}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="flex-1" />

      {hud.hold && (
        <div className="mx-auto mb-2 flex w-64 flex-col items-center gap-1 rounded-2xl bg-talo-hero px-4 py-2 text-talo-ink">
          <span className="text-sm font-extrabold">¡Aguanta! Mantén apretado</span>
          <span className="h-2 w-full overflow-hidden rounded-full bg-talo-ink/20">
            <span className="block h-full rounded-full bg-talo-ink" style={{ width: `${hud.hold.k * 100}%` }} />
          </span>
          <span className="h-1 w-full overflow-hidden rounded-full bg-talo-ink/10">
            <span className="block h-full bg-[#FF5FA2]" style={{ width: `${hud.hold.left * 100}%` }} />
          </span>
        </div>
      )}
      {hud.spotHint && !hud.hold && hud.phase !== "over" && (
        <p className="mx-auto mb-1.5 rounded-full bg-talo-ink/85 px-4 py-1 text-xs font-bold text-talo-hero">{hud.spotHint}</p>
      )}
      {hud.exitHint && (
        <p className="mx-auto mb-2 rounded-full bg-talo-ink/85 px-4 py-1.5 text-xs font-bold text-white/80">
          {hud.touch ? "Empuja el joystick para salir" : "Muévete (WASD o flechas) para salir"}
        </p>
      )}
      {hud.watching && hud.phase !== "over" && <p className="mx-auto mb-2 rounded-full bg-talo-ink/85 px-4 py-1.5 text-xs font-bold text-white/80">Llegaste en medio de una ronda: miras con el buscador y juegas en la siguiente.</p>}

      {/* Bottom: the role's two big buttons, or the audience's bar. */}
      <div className="flex items-end justify-between gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="min-w-0 flex-1">
          {audience && (
            <div data-control className="pointer-events-auto flex flex-col gap-2 rounded-2xl bg-talo-ink/85 p-2 ring-1 ring-white/10">
              {hud.bet && hud.bet.options.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-bold text-white/70">{hud.bet.on ? "Apostaste por:" : "¿Quién sobrevive? (+1)"}</span>
                  {hud.bet.options.map((o) => (
                    <button
                      key={o.id}
                      disabled={!!hud.bet?.on}
                      onClick={() => onBet(o.id)}
                      className={`rounded-full px-2.5 py-1 text-xs font-bold ${hud.bet?.on === o.id ? "bg-talo-hero text-talo-ink" : "bg-white/10 text-white disabled:opacity-40"}`}
                    >
                      {o.name}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex gap-1">
                {EMOTES.map((e, i) => (
                  <button key={e} onClick={() => onEmote(i)} aria-label={`Reacción ${e}`} className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-xl active:scale-90">
                    {e}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        {(hud.primary || hud.secondary) && hud.phase !== "over" && !hud.blind && (
          <div data-control className="pointer-events-auto flex items-end gap-2.5">
            {hud.secondary && (
              <button
                onClick={onSecondary}
                disabled={!hud.secondary.enabled}
                className="relative flex h-16 w-16 flex-col items-center justify-center gap-0.5 overflow-hidden rounded-full bg-talo-ink text-white ring-2 ring-white/20 disabled:opacity-45 sm:h-[72px] sm:w-[72px]"
              >
                {hud.secondary.ready !== undefined && hud.secondary.ready < 1 && (
                  <span className="absolute inset-x-0 bottom-0 bg-white/15" style={{ height: `${hud.secondary.ready * 100}%` }} />
                )}
                {hud.role === "seeker" ? <Radar className="relative h-6 w-6" /> : <Sparkles className="relative h-6 w-6" />}
                <span className="relative text-[11px] font-bold">{hud.secondary.label}</span>
                {!hud.touch && <span className="relative text-[9px] text-white/50">Q</span>}
              </button>
            )}
            {hud.primary && (
              <button
                onClick={onPrimary}
                onPointerDown={() => hud.primary?.hold && onHold(true)}
                onPointerUp={() => onHold(false)}
                onPointerLeave={() => onHold(false)}
                onPointerCancel={() => onHold(false)}
                disabled={!hud.primary.enabled}
                className="flex h-24 w-24 flex-col items-center justify-center gap-1 rounded-full bg-talo-hero text-talo-ink shadow-[0_4px_0_#B89600] active:translate-y-0.5 disabled:bg-white/20 disabled:text-white/50 disabled:shadow-none sm:h-28 sm:w-28"
              >
                {hud.primary.hold ? <Hand className="h-8 w-8" /> : hud.role === "seeker" ? <Search className="h-8 w-8" /> : <Package className="h-8 w-8" />}
                <span className="text-sm font-extrabold leading-tight">{hud.primary.label}</span>
                {!hud.touch && <span className="text-[10px] opacity-60">Espacio</span>}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
