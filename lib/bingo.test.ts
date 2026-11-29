import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FIESTA_POINTS,
  VARIANTS,
  bestMissed,
  comboMult,
  markPoints,
  missedCells,
  neighbors,
  specialCells,
  thawedByNeighbor,
  cardProblems,
  drawBall,
  effectiveMarks,
  freeIndex,
  makeCard,
  missingFor,
  missingIfAllMarked,
  patternShapes,
  patternsFor,
  secureInt,
  seededCard,
  seededOrder,
  validClaim,
  type Card,
  type PatternId,
  type Variant,
} from "./bingo";

const variants: Variant[] = ["clasico", "expres"];

for (const variant of variants) {
  test(`${variant}: 10.000 cartones sin repetidos ni rangos inválidos`, () => {
    const v = VARIANTS[variant];
    for (let k = 0; k < 10_000; k++) {
      const card = makeCard(variant, Math.random);
      assert.deepEqual(cardProblems(card), [], `cartón ${k}: ${card.cells.join(",")}`);
      assert.equal(card.cells.length, v.size * v.size);
      // Each column sorted top to bottom (the free square aside).
      for (let c = 0; c < v.size; c++) {
        const col = Array.from({ length: v.size }, (_, r) => card.cells[r * v.size + c]).filter((n) => n !== 0);
        assert.deepEqual(col, [...col].sort((a, b) => a - b));
      }
    }
  });

  test(`${variant}: el mismo seed da el mismo cartón`, () => {
    assert.deepEqual(seededCard(variant, 1234), seededCard(variant, 1234));
    assert.notDeepEqual(seededCard(variant, 1234).cells, seededCard(variant, 1235).cells);
  });

  test(`${variant}: el orden sembrado tiene todas las bolas una vez`, () => {
    const order = seededOrder(variant, 20261128);
    assert.equal(order.length, VARIANTS[variant].balls);
    assert.equal(new Set(order).size, order.length);
    assert.deepEqual(seededOrder(variant, 20261128), order);
  });

  test(`${variant}: la tómbola saca cada bola una sola vez`, () => {
    const called = new Set<number>();
    for (let i = 0; i < VARIANTS[variant].balls; i++) {
      const b = drawBall(variant, called);
      assert.ok(b !== null && b >= 1 && b <= VARIANTS[variant].balls && !called.has(b));
      called.add(b!);
    }
    assert.equal(drawBall(variant, called), null);
  });
}

test("cardProblems detecta un cartón inválido", () => {
  const card = makeCard("clasico", Math.random);
  const bad: Card = { ...card, cells: [...card.cells] };
  bad.cells[1] = bad.cells[0]; // repeated / out of column
  assert.ok(cardProblems(bad).length > 0);
  const notFree: Card = { ...card, cells: [...card.cells] };
  notFree.cells[freeIndex("clasico")] = 40;
  assert.ok(cardProblems(notFree).some((p) => p.includes("centro")));
});

test("secureInt queda dentro del rango", () => {
  for (let i = 0; i < 2000; i++) {
    const n = secureInt(7);
    assert.ok(n >= 0 && n < 7 && Number.isInteger(n));
  }
});

/** Marks every cell of `shape` with called numbers (the free square needs nothing). */
function completed(card: Card, shape: number[]) {
  const called = new Set<number>();
  const marks: number[] = [];
  for (const i of shape) {
    if (card.cells[i] === 0) continue;
    called.add(card.cells[i]);
    marks.push(i);
  }
  return { called, marks };
}

for (const variant of variants) {
  for (const pattern of patternsFor(variant) as PatternId[]) {
    test(`${variant} · ${pattern}: cada forma del patrón valida, y le falta una no`, () => {
      const card = makeCard(variant, Math.random);
      const size = VARIANTS[variant].size;
      for (const shape of patternShapes(pattern, size)) {
        const { called, marks } = completed(card, shape);
        assert.ok(validClaim(card, pattern, marks, called), `debería ganar: ${shape.join(",")}`);
        // Take out one marked (non-free) cell: not a bingo any more, and it's at one.
        const real = marks.filter((i) => card.cells[i] !== 0);
        if (!real.length) continue;
        const without = marks.filter((i) => i !== real[0]);
        const other = patternShapes(pattern, size).some((s) => s.every((i) => without.includes(i) || card.cells[i] === 0));
        if (!other) {
          assert.ok(!validClaim(card, pattern, without, called), `no debería ganar sin ${real[0]}`);
          assert.equal(missingFor(pattern, size, effectiveMarks(card, without, called)), 1);
        }
      }
    });
  }
}

test("una marca de un número que no salió no cuenta", () => {
  const card = makeCard("clasico", Math.random);
  const size = VARIANTS.clasico.size;
  const row = patternShapes("linea", size)[0];
  const { called, marks } = completed(card, row);
  const notCalled = new Set(called);
  notCalled.delete(card.cells[row[0]]);
  assert.ok(!validClaim(card, "linea", marks, notCalled));
});

test("el centro libre cuenta solo, y la columna N gana con 4 números", () => {
  const card = makeCard("clasico", Math.random);
  const col = patternShapes("linea", 5)[7]; // the N column
  assert.ok(col.includes(freeIndex("clasico")));
  const { called, marks } = completed(card, col);
  assert.equal(marks.length, 4);
  assert.ok(validClaim(card, "linea", marks, called));
});

test("missingIfAllMarked baja a medida que salen sus números", () => {
  const card = makeCard("expres", Math.random);
  const called = new Set<number>();
  let last = missingIfAllMarked(card, "lleno", called);
  assert.equal(last, 9);
  for (const n of card.cells) {
    called.add(n);
    const now = missingIfAllMarked(card, "lleno", called);
    assert.equal(now, last - 1);
    last = now;
  }
  assert.equal(last, 0);
});

test("la silueta Talo deja los ojos sin marcar", () => {
  const [shape] = patternShapes("talo", 5);
  assert.ok(!shape.includes(6) && !shape.includes(8));
  assert.ok(shape.includes(12));
});

test("Fiesta: casillas especiales fijas por cartón y semilla, nunca en el centro", () => {
  for (let k = 0; k < 2000; k++) {
    const variant = k % 2 ? "clasico" : "expres";
    const card = makeCard(variant, Math.random);
    const a = specialCells(card.cells, variant, 42);
    assert.deepEqual(a, specialCells(card.cells, variant, 42));
    const cells = Object.keys(a).map(Number);
    assert.ok(cells.length >= 2 && cells.length <= 3);
    assert.ok(!cells.includes(freeIndex(variant)));
    if (variant === "expres") assert.equal(cells.length, 2);
  }
});

test("Fiesta: puntos por precisión, no por velocidad", () => {
  assert.equal(comboMult(0), 1);
  assert.equal(comboMult(FIESTA_POINTS.comboStep), 2);
  assert.equal(comboMult(999), FIESTA_POINTS.maxMult);
  assert.equal(markPoints(true, 0), FIESTA_POINTS.mark);
  assert.equal(markPoints(false, 99), Math.round(FIESTA_POINTS.mark * 0.5));
  assert.equal(markPoints(true, 0, "estrella"), FIESTA_POINTS.mark + FIESTA_POINTS.star);
});

test("Fiesta: vecinas, escarcha y radar", () => {
  assert.deepEqual(neighbors(0, 5).sort((a, b) => a - b), [1, 5]);
  assert.equal(neighbors(12, 5).length, 4);
  // Next to the free center, a frozen square opens with one tap.
  assert.ok(thawedByNeighbor(7, "clasico", new Set()));
  assert.ok(!thawedByNeighbor(0, "clasico", new Set()));
  assert.ok(thawedByNeighbor(0, "clasico", new Set([1])));
  const card = makeCard("clasico", Math.random);
  const called = new Set([card.cells[0], card.cells[1], card.cells[2], card.cells[3]]);
  const marks = new Set([0, 1]);
  assert.deepEqual(missedCells(card, marks, called), [2, 3]);
  // The radar never points at a number that wasn't called.
  const best = bestMissed(card, "linea", marks, called);
  assert.ok(best === 2 || best === 3);
});
