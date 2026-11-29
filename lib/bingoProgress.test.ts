import { test } from "node:test";
import assert from "node:assert/strict";
import { ACHIEVEMENTS, SHOP, THEMES, applyRound, blank, buy, mondayOf, swapMission, todaysMissions, type RoundStats } from "./bingoProgress";

const round = (over: Partial<RoundStats> = {}): RoundStats => ({
  variant: "clasico",
  pattern: "linea",
  fiesta: true,
  cards: 1,
  won: false,
  tie: false,
  rightMarks: 10,
  wrongTaps: 1,
  falseClaims: 0,
  maxCombo: 3,
  helpers: [],
  stampsDropped: 0,
  nearMiss: false,
  brindis: true,
  people: 1,
  online: false,
  daily: false,
  wonAtBall: 0,
  theme: "parque",
  ...over,
});

test("las estampas nunca se repiten y una sala completa da estrellitas", () => {
  let p = blank();
  for (let k = 0; k < 20; k++) {
    const { next } = applyRound(p, round({ stampsDropped: 1 }));
    p = next;
    const list = p.album.parque ?? [];
    assert.equal(new Set(list).size, list.length);
  }
  assert.equal((p.album.parque ?? []).length, THEMES.parque.stamps.length);
  const before = p.stars;
  const { next, reward } = applyRound(p, round({ stampsDropped: 1, brindis: false }));
  assert.equal(reward.stamps.length, 0);
  assert.ok(next.stars > before);
});

test("se gana jugando, también sin ganar, y más en grupo", () => {
  const solo = applyRound(blank(), round()).reward;
  const grupo = applyRound(blank(), round({ people: 4 })).reward;
  assert.ok(solo.xp > 0 && solo.stars > 0);
  assert.ok(grupo.xp > solo.xp && grupo.stars > solo.stars);
});

test("la tienda pide estrellitas y nivel; nada al azar", () => {
  const p = { ...blank(), stars: 1000 };
  const rosa = buy(p, "sello-rosa");
  assert.ok(rosa && rosa.owned.includes("sello-rosa") && rosa.stars === 1000 - 40);
  assert.equal(buy(p, "sello-arcoiris"), null, "pide nivel 12");
  assert.equal(buy({ ...blank(), stars: 0 }, "sello-rosa"), null);
  assert.ok(SHOP.every((i) => i.price >= 0));
});

test("misiones: tres por día y un cambio gratis", () => {
  const p = blank();
  const ms = todaysMissions(p);
  assert.equal(ms.length, 3);
  const swapped = swapMission(p, ms[0].id);
  assert.ok(swapped);
  assert.notEqual(todaysMissions(swapped!)[0].id, ms[0].id);
  assert.equal(swapMission(swapped!, todaysMissions(swapped!)[1].id), null, "solo un cambio por día");
});

test("la racha semanal suma y nunca quita lo ganado", () => {
  const p = { ...blank(), week: "20200106", streak: 5, rounds: 40 };
  const { next } = applyRound(p, round());
  assert.equal(next.week, mondayOf());
  assert.ok(next.streak >= 1);
  assert.equal(next.rounds, 41, "los hitos no se reinician");
});

test("hay más de 30 logros, algunos secretos", () => {
  assert.ok(ACHIEVEMENTS.length >= 30);
  assert.ok(ACHIEVEMENTS.some((a) => a.secret));
  assert.equal(new Set(ACHIEVEMENTS.map((a) => a.id)).size, ACHIEVEMENTS.length);
});
