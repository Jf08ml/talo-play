"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, Trophy, Volume2, VolumeX } from "lucide-react";
import { type TaloExpr } from "@/components/Talo";
import GameResults, { Confetti } from "@/components/Results";
import { installUnlock, isMuted, playSound, setMuted, subscribeMuted } from "@/lib/sfx";
import { HELPERS, PATTERNS, VARIANTS, ballLabel, callLine, dailySeed } from "@/lib/bingo";
import { type MyCards } from "@/lib/bingoFiesta";
import { applyRound, loadProgress, looks as looksOf, storeProgress, type RoundReward } from "@/lib/bingoProgress";
import {
  DAILY_KEY,
  claim,
  createSolo,
  getDaily,
  meOf,
  missingOf,
  scoresOf,
  setMine,
  step,
  submitDaily,
  titlesOf,
  winnersTitle,
  type DailyEntry,
  type SoloGame as Game,
  type SoloOptions,
} from "@/lib/bingoSolo";
import { Ball, ClockRing, Drum, Locutor, PatternMap, TableStrip } from "./parts";
import PlayerArea, { type AreaEvent } from "./PlayerArea";
import RewardPanel from "./Rewards";
import { PrefsButton, calmClass, speak, useBingoPrefs, useWide } from "./prefs";
import { useBingoProgress } from "./useBingoProgress";
import { PRIMARY_BUTTON } from "@/components/ui";

/** A short-lived message on the table (a bubble over a talo, or a banner). */
interface Bubble {
  key: number;
  id: string;
  text: string;
  tone: "good" | "bad" | "info";
}

/**
 * A local match on the whole screen: the caller and the drum on top, the
 * table of talos, then my card(s) and the big «¡BINGO!» at the bottom (thumb
 * reach). Runs a frame loop over `lib/bingoSolo.ts` and turns its events into
 * sounds, bubbles and animations; `PlayerArea` is my side (also in rooms).
 */
export default function SoloGame({ opts, me, onExit }: { opts: SoloOptions; me: { id: string; name: string; color: string }; onExit: () => void }) {
  const day = dailySeed();
  const prefs = useBingoPrefs();
  const progress = useBingoProgress();
  const look = progress ? looksOf(progress) : null;
  const [round, setRound] = useState(0);
  const gameRef = useRef<Game | null>(null);
  /** The match and the time it was drawn at (the loop updates it; handlers mutate the match and repaint). */
  const [snap, setSnap] = useState<{ g: Game | null; now: number }>({ g: null, now: 0 });
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [banner, setBanner] = useState<string | null>(null);
  const [hops, setHops] = useState<Record<string, number>>({});
  const [shame, setShame] = useState<Record<string, number>>({});
  const [announce, setAnnounce] = useState("");
  const [line, setLine] = useState("¡Bienvenidos a Bingo Talo!");
  const [daily, setDaily] = useState<{ top: DailyEntry[]; sent: boolean } | null>(null);
  const [reward, setReward] = useState<RoundReward | null>(null);
  const muted = useSyncExternalStore(subscribeMuted, isMuted, () => false);
  // Wide screens get the bigger caller and table next to the card(s).
  const wide = useWide();
  const keyRef = useRef(0);
  const prefsRef = useRef(prefs);
  const voiceRef = useRef(look?.voice);
  useEffect(() => {
    prefsRef.current = prefs;
    voiceRef.current = look?.voice;
  });

  useEffect(() => installUnlock(), []);

  const pushBubble = (id: string, text: string, tone: Bubble["tone"], ms = 1800) => {
    const key = ++keyRef.current;
    setBubbles((b) => [...b.filter((x) => x.id !== id), { key, id, text, tone }]);
    window.setTimeout(() => setBubbles((b) => b.filter((x) => x.key !== key)), ms);
  };
  const flash = (text: string, ms = 2200) => {
    setBanner(text);
    window.setTimeout(() => setBanner((b) => (b === text ? null : b)), ms);
  };

  // A new match on mount and on «¡Otra ronda!».
  useEffect(() => {
    const g = createSolo(opts, me, Date.now(), day);
    gameRef.current = g;
    /* eslint-disable react-hooks/set-state-in-effect -- a fresh round clears the last one's reward */
    setReward(null);
    /* eslint-enable react-hooks/set-state-in-effect */
    let raf = 0;
    let lastPaint = 0;
    let duelShown = false;
    let lastCount = 0;
    const say = (text: string) => {
      setLine(text);
      setAnnounce(text);
      if (prefsRef.current.voice && !isMuted()) speak(text, voiceRef.current);
    };
    const nameOf = (id: string) => (id === me.id ? "Tú" : (g.players.find((p) => p.id === id)?.name.split(" · ")[0] ?? "?"));

    const loop = () => {
      raf = requestAnimationFrame(loop);
      const now = Date.now();
      if (g.status === "countdown") {
        const c = Math.ceil((g.startAt - now) / 1000);
        if (c !== lastCount && c > 0) playSound("count");
        lastCount = c;
      }
      for (const e of step(g, now)) {
        if (e.type === "start") {
          playSound("go");
        } else if (e.type === "ball") {
          playSound("drum");
          say(callLine(opts.variant, e.ball, g.called.length));
        } else if (e.type === "mark") {
          setHops((h) => ({ ...h, [e.id]: now }));
        } else if (e.type === "near") {
          if (e.missing === 1) {
            pushBubble(e.id, "¡A 1!", "info", 2200);
            playSound("drumroll");
          }
        } else if (e.type === "duel" && !duelShown) {
          duelShown = true;
          playSound("cymbal");
          flash("¡Duelo final!");
        } else if (e.type === "claim") {
          if (e.ok) {
            playSound("fanfare");
            const first = g.winners.length === 1;
            setBanner(e.id === me.id ? "¡BINGO!" : `¡BINGO de ${nameOf(e.id)}!`);
            say(e.id === me.id ? "¡Bingo! Vamos a revisar tu cartón…" : `¡Bingo de ${nameOf(e.id)}! Revisando…`);
            // «¡Brindis Talo!»: the whole table celebrates the first right BINGO.
            if (first)
              window.setTimeout(() => {
                playSound("clink");
                setBanner("¡Brindis Talo!");
              }, 1300);
          } else {
            playSound("boing");
            setShame((s) => ({ ...s, [e.id]: now }));
            pushBubble(e.id, "¡Uy, todavía no!", "bad", 2000);
          }
        } else if (e.type === "end") {
          setBanner(null);
          const mine = g.winners.includes(me.id);
          const meP = meOf(g);
          const nearMiss = !mine && g.winners.length > 0 && missingOf(g, meP) === 1;
          if (nearMiss) pushBubble(me.id, "¡Por un pelito!", "info", 3000);
          // The progress: once per round, from what the round left.
          const p = loadProgress();
          const { next, reward: r } = applyRound(p, {
            variant: opts.variant,
            pattern: g.opts.pattern,
            fiesta: g.opts.mode === "fiesta",
            cards: g.opts.cards,
            won: mine,
            tie: mine && g.winners.length > 1,
            rightMarks: meP.rightMarks,
            wrongTaps: g.my.wrongTaps,
            falseClaims: meP.falseClaims,
            maxCombo: meP.bestCombo,
            helpers: g.helpersUsed,
            stampsDropped: g.my.stamps,
            nearMiss,
            brindis: g.winners.length > 0,
            people: 1,
            online: false,
            daily: opts.daily,
            wonAtBall: mine ? g.bingoBall : 0,
            theme: p.theme,
          });
          storeProgress(next);
          setReward(r);
          if (r.levelsUp) playSound("star");
          if (opts.daily) {
            try {
              localStorage.setItem(DAILY_KEY, String(day));
            } catch {
              // Not remembered: they could play it again here.
            }
            if (mine) {
              const balls = g.bingoBall + meP.falseClaims;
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

  const setMy = (my: MyCards) => {
    const g = gameRef.current;
    if (!g) return;
    setMine(g, my);
    repaint(g);
  };

  const onEvent = (e: AreaEvent) => {
    if (e.type === "notCalled") pushBubble(me.id, "Ese todavía no salió", "info", 1200);
    else if (e.type === "combo") pushBubble(me.id, `¡Combo ×${e.mult}!`, "good", 1400);
    else if (e.type === "stamp") pushBubble(me.id, "¡Estampa!", "good", 1400);
    else if (e.type === "helper") {
      const g = gameRef.current;
      if (g && !g.helpersUsed.includes(e.helper)) g.helpersUsed.push(e.helper);
      pushBubble(me.id, HELPERS[e.helper].label, "good", 1400);
    }
  };

  const sing = (ci: number) => {
    const g = gameRef.current;
    if (!g) return;
    const ok = claim(g, me.id, Date.now(), ci);
    if (ok === false) pushBubble(me.id, "¡Uy, todavía no!", "bad", 2000);
    else if (ok) {
      playSound("fanfare");
      setBanner("¡BINGO!");
    }
    repaint(g);
  };

  // Keyboard: M mutes (PlayerArea has B, 1–4 and the helpers; the card has arrows and Space/Enter).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key.toLowerCase() === "m") setMuted(!isMuted());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const { g, now } = snap;
  if (!g) return null;
  const meP = meOf(g);
  const v = VARIANTS[opts.variant];
  const last = g.called[g.called.length - 1];
  const recent = g.called.slice(-6, -1).reverse();
  const left = g.status === "playing" ? Math.max(0, g.nextAt - now) : 0;
  const counting = g.status === "countdown" ? Math.ceil((g.startAt - now) / 1000) : 0;
  const locked = now < meP.lockUntil;
  const done = g.status === "done";
  const fiesta = g.opts.mode === "fiesta";
  const effect = look?.effect;

  if (done) {
    const ranking = scoresOf(g);
    const titles = titlesOf(g);
    return (
      <div className={`fixed inset-0 z-[80] overflow-y-auto bg-talo-ink ${calmClass(prefs)}`}>
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 p-4">
          {opts.daily ? (
            <DailyResult g={g} me={me} daily={daily} onExit={onExit} />
          ) : (
            <GameResults
              ranking={ranking}
              myId={me.id}
              title={winnersTitle(g.winners.map((id) => (id === me.id ? "Tú" : (g.players.find((p) => p.id === id)?.name.split(" · ")[0] ?? "?"))))}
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
          {reward && <RewardPanel reward={reward} progress={progress} />}
        </div>
      </div>
    );
  }

  const exprOf = (id: string, missing: number): TaloExpr => {
    // The check: winners shine, and the rest raise a glass with them.
    if (g.status === "checking") return g.winners.includes(id) ? "ganador" : "contento";
    if (now - (shame[id] ?? -1e9) < 2000) return "sorprendido";
    if (missing === 1) return "sorprendido";
    return "pensando";
  };

  return (
    <div className={`fixed inset-0 z-[80] flex flex-col bg-talo-ink text-white ${calmClass(prefs)}`}>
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
            {opts.daily ? "Desafío del Día · " : fiesta ? "Fiesta Talo · " : ""}
            {v.label} · {PATTERNS[opts.pattern].label}
          </span>
        </div>
        <PrefsButton />
        <button
          onClick={() => setMuted(!muted)}
          aria-label={muted ? "Activar el sonido" : "Silenciar"}
          className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#1c1c1c] ring-1 ring-white/10 hover:bg-[#262626]"
        >
          {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
        </button>
      </div>

      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col gap-2 overflow-y-auto p-2.5 md:grid md:grid-cols-[1fr_minmax(0,440px)] md:gap-5 md:p-3">
        {/* Caller, drum, current ball and the table (compact on a phone, so the card stays in reach) */}
        <div className="flex flex-col gap-2 md:gap-3">
          <div
            className="flex flex-col gap-2 rounded-[22px] bg-[#1c1c1c] p-2.5 ring-1 ring-white/10 md:gap-3 md:p-3"
            style={look ? { boxShadow: `inset 0 4px 0 ${look.theme.color}` } : undefined}
          >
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

          <TableStrip
            wide={wide}
            myId={me.id}
            playing={g.status === "playing"}
            seats={g.players.map((p, i) => {
              const miss = missingOf(g, p);
              return {
                id: p.id,
                name: p.id === me.id ? "Tú" : p.name.split(" · ")[0],
                color: p.color,
                bot: p.bot ? p.name.split(" · ")[1] : null,
                missing: miss,
                expr: exprOf(p.id, miss),
                hop: now - (hops[p.id] ?? -1e9) < 400,
                shake: now - (shame[p.id] ?? -1e9) < 600,
                bubble: bubbles.find((b) => b.id === p.id) ?? null,
                blink: i * 0.6,
              };
            })}
          />
        </div>

        {/* My card(s) and the BINGO button, low for the thumb */}
        <div className="md:self-start">
          <PlayerArea
            my={g.my}
            setMy={setMy}
            pattern={opts.pattern}
            called={g.calledSet}
            last={last}
            balls={g.called.length}
            live={g.status === "playing"}
            locked={locked}
            check={g.status === "checking" ? (g.winShapes[me.id] ?? null) : null}
            onSing={sing}
            singDone={g.winners.includes(me.id)}
            looks={{ stamp: look?.stamp ?? ["#8A4DFF"], frame: look?.frame ?? "#1c1c1c" }}
            a11y={prefs}
            vibrate={prefs.vibrate}
            wide={wide}
            onEvent={onEvent}
          />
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
      {g.status === "checking" && g.winners.includes(me.id) && !prefs.reduceMotion && <Confetti colors={effect} />}
    </div>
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
