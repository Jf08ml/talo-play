"use client";

import { Award, CalendarCheck, Sparkles, Star, Target } from "lucide-react";
import { THEMES, levelOf, type BingoProgress, type RoundReward } from "@/lib/bingoProgress";

/**
 * What a round left: experience (and a level up), estrellitas, new stamps for
 * the album, missions and achievements done, the weekly streak. Everything is
 * earned by playing; nothing here can be bought.
 */
export default function RewardPanel({ reward, progress }: { reward: RoundReward; progress: BingoProgress | null }) {
  const lv = progress ? levelOf(progress.xp) : null;
  return (
    <div className="flex w-full flex-col gap-3 rounded-[22px] bg-[#1c1c1c] p-4 text-white ring-1 ring-white/10" aria-label="Lo que ganaste en la ronda">
      {reward.brindis && (
        <p className="text-center text-sm font-bold text-talo-hero">
          ¡Brindis Talo! Alguien cantó BINGO y toda la mesa suma estrellitas.
        </p>
      )}
      {reward.nearMiss && <p className="text-center text-sm font-bold text-sky-300">¡Por un pelito! Te quedaste a una: te llevas una estampa.</p>}
      <div className="flex flex-wrap items-center justify-center gap-2">
        <span className="flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3 py-1 text-sm font-bold">
          <Sparkles className="h-4 w-4 text-talo-hero" /> +{reward.xp} XP
        </span>
        <span className="flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3 py-1 text-sm font-bold">
          <Star className="h-4 w-4 text-talo-hero" /> +{reward.stars} estrellitas
        </span>
        <span className="flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3 py-1 text-sm font-bold">
          <CalendarCheck className="h-4 w-4 text-talo-hero" /> Racha de {reward.streak} {reward.streak === 1 ? "semana" : "semanas"}
        </span>
      </div>
      {lv && (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-xs font-bold">
            <span className={reward.levelsUp ? "text-talo-hero" : "text-white/70"}>{reward.levelsUp ? `¡Subiste al nivel ${lv.level}!` : `Nivel ${lv.level}`}</span>
            <span className="text-white/50">
              {lv.into} / {lv.need} XP
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-talo-hero" style={{ width: `${Math.min(100, (lv.into / Math.max(1, lv.need)) * 100)}%` }} />
          </div>
        </div>
      )}
      {reward.stamps.length > 0 && (
        <div className="flex flex-wrap justify-center gap-2">
          {reward.stamps.map((s, i) => {
            const st = THEMES[s.theme].stamps[s.index];
            return (
              <span key={i} className="animate-pop-in flex items-center gap-2 rounded-2xl bg-white px-3 py-1.5 text-sm font-bold text-talo-ink">
                <span className="text-xl" aria-hidden>
                  {st.emoji}
                </span>
                Estampa nueva: {st.name}
              </span>
            );
          })}
        </div>
      )}
      {reward.missions.map((m) => (
        <p key={m.id} className="flex items-center gap-2 text-sm">
          <Target className="h-4 w-4 shrink-0 text-emerald-400" /> Misión cumplida: {m.text} <span className="text-talo-hero">+{m.stars}</span>
        </p>
      ))}
      {reward.achievements.map((a) => (
        <p key={a.id} className="flex items-center gap-2 text-sm">
          <Award className="h-4 w-4 shrink-0 text-talo-hero" /> Logro: <span className="font-bold">{a.label}</span>
        </p>
      ))}
    </div>
  );
}
