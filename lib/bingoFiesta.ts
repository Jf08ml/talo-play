import {
  FIESTA_POINTS,
  VARIANTS,
  bestMissed,
  comboMult,
  freeIndex,
  markPoints,
  missedCells,
  missingFor,
  effectiveMarks,
  specialCells,
  thawedByNeighbor,
  validClaim,
  type Card,
  type Helper,
  type PatternId,
  type Special,
} from "./bingo";

/**
 * My cards in a round (Solo or a room), pure: marks per card, and in Fiesta
 * Talo the combo, the helpers' meter and charges, frozen squares, the combo
 * shield, the radar and the points. The screen keeps one `MyCards` and
 * replaces it with what these functions return.
 */

export interface MyCards {
  fiesta: boolean;
  cards: Card[];
  specials: Record<number, Special>[];
  marks: Set<number>[];
  /** Frozen squares already tapped once. */
  cracked: Set<number>[];
  /** Squares that already scored (unmarking and marking again scores nothing). */
  scored: Set<number>[];
  combo: number;
  meter: number;
  charges: number;
  shield: boolean;
  /** The radar shows until this many balls have been drawn. */
  radarUntil: number;
  points: number;
  /** Estampa squares marked this round (stamps for the album). */
  stamps: number;
  rightMarks: number;
  wrongTaps: number;
}

export function createMyCards(cards: Card[], seed: number, fiesta: boolean): MyCards {
  return {
    fiesta,
    cards,
    specials: cards.map((c) => (fiesta ? specialCells(c.cells, c.variant, seed) : {})),
    marks: cards.map(() => new Set<number>()),
    cracked: cards.map(() => new Set<number>()),
    scored: cards.map(() => new Set<number>()),
    combo: 0,
    meter: 0,
    charges: 0,
    shield: false,
    radarUntil: 0,
    points: 0,
    stamps: 0,
    rightMarks: 0,
    wrongTaps: 0,
  };
}

export type TapResult =
  | { kind: "on"; points: number; mult: number; special?: Special; charged: boolean; inTime: boolean }
  | { kind: "off" }
  | { kind: "crack" }
  | { kind: "no"; shielded: boolean };

/**
 * A tap on a square. `called` = balls drawn, `last` = the latest ball (a
 * mark of it is «in time»). Returns the new cards and what happened.
 */
export function tap(my: MyCards, ci: number, cell: number, called: ReadonlySet<number>, last: number | undefined): [MyCards, TapResult] {
  const card = my.cards[ci];
  const n = card?.cells[cell];
  if (!card || n === undefined || cell === freeIndex(card.variant)) return [my, { kind: "no", shielded: false }];
  const marks = my.marks[ci];
  if (marks.has(cell)) {
    const next = clone(my);
    next.marks[ci].delete(cell);
    return [next, { kind: "off" }];
  }
  if (!called.has(n)) {
    // A wrong tap: only the combo suffers (unless the shield takes it).
    const next = clone(my);
    next.wrongTaps++;
    if (next.shield) {
      next.shield = false;
      return [next, { kind: "no", shielded: true }];
    }
    next.combo = 0;
    return [next, { kind: "no", shielded: false }];
  }
  const special = my.specials[ci][cell];
  if (my.fiesta && special === "hielo" && !my.cracked[ci].has(cell) && !thawedByNeighbor(cell, card.variant, marks)) {
    const next = clone(my);
    next.cracked[ci].add(cell);
    return [next, { kind: "crack" }];
  }
  const next = clone(my);
  next.marks[ci].add(cell);
  if (next.scored[ci].has(cell)) return [next, { kind: "on", points: 0, mult: comboMult(next.combo), charged: false, inTime: false }];
  next.scored[ci].add(cell);
  next.rightMarks++;
  const inTime = n === last;
  let charged = false;
  let points = 0;
  if (my.fiesta) {
    points = markPoints(inTime, next.combo, special);
    next.points += points;
    if (inTime) {
      next.combo++;
      next.meter += FIESTA_POINTS.meter;
      if (next.meter >= 100) {
        next.meter -= 100;
        if (next.charges < FIESTA_POINTS.maxCharges) {
          next.charges++;
          charged = true;
        } else next.meter = 100;
      }
    }
    if (special === "estampa") next.stamps++;
  }
  return [next, { kind: "on", points, mult: comboMult(next.combo), special, charged, inTime }];
}

/** Uses a helper charge. Helpers only touch my cards and only use balls already called. */
export function applyHelper(my: MyCards, helper: Helper, called: ReadonlySet<number>, pattern: PatternId, balls: number): [MyCards, boolean] {
  if (!my.fiesta || my.charges <= 0) return [my, false];
  const next = clone(my);
  next.charges--;
  if (helper === "radar") next.radarUntil = balls + 1;
  else if (helper === "escudo") next.shield = true;
  else if (helper === "rompehielos") {
    next.cards.forEach((_, ci) => {
      for (const [cell, kind] of Object.entries(next.specials[ci])) if (kind === "hielo") next.cracked[ci].add(Number(cell));
    });
  } else if (helper === "doble") {
    // Two pending called numbers, the most useful first.
    let left = 2;
    for (let ci = 0; ci < next.cards.length && left > 0; ci++) {
      while (left > 0) {
        const best = bestMissed(next.cards[ci], pattern, next.marks[ci], called) ?? missedCells(next.cards[ci], next.marks[ci], called)[0];
        if (best === undefined || best === null) break;
        next.marks[ci].add(best);
        if (!next.scored[ci].has(best)) {
          next.scored[ci].add(best);
          next.rightMarks++;
          next.points += Math.round(FIESTA_POINTS.mark * 0.5);
        }
        left--;
      }
    }
  }
  return [next, true];
}

/** How many squares the closest of my cards is missing, and which card that is. */
export function closest(my: MyCards, pattern: PatternId, called: ReadonlySet<number>): { card: number; missing: number } {
  let best = { card: 0, missing: 99 };
  my.cards.forEach((c, ci) => {
    const miss = missingFor(pattern, VARIANTS[c.variant].size, effectiveMarks(c, my.marks[ci], called));
    if (miss < best.missing) best = { card: ci, missing: miss };
  });
  return best;
}

/** The card a «¡BINGO!» should go with: a complete one if any, else the closest (a false one). */
export function claimCard(my: MyCards, pattern: PatternId, called: ReadonlySet<number>): number {
  const ok = my.cards.findIndex((c, ci) => validClaim(c, pattern, my.marks[ci], called));
  return ok >= 0 ? ok : closest(my, pattern, called).card;
}

/** Per card: is a called number of it still unmarked (the tab's dot), and how many it's missing. */
export function cardHints(my: MyCards, pattern: PatternId, called: ReadonlySet<number>): { pending: boolean; missing: number }[] {
  return my.cards.map((c, ci) => ({
    pending: missedCells(c, my.marks[ci], called).length > 0,
    missing: missingFor(pattern, VARIANTS[c.variant].size, effectiveMarks(c, my.marks[ci], called)),
  }));
}

/** Marks back from a snapshot (reconnecting): "c0:3,7|c1:12" style lists per card. */
export function withMarks(my: MyCards, lists: number[][]): MyCards {
  const next = clone(my);
  lists.forEach((l, ci) => {
    if (!next.marks[ci]) return;
    next.marks[ci] = new Set(l);
    next.scored[ci] = new Set(l);
  });
  return next;
}

function clone(my: MyCards): MyCards {
  return {
    ...my,
    marks: my.marks.map((s) => new Set(s)),
    cracked: my.cracked.map((s) => new Set(s)),
    scored: my.scored.map((s) => new Set(s)),
  };
}
