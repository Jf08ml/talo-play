import { test } from "node:test";
import assert from "node:assert/strict";
import { mulberry32 } from "./random";
import {
  BODY_R,
  JUGUETERIA,
  MAPS,
  REACH_GAP,
  SPOTS,
  activeContainers,
  approachCell,
  cellCenter,
  distanceField,
  fieldDistance,
  fieldToContainer,
  freeAt,
  lineOfSight,
  navGrid,
  nearestOpen,
  specialSpot,
  spotDist,
  spotHalf,
  starAt,
  type TeviMap,
} from "./teviMap";
import {
  CONFUSE_MS,
  DECOY_CONFUSE_MS,
  HIDE_MS,
  HIDER_SPEED,
  HOLD_EVERY_MS,
  HOLD_FIRST_MS,
  HOLD_WINDOW_MS,
  SEEKER_SPEED,
  SONAR_COOLDOWN_MS,
  SONAR_JITTER,
  SONAR_SHOW_MS,
  TAG_R,
  VIEW_R,
  botPace,
  containerTaken,
  hiderObservation,
  holdWindowAt,
  newHiderBrain,
  newMover,
  newSeekerBrain,
  normalizeBox,
  prunePrints,
  rustleAt,
  seekerObservation,
  seekerPace,
  slamSpots,
  sonarHint,
  startDash,
  DASH_COOLDOWN_MS,
  DASH_MS,
  SLAM_MS,
  SLAM_RECENT_MS,
  startSpot,
  stepMover,
  tellShows,
  thinkHider,
  thinkSeeker,
  trackPrints,
  wantsOut,
  type BotLevel,
  type Mover,
  type Phase,
  type Print,
} from "./teviSim";
import { applyRound, botLook, dailyMissions, knownLook, validLook } from "./teviProgress";

for (const map of Object.values(MAPS)) {
  test(`${map.name}: spots clear of walls, inside the map, reachable from the middle and usable from their side`, () => {
    const g = navGrid(map);
    const start = nearestOpen(g, map.start.x, map.start.y);
    const f = distanceField(g, [start]);
    assert.ok(g.open[start], "the middle is open");
    assert.ok(freeAt(map, map.start.x, map.start.y, BODY_R, map.containers.map((_, i) => i)), "nothing on the counting spot");
    for (const [i, c] of map.containers.entries()) {
      const [hw, hh] = spotHalf(c);
      for (const b of map.walls) {
        const overlap = c.x + hw > b.x && c.x - hw < b.x + b.w && c.y + hh > b.y && c.y - hh < b.y + b.h;
        assert.ok(!overlap, `spot ${i} (${c.kind}) overlaps a wall`);
      }
      assert.ok(c.x - hw >= -0.01 && c.y - hh >= -0.01 && c.x + hw <= map.w + 0.01 && c.y + hh <= map.h + 0.01, `spot ${i} is out of the map`);
      const a = approachCell(map, i);
      assert.ok(Number.isFinite(f[a]), `spot ${i} (${c.kind}) can't be reached`);
      const [ax, ay] = cellCenter(g, a);
      assert.ok(spotDist(c, ax, ay) <= REACH_GAP - 0.1, `spot ${i} (${c.kind}) is out of reach from its side`);
    }
    // Enough spots for a full room, and the active count fits.
    assert.ok(map.containers.length >= map.active[1]);
    for (let seed = 1; seed < 60; seed++) {
      const act = activeContainers(map, seed);
      assert.ok(act.length >= map.active[0] && act.length <= map.active[1]);
      const sp = specialSpot(map, seed, act);
      if (sp >= 0) {
        assert.ok(act.includes(sp));
        assert.equal(SPOTS[map.containers[sp].kind].cap, 1);
      }
      for (let i = 0; i < map.stars; i++) {
        const s = starAt(map, seed, i, 0);
        assert.ok(Number.isFinite(f[nearestOpen(g, s.x, s.y)]), "a star where nobody can walk");
      }
    }
  });
}

test("every round's pick is the same on every client and changes between rounds", () => {
  for (let seed = 1; seed < 100; seed++) assert.deepEqual(activeContainers(JUGUETERIA, seed), activeContainers(JUGUETERIA, seed));
  assert.notDeepEqual(activeContainers(JUGUETERIA, 1), activeContainers(JUGUETERIA, 2));
});

test("walls and shelves block sight; low furniture doesn't", () => {
  assert.equal(lineOfSight(JUGUETERIA, 5, 2, 5, 5), false);
  assert.equal(lineOfSight(JUGUETERIA, 12, 8, 14, 10), true);
  // La Lavandería: across a row of washing machines you still see.
  assert.equal(lineOfSight(MAPS.lavanderia, 15, 8.5, 15, 11.5), true);
  // La Casa: through a wall, not.
  assert.equal(lineOfSight(MAPS.casa, 6, 11, 6, 13.5), true);
  assert.equal(lineOfSight(MAPS.casa, 10, 11, 10, 13.5), false);
});

test("the sonar gives an area near the closest hidden one, never the exact spot", () => {
  const rnd = mulberry32(7);
  for (let k = 0; k < 200; k++) {
    const h = sonarHint({ x: 13, y: 9 }, [{ x: 2, y: 2 }, { x: 24, y: 17 }], rnd)!;
    const d = Math.hypot(h.x - 2, h.y - 2);
    assert.ok(d >= SONAR_JITTER * 0.4 - 1e-9 && d <= SONAR_JITTER + 1e-9);
    assert.ok(d < h.r, "the hider stays inside the marked area");
  }
  assert.equal(sonarHint({ x: 0, y: 0 }, [], rnd), null);
});

test("rustling: decoys from the start of the search, camping only with anti-camping on, the special spot when someone lets go", () => {
  const seekStart = 10_000;
  const decoy = normalizeBox({ d: "a", dat: 5000 });
  const camper = normalizeBox({ occ: { b: 9000 } });
  const shook = (b: ReturnType<typeof normalizeBox>, anticamp: boolean, from: number, to: number) => {
    for (let t = from; t < to; t += 50) if (rustleAt(b, t, anticamp, seekStart) > 0.05) return true;
    return false;
  };
  assert.equal(shook(decoy, false, 0, seekStart), false);
  assert.equal(shook(decoy, false, seekStart, seekStart + 4000), true);
  assert.equal(shook(camper, false, seekStart, seekStart + 80_000), false);
  assert.equal(shook(camper, true, seekStart, seekStart + 39_000), false);
  assert.equal(shook(camper, true, seekStart + 40_000, seekStart + 46_000), true);
  const loud = normalizeBox({ occ: { c: 1 }, loud: seekStart + 3000 });
  assert.ok(rustleAt(loud, seekStart + 1000, false, seekStart) > 0.6);
});

test("tells show only up close and with someone inside", () => {
  const map = MAPS.casa;
  const ci = map.containers.findIndex((c) => c.kind === "cortina");
  const c = map.containers[ci];
  const full = normalizeBox({ occ: { a: 1 } });
  assert.equal(tellShows(map, ci, full, c.x + 2, c.y), true);
  assert.equal(tellShows(map, ci, full, c.x + 6, c.y), false);
  assert.equal(tellShows(map, ci, normalizeBox({}), c.x + 2, c.y), false);
  const box = map.containers.findIndex((k) => k.kind === "caja");
  assert.equal(tellShows(map, box, full, map.containers[box].x + 1, map.containers[box].y), false);
});

test("«¡Aguanta!» windows come every few seconds and last a moment", () => {
  const seekStart = 0;
  assert.equal(holdWindowAt(5, seekStart, HOLD_FIRST_MS - 1), 0);
  let windows = 0;
  let prev = 0;
  for (let t = 0; t < 60_000; t += 50) {
    const w = holdWindowAt(5, seekStart, t);
    if (w && w !== prev) {
      windows++;
      assert.ok(t - w < HOLD_WINDOW_MS);
    }
    prev = w;
  }
  assert.ok(windows >= Math.floor((60_000 - HOLD_FIRST_MS) / HOLD_EVERY_MS) - 1);
});

test("footprints follow a walk and fade", () => {
  const prints: Print[] = [];
  const last = new Map<string, { x: number; y: number; side: 0 | 1 }>();
  for (let k = 0; k <= 20; k++) trackPrints(prints, last, "a", k * 0.2, 0, 0, k * 50, true);
  assert.ok(prints.length >= 6 && prints.length <= 8);
  assert.notEqual(prints[0].side, prints[1].side);
  prunePrints(prints, 1000 + 7001);
  assert.equal(prints.length, 0);
});

test("the getaway burst only fires when recharged; the slam shakes up to three spots around", () => {
  const m = newMover(1, 1);
  assert.equal(startDash(m, 10_000), true);
  assert.equal(m.dashUntil, 10_000 + DASH_MS);
  assert.equal(startDash(m, 10_000 + DASH_COOLDOWN_MS - 1), false);
  assert.equal(startDash(m, 10_000 + DASH_COOLDOWN_MS), true);
  const active = activeContainers(MAPS.casa, 9);
  const spots = slamSpots(MAPS.casa, active, active[0]);
  assert.equal(spots[0], active[0]);
  assert.ok(spots.length >= 1 && spots.length <= 3);
  for (const ci of spots) assert.ok(active.includes(ci));
});

test("progress: XP, missions once, looks only by level", () => {
  const p = { xp: 0, look: { h: "corona", f: "rayos" }, day: "", missions: {}, done: [], rounds: 0, found: 0, stars: 0 };
  const { next, result } = applyRound(p, { seeker: false, won: true, survived: true, captures: 0, stars: 3, near: 1, bitten: 1, special: true, escapes: 1, kinds: ["cama"] });
  assert.ok(result.gained > 0 && next.xp === result.gained && next.rounds === 1);
  assert.deepEqual(validLook(p.look, 1), { h: "ninguno", f: "patitas" });
  assert.deepEqual(knownLook(p.look), p.look);
  assert.deepEqual(botLook(3), botLook(3));
  assert.equal(dailyMissions("20261129").length, 3);
});

/**
 * A whole round headless, with the real bots on both sides and the same
 * rules the rooms use (spot room, everyone inside found at once, empty
 * openings stun, the decoy, the sonar, tags, footprints, tells). The seeker
 * only gets its observation. Returns how many hiders were left.
 */
function simulateRound(map: TeviMap, seed: number, hiders: number, level: BotLevel, seekMs = map.seek * 1000) {
  const rnd = mulberry32(seed);
  const active = activeContainers(map, seed);
  const inside = new Map<number, string[]>();
  const decoys = new Map<number, string>();
  const slammed = new Map<number, number>();
  const lastSeen = new Map<string, number>();
  const openedAt = new Map<number, number>();
  const prints: Print[] = [];
  const last = new Map<string, { x: number; y: number; side: 0 | 1 }>();
  const dt = 0.05;
  const seeker = newMover(map.start.x, map.start.y);
  const sBrain = newSeekerBrain(level, rnd);
  let sonarAt = -SONAR_COOLDOWN_MS;
  let sonar: { x: number; y: number; r: number; until: number } | null = null;
  const hs = Array.from({ length: hiders }, (_, i) => {
    const [x, y] = startSpot(map, i, hiders, false);
    return { id: `h${i}`, m: newMover(x, y) as Mover, b: newHiderBrain(level, rnd), caught: false };
  });
  const boxOf = (ci: number) => normalizeBox({ occ: Object.fromEntries((inside.get(ci) ?? []).map((id) => [id, 0])) });
  for (let now = 0; now < HIDE_MS + seekMs; now += dt * 1000) {
    const phase: Phase = now < HIDE_MS ? "hide" : "seek";
    for (const h of hs) {
      if (h.caught) continue;
      const solid = h.m.inBox >= 0 ? active.filter((c) => c !== h.m.inBox) : active;
      const seen = phase === "seek" ? { x: seeker.x, y: seeker.y } : null;
      const openedNow = [...openedAt].filter(([, at]) => now - at < 600).map(([ci]) => ci);
      const d = thinkHider(map, h.m, h.b, hiderObservation(map, h.m, seen, active, now, openedNow), phase, rnd);
      if (h.m.inBox >= 0) {
        const out = wantsOut(map, h.m, d.stick[0], d.stick[1], now, active);
        if (out) {
          inside.set(h.m.inBox, (inside.get(h.m.inBox) ?? []).filter((x) => x !== h.id));
          h.m.inBox = -1;
          [h.m.x, h.m.y] = out;
          h.m.leftAt = now;
          startDash(h.m, now);
        }
      } else if (d.hide >= 0) {
        const now_in = inside.get(d.hide) ?? [];
        if (now_in.length >= SPOTS[map.containers[d.hide].kind].cap || decoys.has(d.hide)) containerTaken(h.b, d.hide);
        else {
          inside.set(d.hide, [...now_in, h.id]);
          if (now - (lastSeen.get(h.id) ?? -1e9) < SLAM_RECENT_MS) for (const ci of slamSpots(map, active, d.hide)) slammed.set(ci, now + SLAM_MS);
          h.m.inBox = d.hide;
          h.m.x = map.containers[d.hide].x;
          h.m.y = map.containers[d.hide].y;
        }
      }
      if (d.decoy >= 0 && !(inside.get(d.decoy) ?? []).length && !decoys.has(d.decoy)) decoys.set(d.decoy, h.id);
      const was = { x: h.m.x, y: h.m.y };
      stepMover(map, h.m, d.stick[0], d.stick[1], HIDER_SPEED * botPace(level), dt, solid, now);
      trackPrints(prints, last, h.id, h.m.x, h.m.y, h.m.a, now, h.m.inBox < 0 && Math.hypot(h.m.x - was.x, h.m.y - was.y) > 0.01);
    }
    prunePrints(prints, now);
    if (phase !== "seek") continue;
    const views = hs.map((h) => ({ id: h.id, x: h.m.x, y: h.m.y, inBox: h.m.inBox, caught: h.caught }));
    for (const v of views) if (!v.caught && v.inBox < 0 && Math.hypot(v.x - seeker.x, v.y - seeker.y) <= VIEW_R && lineOfSight(map, seeker.x, seeker.y, v.x, v.y)) lastSeen.set(v.id, now);
    const rustle = (ci: number) => Math.max(decoys.has(ci) ? rustleAt(normalizeBox({ d: "x", dat: 0 }), now, false, HIDE_MS) : 0, now < (slammed.get(ci) ?? 0) ? 1 : 0);
    const obs = seekerObservation(map, seeker, views, active, rustle, sonar && now < sonar.until ? sonar : null, now, (ci) => tellShows(map, ci, boxOf(ci), seeker.x, seeker.y), prints);
    const d = thinkSeeker(map, sBrain, obs, now - sonarAt >= SONAR_COOLDOWN_MS, rnd);
    if (d.sonar && now - sonarAt >= SONAR_COOLDOWN_MS) {
      sonarAt = now;
      const hidden = views.filter((v) => !v.caught && (v.inBox >= 0 || !obs.visible.some((o) => o.id === v.id)));
      const hint = sonarHint(seeker, hidden, rnd);
      if (hint) sonar = { ...hint, until: now + SONAR_SHOW_MS };
    }
    if (now >= seeker.stunUntil) {
      if (d.tag) {
        const h = hs.find((x) => x.id === d.tag)!;
        assert.ok(Math.hypot(h.m.x - seeker.x, h.m.y - seeker.y) <= TAG_R + 1e-6);
        h.caught = true;
      } else if (d.open >= 0) {
        openedAt.set(d.open, now);
        const who = inside.get(d.open) ?? [];
        if (who.length) {
          for (const id of who) hs.find((x) => x.id === id)!.caught = true;
          inside.set(d.open, []);
        } else if (decoys.has(d.open)) {
          decoys.delete(d.open);
          seeker.stunUntil = now + DECOY_CONFUSE_MS;
        } else seeker.stunUntil = now + CONFUSE_MS;
      }
    }
    stepMover(map, seeker, d.stick[0], d.stick[1], SEEKER_SPEED * seekerPace(level), dt, active, now);
    if (hs.every((h) => h.caught)) break;
  }
  return hs.filter((h) => !h.caught).length;
}

for (const map of Object.values(MAPS)) {
  test(`${map.name}: bots play whole rounds and easier bots let more hiders through`, () => {
    const out: string[] = [];
    const rates: number[] = [];
    for (const level of ["facil", "medio", "dificil"] as BotLevel[]) {
      let survived = 0;
      for (let seed = 1; seed <= 12; seed++) survived += simulateRound(map, seed * 101, 5, level);
      const rate = survived / (12 * 5);
      out.push(`${level} ${Math.round(rate * 100)}%`);
      rates.push(rate);
      assert.ok(rate > 0.02 && rate < 0.95, `${map.id} ${level}: survival ${rate}`);
    }
    assert.ok(rates[0] >= rates[2], `${map.id}: ${out.join(" · ")}`);
    if (process.env.TEVI_STATS) console.log(`${map.name}: ${out.join(" · ")}`);
  });
}

test("the view radius is bigger than a spot's reach (you see what you can open)", () => {
  assert.ok(VIEW_R > REACH_GAP * 3);
  assert.ok(Number.isFinite(fieldDistance(JUGUETERIA, fieldToContainer(JUGUETERIA, 0), JUGUETERIA.start.x, JUGUETERIA.start.y)));
});
