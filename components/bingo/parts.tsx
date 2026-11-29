"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { Bot as BotIcon } from "lucide-react";
import { Talo, type TaloExpr } from "@/components/Talo";
import { playerTalo } from "@/lib/talos";
import { VARIANTS, columnOf, freeIndex, patternShapes, type Card, type PatternId, type Special, type Variant } from "@/lib/bingo";

/**
 * Bingo Talo's pieces, flat and light (SVG and DOM, no canvas): the balls,
 * the drum, the Talo Locutor, the pattern's mini-map and the card. Toy look
 * inside the scene (a glossy dot on the balls); the UI around stays flat.
 */

/** One flat color per column (Talo's palette) and the text that goes on it. */
const COLUMN_COLORS: { bg: string; ink: string }[] = [
  { bg: "#2D5BFF", ink: "#FFFFFF" },
  { bg: "#FF5FA2", ink: "#111111" },
  { bg: "#FFD400", ink: "#111111" },
  { bg: "#00B26B", ink: "#111111" },
  { bg: "#FF7A1A", ink: "#111111" },
];

export const columnColor = (variant: Variant, ball: number) => COLUMN_COLORS[columnOf(variant, ball) % COLUMN_COLORS.length];

/** The stamp's color (the shelf's violet). */
export const STAMP = "#8A4DFF";

/** A bingo ball: a colored plastic ball with a white face, its letter and number. */
export function Ball({ variant, ball, size = 64, className = "" }: { variant: Variant; ball: number; size?: number; className?: string }) {
  const { bg } = columnColor(variant, ball);
  const letter = VARIANTS[variant].letters[columnOf(variant, ball)];
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full border-[3px] border-talo-ink ${className}`}
      style={{ width: size, height: size, background: bg }}
      aria-hidden
    >
      <span className="flex flex-col items-center justify-center rounded-full bg-white" style={{ width: size * 0.68, height: size * 0.68 }}>
        {letter && (
          <span className="font-display leading-none" style={{ fontSize: size * 0.16, color: bg === "#FFD400" ? "#111111" : bg }}>
            {letter}
          </span>
        )}
        <span className="font-display leading-none text-talo-ink" style={{ fontSize: size * (letter ? 0.3 : 0.36) }}>
          {ball}
        </span>
      </span>
      {/* The plastic's shine. */}
      <span className="pointer-events-none absolute rounded-full bg-white/70" style={{ width: size * 0.16, height: size * 0.1, left: size * 0.18, top: size * 0.12, transform: "rotate(-30deg)" }} />
    </span>
  );
}

/** The drum: a wire cage with balls inside that turns before each ball. */
export function Drum({ spinKey, size = 92 }: { spinKey: number; size?: number }) {
  const balls = [
    [40, 58, "#2D5BFF"],
    [56, 64, "#FF5FA2"],
    [48, 46, "#FFD400"],
    [64, 50, "#00B26B"],
    [34, 44, "#FF7A1A"],
    [58, 36, "#2D5BFF"],
  ] as const;
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden className="shrink-0">
      {/* Stand */}
      <path d="M22 92 L36 70 M78 92 L64 70" stroke="#111111" strokeWidth={6} strokeLinecap="round" />
      <rect x={14} y={88} width={72} height={8} rx={4} fill="#111111" />
      <g key={spinKey} className="animate-drum-spin" style={{ transformOrigin: "50px 50px", transformBox: "view-box" }}>
        <circle cx={50} cy={50} r={34} fill="#FFFFFF" stroke="#111111" strokeWidth={5} />
        {balls.map(([x, y, c], i) => (
          <circle key={i} cx={x} cy={y} r={7} fill={c} stroke="#111111" strokeWidth={2} />
        ))}
        {/* The cage's wires */}
        <path d="M50 16 V84 M16 50 H84 M26 26 L74 74 M74 26 L26 74" stroke="#111111" strokeWidth={2.5} strokeOpacity={0.55} />
      </g>
      {/* Crank */}
      <circle cx={50} cy={50} r={6} fill="#FFD400" stroke="#111111" strokeWidth={3} />
      <path d="M84 50 H94 V40" stroke="#111111" strokeWidth={5} strokeLinecap="round" fill="none" />
    </svg>
  );
}

/** The Talo Locutor: an orange talo with a toy microphone. */
export function Locutor({ size = 64, talking }: { size?: number; talking: boolean }) {
  return (
    <span className={`relative inline-block shrink-0 ${talking ? "talo-hop" : ""}`} style={{ width: size * 1.25, height: size * 1.05 }} aria-hidden>
      <Talo w={size} h={size} color="#FF7A1A" radius={`${size / 2}px ${size / 2}px ${size * 0.18}px ${size * 0.18}px`} expr={talking ? "contento" : "normal"} />
      <svg viewBox="0 0 30 40" className="absolute" style={{ width: size * 0.42, right: 0, bottom: size * 0.02 }}>
        <rect x={12} y={18} width={6} height={20} rx={3} fill="#111111" />
        <circle cx={15} cy={12} r={10} fill="#FFD400" stroke="#111111" strokeWidth={3} />
        <path d="M9 9 H21 M9 14 H21" stroke="#111111" strokeWidth={1.5} />
      </svg>
    </span>
  );
}

/** The pattern's mini-map: the cells of its first shape (any line shows a row). */
export function PatternMap({ pattern, variant, size = 54, className = "" }: { pattern: PatternId; variant: Variant; size?: number; className?: string }) {
  const n = VARIANTS[variant].size;
  const shapes = patternShapes(pattern, n);
  const on = new Set(pattern === "linea" ? shapes[2] : shapes[0]);
  const f = freeIndex(variant);
  const gap = 2;
  const cell = (size - gap * (n - 1)) / n;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} className={`shrink-0 ${className}`} role="img" aria-label={`Patrón: ${pattern === "linea" ? "una línea" : pattern}`}>
      {Array.from({ length: n * n }, (_, i) => (
        <rect
          key={i}
          x={(i % n) * (cell + gap)}
          y={Math.floor(i / n) * (cell + gap)}
          width={cell}
          height={cell}
          rx={cell * 0.25}
          fill={on.has(i) ? (i === f ? "#FFD400" : STAMP) : "rgba(255,255,255,0.14)"}
        />
      ))}
      {pattern === "linea" && (
        <text x={size - 2} y={size - 2} textAnchor="end" fontSize={size * 0.22} fontWeight={800} fill="#FFD400">
          …
        </text>
      )}
    </svg>
  );
}

/** Shapes for each column (colorblind mode: an icon besides the color). */
export const COLUMN_SHAPES = ["▲", "●", "■", "◆", "★"];

/**
 * The card: big cells for the thumb (≥ 44 px, numbers ≥ 20 px, 8 px apart),
 * a roving focus for the keyboard (arrows move, Space/Enter marks) and full
 * ARIA. `check` lights the winning cells one by one (the verification).
 * Fiesta Talo adds special squares (star, stamp, frozen), the Radar's
 * highlights and the points of each mark. Looks: the stamp's colors, the
 * frame, high contrast and the colorblind shapes.
 */
export function CardGrid({
  card,
  marks,
  onToggle,
  pops,
  popText,
  check,
  locked,
  stamp = [STAMP],
  label = "Tu cartón",
  specials,
  cracked,
  radar,
  highContrast,
  colorBlind,
  compact,
}: {
  card: Card;
  marks: ReadonlySet<number>;
  onToggle: (cell: number) => void;
  /** Cells that just got a mark (their key changes to replay the stamp). */
  pops: Record<number, number>;
  /** What floats up from a fresh mark («+25», «×2»…). */
  popText?: Record<number, string>;
  check?: number[];
  locked?: boolean;
  /** One color, or several (they go cell by cell). */
  stamp?: string[];
  label?: string;
  specials?: Record<number, Special>;
  cracked?: ReadonlySet<number>;
  radar?: { missed: ReadonlySet<number>; best: number | null } | null;
  highContrast?: boolean;
  colorBlind?: boolean;
  /** Several cards side by side: smaller numbers and gaps. */
  compact?: boolean;
}) {
  const v = VARIANTS[card.variant];
  const gap = compact ? "gap-1" : "gap-2";
  const n = v.size;
  const f = freeIndex(card.variant);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  // Roving focus: only one cell is in the Tab order, the one you were on.
  const [focusAt, setFocusAt] = useState(0);
  const focusCell = (i: number) => refs.current[Math.max(0, Math.min(n * n - 1, i))]?.focus();
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const r = Math.floor(i / n);
    const c = i % n;
    const move: Record<string, number> = {
      ArrowLeft: c > 0 ? i - 1 : i,
      ArrowRight: c < n - 1 ? i + 1 : i,
      ArrowUp: r > 0 ? i - n : i,
      ArrowDown: r < n - 1 ? i + n : i,
      Home: r * n,
      End: r * n + n - 1,
    };
    if (e.key in move) {
      e.preventDefault();
      focusCell(move[e.key]);
    }
  };
  const checkOrder = new Map((check ?? []).map((cell, k) => [cell, k]));
  const specialLabel = (sp?: Special) => (sp === "estrella" ? ", estrella" : sp === "estampa" ? ", estampa" : sp === "hielo" ? ", escarchada" : "");

  return (
    <div role="grid" aria-label={label} className={`flex w-full flex-col ${gap}`}>
      {v.letters.some(Boolean) && (
        <div role="row" className={`grid ${gap}`} style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
          {v.letters.map((l, c) => (
            <span
              key={c}
              role="columnheader"
              className="flex h-8 items-center justify-center gap-1 rounded-xl border-[3px] border-talo-ink font-display text-lg"
              style={{ background: COLUMN_COLORS[c].bg, color: COLUMN_COLORS[c].ink }}
            >
              {l}
              {colorBlind && <span className="font-sans text-xs" aria-hidden>{COLUMN_SHAPES[c]}</span>}
            </span>
          ))}
        </div>
      )}
      {Array.from({ length: n }, (_, r) => (
        <div key={r} role="row" className={`grid ${gap}`} style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
          {Array.from({ length: n }, (_, c) => {
            const i = r * n + c;
            const num = card.cells[i];
            const free = i === f;
            const marked = free || marks.has(i);
            const k = checkOrder.get(i);
            const sp = specials?.[i];
            const frozen = sp === "hielo" && !marked;
            const crackedNow = frozen && cracked?.has(i);
            const missed = !!radar?.missed.has(i);
            const best = radar?.best === i;
            const color = stamp[i % stamp.length];
            return (
              <button
                key={i}
                ref={(el) => {
                  refs.current[i] = el;
                }}
                role="gridcell"
                type="button"
                tabIndex={i === focusAt ? 0 : -1}
                onFocus={() => setFocusAt(i)}
                aria-selected={marked}
                aria-label={
                  free
                    ? "Casilla libre Talo, marcada"
                    : `${v.letters[c] ? `${v.letters[c]} ` : ""}${num}${specialLabel(sp)}${marked ? ", marcado" : ""}${missed ? ", ya salió" : ""}`
                }
                // The free square stays focusable, so the arrows can cross it.
                aria-disabled={free || locked}
                onClick={() => !free && !locked && onToggle(i)}
                onKeyDown={(e) => onKey(e, i)}
                className={`relative flex aspect-square min-h-11 items-center justify-center ${compact ? "rounded-xl text-[clamp(14px,1.5vw,20px)]" : "rounded-2xl text-[clamp(20px,5.5vw,30px)]"} font-display text-talo-ink outline-none transition-transform active:scale-95 focus-visible:ring-4 focus-visible:ring-talo-hero ${
                  highContrast ? "border-[4px] border-black bg-white" : "border-[3px] border-talo-ink bg-white"
                } ${frozen ? (crackedNow ? "bg-sky-100" : "bg-sky-200") : ""} ${k !== undefined ? "ring-4 ring-talo-hero" : ""} ${
                  best ? "ring-4 ring-emerald-400" : missed ? "ring-4 ring-talo-hero/80" : ""
                }`}
                style={k !== undefined ? { animation: `pop-in 0.3s ${k * 0.12}s both` } : undefined}
              >
                {free ? (
                  <span className="flex flex-col items-center">
                    <Talo w={26} h={24} color={stamp[0]} radius="13px 13px 5px 5px" expr="contento" />
                    <span className="mt-0.5 font-sans text-[10px] font-bold uppercase tracking-wide">Libre</span>
                  </span>
                ) : (
                  <>
                    {marked && (
                      <span
                        key={pops[i] ?? 0}
                        className={`animate-stamp absolute inset-[10%] rounded-full ${highContrast ? "border-[4px] border-black" : "border-[3px] border-talo-ink"}`}
                        style={{ background: highContrast ? "#111111" : color }}
                        aria-hidden
                      />
                    )}
                    <span className={`relative ${marked ? (highContrast ? "text-talo-hero" : "text-white") : ""}`}>{num}</span>
                    {sp && !marked && (
                      <span className="pointer-events-none absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-talo-ink text-[9px] text-talo-hero" aria-hidden>
                        {sp === "estrella" ? "★" : sp === "estampa" ? "✉" : <span className={crackedNow ? "opacity-50" : ""}>❄</span>}
                      </span>
                    )}
                    {best && (
                      <span className="pointer-events-none absolute -bottom-2 rounded-full bg-emerald-400 px-1.5 font-sans text-[9px] font-black text-talo-ink" aria-hidden>
                        ¡ESTE!
                      </span>
                    )}
                    {pops[i] !== undefined && marked && popText?.[i] && (
                      <span key={`p${pops[i]}`} className="animate-float-up pointer-events-none absolute -top-2 whitespace-nowrap font-sans text-sm font-black text-talo-hero [text-shadow:0_2px_0_#111]" aria-hidden>
                        {popText[i]}
                      </span>
                    )}
                  </>
                )}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** The time to the next ball, as a ring. */
export function ClockRing({ left, total }: { left: number; total: number }) {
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


export interface Seat {
  id: string;
  name: string;
  color: string;
  /** A bot's personality label, or null for a person. */
  bot: string | null;
  /** Cells missing to the pattern (with that player's own marks). */
  missing: number;
  expr: TaloExpr;
  hop: boolean;
  shake: boolean;
  bubble: { key: number; text: string; tone: "good" | "bad" | "info" } | null;
  blink: number;
}

/**
 * The table: everyone's talo with its name, «¡A 2!» / «¡A 1!» over it, a
 * bubble for reactions and false BINGOs, and bots marked with an icon. A
 * strip that scrolls sideways on a phone; it wraps on a wide screen.
 */
export function TableStrip({
  seats,
  myId,
  wide,
  playing,
  onPick,
}: {
  seats: Seat[];
  myId: string;
  wide: boolean;
  playing: boolean;
  /** Tapping another person (not a bot) — the safety sheet. */
  onPick?: (id: string) => void;
}) {
  return (
    <div
      className="flex items-end gap-1 overflow-x-auto rounded-[22px] bg-[#1c1c1c] px-2 pb-2 pt-2 ring-1 ring-white/10 md:flex-wrap md:justify-center md:gap-x-2 md:gap-y-3 md:pt-3"
      aria-label="La mesa"
    >
      {seats.map((p) => {
        const isMe = p.id === myId;
        return (
          <div key={p.id} className="flex shrink-0 flex-col items-center" style={{ width: wide ? 72 : 56 }}>
            <div className="flex h-6 items-end md:h-9">
              {p.bubble ? (
                <span
                  key={p.bubble.key}
                  className={`animate-pop-in rounded-xl px-1.5 py-0.5 text-center text-[10px] font-black leading-tight md:px-2 md:text-[11px] ${
                    p.bubble.tone === "bad" ? "bg-rose-500 text-white" : p.bubble.tone === "good" ? "bg-emerald-400 text-talo-ink" : "bg-talo-hero text-talo-ink"
                  }`}
                >
                  {p.bubble.text}
                </span>
              ) : p.missing <= 2 && playing ? (
                <span className={`rounded-xl px-1.5 py-0.5 text-[10px] font-black md:px-2 md:text-[11px] ${p.missing === 1 ? "animate-pulse bg-talo-hero text-talo-ink" : "bg-white/15 text-white"}`}>
                  ¡A {p.missing}!
                </span>
              ) : null}
            </div>
            {onPick && !isMe && !p.bot ? (
              <button
                type="button"
                onClick={() => onPick(p.id)}
                aria-label={`Opciones de ${p.name}`}
                className={`${p.hop ? "-translate-y-1.5" : ""} ${p.shake ? "animate-boing" : ""} rounded-xl transition-transform focus-visible:ring-4 focus-visible:ring-talo-hero`}
              >
                <Talo {...playerTalo(p.id, p.color, wide ? 40 : 26)} expr={p.expr} blinkDelay={`${p.blink}s`} />
              </button>
            ) : (
              <span className={`${p.hop ? "-translate-y-1.5" : ""} ${p.shake ? "animate-boing" : ""} transition-transform`}>
                <Talo {...playerTalo(p.id, p.color, wide ? 40 : 26)} expr={p.expr} blinkDelay={`${p.blink}s`} label={isMe ? "Tú" : p.name} />
              </span>
            )}
            <span className={`mt-0.5 flex w-full items-center justify-center gap-0.5 truncate text-center text-[10px] font-bold md:text-[11px] ${isMe ? "text-talo-hero" : "text-white/70"}`}>
              {p.bot && <BotIcon className="h-3 w-3 shrink-0 text-white/40" aria-label="bot" />}
              <span className="truncate">{p.name}</span>
            </span>
            {p.bot && wide && <span className="w-full truncate text-center text-[9px] font-bold uppercase tracking-wide text-white/35">bot · {p.bot}</span>}
          </div>
        );
      })}
    </div>
  );
}
