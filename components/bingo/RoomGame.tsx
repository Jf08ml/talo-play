"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Eye } from "lucide-react";
import { PlayerSheet, useHidden } from "./moderation";
import { type TaloExpr } from "@/components/Talo";
import { Confetti } from "@/components/Results";
import { playSound } from "@/lib/sfx";
import { serverNow } from "@/lib/serverTime";
import { useServerNow } from "@/hooks/useServerNow";
import type { PresenceMap } from "@/lib/presence";
import { HELPERS, PATTERNS, VARIANTS, ballLabel, between, botBrain, callLine, effectiveMarks, markPoints, missingFor } from "@/lib/bingo";
import { createMyCards, withMarks, type MyCards } from "@/lib/bingoFiesta";
import { looks as looksOf } from "@/lib/bingoProgress";
import {
  FALSE_LOCK_MS,
  REACTIONS,
  cardsOf,
  claimBingo,
  drawNext,
  finishRound,
  missingWith,
  nextBallAt,
  playerInfo,
  saveMarks,
  sendReaction,
  setWatching,
  subscribeMarks,
  subscribeReactions,
  type BingoReaction,
  type BingoState,
  type MarksSnap,
} from "@/lib/bingoRoom";
import { Ball, ClockRing, Drum, Locutor, PatternMap, TableStrip, type Seat } from "./parts";
import PlayerArea, { type AreaEvent } from "./PlayerArea";
import { calmClass, speak, useBingoPrefs, useWide } from "./prefs";
import { roundStatsCache } from "./roundStats";
import { useBingoProgress } from "./useBingoProgress";

interface Bubble {
  key: number;
  id: string;
  text: string;
  tone: "good" | "bad" | "info";
  until: number;
}

/**
 * Keeps a room's round moving: the next ball when it's due, and closing the
 * round after the check. Every client (and the big screen) runs it; the
 * transactions are guarded, so each step happens once.
 */
export function useBingoClock(roomId: string, state: BingoState) {
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });
  const gameNo = state.gameNo;
  const due = state.winners.length ? state.endAt : nextBallAt(state);
  const ballsNow = state.balls.length;
  useEffect(() => {
    if (state.status !== "playing") return;
    const wait = Math.max(0, due - serverNow()) + Math.random() * 250;
    const t = setTimeout(() => {
      const s = stateRef.current;
      if (s.winners.length) finishRound(roomId, gameNo).catch(console.error);
      else drawNext(roomId, s.balls.length).catch(console.error);
    }, wait);
    return () => clearTimeout(t);
  }, [due, ballsNow, state.status, state.winners.length, roomId, gameNo]);
}

/**
 * A round of Bingo Talo in a room: the same stage as Solo (caller, drum,
 * table, my cards with `PlayerArea`, «¡BINGO!»), driven by the room's state.
 * Every client keeps the clock going (`drawNext`, `finishRound`, guarded so
 * they apply once); the bot host also plays the bots. Latecomers watch.
 */
export default function RoomGame({
  roomId,
  state,
  myId,
  presence,
  presenceLoaded,
}: {
  roomId: string;
  state: BingoState;
  myId: string;
  presence: PresenceMap;
  presenceLoaded: boolean;
}) {
  const now = useServerNow(true, 120);
  const prefs = useBingoPrefs();
  const progress = useBingoProgress();
  const look = progress ? looksOf(progress) : null;
  const wide = useWide();
  const gameNo = state.gameNo;
  const myCards = cardsOf(state, myId);
  const playing = myCards.length > 0;
  const fiesta = state.mode === "fiesta";
  const myKey = `${gameNo}:${state.startedAt}:${myCards.length}`;
  // A fresh set of my cards each round; the specials come from `startedAt`, the same on every screen.
  const fresh = useMemo(
    () => (myCards.length ? createMyCards(myCards, state.startedAt, fiesta) : null),
    // `myKey` stands for the round and my cards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [myKey, fiesta]
  );
  const [mine, setMineState] = useState<{ key: string; my: MyCards } | null>(null);
  const my = mine?.key === myKey ? mine.my : fresh;
  const setMy = (m: MyCards) => setMineState({ key: myKey, my: m });

  const [others, setOthers] = useState<Record<string, MarksSnap>>({});
  const [reactions, setReactions] = useState<BingoReaction[]>([]);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [banner, setBanner] = useState<{ text: string; until: number } | null>(null);
  const [line, setLine] = useState("¡Bienvenidos a Bingo Talo!");
  const [showFx, setShowFx] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const hidden = useHidden();
  const hiddenRef = useRef(hidden);
  const keyRef = useRef(0);
  const restored = useRef(false);
  const stateRef = useRef(state);
  const myRef = useRef(my);
  const freshRef = useRef(fresh);
  const prefsRef = useRef(prefs);
  const voiceRef = useRef(look?.voice);
  const bestCombo = useRef(0);
  const helpersRef = useRef<string[]>([]);
  useEffect(() => {
    hiddenRef.current = hidden;
    stateRef.current = state;
    myRef.current = my;
    freshRef.current = fresh;
    prefsRef.current = prefs;
    voiceRef.current = look?.voice;
  });

  const bubble = (id: string, text: string, tone: Bubble["tone"], ms = 2000) => {
    const key = ++keyRef.current;
    setBubbles((b) => [...b.filter((x) => x.id !== id), { key, id, text, tone, until: serverNow() + ms }]);
  };

  // Everyone's marks (for «¡A 1!» and the podium), and mine back after a reload.
  useEffect(() => {
    restored.current = false;
    bestCombo.current = 0;
    helpersRef.current = [];
    return subscribeMarks(roomId, gameNo, (all) => {
      setOthers(all);
      if (!restored.current) {
        restored.current = true;
        const snap = all[myId];
        const base = freshRef.current;
        if (snap && base && snap.cards.some((l) => l.length)) setMineState({ key: myKey, my: { ...withMarks(base, snap.cards), points: snap.points } });
      }
    });
    // `myKey` changes with the round (gameNo, startedAt).
     
  }, [roomId, gameNo, myId, myKey]);
  useEffect(() => subscribeReactions(roomId, gameNo, setReactions), [roomId, gameNo]);

  // My marks (and points) go up a moment after they change; the round's stats stay for the results.
  const marksKey = my ? `${my.points};${my.marks.map((m) => [...m].sort((a, b) => a - b).join(",")).join("|")}` : "";
  useEffect(() => {
    const m = myRef.current;
    if (!playing || !restored.current || !m) return;
    bestCombo.current = Math.max(bestCombo.current, m.combo);
    roundStatsCache.set(`${roomId}:${gameNo}`, {
      rightMarks: m.rightMarks,
      wrongTaps: m.wrongTaps,
      maxCombo: bestCombo.current,
      helpers: helpersRef.current,
      stamps: m.stamps,
      cards: m.cards.length,
    });
    const t = setTimeout(() => {
      const cur = myRef.current;
      if (cur) saveMarks(roomId, gameNo, myId, cur.marks, fiesta ? cur.points : 0);
    }, 500);
    return () => clearTimeout(t);
  }, [marksKey, playing, roomId, gameNo, myId, fiesta]);

  useBingoClock(roomId, state);

  // What changed: a new ball (caller + sound), false claims, winners and the «¡Brindis Talo!».
  const seen = useRef({ balls: -1, claims: {} as Record<string, number>, winners: 0, near: {} as Record<string, number>, duel: false, fx: 0, count: 0 });
   
  useEffect(() => {
    const k = seen.current;
    const first = k.balls < 0;
    if (state.balls.length !== k.balls) {
      const last = state.balls[state.balls.length - 1];
      if (!first && last) {
        playSound("drum");
        const text = callLine(state.variant, last, state.balls.length);
        setLine(text);
        if (prefsRef.current.voice) speak(text, voiceRef.current);
      } else if (!first && !last) playSound("go");
      k.balls = state.balls.length;
    }
    for (const [id, c] of Object.entries(state.claims)) {
      if (k.claims[id] === c.at) continue;
      k.claims[id] = c.at;
      if (first || c.ok) continue;
      if (id !== myId) playSound("boing");
      bubble(id, "¡Uy, todavía no!", "bad");
    }
    if (state.winners.length > k.winners) {
      if (!first) {
        playSound("fanfare");
        const w = state.winners[state.winners.length - 1];
        const text = w === myId ? "¡BINGO!" : `¡BINGO de ${playerInfo(state, w).name}!`;
        setBanner({ text, until: serverNow() + 1300 });
        setLine(w === myId ? "¡Bingo! Vamos a revisar tu cartón…" : `¡Bingo de ${playerInfo(state, w).name}! Revisando…`);
        // «¡Brindis Talo!»: the whole table celebrates the first right BINGO.
        if (k.winners === 0)
          window.setTimeout(() => {
            playSound("clink");
            setBanner({ text: "¡Brindis Talo!", until: serverNow() + 1800 });
          }, 1300);
      }
      k.winners = state.winners.length;
    }
  }, [state, myId]);
   

  // The countdown's beeps.
  const counting = state.startedAt > now ? Math.ceil((state.startedAt - now) / 1000) : 0;
  useEffect(() => {
    if (counting > 0 && counting !== seen.current.count) playSound("count");
    seen.current.count = counting;
  }, [counting]);

  // «¡A 1!» and the final duel, from everyone's marks.
  const missing: Record<string, number> = {};
  for (const id of state.roster) missing[id] = missingWith(state, id, id === myId && my ? my.marks.map((m) => [...m]) : others[id]?.cards);
  const missingKey = state.roster.map((id) => `${id}:${missing[id]}`).join("|");
  useEffect(() => {
    const k = seen.current;
    const atOne: string[] = [];
    for (const part of missingKey.split("|")) {
      const [id, m] = part.split(":");
      const miss = Number(m);
      if (miss === 1) atOne.push(id);
      if (miss === 1 && (k.near[id] ?? 99) > 1 && stateRef.current.status === "playing" && !stateRef.current.winners.length) playSound("drumroll");
      k.near[id] = miss;
    }
    if (atOne.length >= 2 && !k.duel) {
      k.duel = true;
      playSound("cymbal");
       
      setBanner({ text: "¡Duelo final!", until: serverNow() + 2200 });
    }
  }, [missingKey]);

  // New reactions become bubbles over their talos.
  useEffect(() => {
    const k = seen.current;
    const fresh = reactions.filter((r) => r.at > k.fx);
    if (!fresh.length) return;
    k.fx = Math.max(...fresh.map((r) => r.at));
    if (serverNow() - k.fx > 4000) return;
    for (const r of fresh) if (!hiddenRef.current.has(r.id)) bubble(r.id, REACTIONS[r.r] ?? "", "info", 2200);
  }, [reactions]);

  // ---- The bots (only the bot host runs them) ----
  const people = Object.keys(presence).sort();
  const botHost = presenceLoaded && people[0] === myId;
  const botIds = state.roster.filter((id) => state.bots[id]);
  const botsKey = botIds.join(",");
  const othersRef = useRef(others);
  useEffect(() => {
    othersRef.current = others;
  });
  useEffect(() => {
    if (!botHost || !botsKey || state.status !== "playing") return;
    const ids = botsKey.split(",");
    const brains = Object.fromEntries(ids.map((id) => [id, botBrain(stateRef.current.bots[id].kind)]));
    const botMarks: Record<string, Set<number>[]> = {};
    const points: Record<string, number> = {};
    const combo: Record<string, number> = {};
    const pending: Record<string, Map<string, { at: number; ball: number }>> = {};
    const shout: Record<string, { at: number; card: number }> = {};
    let handled = -1;
    let lastSave = 0;
    const t = setInterval(() => {
      const s = stateRef.current;
      if (s.status !== "playing" || s.gameNo !== gameNo) return;
      const nowMs = Date.now();
      const isFiesta = s.mode === "fiesta";
      for (const id of ids) {
        // A new host picks up what the bot had marked.
        const had = othersRef.current[id];
        botMarks[id] ??= (s.cards[id] ?? []).map((_, ci) => new Set(had?.cards[ci] ?? []));
        points[id] ??= had?.points ?? 0;
        combo[id] ??= 0;
        pending[id] ??= new Map();
      }
      const last = s.balls[s.balls.length - 1];
      // A new ball: each bot plans its marks (some get distracted; more cards, a bit slower).
      if (s.balls.length !== handled) {
        handled = s.balls.length;
        for (const id of ids) {
          (s.cards[id] ?? []).forEach((cells, ci) => {
            const cell = cells.indexOf(last);
            if (cell < 0) return;
            const b = brains[id];
            const late = Math.random() < b.missChance ? s.speed * 1000 * (1 + Math.random() * 2) : 0;
            pending[id].set(`${ci}:${cell}`, { at: nowMs + between(b.reactMs, Math.random) * (1 + ci * 0.25) + late, ball: last });
          });
        }
      }
      let changed = false;
      const called = new Set(s.balls);
      const size = VARIANTS[s.variant].size;
      for (const id of ids) {
        for (const [key, due] of pending[id]) {
          if (nowMs < due.at) continue;
          pending[id].delete(key);
          const [ci, cell] = key.split(":").map(Number);
          botMarks[id][ci]?.add(cell);
          if (isFiesta) {
            const inTime = due.ball === last;
            points[id] += markPoints(inTime, combo[id]);
            combo[id] = inTime ? combo[id] + 1 : 0;
          }
          changed = true;
        }
        if (s.winners.includes(id)) continue;
        const cards = cardsOf(s, id);
        const misses = cards.map((c, ci) => missingFor(s.pattern, size, effectiveMarks(c, botMarks[id][ci] ?? [], called)));
        const miss = Math.min(...misses);
        const card = misses.indexOf(miss);
        const lastFalse = s.claims[id] && !s.claims[id].ok ? s.claims[id].at : 0;
        if (!shout[id]) {
          if (miss === 0) shout[id] = { at: nowMs + between(brains[id].claimMs, Math.random), card };
          else if (miss === 1 && brains[id].bluff > 0 && serverNow() - lastFalse > FALSE_LOCK_MS && Math.random() < brains[id].bluff / 60) {
            shout[id] = { at: nowMs + between(brains[id].claimMs, Math.random), card };
          }
        }
        if (shout[id] && nowMs >= shout[id].at) {
          const ci = shout[id].card;
          delete shout[id];
          claimBingo(roomId, gameNo, id, ci, [...(botMarks[id][ci] ?? [])]).catch(console.error);
        }
      }
      if (changed && nowMs - lastSave > 400) {
        lastSave = nowMs;
        for (const id of ids) saveMarks(roomId, gameNo, id, botMarks[id], isFiesta ? points[id] : 0);
      }
    }, 200);
    return () => clearInterval(t);
  }, [botHost, botsKey, state.status, roomId, gameNo]);

  // Keyboard: R opens the reactions (PlayerArea has B, 1–4 and the helpers).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        setShowFx((v) => !v);
        window.setTimeout(() => document.querySelector<HTMLButtonElement>("[data-reaction]")?.focus(), 0);
      } else if (e.key === "Escape") setShowFx(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const v = VARIANTS[state.variant];
  const called = useMemo(() => new Set(state.balls), [state.balls]);
  const myClaim = state.claims[myId];
  const locked = !!myClaim && !myClaim.ok && now - myClaim.at < FALSE_LOCK_MS;
  const checking = state.winners.length > 0;
  const live = !counting && !checking;
  const last = state.balls[state.balls.length - 1];
  const recent = state.balls.slice(-6, -1).reverse();
  const left = live ? Math.max(0, nextBallAt(state) - now) : 0;

  const sing = (ci: number) => {
    const m = myRef.current;
    if (!m || locked || checking || counting) return;
    claimBingo(roomId, gameNo, myId, ci, [...m.marks[ci]]).catch(console.error);
  };

  const onEvent = (e: AreaEvent) => {
    if (e.type === "notCalled") bubble(myId, "Ese todavía no salió", "info", 1200);
    else if (e.type === "combo") bubble(myId, `¡Combo ×${e.mult}!`, "good", 1400);
    else if (e.type === "stamp") bubble(myId, "¡Estampa!", "good", 1400);
    else if (e.type === "helper") {
      if (!helpersRef.current.includes(e.helper)) helpersRef.current = [...helpersRef.current, e.helper];
      bubble(myId, HELPERS[e.helper].label, "good", 1400);
    }
  };

  const exprOf = (id: string, miss: number): TaloExpr => {
    // The check: winners shine, and the rest raise a glass with them.
    if (checking) return state.winners.includes(id) ? "ganador" : "contento";
    const c = state.claims[id];
    if (c && !c.ok && now - c.at < 2000) return "sorprendido";
    return miss === 1 ? "sorprendido" : "pensando";
  };
  const nowMs = now;
  const seats: Seat[] = state.roster.map((id, i) => {
    const info = playerInfo(state, id);
    const b = bubbles.find((x) => x.id === id && x.until > nowMs);
    return {
      id,
      name: id === myId ? "Tú" : info.name,
      color: info.color,
      bot: state.bots[id] ? botBrainLabel(state, id) : null,
      missing: missing[id],
      expr: exprOf(id, missing[id]),
      hop: false,
      shake: !!state.claims[id] && !state.claims[id].ok && now - state.claims[id].at < 600,
      bubble: b ? { key: b.key, text: b.text, tone: b.tone } : null,
      blink: i * 0.6,
    };
  });
  const showBanner = banner && banner.until > nowMs ? banner.text : null;

  return (
    <div
      className={`relative mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col gap-2 overflow-y-auto p-2.5 text-white md:grid md:grid-cols-[1fr_minmax(0,440px)] md:gap-5 md:p-3 ${calmClass(prefs)}`}
    >
      <p className="sr-only" aria-live="polite">
        {line}
      </p>
      <div className="flex flex-col gap-2 md:gap-3">
        <div
          className="flex flex-col gap-2 rounded-[22px] bg-[#1c1c1c] p-2.5 ring-1 ring-white/10 md:gap-3 md:p-3"
          style={look ? { boxShadow: `inset 0 4px 0 ${look.theme.color}` } : undefined}
        >
          <div className="flex items-center gap-2 md:gap-3">
            <Locutor size={wide ? 52 : 34} talking={!!last && now - state.lastAt < 1500} />
            <p className="min-w-0 flex-1 rounded-2xl bg-white px-3 py-1.5 text-xs font-bold leading-snug text-talo-ink md:py-2 md:text-sm">{line}</p>
            <span className="flex flex-col items-center gap-0.5">
              <PatternMap pattern={state.pattern} variant={state.variant} size={wide ? 40 : 30} />
              {fiesta && <span className="text-[9px] font-black uppercase tracking-wide text-talo-hero">Fiesta</span>}
            </span>
          </div>
          <div className="flex items-center justify-center gap-3 md:gap-4">
            <Drum spinKey={state.balls.length} size={wide ? 84 : 50} />
            {last ? (
              <span key={last} className="animate-ball-out">
                <Ball variant={state.variant} ball={last} size={wide ? 112 : 70} />
              </span>
            ) : (
              <span
                className="flex items-center justify-center rounded-full border-[3px] border-dashed border-white/25 text-center text-xs font-bold text-white/50"
                style={{ width: wide ? 112 : 70, height: wide ? 112 : 70 }}
              >
                Ya empieza
              </span>
            )}
            <span className="sr-only">{last ? `Última bola: ${ballLabel(state.variant, last)}` : ""}</span>
            <div className="flex flex-col items-center gap-1.5">
              <ClockRing left={left} total={state.speed * 1000} />
              <span className="text-[11px] font-bold text-white/50">
                {state.balls.length}/{v.balls}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 overflow-hidden" aria-label="Últimas bolas">
            <span className="mr-1 shrink-0 text-[10px] font-bold uppercase tracking-wide text-white/40">Antes</span>
            {recent.length ? (
              recent.slice(0, wide ? 5 : 4).map((b) => <Ball key={b} variant={state.variant} ball={b} size={wide ? 36 : 28} />)
            ) : (
              <span className="text-xs text-white/35">Todavía nada</span>
            )}
          </div>
        </div>
        <div className="relative">
          <TableStrip seats={seats} myId={myId} wide={wide} playing={live} onPick={setPicked} />
          {!wide && (
            <button
              onClick={() => setShowFx((x) => !x)}
              aria-expanded={showFx}
              aria-label="Reacciones"
              aria-keyshortcuts="R"
              className="absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-lg"
            >
              {showFx ? "✕" : "😀"}
            </button>
          )}
        </div>
        {/* Reactions: predefined only (R opens them on a keyboard). On a phone they fold away, so the cards have room. */}
        <div className={`${wide || showFx ? "flex" : "hidden"} gap-1 overflow-x-auto rounded-[18px] bg-[#1c1c1c] p-1.5 ring-1 ring-white/10 md:flex-wrap`} aria-label="Reacciones">
          {REACTIONS.map((r, i) => (
            <button
              key={r}
              data-reaction=""
              onClick={() => {
                sendReaction(roomId, gameNo, myId, i);
                if (!wide) setShowFx(false);
              }}
              aria-label={`Reaccionar ${r}`}
              className={`flex h-11 min-w-11 shrink-0 items-center justify-center rounded-xl outline-none transition hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-talo-hero active:scale-90 ${
                r.length > 3 ? "whitespace-nowrap bg-white/[0.06] px-3 text-xs font-bold" : "flex-1 text-xl"
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      <div className="md:self-start">
        {my ? (
          <>
            <p className="mb-2 hidden text-xs font-bold text-white/60 md:block">
              {myCards.length > 1 ? "Tus cartones" : "Tu cartón"} · {PATTERNS[state.pattern].label}
            </p>
            <PlayerArea
              my={my}
              setMy={setMy}
              pattern={state.pattern}
              called={called}
              last={last}
              balls={state.balls.length}
              live={live}
              locked={locked}
              check={checking ? (state.shapes[myId] ?? null) : null}
              onSing={sing}
              singDone={state.winners.includes(myId)}
              looks={{ stamp: look?.stamp ?? ["#8A4DFF"], frame: look?.frame ?? "#1c1c1c" }}
              a11y={prefs}
              vibrate={prefs.vibrate}
              wide={wide}
              onEvent={onEvent}
            />
            {wide && <p className="mt-1 text-center text-xs text-white/40">R reacciones</p>}
          </>
        ) : (
          <div className="flex flex-col items-center gap-2 rounded-[24px] bg-[#1c1c1c] p-5 text-center ring-1 ring-white/10">
            <Eye className="h-7 w-7 text-talo-hero" />
            <p className="font-display text-xl">Estás mirando</p>
            <p className="text-sm text-white/60">
              {state.players[myId]?.watch ? "Solo estás mirando: no te toca cartón." : "Llegaste con la ronda empezada. Entras con tu cartón en la próxima."}
            </p>
            <button
              onClick={() => setWatching(roomId, myId, !state.players[myId]?.watch)}
              className="min-h-11 rounded-xl bg-white/[0.08] px-4 text-sm font-bold hover:bg-white/[0.14]"
            >
              {state.players[myId]?.watch ? "Jugar desde la próxima ronda" : "Prefiero solo mirar"}
            </button>
          </div>
        )}
      </div>

      {counting > 0 && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-black/40">
          <span key={counting} className="animate-celebration-in font-display text-[9rem] leading-none text-talo-hero [text-shadow:0_8px_0_#111]">
            {counting}
          </span>
        </div>
      )}
      {showBanner && (
        <div className="pointer-events-none fixed inset-x-0 top-1/3 z-40 flex justify-center px-4">
          <span key={showBanner} className="animate-celebration-in rounded-3xl border-[3px] border-talo-ink bg-talo-hero px-6 py-3 text-center font-display text-4xl text-talo-ink">
            {showBanner}
          </span>
        </div>
      )}
      {checking && state.winners.includes(myId) && !prefs.reduceMotion && <Confetti colors={look?.effect} />}
      {picked && (
        <PlayerSheet
          player={{ id: picked, ...playerInfo(state, picked) }}
          roomId={roomId}
          me={{ id: myId, name: playerInfo(state, myId).name }}
          onClose={() => setPicked(null)}
        />
      )}
    </div>
  );
}

function botBrainLabel(s: BingoState, id: string): string {
  const kind = s.bots[id]?.kind;
  return kind === "veloz" ? "Veloz" : kind === "despistado" ? "Despistado" : "Teatrero";
}
