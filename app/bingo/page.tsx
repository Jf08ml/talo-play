"use client";

import { useEffect, useState } from "react";
import { CalendarDays, Eye, Globe, User, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { enterOnline, onlineCount } from "@/lib/bingoRoom";
import { blockedIds } from "@/components/bingo/moderation";
import GameLobby from "@/components/GameLobby";
import { useClientIdentity } from "@/hooks/useClientIdentity";
import { CARD, PRIMARY_BUTTON, segmentClass } from "@/components/ui";
import { BOT_COUNTS, BOT_KINDS, PATTERNS, SPEEDS, VARIANTS, dailySeed, patternsFor, type PatternId, type Variant } from "@/lib/bingo";
import { DAILY_KEY, dailyPattern, getDaily, type DailyEntry, type SoloOptions } from "@/lib/bingoSolo";
import { PatternMap } from "@/components/bingo/parts";
import SoloGame from "@/components/bingo/SoloGame";
import ProgressCard from "@/components/bingo/ProgressCard";
import { PrefsPanel } from "@/components/bingo/prefs";
import { trackEvent } from "@/lib/analytics";
import { CreateRoomForm } from "@/components/RoomSettings";
import { SETTINGS } from "./settings";

const OPTS_KEY = "bingo.opciones";

const DEFAULT_OPTS: SoloOptions = { variant: "clasico", pattern: "linea", speed: 5, bots: 5, daily: false, autoMark: false, mode: "fiesta", cards: 1 };

function load<T>(key: string, fallback: T): T {
  try {
    return { ...fallback, ...(JSON.parse(localStorage.getItem(key) ?? "null") ?? {}) };
  } catch {
    return fallback;
  }
}

/** Bingo Talo's lobby: a room with friends (by link), or Solo against bots and today's challenge. */
export default function BingoHome() {
  const identity = useClientIdentity();
  const [opts, setOpts] = useState<SoloOptions>(DEFAULT_OPTS);
  const [playing, setPlaying] = useState<SoloOptions | null>(null);
  const [tab, setTab] = useState<"amigos" | "linea" | "solo">("amigos");
  const [daily, setDaily] = useState<{ played: boolean; top: DailyEntry[] } | null>(null);
  const day = dailySeed();

  useEffect(() => {
    // Read once from this device after mounting (the server render has no localStorage).
    /* eslint-disable react-hooks/set-state-in-effect */
    setOpts(load(OPTS_KEY, DEFAULT_OPTS));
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
  const me = { id: identity.clientId || "yo", name: identity.name || "Invitado", color: identity.color };

  const start = (o: SoloOptions) => {
    trackEvent("start_game", { game: "bingo", players: o.daily ? 1 : o.bots + 1 });
    setPlaying(o);
  };

  return (
    <GameLobby game="bingo">
      <div className="flex flex-col gap-3">
        <ProgressCard />
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-900/80 p-1 ring-1 ring-slate-700/60">
          <button onClick={() => setTab("amigos")} className={`flex items-center justify-center gap-1.5 ${segmentClass(tab === "amigos")}`}>
            <Users className="h-4 w-4" /> Amigos
          </button>
          <button onClick={() => setTab("linea")} className={`flex items-center justify-center gap-1.5 ${segmentClass(tab === "linea")}`}>
            <Globe className="h-4 w-4" /> En línea
          </button>
          <button onClick={() => setTab("solo")} className={`flex items-center justify-center gap-1.5 ${segmentClass(tab === "solo")}`}>
            <User className="h-4 w-4" /> Solo
          </button>
        </div>
        {tab === "amigos" ? (
          <CreateRoomForm settings={SETTINGS} />
        ) : tab === "linea" ? (
          <OnlineCard />
        ) : (
          <>
            <SoloSetup opts={opts} onChange={save} onPlay={() => start({ ...opts, daily: false })} />
            <DailyCard day={day} daily={daily} onPlay={() => start({ variant: "clasico", pattern: dailyPattern(day), speed: 5, bots: 0, daily: true, autoMark: opts.autoMark, mode: "clasico", cards: 1 })} />
          </>
        )}
      </div>
      {playing && <SoloGame key={JSON.stringify(playing)} opts={playing} me={me} onExit={() => setPlaying(null)} />}
    </GameLobby>
  );
}

function SoloSetup({ opts, onChange, onPlay }: { opts: SoloOptions; onChange: (o: SoloOptions) => void; onPlay: () => void }) {
  const patterns = patternsFor(opts.variant);
  const setVariant = (variant: Variant) => onChange({ ...opts, variant, pattern: patternsFor(variant).includes(opts.pattern) ? opts.pattern : patternsFor(variant)[0] });
  return (
    <div className={`${CARD} flex flex-col gap-4`}>
      <div>
        <h2 className="font-display text-lg text-slate-100">Jugar solo contra bots</h2>
        <p className="mt-1 text-sm text-slate-400">Los bots son talos con personalidad y se ven como bots en la mesa.</p>
      </div>

      <Field label="Modo">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-900/80 p-1 ring-1 ring-slate-700/60">
          {(["fiesta", "clasico"] as const).map((m) => (
            <button key={m} onClick={() => onChange({ ...opts, mode: m })} className={segmentClass(opts.mode === m)}>
              {m === "fiesta" ? "Fiesta Talo" : "Mesa clásica"}
            </button>
          ))}
        </div>
        <p className="text-xs text-slate-400">
          {opts.mode === "fiesta"
            ? "Combos por marcar a tiempo, casillas Estrella, Estampa y Escarchada, y cuatro talos-ayudantes. Los puntos salen de la precisión, no de la velocidad."
            : "El bingo de siempre: marcas, cantas y listo."}
        </p>
      </Field>

      <Field label="Cartones">
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-slate-900/80 p-1 ring-1 ring-slate-700/60">
          {[1, 2, 3, 4].map((n) => (
            <button key={n} onClick={() => onChange({ ...opts, cards: n })} className={segmentClass(opts.cards === n)}>
              {n}
            </button>
          ))}
        </div>
        <p className="text-xs text-slate-400">Con más de uno, en el celular cambias de cartón con las pestañas (un punto avisa si se te pasó un número).</p>
      </Field>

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
      </div>

      <details className="rounded-xl bg-white/[0.03] px-3 py-2">
        <summary className="min-h-9 cursor-pointer py-1.5 text-sm font-bold text-white">Voz, vibración y accesibilidad</summary>
        <div className="mt-2">
          <PrefsPanel />
        </div>
      </details>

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

/** Public tables: play with whoever is there (bots fill, shown as bots), or just watch first. */
function OnlineCard() {
  const router = useRouter();
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState<"" | "jugar" | "mirar">("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    onlineCount().then(setCount).catch(() => setCount(null));
  }, []);
  const go = async (watch: boolean) => {
    setBusy(watch ? "mirar" : "jugar");
    setError(null);
    try {
      const id = await enterOnline(blockedIds());
      trackEvent("quick_play", { game: "bingo", random: false });
      router.push(`/bingo/${id}${watch ? "?mirar=1" : ""}`);
    } catch (err) {
      console.error(err);
      setError("No se pudo entrar. Prueba de nuevo.");
      setBusy("");
    }
  };
  return (
    <div className={`${CARD} flex flex-col gap-4`}>
      <div>
        <h2 className="font-display text-lg text-slate-100">Mesas abiertas</h2>
        <p className="mt-1 text-sm text-slate-400">
          Juegas con quien esté en la mesa (hasta 12). Si no llega gente, se suman bots, que se ven como bots. Las rondas se encadenan solas y van
          cambiando de patrón. Con desconocidos solo hay reacciones y frases predefinidas.
        </p>
      </div>
      {count !== null && count > 0 && (
        <p className="flex items-center gap-2 text-sm text-lime-200">
          <span className="h-2 w-2 animate-pulse rounded-full bg-lime-400" /> {count} jugando ahora
        </p>
      )}
      {error && <p className="text-sm text-red-400">{error}</p>}
      <button onClick={() => go(false)} disabled={!!busy} className={PRIMARY_BUTTON}>
        {busy === "jugar" ? "Buscando una mesa…" : "Jugar en línea"}
      </button>
      <button
        onClick={() => go(true)}
        disabled={!!busy}
        className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white/[0.06] px-4 font-bold text-white hover:bg-white/[0.1] disabled:opacity-50"
      >
        <Eye className="h-4 w-4" /> {busy === "mirar" ? "Entrando…" : "Solo mirar una mesa"}
      </button>
    </div>
  );
}
