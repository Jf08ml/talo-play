"use client";

import { useState } from "react";
import Link from "next/link";
import { Box, Clock, Crown, Magnet, RotateCcw, Scissors, Shield, Skull, Square, Star, Trophy, X, Zap } from "lucide-react";
import type { Quality } from "@/lib/postfx";
import type { ViboraView } from "./view";
import { TEAM_INFO, type Team, type TopEntry } from "@/lib/vibora";
import { POWERS, type PowerKind } from "@/lib/viboraSim";
import type { LifeResult } from "@/lib/viboraProgress";
import { PRIMARY_BUTTON } from "@/components/ui";

export interface HudData {
  mass: number;
  rank: number;
  total: number;
  top: { id: string; name: string; color: string; mass: number }[];
  leaderId: string | null;
  /** Points to pass the one above (null when first or out). */
  gap: number | null;
  /** Null online: no clock. */
  secondsLeft: number | null;
  countdown: number | null;
  /** 0–1: how close my head is to the edge. */
  edge: number;
  /** Just got cut. */
  hurt: boolean;
  boostReady: boolean;
  boosting: boolean;
  /** Power-ups I have on, with the share of time left. */
  powers: { kind: PowerKind; left: number }[];
  /** The edge is moving: more snakes came (it grows) or some left (it shrinks). */
  arena: "crece" | "achica" | null;
  /** `equipos`: total size per team, and mine. */
  teams: Record<Team, number> | null;
  myTeam: Team | null;
}

export interface FeedItem {
  key: number;
  text: string;
  tone: "good" | "bad" | null;
  kind: "cut" | "crash";
}

/** What the "perdiste" screen shows. */
export interface Crash {
  /** Who you ran into ("" = the edge). */
  by: string;
  best: number;
  seconds: number;
  cuts: number;
  bestRank: number;
  /** Null with friends: no life ends there. */
  reward: LifeResult | null;
  /** With friends: ms until the snake comes back (0 online). */
  backIn: number;
}

/** Flat panels over the map (Talo: ink, no blur or glow). */
const PANEL = "rounded-2xl bg-[#1c1c1c]/90 ring-1 ring-white/10";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export const POWER_ICON: Record<PowerKind, typeof Magnet> = { iman: Magnet, escudo: Shield, turbo: Zap, estrella: Star };

/** Everything over the canvas: score, ranking, clock, feed, power-ups, boost and the end-of-life card. */
export default function Hud({
  hud,
  feed,
  online,
  myId,
  top,
  crashed,
  touch,
  hint,
  onBoost,
  onRespawn,
  view,
  quality,
  notice,
  onToggleView,
  onToggleQuality,
}: {
  hud: HudData | null;
  feed: FeedItem[];
  online: boolean;
  myId: string;
  top: TopEntry[];
  crashed: Crash | null;
  touch: boolean;
  hint: boolean;
  onBoost: (on: boolean) => void;
  onRespawn: () => void;
  view: ViboraView;
  quality: Quality | null;
  notice: string | null;
  onToggleView: () => void;
  onToggleQuality: () => void;
}) {
  const [showTop, setShowTop] = useState(false);
  if (!hud) return null;
  const controls = touch
    ? "Arrastra el dedo para guiar · mantén el rayo para acelerar"
    : "Guía con el mouse (o ← →) · click, espacio o ↑ para acelerar";
  const lastSeconds = hud.secondsLeft !== null && hud.secondsLeft <= 10;

  return (
    <>
      {hud.arena && hud.edge <= 0.6 && (
        <p
          className={`pointer-events-none absolute inset-x-0 bottom-32 mx-auto w-fit rounded-full px-3 py-1 text-xs font-bold ${
            hud.arena === "achica" ? "animate-pulse bg-rose-600 text-white" : "bg-[#1c1c1c]/90 text-lime-300"
          }`}
        >
          {hud.arena === "achica" ? "¡La arena se achica! No te quedes en el borde" : "Llegan más víboras: la arena crece"}
        </p>
      )}
      {hud.edge > 0.6 && (
        <p className="pointer-events-none absolute inset-x-0 bottom-32 mx-auto w-fit animate-pulse rounded-full bg-rose-600 px-3 py-1 text-sm font-bold text-white">
          {online ? "¡Cuidado! El borde te elimina" : "¡El borde quema! Aléjate"}
        </p>
      )}
      {hud.hurt && <div className="pointer-events-none absolute inset-0 animate-pulse bg-rose-500/15" />}
      {notice && (
        <p className="animate-pop-in pointer-events-none absolute inset-x-0 bottom-36 z-10 mx-auto w-fit max-w-[90%] rounded-full bg-talo-hero px-4 py-1.5 text-center text-sm font-bold text-talo-ink">
          {notice}
        </p>
      )}

      {/* Score */}
      <div className={`pointer-events-none absolute left-3 top-3 w-36 px-3.5 py-2.5 sm:w-44 ${PANEL}`}>
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/45">Largo</p>
        <p className="font-display text-3xl leading-none tabular-nums text-talo-hero">{hud.mass}</p>
        {hud.rank > 0 && (
          <div className="mt-1.5 flex items-center gap-1.5 text-xs">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-bold ${
                hud.rank === 1 ? "bg-talo-hero text-talo-ink" : "bg-white/10 text-white/80"
              }`}
            >
              {hud.rank === 1 && <Crown className="h-3 w-3" />}#{hud.rank}
            </span>
            <span className="text-white/45">de {hud.total}</span>
          </div>
        )}
        {hud.gap !== null && hud.gap > 0 && <p className="mt-1 text-[11px] text-white/45">a {hud.gap} del #{hud.rank - 1}</p>}
      </div>

      {/* Clock, "en línea" or the teams */}
      <div className="pointer-events-none absolute left-1/2 top-3 flex -translate-x-1/2 flex-col items-center gap-1.5">
        <div className={`flex items-center gap-2 px-3 py-1.5 text-sm ${PANEL} ${lastSeconds ? "text-rose-300 ring-rose-400/60" : "text-white"}`}>
          {online ? (
            <>
              <span className="h-2 w-2 animate-pulse rounded-full bg-lime-400" />
              <span className="text-[11px] font-bold uppercase tracking-wider">En línea · {hud.total}</span>
            </>
          ) : (
            <>
              <Clock className={`h-3.5 w-3.5 ${lastSeconds ? "animate-pulse" : "text-white/45"}`} />
              <span className="font-mono font-bold tabular-nums">{clock(hud.secondsLeft ?? 0)}</span>
            </>
          )}
        </div>
        {hud.teams && <TeamBar totals={hud.teams} mine={hud.myTeam} />}
      </div>

      {/* Ranking */}
      <div className="absolute right-3 top-3 flex w-40 flex-col items-stretch gap-2 sm:w-48">
        <div className={`pointer-events-none px-2.5 py-2 ${PANEL}`}>
          <p className="mb-1 flex items-center gap-1 px-1 text-[10px] font-bold uppercase tracking-[0.18em] text-white/45">
            <Trophy className="h-3 w-3" /> Posiciones
          </p>
          <ol className="flex flex-col gap-0.5 text-xs">
            {hud.top.map((p, i) => (
              <li
                key={p.id}
                className={`flex items-center gap-1.5 rounded-lg px-1.5 py-1 ${p.id === myId ? "bg-talo-hero font-bold text-talo-ink" : "text-white/80"}`}
              >
                <span className={`w-3.5 text-right tabular-nums ${p.id === myId ? "" : i === 0 ? "text-talo-hero" : "text-white/40"}`}>
                  {i === 0 ? <Crown className="h-3 w-3" /> : i + 1}
                </span>
                <span className="h-2 w-2 shrink-0 rounded-full ring-1 ring-black/40" style={{ backgroundColor: p.color }} />
                <span className="flex-1 truncate">{p.name}</span>
                <span className="font-mono tabular-nums">{p.mass}</span>
              </li>
            ))}
            {hud.rank > hud.top.length && (
              <li className="flex items-center gap-1.5 rounded-lg bg-talo-hero px-1.5 py-1 font-bold text-talo-ink">
                <span className="w-3.5 text-right tabular-nums">{hud.rank}</span>
                <span className="h-2 w-2 shrink-0 rounded-full bg-talo-ink" />
                <span className="flex-1 truncate">Tú</span>
                <span className="font-mono tabular-nums">{hud.mass}</span>
              </li>
            )}
          </ol>
        </div>
        {/* 3D or the light 2D, and the 3D quality. */}
        <div className="flex gap-1.5">
          <button
            data-control
            onClick={onToggleView}
            title={view === "3d" ? "Ver en 2D (más liviano)" : "Ver en 3D"}
            className={`flex flex-1 items-center justify-center gap-1 px-2 py-1.5 text-xs font-bold text-white transition hover:bg-[#262626] ${PANEL}`}
          >
            {view === "3d" ? <Square className="h-3.5 w-3.5" /> : <Box className="h-3.5 w-3.5" />}
            {view === "3d" ? "2D" : "3D"}
          </button>
          {view === "3d" && quality && (
            <button
              data-control
              onClick={onToggleQuality}
              title="Calidad de los gráficos"
              className={`flex flex-1 items-center justify-center px-2 py-1.5 text-xs font-bold text-white transition hover:bg-[#262626] ${PANEL}`}
            >
              {quality === "alta" ? "Alta" : "Baja"}
            </button>
          )}
        </div>
        {online && (
          <button
            data-control
            onClick={() => setShowTop((v) => !v)}
            className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-bold text-talo-hero transition hover:bg-[#262626] ${PANEL}`}
          >
            <Trophy className="h-3.5 w-3.5" /> Récords de hoy
          </button>
        )}
      </div>

      {online && showTop && (
        <div data-control className="absolute inset-x-3 top-16 z-10 mx-auto max-w-xs rounded-2xl bg-[#1c1c1c] p-4 ring-1 ring-white/15">
          <div className="mb-2 flex items-center justify-between">
            <p className="flex items-center gap-1.5 font-display text-talo-hero">
              <Trophy className="h-4 w-4" /> Los más grandes de hoy
            </p>
            <button onClick={() => setShowTop(false)} aria-label="Cerrar" className="text-white/45 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
          {top.length ? (
            <ol className="flex flex-col gap-1 text-sm">
              {top.map((e, i) => (
                <li key={i} className="flex items-center gap-2 rounded-lg px-2 py-1 text-white/85 odd:bg-white/5">
                  <span className={`w-4 text-right tabular-nums ${i < 3 ? "text-talo-hero" : "text-white/40"}`}>{i + 1}</span>
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: e.color }} />
                  <span className="flex-1 truncate">{e.name}</span>
                  <span className="font-mono tabular-nums">{e.best}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-white/45">Todavía nadie. ¡Llega a 20 puntos y entras!</p>
          )}
        </div>
      )}

      {/* Feed */}
      <div className={`pointer-events-none absolute inset-x-0 flex flex-col items-center gap-1 px-3 ${hud.teams ? "top-[6.6rem]" : "top-[4.5rem]"}`}>
        {feed.map((f) => (
          <p
            key={f.key}
            className={`animate-celebration-in flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
              f.tone === "good" ? "bg-emerald-500 text-talo-ink" : f.tone === "bad" ? "bg-rose-500 text-white" : "bg-[#1c1c1c]/90 text-white/85"
            }`}
          >
            {f.kind === "cut" ? <Scissors className="h-3.5 w-3.5" /> : <Skull className="h-3.5 w-3.5" />}
            {f.text}
          </p>
        ))}
      </div>

      {/* My power-ups, with the time left. */}
      {hud.powers.length > 0 && !crashed && (
        <div className="pointer-events-none absolute left-3 top-[7.6rem] flex flex-col gap-1.5 sm:top-[8.2rem]">
          {hud.powers.map((pw) => {
            const Icon = POWER_ICON[pw.kind];
            return (
              <div key={pw.kind} className={`flex items-center gap-2 py-1 pl-1 pr-2.5 ${PANEL}`}>
                <span className="flex h-7 w-7 items-center justify-center rounded-full text-talo-ink" style={{ background: POWERS[pw.kind].color }}>
                  <Icon className="h-4 w-4" strokeWidth={2.5} />
                </span>
                <span className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-bold text-white">{POWERS[pw.kind].label}</span>
                  <span className="h-1 w-14 overflow-hidden rounded-full bg-white/10">
                    <span className="block h-full rounded-full" style={{ width: `${pw.left * 100}%`, background: POWERS[pw.kind].color }} />
                  </span>
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Countdown and the first seconds' tips */}
      {hud.countdown !== null && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span key={hud.countdown} className="animate-celebration-in font-display text-8xl text-talo-hero drop-shadow-[0_6px_0_rgba(0,0,0,0.5)]">
            {hud.countdown}
          </span>
        </div>
      )}
      {(hud.countdown !== null || hint) && !crashed && (
        <div className="pointer-events-none absolute inset-x-0 bottom-32 flex flex-col items-center gap-1.5 px-4 text-center text-xs sm:text-sm">
          <p className={`px-3 py-1.5 font-semibold text-white ${PANEL}`}>{controls}</p>
          <p className={`flex items-center gap-1.5 px-3 py-1.5 text-white/85 ${PANEL}`}>
            <Shield className="h-3.5 w-3.5 shrink-0" />
            Si tu cabeza toca el cuerpo de otra víbora, chocas.
          </p>
          <p className={`flex items-center gap-1.5 px-3 py-1.5 text-white/85 ${PANEL}`}>
            <Zap className="h-3.5 w-3.5 shrink-0 text-lime-300" /> Crúzate delante de otras para que choquen contigo.
          </p>
          <p className={`flex items-center gap-1.5 px-3 py-1.5 text-white/85 ${PANEL}`}>
            <Star className="h-3.5 w-3.5 shrink-0 text-pink-400" /> Agarra los poderes: imán, escudo, turbo y estrella.
          </p>
        </div>
      )}

      {/* Boost */}
      {touch && !crashed && (
        <button
          aria-label="Acelerar"
          data-control
          onPointerDown={(e) => {
            e.stopPropagation();
            onBoost(true);
          }}
          onPointerUp={() => onBoost(false)}
          onPointerCancel={() => onBoost(false)}
          onPointerLeave={() => onBoost(false)}
          className={`absolute bottom-6 right-6 flex h-24 w-24 flex-col items-center justify-center rounded-full border-[3px] transition active:scale-95 ${
            hud.boosting
              ? "border-talo-ink bg-talo-hero text-talo-ink"
              : hud.boostReady
                ? "border-talo-hero bg-[#1c1c1c]/90 text-talo-hero"
                : "border-white/15 bg-[#1c1c1c]/80 text-white/30"
          }`}
        >
          <Zap className="h-9 w-9" fill={hud.boosting ? "currentColor" : "none"} />
          <span className="text-[10px] font-bold uppercase">{hud.boostReady ? "Turbo" : "Crece"}</span>
        </button>
      )}

      {/* Crashed with friends: back in a moment. */}
      {crashed && crashed.backIn > 0 && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-4">
          <div className="animate-celebration-in flex flex-col items-center gap-1 rounded-3xl bg-[#1c1c1c]/95 px-6 py-4 text-center ring-1 ring-white/10">
            <Skull className="h-7 w-7 text-rose-400" />
            <p className="font-display text-2xl text-white">¡Chocaste!</p>
            <p className="text-sm text-white/60">{crashed.by ? `Contra ${crashed.by}` : "Contra el borde"} · vuelves en un momento</p>
          </div>
        </div>
      )}

      {/* Lost (online) */}
      {crashed && crashed.backIn === 0 && (
        <div data-control className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 p-4">
          <div className="animate-celebration-in flex max-h-full w-full max-w-xs flex-col items-center gap-3 overflow-y-auto rounded-3xl bg-[#1c1c1c] p-5 text-center ring-1 ring-white/10">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500">
              <Skull className="h-6 w-6 text-white" />
            </span>
            <div>
              <p className="font-display text-3xl text-white">¡Perdiste!</p>
              <p className="mt-1 text-sm text-white/55">{crashed.by ? `Chocaste contra ${crashed.by}` : "Chocaste contra el borde"}</p>
            </div>
            <div className="grid w-full grid-cols-2 gap-2 text-left">
              {[
                ["Llegaste a", `${crashed.best}`],
                ["Mejor puesto", crashed.bestRank ? `#${crashed.bestRank}` : "–"],
                ["Duraste", clock(crashed.seconds)],
                ["Eliminaciones", `${crashed.cuts}`],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl bg-white/[0.06] px-3 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-white/45">{label}</p>
                  <p className="font-display text-xl tabular-nums text-white">{value}</p>
                </div>
              ))}
            </div>
            {crashed.reward && <RewardLine reward={crashed.reward} />}
            {top.length > 0 && crashed.best >= (top.length >= 10 ? top[top.length - 1].best : 20) && (
              <p className="flex items-center gap-1.5 text-sm font-bold text-talo-hero">
                <Trophy className="h-4 w-4" /> ¡Entraste en los récords de hoy!
              </p>
            )}
            <button onClick={onRespawn} className={`flex w-full items-center justify-center gap-2 ${PRIMARY_BUTTON}`}>
              <RotateCcw className="h-4 w-4" /> Jugar de nuevo
            </button>
            <Link href="/viborita" className="text-sm text-white/45 hover:text-white">
              Salir
            </Link>
          </div>
        </div>
      )}
    </>
  );
}

/** Red vs blue: who's ahead, as a split bar. */
function TeamBar({ totals, mine }: { totals: Record<Team, number>; mine: Team | null }) {
  const sum = Math.max(1, totals.red + totals.blue);
  return (
    <div className={`flex w-48 flex-col gap-1 px-2.5 py-1.5 ${PANEL}`}>
      <div className="flex justify-between text-[11px] font-bold">
        {(["red", "blue"] as Team[]).map((t) => (
          <span key={t} style={{ color: TEAM_INFO[t].color }}>
            {TEAM_INFO[t].label}
            {mine === t ? " (tú)" : ""} · <span className="font-mono">{totals[t]}</span>
          </span>
        ))}
      </div>
      <div className="flex h-2 overflow-hidden rounded-full">
        <span className="transition-[width] duration-500" style={{ width: `${(totals.red / sum) * 100}%`, background: TEAM_INFO.red.color }} />
        <span className="flex-1" style={{ background: TEAM_INFO.blue.color }} />
      </div>
    </div>
  );
}

/** Experience earned, level up and missions completed. */
export function RewardLine({ reward }: { reward: LifeResult }) {
  if (!reward.gained) return <p className="text-xs text-white/40">Las vidas de menos de 15 segundos no dan experiencia.</p>;
  return (
    <div className="flex w-full flex-col gap-1.5 rounded-xl bg-talo-hero/10 px-3 py-2 text-left ring-1 ring-talo-hero/30">
      <p className="flex items-center justify-between text-sm font-bold text-talo-hero">
        <span>+{reward.gained} de experiencia</span>
        <span className="text-xs text-white/60">Nivel {reward.level}</span>
      </p>
      {reward.levelsUp > 0 && <p className="text-sm font-bold text-white">¡Subiste al nivel {reward.level}! Mira lo nuevo en «Personalizar».</p>}
      {reward.completed.map((m) => (
        <p key={m.id} className="text-xs text-white/80">
          Misión cumplida: {m.text} · +{m.xp}
        </p>
      ))}
    </div>
  );
}
