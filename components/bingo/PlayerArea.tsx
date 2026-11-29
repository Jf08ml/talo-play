"use client";

import { memo, useEffect, useRef, useState } from "react";
import { Radar, Shield, Snowflake, Stamp } from "lucide-react";
import { playSound } from "@/lib/sfx";
import { FIESTA_POINTS, HELPERS, bestMissed, comboMult, missedCells, type Helper, type PatternId } from "@/lib/bingo";
import { applyHelper, cardHints, claimCard, tap, type MyCards } from "@/lib/bingoFiesta";
import { CardGrid } from "./parts";

export interface A11y {
  highContrast: boolean;
  colorBlind: boolean;
  reduceMotion: boolean;
}

/** What happened on my side, for the stage around (a bubble over my talo, the tally). */
export type AreaEvent = { type: "notCalled" } | { type: "helper"; helper: Helper } | { type: "combo"; mult: number } | { type: "stamp" };

const HELPER_ICONS: Record<Helper, typeof Radar> = { radar: Radar, doble: Stamp, rompehielos: Snowflake, escudo: Shield };
const ORDER: Helper[] = ["radar", "doble", "rompehielos", "escudo"];

/**
 * My side of the table: my card(s), the Fiesta Talo bar (points, combo,
 * meter, helpers) and «¡BINGO!» at the bottom. One big card with tabs on a
 * phone (a dot when a called number is still unmarked there, «¡A 1!» when
 * it's at one); all of them in a grid on a wide screen. Keys: 1–4 switch
 * card, Q/W/E/T helpers, B sings.
 */
function PlayerArea({
  my,
  setMy,
  pattern,
  called,
  last,
  balls,
  live,
  locked,
  check,
  onSing,
  singDone,
  looks,
  a11y,
  vibrate,
  wide,
  onEvent,
}: {
  my: MyCards;
  setMy: (m: MyCards) => void;
  pattern: PatternId;
  called: ReadonlySet<number>;
  last: number | undefined;
  balls: number;
  live: boolean;
  /** «¡BINGO!» is locked (after a false one). */
  locked: boolean;
  /** The winning shape of one of my cards, for the check. */
  check?: { card: number; cells: number[] } | null;
  onSing: (cardIndex: number) => void;
  /** Already sang right (the button rests). */
  singDone: boolean;
  looks: { stamp: string[]; frame: string };
  a11y: A11y;
  vibrate: boolean;
  wide: boolean;
  onEvent?: (e: AreaEvent) => void;
}) {
  const [active, setActive] = useState(0);
  const [pops, setPops] = useState<Record<string, number>>({});
  const [popText, setPopText] = useState<Record<string, string>>({});
  const [boing, setBoing] = useState(0);
  const myRef = useRef(my);
  useEffect(() => {
    myRef.current = my;
  });
  const hints = cardHints(my, pattern, called);
  const n = my.cards.length;
  const current = Math.min(active, n - 1);
  const radarOn = my.fiesta && my.radarUntil > balls;

  const doTap = (ci: number, cell: number) => {
    if (!live) return;
    const [next, r] = tap(myRef.current, ci, cell, called, last);
    myRef.current = next;
    setMy(next);
    const key = `${ci}:${cell}`;
    if (r.kind === "on") {
      playSound("stamp");
      if (vibrate) navigator.vibrate?.(12);
      setPops((p) => ({ ...p, [key]: (p[key] ?? 0) + 1 }));
      const text = my.fiesta ? (r.points ? `+${r.points}${r.mult > 1 && r.inTime ? ` ×${r.mult}` : ""}` : "") : "";
      setPopText((t) => ({ ...t, [key]: text }));
      if (r.special === "estrella") playSound("star");
      if (r.special === "estampa") onEvent?.({ type: "stamp" });
      if (my.fiesta && r.inTime && r.mult > comboMult(next.combo - 1)) {
        playSound("combo");
        onEvent?.({ type: "combo", mult: r.mult });
      }
      if (r.charged) playSound("power");
    } else if (r.kind === "off") playSound("unstamp");
    else if (r.kind === "crack") playSound("ice");
    else {
      onEvent?.({ type: "notCalled" });
    }
  };

  const help = (h: Helper) => {
    const [next, ok] = applyHelper(myRef.current, h, called, pattern, balls);
    if (!ok) return;
    myRef.current = next;
    setMy(next);
    playSound(h === "rompehielos" ? "ice" : "power");
    onEvent?.({ type: "helper", helper: h });
  };

  const sing = () => {
    if (!live || locked || singDone) return;
    onSing(claimCard(myRef.current, pattern, called));
  };

  // Keys: 1–4 card, Q/W/E/T helpers, B sing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "b") {
        e.preventDefault();
        sing();
      } else if (/^[1-4]$/.test(k) && Number(k) <= n) setActive(Number(k) - 1);
      else if (my.fiesta) {
        const h = ORDER.find((x) => HELPERS[x].key.toLowerCase() === k);
        if (h) help(h);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // A false claim bounces the button.
  const lockedRef = useRef(locked);
  useEffect(() => {
    if (locked && !lockedRef.current) {
      playSound("boing");
      if (vibrate) navigator.vibrate?.([30, 40, 30]);
      setBoing((b) => b + 1);
    }
    lockedRef.current = locked;
  }, [locked, vibrate]);

  const cardView = (ci: number) => {
    const card = my.cards[ci];
    const missed = radarOn ? new Set(missedCells(card, my.marks[ci], called)) : null;
    const pick = (o: Record<string, number | string>) =>
      Object.fromEntries(Object.entries(o).filter(([k]) => k.startsWith(`${ci}:`)).map(([k, v]) => [Number(k.split(":")[1]), v]));
    return (
      <CardGrid
        card={card}
        marks={my.marks[ci]}
        onToggle={(cell) => doTap(ci, cell)}
        pops={pick(pops) as Record<number, number>}
        popText={pick(popText) as Record<number, string>}
        check={check && check.card === ci ? check.cells : undefined}
        locked={!live}
        stamp={looks.stamp}
        label={n > 1 ? `Cartón ${ci + 1}` : "Tu cartón"}
        specials={my.specials[ci]}
        cracked={my.cracked[ci]}
        radar={missed ? { missed, best: bestMissed(card, pattern, my.marks[ci], called) } : null}
        highContrast={a11y.highContrast}
        colorBlind={a11y.colorBlind}
        compact={wide && n > 1}
      />
    );
  };

  return (
    <div className="flex flex-col gap-2 md:gap-3">
      {my.fiesta && (
        <div className="flex flex-col gap-1.5 rounded-[20px] bg-[#1c1c1c] p-2 ring-1 ring-white/10 md:gap-2 md:p-2.5" aria-label="Fiesta Talo">
          <div className="flex items-center gap-2">
            <span className="font-display text-xl tabular-nums text-talo-hero md:text-2xl" aria-label={`${my.points} puntos`}>
              {my.points}
            </span>
            <span className="text-xs font-bold text-white/50">puntos</span>
            {comboMult(my.combo) > 1 && (
              <span key={comboMult(my.combo)} className="animate-pop-in rounded-full bg-talo-hero px-2 py-0.5 text-xs font-black text-talo-ink">
                ¡Combo ×{comboMult(my.combo)}!
              </span>
            )}
            {my.shield && <Shield className="h-4 w-4 text-sky-300" aria-label="Escudo de combo activo" />}
            <span className="flex-1" />
            <span className="flex items-center gap-1" aria-label={`${my.charges} cargas de ayudantes`}>
              {Array.from({ length: FIESTA_POINTS.maxCharges }, (_, i) => (
                <span key={i} className={`h-3 w-3 rounded-full ${i < my.charges ? "bg-talo-hero" : "bg-white/15"}`} />
              ))}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden>
            <div className="h-full rounded-full bg-talo-hero transition-[width] duration-300" style={{ width: `${my.meter}%` }} />
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {ORDER.map((h) => {
              const Icon = HELPER_ICONS[h];
              const on = (h === "radar" && radarOn) || (h === "escudo" && my.shield);
              return (
                <button
                  key={h}
                  onClick={() => help(h)}
                  disabled={my.charges <= 0 || !live}
                  title={HELPERS[h].hint}
                  aria-keyshortcuts={HELPERS[h].key}
                  aria-label={HELPERS[h].label}
                  className={`flex min-h-11 items-center justify-center gap-1 rounded-xl px-1 text-[10px] font-bold leading-tight transition active:scale-95 disabled:opacity-35 md:flex-col md:gap-0.5 ${
                    on ? "bg-talo-hero text-talo-ink" : "bg-white/[0.07] text-white hover:bg-white/[0.12]"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span className="hidden truncate min-[400px]:inline">{HELPERS[h].label.replace("Talo ", "").replace(" de Combo", "")}</span>
                  {wide && <span className="text-[9px] opacity-50">{HELPERS[h].key}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {n > 1 && !wide && (
        <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }} role="tablist" aria-label="Tus cartones">
          {my.cards.map((_, ci) => (
            <button
              key={ci}
              role="tab"
              aria-selected={ci === current}
              aria-keyshortcuts={String(ci + 1)}
              onClick={() => setActive(ci)}
              className={`relative min-h-11 rounded-xl text-sm font-bold ${ci === current ? "bg-talo-hero text-talo-ink" : "bg-white/[0.07] text-white"}`}
            >
              Cartón {ci + 1}
              {hints[ci].missing === 1 && live && <span className="ml-1 rounded-full bg-talo-ink px-1 text-[9px] text-talo-hero">¡A 1!</span>}
              {hints[ci].pending && ci !== current && (
                <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-talo-ink" aria-label="tiene un número cantado sin marcar" />
              )}
            </button>
          ))}
        </div>
      )}

      <div className="rounded-[24px] p-2.5 ring-1 ring-white/10 md:p-3" style={{ background: looks.frame === "#1c1c1c" ? "#1c1c1c" : looks.frame }}>
        {wide && n > 1 ? (
          <div className={`grid gap-3 ${n > 1 ? "grid-cols-2" : ""}`}>
            {my.cards.map((_, ci) => (
              <div key={ci} className="flex flex-col gap-1">
                <span className="text-[11px] font-bold text-white/70">
                  Cartón {ci + 1}
                  {hints[ci].missing === 1 && live ? " · ¡A 1!" : ""}
                </span>
                {cardView(ci)}
              </div>
            ))}
          </div>
        ) : (
          cardView(current)
        )}
      </div>

      <div className="sticky bottom-0 -mx-2.5 bg-talo-ink px-2.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1 md:static md:mx-0 md:p-0">
        <button
          key={boing}
          onClick={sing}
          disabled={!live || locked || singDone}
          aria-keyshortcuts="B"
          className={`${boing ? "animate-boing" : ""} min-h-16 w-full rounded-[20px] border-[3px] border-talo-ink bg-talo-hero font-display text-3xl text-talo-ink transition active:scale-95 disabled:opacity-50 ${
            hints.some((h) => h.missing === 0) && live && !singDone ? "animate-pulse" : ""
          }`}
        >
          {locked ? "Espera…" : singDone ? "¡Cantaste!" : "¡BINGO!"}
        </button>
      </div>
      {wide && (
        <p className="text-center text-xs text-white/40">
          Flechas y Espacio marcan · B canta BINGO{n > 1 ? " · 1–4 cambian de cartón" : ""}
          {my.fiesta ? " · Q W E T ayudantes" : ""}
        </p>
      )}
    </div>
  );
}

/**
 * Repaints only when something of mine changed: the stage around repaints
 * ~10 times a second for the clock, and up to four cards are 100 squares.
 * Handlers read the match through refs, so skipping a repaint never leaves
 * a stale one.
 */
export default memo(
  PlayerArea,
  (a, b) =>
    a.my === b.my &&
    a.pattern === b.pattern &&
    a.called === b.called &&
    a.called.size === b.called.size &&
    a.last === b.last &&
    a.balls === b.balls &&
    a.live === b.live &&
    a.locked === b.locked &&
    a.check === b.check &&
    a.singDone === b.singDone &&
    a.looks.stamp.join() === b.looks.stamp.join() &&
    a.looks.frame === b.looks.frame &&
    a.a11y === b.a11y &&
    a.vibrate === b.vibrate &&
    a.wide === b.wide
);
