"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Settings2, X } from "lucide-react";

/**
 * Bingo Talo's preferences on this device (`bingo.preferencias`), shared by
 * Solo, the rooms and the big screen: the caller's voice, vibration and the
 * accessibility toggles (high contrast, colorblind shapes, less motion).
 */

export interface BingoPrefs {
  voice: boolean;
  vibrate: boolean;
  highContrast: boolean;
  colorBlind: boolean;
  reduceMotion: boolean;
}

const KEY = "bingo.preferencias";
const EVENT = "bingo-prefs";
export const DEFAULT_PREFS: BingoPrefs = { voice: false, vibrate: true, highContrast: false, colorBlind: false, reduceMotion: false };

function read(): string {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

function parse(raw: string): BingoPrefs {
  try {
    const p = { ...DEFAULT_PREFS, ...(JSON.parse(raw || "null") ?? {}) } as BingoPrefs;
    // Without a choice yet, «reducir movimiento» follows the system.
    if (!raw.includes("reduceMotion") && typeof window !== "undefined") p.reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    return p;
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(p: BingoPrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {}
  window.dispatchEvent(new Event(EVENT));
}

export function useBingoPrefs(): BingoPrefs {
  const raw = useSyncExternalStore(
    (cb) => {
      window.addEventListener(EVENT, cb);
      window.addEventListener("storage", cb);
      return () => {
        window.removeEventListener(EVENT, cb);
        window.removeEventListener("storage", cb);
      };
    },
    read,
    () => "\u0000"
  );
  return useMemo(() => (raw === "\u0000" ? DEFAULT_PREFS : parse(raw)), [raw]);
}

/** The class that calms every animation in the game (see globals.css). */
export const calmClass = (p: BingoPrefs) => (p.reduceMotion ? "bingo-calm" : "");

export function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="flex min-h-11 w-full items-center gap-3 rounded-xl bg-white/[0.04] px-3 py-2 text-left hover:bg-white/[0.07]"
    >
      <span className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? "bg-talo-hero" : "bg-white/20"}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full transition-all ${on ? "left-[22px] bg-talo-ink" : "left-0.5 bg-white"}`} />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-bold text-white">{label}</span>
        <span className="block text-xs text-slate-400">{hint}</span>
      </span>
    </button>
  );
}

/** The toggles, for the lobby, the waiting room and the in-game sheet. */
export function PrefsPanel() {
  const p = useBingoPrefs();
  const set = (patch: Partial<BingoPrefs>) => savePrefs({ ...p, ...patch });
  return (
    <div className="flex flex-col gap-2">
      <Toggle on={p.voice} onChange={(v) => set({ voice: v })} label="El locutor en voz alta" hint="Lee cada bola con la voz del dispositivo." />
      <Toggle on={p.vibrate} onChange={(v) => set({ vibrate: v })} label="Vibración" hint="Un toque al marcar (en celulares que la tienen)." />
      <Toggle on={p.highContrast} onChange={(v) => set({ highContrast: v })} label="Alto contraste" hint="Bordes más gruesos y sellos negros con el número en amarillo." />
      <Toggle on={p.colorBlind} onChange={(v) => set({ colorBlind: v })} label="Modo daltónico" hint="Cada columna y cada bola llevan una figura además del color." />
      <Toggle on={p.reduceMotion} onChange={(v) => set({ reduceMotion: v })} label="Reducir movimiento" hint="Sin rebotes, giros ni confeti." />
    </div>
  );
}

/** A small button that opens the toggles over the game (Esc or the X closes it). */
export function PrefsButton() {
  const [open, setOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label="Preferencias y accesibilidad"
        className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#1c1c1c] text-white ring-1 ring-white/10 hover:bg-[#262626]"
      >
        <Settings2 className="h-5 w-5" />
      </button>
      {open && (
        <div className="fixed inset-0 z-[95] flex items-end justify-center bg-black/60 p-3 sm:items-center" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Preferencias"
            className="flex w-full max-w-sm flex-col gap-3 rounded-[24px] bg-[#1c1c1c] p-4 text-white ring-1 ring-white/10"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <p className="font-display text-lg">Preferencias</p>
              <button ref={closeRef} onClick={() => setOpen(false)} aria-label="Cerrar" className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.07]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <PrefsPanel />
          </div>
        </div>
      )}
    </>
  );
}

/** The caller's line out loud, with the equipped voice (no voice on this device: the bubble is enough). */
export function speak(text: string, voice: { pitch: number; rate: number } = { pitch: 1, rate: 1.05 }) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/[¡!¿?]/g, ""));
    u.lang = "es-ES";
    u.rate = voice.rate;
    u.pitch = voice.pitch;
    window.speechSynthesis.speak(u);
  } catch {
    // Not available: nothing to do.
  }
}

/** A wide screen (≥ 768 px): the bigger caller and table next to the cards. */
export const useWide = () =>
  useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia("(min-width: 768px)");
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia("(min-width: 768px)").matches,
    () => false
  );
