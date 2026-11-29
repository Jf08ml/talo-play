import { test } from "node:test";
import assert from "node:assert/strict";
import { FIESTA_POINTS, makeCard, type Card } from "./bingo";
import { applyHelper, claimCard, createMyCards, tap } from "./bingoFiesta";

const card = (): Card => makeCard("clasico", Math.random);

test("marcar a tiempo suma, carga el medidor y sube el combo", () => {
  let my = createMyCards([card()], 1, true);
  // No special squares, so the numbers behave plainly.
  my.specials[0] = {};
  const n = my.cards[0].cells[0];
  const [next, r] = tap(my, 0, 0, new Set([n]), n);
  my = next;
  assert.equal(r.kind, "on");
  assert.equal(my.points, FIESTA_POINTS.mark);
  assert.equal(my.combo, 1);
  assert.equal(my.meter, FIESTA_POINTS.meter);
});

test("marcar tarde suma la mitad y no carga", () => {
  let my = createMyCards([card()], 1, true);
  my.specials[0] = {};
  const a = my.cards[0].cells[0];
  const b = my.cards[0].cells[1];
  [my] = tap(my, 0, 0, new Set([a, b]), b);
  assert.equal(my.points, Math.round(FIESTA_POINTS.mark * 0.5));
  assert.equal(my.meter, 0);
});

test("un toque equivocado corta el combo, salvo con escudo", () => {
  let my = createMyCards([card()], 1, true);
  my.specials[0] = {};
  my.combo = 5;
  let r;
  [my, r] = tap(my, 0, 0, new Set(), undefined);
  assert.equal(r.kind, "no");
  assert.equal(my.combo, 0);
  my.combo = 5;
  my.shield = true;
  [my, r] = tap(my, 0, 0, new Set(), undefined);
  assert.deepEqual(r, { kind: "no", shielded: true });
  assert.equal(my.combo, 5);
  assert.equal(my.shield, false);
});

test("la escarchada necesita dos toques si no tiene vecina marcada", () => {
  let my = createMyCards([card()], 1, true);
  my.specials[0] = { 0: "hielo" };
  const n = my.cards[0].cells[0];
  let r;
  [my, r] = tap(my, 0, 0, new Set([n]), n);
  assert.equal(r.kind, "crack");
  assert.ok(!my.marks[0].has(0));
  [my, r] = tap(my, 0, 0, new Set([n]), n);
  assert.equal(r.kind, "on");
});

test("Doble Sello solo marca números ya cantados", () => {
  let my = createMyCards([card()], 1, true);
  my.specials[0] = {};
  my.charges = 1;
  const c = my.cards[0].cells;
  const called = new Set([c[0], c[1], c[2]]);
  let ok;
  [my, ok] = applyHelper(my, "doble", called, "linea", 3);
  assert.ok(ok);
  assert.equal(my.marks[0].size, 2);
  for (const i of my.marks[0]) assert.ok(called.has(c[i]));
  [, ok] = applyHelper(my, "doble", called, "linea", 3);
  assert.ok(!ok, "sin cargas no hace nada");
});

test("el BINGO va con el cartón completo", () => {
  let my = createMyCards([card(), card()], 1, false);
  const row = [0, 1, 2, 3, 4];
  const called = new Set(row.map((i) => my.cards[1].cells[i]));
  for (const i of row) [my] = tap(my, 1, i, called, undefined);
  assert.equal(claimCard(my, "linea", called), 1);
});
