"use client";

import { useEffect, useState } from "react";
import { CalendarDays, Users } from "lucide-react";
import GameLobby from "@/components/GameLobby";
import { useClientIdentity } from "@/hooks/useClientIdentity";
import { CARD, PRIMARY_BUTTON, segmentClass } from "@/components/ui";
import { BOT_COUNTS, BOT_KINDS, PATTERNS, SPEEDS, VARIANTS, dailySeed, patternsFor, type PatternId, type Variant } from "@/lib/bingo";
import { DAILY_KEY, dailyPattern, getDaily, type DailyEntry, type SoloOptions } from "@/lib/bingoSolo";
import { PatternMap } from "@/components/bingo/parts";
import SoloGame, { type SoloPrefs } from "@/components/bingo/SoloGame";
import { trackEvent } from "@/lib/analytics";

const OPTS_KEY = "bingo.opciones";
const PREFS_KEY = "bingo.preferencias";

const DEFAULT_OPTS: SoloOptions = { variant: "clasico", pattern: "linea", speed: 5, bots: 5, daily: false, autoMark: false };
const DEFAULT_PREFS: SoloPrefs = { voice: false, vibrate: true };

function load<T>(key: string, fallback: T): T {
  try {
    return { ...fallback, ...(JSON.parse(localStorage.getItem(key) ?? "null") ?? {}) };
  } catch {
    return fallback;
  }
}

/** Bingo Talo's lobby: Solo against bots and today's challenge (rooms with friends come next). */
export default function BingoHome() {
  const identity = useClientIdentity();
  const [opts, setOpts] = useState<SoloOptions>(DEFAULT_OPTS);
  const [prefs, setPrefs] = useState<SoloPrefs>(DEFAULT_PREFS);
  const [playing, setPlaying] = useState<SoloOptions | null>(null);
  const [daily, setDaily] = useState<{ played: boolean; top: DailyEntry[] } | null>(null);
  const day = dailySeed();

  useEffect(() => {
    // Read once from this device after mounting (the server render has no localStorage).
    /* eslint-disable react-hooks/set-state-in-effect */
    setOpts(load(OPTS_KEY, DEFAULT_OPTS));
    setPrefs(load(PREFS_KEY, DEFAULT_PREFS));
    /* eslint-enable react-hooks/set-state-in-effect */
    let played = false;
    try {
      played = localStorage.getItem(DAILY_KEY) === String(day);
    } catch {}
    getDaily(day)
      .then((top) => setDaily({ played, top }))
      .catch(() => setDaily({ played, top: [] }));
  }, [day, playing]);

  const save = (next: SoloOptions) => {
    setOpts(next);
    try {
      localStorage.setItem(OPTS_KEY, JSON.stringify({ ...next, daily: false }));
    } catch {}
  };
  const savePrefs = (next: SoloPrefs) => {
    setPrefs(next);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {}
  };
  const me = { id: identity.clientId || "yo", name: identity.name || "Invitado", color: identity.color };

  const start = (o: SoloOptions) => {
    trackEvent("start_game", { game: "bingo", players: o.daily ? 1 : o.bots + 1 });
    setPlaying(o);
  };

  return (
    <GameLobby game="bingo">
      <div className="flex flex-col gap-3">
        <SoloSetup opts={opts} prefs={prefs} onChange={save} onPrefs={savePrefs} onPlay={() => start({ ...opts, daily: false })} />
        <DailyCard day={day} daily={daily} onPlay={() => start({ variant: "clasico", pattern: dailyPattern(day), speed: 5, bots: 0, daily: true, autoMark: opts.autoMark })} />
        <div className={`${CARD} flex items-start gap-3`}>
          <Users className="mt-0.5 h-5 w-5 shrink-0 text-white/50" />
          <p className="text-sm text-white/60">
            <span className="font-bold text-white">Salas con amigos: muy pronto.</span> Por ahora se juega solo contra bots y en el desafío del día.
          </p>
        </div>
      </div>
      {playing && <SoloGame key={JSON.stringify(playing)} opts={playing} prefs={prefs} me={me} onExit={() => setPlaying(null)} />}
    </GameLobby>
  );
}

function SoloSetup({
  opts,
  prefs,
  onChange,
  onPrefs,
  onPlay,
}: {
  opts: SoloOptions;
  prefs: SoloPrefs;
  onChange: (o: SoloOptions) => void;
  onPrefs: (p: SoloPrefs) => void;
  onPlay: () => void;
}) {
  const patterns = patternsFor(opts.variant);
  const setVariant = (variant: Variant) => onChange({ ...opts, variant, pattern: patternsFor(variant).includes(opts.pattern) ? opts.pattern : patternsFor(variant)[0] });
  return (
    <div className={`${CARD} flex flex-col gap-4`}>
      <div>
        <h2 className="font-display text-lg text-slate-100">Jugar solo contra bots</h2>
        <p className="mt-1 text-sm text-slate-400">Los bots son talos con personalidad y se ven como bots en la mesa.</p>
      </div>

      <Field label="Variante">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-900/80 p-1 ring-1 ring-slate-700/60">
          {(Object.keys(VARIANTS) as Variant[]).map((v) => (
            <button key={v} onClick={() => setVariant(v)} className={segmentClass(opts.variant === v)}>
              {VARIANTS[v].label}
            </button>
          ))}
        </div>
        <p className="text-xs text-slate-400">
          {opts.variant === "clasico"
            ? "Cartón de 5×5 con las 75 bolas y el centro libre."
            : "Regla propia de Talo: cartón de 3×3, 30 bolas, gana el cartón lleno. Menos de 90 segundos."}
        </p>
      </Field>

      {opts.variant === "clasico" && (
        <Field label="Patrón para ganar">
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
            {patterns.map((p: PatternId) => (
              <button
                key={p}
                onClick={() => onChange({ ...opts, pattern: p })}
                aria-pressed={opts.pattern === p}
                className={`flex min-h-11 flex-col items-center gap-1 rounded-xl p-2 text-[11px] font-bold transition ${
                  opts.pattern === p ? "bg-talo-hero text-talo-ink" : "bg-white/[0.06] text-white hover:bg-white/[0.1]"
                }`}
              >
                <PatternMap pattern={p} variant="clasico" size={34} />
                {PATTERNS[p].label}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-400">{PATTERNS[opts.pattern].hint}</p>
        </Field>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Una bola cada">
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-900/80 p-1 ring-1 ring-slate-700/60">
            {SPEEDS.map((s) => (
              <button key={s} onClick={() => onChange({ ...opts, speed: s })} className={segmentClass(opts.speed === s)}>
                {s} s
              </button>
            ))}
          </div>
        </Field>
        <Field label="Bots en la mesa">
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-900/80 p-1 ring-1 ring-slate-700/60">
            {BOT_COUNTS.map((n) => (
              <button key={n} onClick={() => onChange({ ...opts, bots: n })} className={segmentClass(opts.bots === n)}>
                {n}
              </button>
            ))}
          </div>
        </Field>
      </div>
      <ul className="flex flex-col gap-1 text-xs text-slate-400">
        {Object.values(BOT_KINDS).map((b) => (
          <li key={b.label}>
            <span className="font-bold text-white">{b.label}:</span> {b.hint}
          </li>
        ))}
      </ul>

      <div className="flex flex-col gap-2">
        <Toggle on={opts.autoMark} onChange={(v) => onChange({ ...opts, autoMark: v })} label="Marcado automático" hint="Accesibilidad: tus números se marcan solos; tú solo cantas BINGO." />
        <Toggle on={prefs.voice} onChange={(v) => onPrefs({ ...prefs, voice: v })} label="El locutor en voz alta" hint="Lee cada bola con la voz del dispositivo." />
        <Toggle on={prefs.vibrate} onChange={(v) => onPrefs({ ...prefs, vibrate: v })} label="Vibración" hint="Un toque al marcar (en celulares que la tienen)." />
      </div>

      <button onClick={onPlay} className={PRIMARY_BUTTON}>
        ¡Jugar ya!
      </button>
    </div>
  );
}

function DailyCard({ day, daily, onPlay }: { day: number; daily: { played: boolean; top: DailyEntry[] } | null; onPlay: () => void }) {
  const pattern = dailyPattern(day);
  return (
    <div className={`${CARD} flex flex-col gap-3`}>
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-talo-hero text-talo-ink">
          <CalendarDays className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg text-slate-100">Desafío del Día</h2>
          <p className="text-sm text-slate-400">El mismo cartón y las mismas bolas para todos. ¿En qué bola cantas BINGO?</p>
        </div>
        <PatternMap pattern={pattern} variant="clasico" size={44} />
      </div>
      <p className="text-xs text-slate-400">
        Patrón de hoy: <span className="font-bold text-white">{PATTERNS[pattern].label}</span> · sin bots · un intento por día en este dispositivo. Un BINGO falso suma una bola.
      </p>
      {daily && daily.top.length > 0 && (
        <ol className="flex flex-col gap-1 rounded-xl bg-white/[0.04] p-3 text-sm">
          {daily.top.slice(0, 3).map((e, i) => (
            <li key={i} className="flex items-center gap-2 text-slate-200">
              <span className="w-4 text-right text-talo-hero">{i + 1}</span>
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: e.color }} />
              <span className="flex-1 truncate">{e.name}</span>
              <span className="font-mono text-slate-400">bola {e.balls}</span>
            </li>
          ))}
        </ol>
      )}
      <button onClick={onPlay} disabled={!daily || daily.played} className={PRIMARY_BUTTON}>
        {daily?.played ? "Ya lo jugaste hoy · mañana hay otro" : "Jugar el desafío"}
      </button>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-bold uppercase tracking-wide text-slate-400">{label}</span>
      {children}
    </div>
  );
}

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="flex min-h-11 items-center gap-3 rounded-xl bg-white/[0.04] px-3 py-2 text-left hover:bg-white/[0.07]"
    >
      <span className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? "bg-talo-hero" : "bg-white/20"}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-talo-ink transition-all ${on ? "left-[22px]" : "left-0.5 bg-white"}`} />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-bold text-white">{label}</span>
        <span className="block text-xs text-slate-400">{hint}</span>
      </span>
    </button>
  );
}
