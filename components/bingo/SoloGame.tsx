"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, Bot, Trophy, Volume2, VolumeX } from "lucide-react";
import { Talo, type TaloExpr } from "@/components/Talo";
import GameResults, { Confetti } from "@/components/Results";
import { playerTalo } from "@/lib/talos";
import { installUnlock, isMuted, playSound, setMuted, subscribeMuted } from "@/lib/sfx";
import { PATTERNS, VARIANTS, ballLabel, callLine, dailySeed } from "@/lib/bingo";
import {
  DAILY_KEY,
  claim,
  createSolo,
  getDaily,
  meOf,
  missingOf,
  scoresOf,
  step,
  submitDaily,
  titlesOf,
  toggleMark,
  type DailyEntry,
  type SoloGame as Game,
  type SoloOptions,
} from "@/lib/bingoSolo";
import { Ball, CardGrid, Drum, Locutor, PatternMap } from "./parts";
import { PRIMARY_BUTTON } from "@/components/ui";

/** A short-lived message on the table (a bubble over a talo, or a banner). */
interface Bubble {
  key: number;
  id: string;
  text: string;
  tone: "good" | "bad" | "info";
}

export interface SoloPrefs {
  voice: boolean;
  vibrate: boolean;
}

/**
 * A local match on the whole screen: the caller and the drum on top, the
 * table of talos, then my card and the big «¡BINGO!» at the bottom (thumb
 * reach). Runs a frame loop over `lib/bingoSolo.ts` and turns its events into
 * sounds, bubbles and animations.
 */
export default function SoloGame({
  opts,
  prefs,
  me,
  onExit,
}: {
  opts: SoloOptions;
  prefs: SoloPrefs;
  me: { id: string; name: string; color: string };
  onExit: () => void;
}) {
  const day = dailySeed();
  const [round, setRound] = useState(0);
  const gameRef = useRef<Game | null>(null);
  /** The match and the time it was drawn at (the loop updates it; handlers mutate the match and repaint). */
  const [snap, setSnap] = useState<{ g: Game | null; now: number }>({ g: null, now: 0 });
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [banner, setBanner] = useState<string | null>(null);
  const [pops, setPops] = useState<Record<number, number>>({});
  const [hops, setHops] = useState<Record<string, number>>({});
  const [shame, setShame] = useState<Record<string, number>>({});
  const [boing, setBoing] = useState(0);
  const [announce, setAnnounce] = useState("");
  const [line, setLine] = useState("¡Bienvenidos a Bingo Talo!");
  const [daily, setDaily] = useState<{ top: DailyEntry[]; sent: boolean } | null>(null);
  const muted = useSyncExternalStore(subscribeMuted, isMuted, () => false);
  // Wide screens get the bigger caller and table next to the card.
  const wide = useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia("(min-width: 768px)");
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia("(min-width: 768px)").matches,
    () => false
  );
  const keyRef = useRef(0);

  useEffect(() => installUnlock(), []);

  // A new match on mount and on «¡Otra ronda!».
  useEffect(() => {
    const g = createSolo(opts, me, Date.now(), day);
    gameRef.current = g;
    let raf = 0;
    let lastPaint = 0;
    let duelShown = false;
    const say = (text: string) => {
      setLine(text);
      setAnnounce(text);
      if (prefs.voice && "speechSynthesis" in window && !isMuted()) {
        try {
          window.speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(text.replace(/[¡!]/g, ""));
          u.lang = "es-ES";
          u.rate = 1.1;
          window.speechSynthesis.speak(u);
        } catch {
          // No voice here: the bubble is enough.
        }
      }
    };
    const pushBubble = (id: string, text: string, tone: Bubble["tone"], ms = 1800) => {
      const key = ++keyRef.current;
      setBubbles((b) => [...b.filter((x) => x.id !== id), { key, id, text, tone }]);
      window.setTimeout(() => setBubbles((b) => b.filter((x) => x.key !== key)), ms);
    };
    const nameOf = (id: string) => (id === me.id ? "Tú" : (g.players.find((p) => p.id === id)?.name.split(" · ")[0] ?? "?"));

    const loop = () => {
      raf = requestAnimationFrame(loop);
      const now = Date.now();
      for (const e of step(g, now)) {
        if (e.type === "start") {
          playSound("turn");
        } else if (e.type === "ball") {
          playSound("dice");
          say(callLine(opts.variant, e.ball, g.called.length));
        } else if (e.type === "mark") {
          setHops((h) => ({ ...h, [e.id]: now }));
        } else if (e.type === "near") {
          if (e.missing === 1) {
            pushBubble(e.id, "¡A 1!", "info", 2200);
            // The drumroll: a few quick ticks.
            for (let k = 0; k < 4; k++) window.setTimeout(() => playSound("tick"), k * 110);
          }
        } else if (e.type === "duel" && !duelShown) {
          duelShown = true;
          setBanner("¡Duelo final!");
          window.setTimeout(() => setBanner(null), 2200);
        } else if (e.type === "claim") {
          if (e.ok) {
            playSound("good");
            setBanner(e.id === me.id ? "¡BINGO!" : `¡BINGO de ${nameOf(e.id)}!`);
            say(e.id === me.id ? "¡Bingo! Vamos a revisar tu cartón…" : `¡Bingo de ${nameOf(e.id)}! Revisando…`);
          } else {
            playSound("bad");
            setShame((s) => ({ ...s, [e.id]: now }));
            pushBubble(e.id, "¡Casi, te falta una!", "bad", 2000);
          }
        } else if (e.type === "end") {
          setBanner(null);
          if (opts.daily) {
            const mine = g.winners.includes(me.id);
            try {
              localStorage.setItem(DAILY_KEY, String(day));
            } catch {
              // Not remembered: they could play it again here.
            }
            if (mine) {
              const balls = g.bingoBall + meOf(g).falseClaims;
              submitDaily(day, me.id, me, balls, g.claimMs)
                .catch(console.error)
                .finally(() => getDaily(day).then((top) => setDaily({ top, sent: true })).catch(console.error));
            } else getDaily(day).then((top) => setDaily({ top, sent: false })).catch(console.error);
          }
        }
      }
      // Repaint about 10 times a second (the clock ring), and right after events.
      if (now - lastPaint > 100) {
        lastPaint = now;
        setSnap({ g, now });
      }
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
    // A new match only on mount and on «¡Otra ronda!» (`round`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round]);

  const repaint = (g: Game) => setSnap({ g, now: Date.now() });

  const mark = (cell: number) => {
    const g = gameRef.current;
    if (!g) return;
    const r = toggleMark(g, cell);
    if (r === "on") {
      playSound("place");
      setPops((p) => ({ ...p, [cell]: (p[cell] ?? 0) + 1 }));
      if (prefs.vibrate) navigator.vibrate?.(12);
    } else if (r === "off") {
      playSound("flip");
    } else if (g.status === "playing") {
      const key = ++keyRef.current;
      setBubbles((b) => [...b.filter((x) => x.id !== me.id), { key, id: me.id, text: "Ese todavía no salió", tone: "info" }]);
      window.setTimeout(() => setBubbles((b) => b.filter((x) => x.key !== key)), 1200);
    }
    repaint(g);
  };

  const sing = () => {
    const g = gameRef.current;
    if (!g) return;
    const ok = claim(g, me.id, Date.now());
    if (ok === false) {
      playSound("bad");
      setBoing((b) => b + 1);
      if (prefs.vibrate) navigator.vibrate?.([30, 40, 30]);
      const key = ++keyRef.current;
      setBubbles((b) => [...b.filter((x) => x.id !== me.id), { key, id: me.id, text: "¡Casi, te falta una!", tone: "bad" }]);
      window.setTimeout(() => setBubbles((b) => b.filter((x) => x.key !== key)), 2000);
    } else if (ok) {
      playSound("good");
      setBanner("¡BINGO!");
    }
    repaint(g);
  };

  // Keyboard: B sings, M mutes (the card handles arrows and Space/Enter).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      const k = e.key.toLowerCase();
      if (k === "b") {
        e.preventDefault();
        sing();
      } else if (k === "m") setMuted(!isMuted());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const { g, now } = snap;
  if (!g) return null;
  const meP = meOf(g);
  const v = VARIANTS[opts.variant];
  const last = g.called[g.called.length - 1];
  const recent = g.called.slice(-6, -1).reverse();
  const left = g.status === "playing" ? Math.max(0, g.nextAt - now) : 0;
  const counting = g.status === "countdown" ? Math.ceil((g.startAt - now) / 1000) : 0;
  const locked = now < meP.lockUntil;
  const myMissing = missingOf(g, meP);
  const done = g.status === "done";

  if (done) {
    const ranking = scoresOf(g);
    const titles = titlesOf(g);
    return (
      <div className="fixed inset-0 z-[80] overflow-y-auto bg-talo-ink">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 p-4">
          {opts.daily ? (
            <DailyResult g={g} me={me} daily={daily} onExit={onExit} />
          ) : (
            <GameResults
              ranking={ranking}
              myId={me.id}
              title={g.winners.length ? undefined : "¡Se acabaron las bolas!"}
              actions={
                <div className="flex w-full flex-col gap-2 sm:flex-row">
                  <button onClick={() => setRound((r) => r + 1)} className={`flex-1 ${PRIMARY_BUTTON}`}>
                    ¡Otra ronda!
                  </button>
                  <button onClick={onExit} className="flex-1 rounded-[14px] border-[3px] border-white/20 px-4 py-2.5 font-bold text-white hover:border-white/40">
                    Cambiar opciones
                  </button>
                </div>
              }
            >
              {titles.length > 0 && (
                <div className="flex flex-wrap justify-center gap-2">
                  {titles.map((t) => (
                    <span key={t.title} className="flex items-center gap-1.5 rounded-full bg-talo-hero px-3 py-1 text-sm font-bold text-talo-ink">
                      <Trophy className="h-4 w-4" /> {t.title}: {t.id === me.id ? "tú" : g.players.find((p) => p.id === t.id)?.name.split(" · ")[0]}
                    </span>
                  ))}
                </div>
              )}
            </GameResults>
          )}
        </div>
      </div>
    );
  }

  const exprOf = (id: string, missing: number): TaloExpr => {
    if (g.status === "checking") return g.winners.includes(id) ? "ganador" : "triste";
    if (now - (shame[id] ?? -1e9) < 2000) return "sorprendido";
    if (missing === 1) return "sorprendido";
    return "pensando";
  };

  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-talo-ink text-white">
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      {/* Top bar */}
      <div className="flex items-center gap-2 px-3 pt-3">
        <button onClick={onExit} aria-label="Salir" className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#1c1c1c] ring-1 ring-white/10 hover:bg-[#262626]">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl bg-[#1c1c1c] px-3 py-1.5 ring-1 ring-white/10">
          <PatternMap pattern={opts.pattern} variant={opts.variant} size={30} />
          <span className="min-w-0 truncate text-sm font-bold">
            {opts.daily ? "Desafío del Día · " : ""}
            {v.label} · {PATTERNS[opts.pattern].label}
          </span>
        </div>
        <button
          onClick={() => setMuted(!muted)}
          aria-label={muted ? "Activar el sonido" : "Silenciar"}
          className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#1c1c1c] ring-1 ring-white/10 hover:bg-[#262626]"
        >
          {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
        </button>
      </div>

      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-2 overflow-y-auto p-2.5 md:grid md:grid-cols-[1fr_minmax(0,440px)] md:gap-5 md:p-3">
        {/* Caller, drum, current ball and the table (compact on a phone, so the card stays in reach) */}
        <div className="flex flex-col gap-2 md:gap-3">
          <div className="flex flex-col gap-2 rounded-[22px] bg-[#1c1c1c] p-2.5 ring-1 ring-white/10 md:gap-3 md:p-3">
            <div className="flex items-center gap-2 md:gap-3">
              <Locutor size={wide ? 52 : 34} talking={!!last && now - g.lastBallAt < 1500} />
              <p className="relative min-w-0 flex-1 rounded-2xl bg-white px-3 py-1.5 text-xs font-bold leading-snug text-talo-ink md:py-2 md:text-sm">{line}</p>
            </div>
            <div className="flex items-center justify-center gap-3 md:gap-4">
              <Drum spinKey={g.called.length} size={wide ? 84 : 50} />
              {last ? (
                <span key={last} className="animate-ball-out">
                  <Ball variant={opts.variant} ball={last} size={wide ? 112 : 70} />
                </span>
              ) : (
                <span
                  className="flex items-center justify-center rounded-full border-[3px] border-dashed border-white/25 text-center text-xs font-bold text-white/50"
                  style={{ width: wide ? 112 : 70, height: wide ? 112 : 70 }}
                >
                  Ya empieza
                </span>
              )}
              <span className="sr-only">{last ? `Última bola: ${ballLabel(opts.variant, last)}` : ""}</span>
              <div className="flex min-w-0 flex-col items-center gap-1.5">
                <ClockRing left={left} total={opts.speed * 1000} />
                <span className="text-[11px] font-bold text-white/50">
                  {g.called.length}/{v.balls}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 overflow-hidden" aria-label="Últimas bolas">
              <span className="mr-1 shrink-0 text-[10px] font-bold uppercase tracking-wide text-white/40">Antes</span>
              {recent.length ? (
                recent.slice(0, wide ? 5 : 4).map((b) => <Ball key={b} variant={opts.variant} ball={b} size={wide ? 36 : 28} />)
              ) : (
                <span className="text-xs text-white/35">Todavía nada</span>
              )}
            </div>
          </div>

          {/* The table: everyone's talo, with «¡A 1!» */}
          <div
            className="flex items-end gap-1 overflow-x-auto rounded-[22px] bg-[#1c1c1c] px-2 pb-2 pt-2 ring-1 ring-white/10 md:flex-wrap md:justify-center md:gap-x-2 md:gap-y-3 md:pt-3"
            aria-label="La mesa"
          >
            {g.players.map((p, i) => {
              const miss = missingOf(g, p);
              const bubble = bubbles.find((b) => b.id === p.id);
              const isMe = p.id === me.id;
              const hop = now - (hops[p.id] ?? -1e9) < 400;
              return (
                <div key={p.id} className="flex shrink-0 flex-col items-center" style={{ width: wide ? 72 : 56 }}>
                  <div className="flex h-6 items-end md:h-9">
                    {bubble ? (
                      <span
                        key={bubble.key}
                        className={`animate-pop-in rounded-xl px-1.5 py-0.5 text-center text-[10px] font-black leading-tight md:px-2 md:text-[11px] ${
                          bubble.tone === "bad" ? "bg-rose-500 text-white" : bubble.tone === "good" ? "bg-emerald-400 text-talo-ink" : "bg-talo-hero text-talo-ink"
                        }`}
                      >
                        {bubble.text}
                      </span>
                    ) : miss <= 2 && g.status === "playing" ? (
                      <span className={`rounded-xl px-1.5 py-0.5 text-[10px] font-black md:px-2 md:text-[11px] ${miss === 1 ? "animate-pulse bg-talo-hero text-talo-ink" : "bg-white/15 text-white"}`}>
                        ¡A {miss}!
                      </span>
                    ) : null}
                  </div>
                  <span className={`${hop ? "-translate-y-1.5" : ""} ${now - (shame[p.id] ?? -1e9) < 600 ? "animate-boing" : ""} transition-transform`}>
                    <Talo {...playerTalo(p.id, p.color, wide ? 40 : 26)} expr={exprOf(p.id, miss)} blinkDelay={`${i * 0.6}s`} label={isMe ? "Tú" : p.name} />
                  </span>
                  <span className={`mt-0.5 flex w-full items-center justify-center gap-0.5 truncate text-center text-[10px] font-bold md:text-[11px] ${isMe ? "text-talo-hero" : "text-white/70"}`}>
                    {p.bot && <Bot className="h-3 w-3 shrink-0 text-white/40" aria-label="bot" />}
                    <span className="truncate">{isMe ? "Tú" : p.name.split(" · ")[0]}</span>
                  </span>
                  {p.bot && wide && (
                    <span className="w-full truncate text-center text-[9px] font-bold uppercase tracking-wide text-white/35">bot · {p.name.split(" · ")[1]}</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* My card and the BINGO button, low for the thumb */}
        <div className="flex flex-col gap-3 md:self-start">
          <div className="rounded-[24px] bg-[#1c1c1c] p-2.5 ring-1 ring-white/10 md:p-3">
            {/* On a phone the badge over my talo says it («¡A 2!»); the card gets the room. */}
            <div className="mb-2 hidden items-center justify-between text-xs font-bold md:flex">
              <span className="text-white/60">Tu cartón</span>
              {g.status === "playing" && (
                <span className={myMissing === 1 ? "text-talo-hero" : "text-white/50"}>{myMissing === 0 ? "¡Canta BINGO!" : myMissing === 1 ? "¡Te falta una!" : `Te faltan ${myMissing}`}</span>
              )}
            </div>
            <CardGrid
              card={meP.card}
              marks={meP.marks}
              onToggle={mark}
              pops={pops}
              check={g.status === "checking" ? g.winShapes[me.id] : undefined}
              locked={g.status !== "playing"}
            />
          </div>
          {/* Always in reach: stuck to the bottom on a phone. */}
          <div className="sticky bottom-0 -mx-2.5 bg-talo-ink px-2.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1 md:static md:mx-0 md:p-0">
          <button
            key={boing}
            onClick={sing}
            disabled={g.status !== "playing" || locked}
            aria-keyshortcuts="B"
            className={`${boing ? "animate-boing" : ""} min-h-16 w-full rounded-[20px] border-[3px] border-talo-ink bg-talo-hero font-display text-3xl text-talo-ink transition active:scale-95 disabled:opacity-50 ${
              myMissing === 0 && g.status === "playing" ? "animate-pulse" : ""
            }`}
          >
            {locked ? "Espera…" : "¡BINGO!"}
          </button>
          </div>
          <p className="hidden text-center text-xs text-white/40 md:block">Flechas para moverte · Espacio para marcar · B para cantar BINGO · M silencia</p>
        </div>
      </div>

      {/* Countdown, banners and the win */}
      {counting > 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40">
          <span key={counting} className="animate-celebration-in font-display text-[9rem] leading-none text-talo-hero [text-shadow:0_8px_0_#111]">
            {counting}
          </span>
        </div>
      )}
      {banner && (
        <div className="pointer-events-none absolute inset-x-0 top-1/3 flex justify-center px-4">
          <span key={banner} className="animate-celebration-in rounded-3xl border-[3px] border-talo-ink bg-talo-hero px-6 py-3 text-center font-display text-4xl text-talo-ink">
            {banner}
          </span>
        </div>
      )}
      {g.status === "checking" && g.winners.includes(me.id) && <Confetti />}
    </div>
  );
}

/** The time to the next ball, as a ring. */
function ClockRing({ left, total }: { left: number; total: number }) {
  const r = 18;
  const c = 2 * Math.PI * r;
  const k = total ? left / total : 0;
  return (
    <svg viewBox="0 0 44 44" width={44} height={44} role="img" aria-label={`Siguiente bola en ${Math.ceil(left / 1000)} segundos`}>
      <circle cx={22} cy={22} r={r} fill="none" stroke="rgba(255,255,255,0.15)" strokeWidth={5} />
      <circle cx={22} cy={22} r={r} fill="none" stroke="#FFD400" strokeWidth={5} strokeDasharray={c} strokeDashoffset={c * (1 - k)} strokeLinecap="round" transform="rotate(-90 22 22)" />
      <text x={22} y={27} textAnchor="middle" fontSize={13} fontWeight={800} fill="#FFFFFF">
        {Math.ceil(left / 1000)}
      </text>
    </svg>
  );
}

/** The daily challenge's end: my result and today's top 10. */
function DailyResult({ g, me, daily, onExit }: { g: Game; me: { id: string }; daily: { top: DailyEntry[]; sent: boolean } | null; onExit: () => void }) {
  const won = g.winners.includes(me.id);
  const falses = meOf(g).falseClaims;
  return (
    <div className="flex flex-col items-center gap-4 rounded-[24px] bg-[#1c1c1c] p-5 text-center text-white ring-1 ring-white/10">
      {won && <Confetti />}
      <p className="font-display text-3xl">{won ? "¡Desafío completado!" : "Se acabaron las bolas"}</p>
      <p className="text-white/70">
        {won ? `Cantaste BINGO en la bola ${g.bingoBall}${falses ? ` (+${falses} por ${falses === 1 ? "un BINGO falso" : "BINGOS falsos"})` : ""}.` : "Mañana hay otro desafío."}
      </p>
      <div className="w-full max-w-sm rounded-2xl bg-white/[0.05] p-3 text-left">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-talo-hero">
          <Trophy className="h-4 w-4" /> Los mejores de hoy
        </p>
        {!daily ? (
          <p className="text-sm text-white/50">Cargando…</p>
        ) : daily.top.length ? (
          <ol className="flex flex-col gap-1 text-sm">
            {daily.top.map((e, i) => (
              <li key={i} className="flex items-center gap-2">
                <span className={`w-5 text-right font-mono ${i < 3 ? "text-talo-hero" : "text-white/40"}`}>{i + 1}</span>
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: e.color }} />
                <span className="flex-1 truncate">{e.name}</span>
                <span className="font-mono text-white/70">bola {e.balls}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-white/50">Todavía nadie completó el de hoy.</p>
        )}
      </div>
      <button onClick={onExit} className={`w-full max-w-xs ${PRIMARY_BUTTON}`}>
        Volver
      </button>
    </div>
  );
}
