"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Award, BookOpen, CalendarCheck, Check, Lock, RefreshCw, ShoppingBag, Star, Target, X } from "lucide-react";
import {
  ACHIEVEMENTS,
  SHOP,
  SHOP_KINDS,
  THEMES,
  THEME_IDS,
  buy,
  equip,
  levelOf,
  mondayOf,
  setTheme,
  stampChance,
  stampCount,
  storeProgress,
  swapMission,
  todaysMissions,
  type BingoProgress,
  type ShopKind,
} from "@/lib/bingoProgress";
import { useBingoAccountSync, useBingoProgress } from "./useBingoProgress";
import { playSound } from "@/lib/sfx";

/**
 * The lobby's progress card: level and XP, estrellitas, the weekly streak,
 * today's three missions (one free swap), the themed room, and the album,
 * shop and achievements sheets. Estrellitas are only earned by playing; the
 * shop sells looks directly at a fixed price, with no chance involved.
 */
export default function ProgressCard() {
  useBingoAccountSync();
  const p = useBingoProgress();
  const [sheet, setSheet] = useState<"" | "album" | "tienda" | "logros">("");
  if (!p) return null;
  const lv = levelOf(p.xp);
  const missions = todaysMissions(p);
  const total = THEME_IDS.reduce((n, t) => n + THEMES[t].stamps.length, 0);
  const streakLive = p.week === mondayOf();
  const save = (next: BingoProgress | null) => next && storeProgress(next);

  return (
    <div className="flex flex-col gap-3 rounded-[20px] bg-[#1c1c1c] p-4 text-white ring-1 ring-white/10">
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-talo-hero font-display text-xl text-talo-ink" aria-label={`Nivel ${lv.level}`}>
          {lv.level}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between text-xs font-bold">
            <span>Nivel {lv.level}</span>
            <span className="text-white/50">
              {lv.into} / {lv.need} XP
            </span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-talo-hero" style={{ width: `${(lv.into / Math.max(1, lv.need)) * 100}%` }} />
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-white/70">
            <span className="flex items-center gap-1">
              <Star className="h-3.5 w-3.5 text-talo-hero" /> {p.stars} estrellitas
            </span>
            <span className="flex items-center gap-1" title="Con jugar un día por semana alcanza. Perder una semana no te quita nada.">
              <CalendarCheck className="h-3.5 w-3.5 text-talo-hero" /> Racha: {p.streak} {p.streak === 1 ? "semana" : "semanas"}
              {!streakLive && p.streak > 0 ? " (juega esta semana)" : ""}
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <p className="text-xs font-bold uppercase tracking-wide text-white/50">Misiones de hoy · opcionales</p>
        {missions.map((m) => {
          const n = p.missions[m.id] ?? 0;
          const done = p.done.includes(m.id);
          return (
            <div key={m.id} className="flex items-center gap-2 rounded-xl bg-white/[0.05] px-3 py-2 text-sm">
              {done ? <Check className="h-4 w-4 shrink-0 text-emerald-400" /> : <Target className="h-4 w-4 shrink-0 text-white/50" />}
              <span className={`min-w-0 flex-1 ${done ? "text-white/50 line-through" : ""}`}>{m.text}</span>
              <span className="font-mono text-xs text-white/60">
                {Math.min(n, m.goal)}/{m.goal}
              </span>
              <span className="text-xs font-bold text-talo-hero">+{m.stars}</span>
              {!p.swapped && !done && (
                <button
                  onClick={() => save(swapMission(p, m.id))}
                  aria-label={`Cambiar la misión «${m.text}» (una vez al día, gratis)`}
                  title="Cambiar (una vez al día, gratis)"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/[0.07] hover:bg-white/[0.12]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-col gap-1.5">
        <p className="text-xs font-bold uppercase tracking-wide text-white/50">Sala temática</p>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {THEME_IDS.map((t) => {
            const th = THEMES[t];
            const open = lv.level >= th.level;
            return (
              <button
                key={t}
                onClick={() => save(setTheme(p, t))}
                disabled={!open}
                aria-pressed={p.theme === t}
                className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold ${p.theme === t ? "text-talo-ink" : "bg-white/[0.06] text-white"} disabled:opacity-45`}
                style={p.theme === t ? { background: th.color } : undefined}
              >
                {!open && <Lock className="h-3 w-3" />}
                {th.label}
                {!open && <span className="font-normal">· nv {th.level}</span>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        <SheetButton icon={<BookOpen className="h-4 w-4" />} label={`Álbum ${stampCount(p)}/${total}`} onClick={() => setSheet("album")} />
        <SheetButton icon={<ShoppingBag className="h-4 w-4" />} label="Tienda" onClick={() => setSheet("tienda")} />
        <SheetButton icon={<Award className="h-4 w-4" />} label={`Logros ${p.achievements.length}/${ACHIEVEMENTS.length}`} onClick={() => setSheet("logros")} />
      </div>

      {sheet === "album" && (
        <Sheet title="Álbum de estampas" onClose={() => setSheet("")}>
          <p className="text-sm text-white/60">
            Las casillas Estampa de Fiesta Talo sueltan una estampa de la sala en la que juegas, siempre una que te falta, todas con la misma
            probabilidad. Con la sala completa ganas estrellitas.
          </p>
          {THEME_IDS.map((t) => {
            const th = THEMES[t];
            const have = new Set(p.album[t] ?? []);
            const chance = stampChance(p, t).chance;
            return (
              <div key={t} className="flex flex-col gap-2">
                <p className="flex items-center justify-between text-sm font-bold">
                  <span>{th.label}</span>
                  <span className="text-xs font-normal text-white/60">
                    {have.size}/{th.stamps.length} · próxima: {chance}
                  </span>
                </p>
                <div className="grid grid-cols-4 gap-1.5">
                  {th.stamps.map((s, i) => (
                    <div
                      key={i}
                      className={`flex aspect-square flex-col items-center justify-center rounded-xl text-center ${have.has(i) ? "bg-white text-talo-ink" : "bg-white/[0.05] text-white/30"}`}
                      aria-label={have.has(i) ? s.name : "Estampa que te falta"}
                    >
                      <span className="text-2xl" aria-hidden>
                        {have.has(i) ? s.emoji : "?"}
                      </span>
                      <span className="mt-0.5 px-1 text-[10px] font-bold leading-tight">{have.has(i) ? s.name : ""}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </Sheet>
      )}

      {sheet === "tienda" && (
        <Sheet title="Tienda de estrellitas" onClose={() => setSheet("")}>
          <p className="text-sm text-white/60">
            Tienes <span className="font-bold text-talo-hero">{p.stars} estrellitas</span>. Cada cosa tiene su precio fijo y es solo de aspecto: no te
            ayuda a ganar.
          </p>
          {(Object.keys(SHOP_KINDS) as ShopKind[]).map((k) => (
            <div key={k} className="flex flex-col gap-1.5">
              <p className="text-xs font-bold uppercase tracking-wide text-white/50">{SHOP_KINDS[k]}</p>
              {SHOP.filter((i) => i.kind === k).map((i) => {
                const owned = p.owned.includes(i.id);
                const inUse = p.equipped[k] === i.id;
                const canLevel = lv.level >= i.level;
                const canPay = p.stars >= i.price;
                return (
                  <div key={i.id} className="flex items-center gap-2 rounded-xl bg-white/[0.05] px-3 py-2 text-sm">
                    <Swatch colors={i.colors} voice={!!i.voice} />
                    <span className="min-w-0 flex-1 truncate">{i.label}</span>
                    {inUse ? (
                      <span className="text-xs font-bold text-emerald-400">En uso</span>
                    ) : owned ? (
                      <button onClick={() => save(equip(p, i.id))} className="min-h-9 rounded-lg bg-white/[0.1] px-3 text-xs font-bold hover:bg-white/[0.16]">
                        Usar
                      </button>
                    ) : !canLevel ? (
                      <span className="flex items-center gap-1 text-xs text-white/50">
                        <Lock className="h-3 w-3" /> nivel {i.level}
                      </span>
                    ) : (
                      <button
                        onClick={() => {
                          const next = buy(p, i.id);
                          if (next) playSound("star");
                          save(next);
                        }}
                        disabled={!canPay}
                        className="flex min-h-9 items-center gap-1 rounded-lg bg-talo-hero px-3 text-xs font-bold text-talo-ink disabled:opacity-40"
                      >
                        <Star className="h-3 w-3" /> {i.price}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </Sheet>
      )}

      {sheet === "logros" && (
        <Sheet title="Logros" onClose={() => setSheet("")}>
          <p className="text-sm text-white/60">Cada logro nuevo da 10 estrellitas. Algunos son secretos.</p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {ACHIEVEMENTS.map((a) => {
              const got = p.achievements.includes(a.id);
              const hidden = a.secret && !got;
              return (
                <div key={a.id} className={`flex items-start gap-2 rounded-xl px-3 py-2 text-sm ${got ? "bg-talo-hero text-talo-ink" : "bg-white/[0.05]"}`}>
                  <Award className={`mt-0.5 h-4 w-4 shrink-0 ${got ? "" : "text-white/40"}`} />
                  <span className="min-w-0">
                    <span className="block font-bold">{hidden ? "???" : a.label}</span>
                    <span className={`block text-xs ${got ? "" : "text-white/55"}`}>{hidden ? "Logro secreto. Sigue jugando…" : a.text}</span>
                  </span>
                </div>
              );
            })}
          </div>
        </Sheet>
      )}
    </div>
  );
}

function SheetButton({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl bg-white/[0.07] px-1 text-[11px] font-bold hover:bg-white/[0.12] sm:flex-row sm:gap-1.5 sm:text-xs">
      {icon}
      <span className="truncate">{label}</span>
    </button>
  );
}

function Swatch({ colors, voice }: { colors?: string[]; voice: boolean }) {
  if (voice) return <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.1] text-[11px]">🎙️</span>;
  return (
    <span className="flex h-6 w-6 overflow-hidden rounded-full border-2 border-talo-ink" aria-hidden>
      {(colors ?? []).slice(0, 6).map((c) => (
        <span key={c} className="h-full flex-1" style={{ background: c }} />
      ))}
    </span>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  // Focus goes to «Cerrar» once on opening (not again on every repaint).
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCloseRef.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[88dvh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-t-[24px] bg-[#1c1c1c] p-4 text-white ring-1 ring-white/10 sm:rounded-[24px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <p className="font-display text-lg">{title}</p>
          <button ref={closeRef} onClick={onClose} aria-label="Cerrar" className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.07]">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
