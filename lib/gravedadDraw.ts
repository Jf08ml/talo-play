import { DIR_ANGLE, DIR_VEC, HALF, TILE, moverAt, tileAt, type Dir, type Level, type Runner, type StepEvents } from "./gravedadSim";

/**
 * Gravedad Loca's drawing, flat on a 2D canvas. The level's still parts are
 * painted once into an offscreen canvas; each frame turns the camera so the
 * followed runner's gravity points down, then draws a parallax background,
 * the level, the moving bits (gravity arrows, the goal's rays, crumbling
 * blocks, platforms), the ghosts and the runner — a talo that squashes when
 * it lands, stretches when it jumps, leaves a trail when it flies and wears
 * X eyes when it falls. Particles (dust, sparks, pieces) and a screen shake
 * come from the step events the page passes to `event`.
 */

const PX = 48;
const C = {
  void: "#0b0d14",
  bg: "#12151e",
  dot: "rgba(255,255,255,0.05)",
  wall: "#2a2e3a",
  wallInner: "#252834",
  wallEdge: "#56607a",
  bolt: "#3c4252",
  spike: "#FF3B30",
  spikeDark: "#b3261e",
  goal: "#FFD400",
  grav: "#2E6BFF",
  crumble: "#9a6b43",
  crumbleLine: "#5d3f25",
  mover: "#00B26B",
  moverDark: "#00824e",
  cp: "#9aa0aa",
  cpOn: "#00B26B",
};

/** Flat shapes far behind the level, in three depths. */
const BACK = Array.from({ length: 46 }, (_, i) => {
  const h = (n: number) => {
    const v = Math.sin(i * 127.1 + n * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const depth = i % 3;
  return {
    x: h(1) * 60 - 10,
    y: h(2) * 60 - 10,
    r: 0.6 + h(3) * (depth === 0 ? 3.5 : depth === 1 ? 2 : 0.9),
    depth,
    kind: h(4) < 0.6 ? "circle" : "pill",
    tilt: h(5) * Math.PI,
  };
});
const DEPTH_K = [0.15, 0.3, 0.5];
const DEPTH_COLOR = ["#161a26", "#1a1f2e", "#1f2537"];

export interface Ghost {
  id: string;
  x: number;
  y: number;
  g: Dir;
  face: -1 | 1;
  dead: boolean;
  color: string;
  name: string;
}

export interface Camera {
  x: number;
  y: number;
  angle: number;
  /** Pixels per tile. */
  scale: number;
}

interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** World gravity on this bit (dust floats: 0). */
  gx: number;
  gy: number;
  age: number;
  life: number;
  size: number;
  color: string;
  square: boolean;
}

function arrow(ctx: CanvasRenderingContext2D, cx: number, cy: number, d: Dir, size: number) {
  const [dx, dy] = DIR_VEC[d];
  const px = -dy;
  const py = dx;
  ctx.beginPath();
  ctx.moveTo(cx + dx * size, cy + dy * size);
  ctx.lineTo(cx - dx * size * 0.2 + px * size * 0.75, cy - dy * size * 0.2 + py * size * 0.75);
  ctx.lineTo(cx - dx * size * 0.2 - px * size * 0.75, cy - dy * size * 0.2 - py * size * 0.75);
  ctx.closePath();
  ctx.fill();
}

/** Which side a spike tile hangs from: the first wall around it. */
function spikeBase(lv: Level, x: number, y: number): Dir | -1 {
  for (const d of [0, 2, 1, 3] as Dir[]) {
    const [dx, dy] = DIR_VEC[d];
    if (tileAt(lv, x + dx, y + dy) === TILE.wall) return d;
  }
  return -1;
}

function paintStatic(lv: Level): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = lv.w * PX;
  cv.height = lv.h * PX;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.fillStyle = C.dot;
  for (let y = 0; y <= lv.h; y++) for (let x = 0; x <= lv.w; x++) ctx.fillRect(x * PX - 1.5, y * PX - 1.5, 3, 3);
  const isWall = (x: number, y: number) => tileAt(lv, x, y) === TILE.wall;
  for (let y = 0; y < lv.h; y++) {
    for (let x = 0; x < lv.w; x++) {
      const ch = lv.rows[y][x];
      const X = x * PX;
      const Y = y * PX;
      if (ch === TILE.wall) {
        const air = (dx: number, dy: number) => !isWall(x + dx, y + dy);
        const exposed = air(0, -1) || air(0, 1) || air(-1, 0) || air(1, 0);
        ctx.fillStyle = C.wall;
        ctx.fillRect(X, Y, PX, PX);
        if (exposed) {
          // A panel: darker inset, bright rim where it meets the air, bolts.
          ctx.fillStyle = C.wallInner;
          ctx.fillRect(X + 8, Y + 8, PX - 16, PX - 16);
          ctx.fillStyle = C.wallEdge;
          if (air(0, -1)) ctx.fillRect(X, Y, PX, 5);
          if (air(0, 1)) ctx.fillRect(X, Y + PX - 5, PX, 5);
          if (air(-1, 0)) ctx.fillRect(X, Y, 5, PX);
          if (air(1, 0)) ctx.fillRect(X + PX - 5, Y, 5, PX);
          ctx.fillStyle = C.bolt;
          for (const [bx, by] of [
            [12, 12],
            [PX - 12, 12],
            [12, PX - 12],
            [PX - 12, PX - 12],
          ]) {
            ctx.beginPath();
            ctx.arc(X + bx, Y + by, 2.5, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          // Deep inside: plain, with a faint seam so big masses aren't flat.
          ctx.fillStyle = "rgba(0,0,0,0.12)";
          ctx.fillRect(X, Y + PX - 2, PX, 2);
        }
      } else if (ch === TILE.spike) {
        const base = spikeBase(lv, x, y);
        const d: Dir = base === -1 ? 0 : base;
        const [bx, by] = DIR_VEC[d];
        // A dark strip on the base, then three teeth pointing away from it.
        ctx.fillStyle = C.spikeDark;
        if (by !== 0) ctx.fillRect(X, by > 0 ? Y + PX - 6 : Y, PX, 6);
        else ctx.fillRect(bx > 0 ? X + PX - 6 : X, Y, 6, PX);
        for (let k = 0; k < 3; k++) {
          const along = (k + 0.5) / 3;
          const sx = bx !== 0 ? X + (bx > 0 ? PX : 0) : X + along * PX;
          const sy = by !== 0 ? Y + (by > 0 ? PX : 0) : Y + along * PX;
          const w = PX / 6;
          ctx.beginPath();
          if (by !== 0) {
            ctx.moveTo(sx - w, sy);
            ctx.lineTo(sx + w, sy);
            ctx.lineTo(sx, sy - by * PX * 0.72);
          } else {
            ctx.moveTo(sx, sy - w);
            ctx.lineTo(sx, sy + w);
            ctx.lineTo(sx - bx * PX * 0.72, sy);
          }
          ctx.closePath();
          ctx.fillStyle = C.spike;
          ctx.fill();
          // A light side on each tooth.
          ctx.beginPath();
          if (by !== 0) {
            ctx.moveTo(sx - w, sy);
            ctx.lineTo(sx, sy);
            ctx.lineTo(sx, sy - by * PX * 0.72);
          } else {
            ctx.moveTo(sx, sy - w);
            ctx.lineTo(sx, sy);
            ctx.lineTo(sx - bx * PX * 0.72, sy);
          }
          ctx.closePath();
          ctx.fillStyle = "rgba(255,255,255,0.18)";
          ctx.fill();
        }
      } else if ("dlur".includes(ch) && ch !== ".") {
        ctx.fillStyle = "rgba(46,107,255,0.16)";
        ctx.fillRect(X + 2, Y + 2, PX - 4, PX - 4);
        ctx.strokeStyle = "rgba(46,107,255,0.55)";
        ctx.lineWidth = 2;
        ctx.strokeRect(X + 3, Y + 3, PX - 6, PX - 6);
      }
    }
  }
  return cv;
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export class Painter {
  private still: HTMLCanvasElement;
  private gravTiles: { x: number; y: number; d: Dir }[] = [];
  private goals: { x: number; y: number }[] = [];
  private bits: Bit[] = [];
  private trail: { x: number; y: number; age: number }[] = [];
  private shake = 0;
  /** Squash (−) / stretch (+) of my talo, easing back to 0. */
  private squash = 0;
  /** Seconds left of the fast trail after a gravity turn. */
  private zoom = 0;
  private lastT = 0;
  private walk = 0;

  constructor(private lv: Level) {
    this.still = paintStatic(lv);
    for (let y = 0; y < lv.h; y++)
      for (let x = 0; x < lv.w; x++) {
        const ch = lv.rows[y][x];
        if (ch === TILE.goal) this.goals.push({ x, y });
        else if ("dlur".includes(ch) && ch !== ".") this.gravTiles.push({ x, y, d: ({ d: 0, l: 1, u: 2, r: 3 } as Record<string, Dir>)[ch] });
      }
  }

  /** What just happened to my runner (from `step`): particles, squash and shake. */
  event(ev: StepEvents, r: Runner, color: string) {
    const [gx, gy] = DIR_VEC[r.g];
    if (ev.landed) {
      this.squash = -0.35;
      for (let i = 0; i < 8; i++) {
        const side = i % 2 ? 1 : -1;
        // Along the floor (perpendicular to gravity), rising a little away from it.
        this.puff(r.x + gx * HALF, r.y + gy * HALF, -gy * side * rand(0.8, 2) - gx * rand(0.2, 0.6), gx * side * rand(0.8, 2) - gy * rand(0.2, 0.6), "#d7dbe6", 0, 0);
      }
    }
    if (ev.jumped) {
      this.squash = 0.3;
      for (let i = 0; i < 5; i++) this.puff(r.x + gx * HALF, r.y + gy * HALF, rand(-1, 1), rand(-1, 1), "#d7dbe6", 0, 0);
    }
    if (ev.turned || ev.pulsed) {
      this.zoom = 0.45;
      this.squash = 0.25;
      for (let i = 0; i < 14; i++) {
        const a = rand(0, Math.PI * 2);
        const s = rand(2, 5);
        this.spark(r.x, r.y, Math.cos(a) * s, Math.sin(a) * s, i % 2 ? "#FFD400" : "#2E6BFF");
      }
    }
    if (ev.died) {
      this.shake = 0.5;
      for (let i = 0; i < 18; i++) {
        const a = rand(0, Math.PI * 2);
        const s = rand(2, 6);
        this.bits.push({ x: r.x, y: r.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, gx: gx * 14, gy: gy * 14, age: 0, life: rand(0.6, 1.1), size: rand(0.08, 0.16), color, square: true });
      }
    }
    if (ev.checkpoint) for (let i = 0; i < 12; i++) this.spark(r.x, r.y, rand(-3, 3), rand(-3, 3), "#00B26B");
    if (ev.finished) {
      for (let i = 0; i < 40; i++) {
        const a = rand(0, Math.PI * 2);
        const s = rand(2, 7);
        this.bits.push({ x: r.x, y: r.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, gx: gx * 6, gy: gy * 6, age: 0, life: rand(0.8, 1.5), size: rand(0.07, 0.13), color: ["#FFD400", "#FF5FA2", "#2E6BFF", "#00B26B"][i % 4], square: true });
      }
    }
  }

  private puff(x: number, y: number, vx: number, vy: number, color: string, gx: number, gy: number) {
    this.bits.push({ x, y, vx, vy, gx, gy, age: 0, life: rand(0.3, 0.5), size: rand(0.06, 0.12), color, square: false });
  }

  private spark(x: number, y: number, vx: number, vy: number, color: string) {
    this.bits.push({ x, y, vx, vy, gx: 0, gy: 0, age: 0, life: rand(0.3, 0.55), size: rand(0.05, 0.09), color, square: true });
  }

  draw(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    dpr: number,
    cam: Camera,
    t: number,
    me: { r: Runner; color: string } | null,
    ghosts: Ghost[]
  ) {
    const lv = this.lv;
    const now = performance.now() / 1000;
    const dt = this.lastT ? Math.min(0.05, now - this.lastT) : 0;
    this.lastT = now;
    this.shake = Math.max(0, this.shake - dt * 1.8);
    this.squash *= Math.max(0, 1 - dt * 9);
    this.zoom = Math.max(0, this.zoom - dt);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.void;
    ctx.fillRect(0, 0, w, h);

    // Background: flat shapes in three depths, turning with the camera, sliding slower than the level.
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(cam.angle);
    for (const s of BACK) {
      const k = DEPTH_K[s.depth];
      const sc = cam.scale * (0.6 + k);
      const x = (s.x - cam.x * k) * sc * 0.35;
      const y = (s.y - cam.y * k) * sc * 0.35;
      ctx.fillStyle = DEPTH_COLOR[s.depth];
      ctx.beginPath();
      if (s.kind === "circle") ctx.arc(x, y, s.r * sc * 0.35, 0, Math.PI * 2);
      else {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(s.tilt);
        ctx.roundRect(-s.r * sc * 0.5, -s.r * sc * 0.12, s.r * sc, s.r * sc * 0.24, s.r * sc * 0.12);
        ctx.restore();
      }
      ctx.fill();
    }
    ctx.restore();

    ctx.save();
    const sh = this.shake * this.shake * cam.scale * 0.5;
    ctx.translate(w / 2 + (Math.random() - 0.5) * sh, h / 2 + (Math.random() - 0.5) * sh);
    ctx.rotate(cam.angle);
    ctx.scale(cam.scale, cam.scale);
    ctx.translate(-cam.x, -cam.y);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.still, 0, 0, lv.w, lv.h);

    // Gravity tiles: two chevrons sliding the way they pull.
    ctx.fillStyle = C.grav;
    for (const g of this.gravTiles) {
      const [dx, dy] = DIR_VEC[g.d];
      for (let k = 0; k < 2; k++) {
        const f = ((t * 1.4 + k * 0.5) % 1) - 0.5;
        ctx.globalAlpha = 1 - Math.abs(f) * 1.6;
        arrow(ctx, g.x + 0.5 + dx * f * 0.6, g.y + 0.5 + dy * f * 0.6, g.d, 0.22);
      }
    }
    ctx.globalAlpha = 1;

    // The goal: turning rays behind a waving checkered flag.
    for (const g of this.goals) {
      const cx = g.x + 0.5;
      const cy = g.y + 0.5;
      ctx.fillStyle = "rgba(255,212,0,0.16)";
      for (let k = 0; k < 8; k++) {
        const a = t * 0.8 + (k * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, 1.3, a, a + 0.22);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(g.x + 0.2, g.y + 0.1, 0.08, 0.85);
      const s = 0.14;
      for (let r = 0; r < 3; r++)
        for (let c = 0; c < 4; c++) {
          const wave = Math.sin(t * 6 - c * 0.9) * 0.04 * (c / 3);
          ctx.fillStyle = (r + c) % 2 ? C.goal : "#111111";
          ctx.fillRect(g.x + 0.28 + c * s, g.y + 0.12 + r * s + wave, s + 0.005, s + 0.005);
        }
    }

    // Checkpoints (lit when it's mine).
    for (let y = 0; y < lv.h; y++)
      for (let x = 0; x < lv.w; x++) {
        if (lv.rows[y][x] !== TILE.checkpoint) continue;
        const on = !!me && me.r.cp.x === x + 0.5 && me.r.cp.y === y + 0.5;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(x + 0.45, y + 0.12, 0.07, 0.8);
        ctx.fillStyle = on ? C.cpOn : C.cp;
        const wave = on ? Math.sin(t * 7) * 0.04 : 0;
        ctx.beginPath();
        ctx.moveTo(x + 0.52, y + 0.12);
        ctx.lineTo(x + 0.9, y + 0.27 + wave);
        ctx.lineTo(x + 0.52, y + 0.42);
        ctx.fill();
      }

    // Crumbling blocks, as I see them.
    for (const idx of lv.crumbles) {
      const x = idx % lv.w;
      const y = (idx - x) / lv.w;
      const at = me?.r.crumble[idx];
      const since = at === undefined || at < 0 ? -1 : t - at;
      const gone = since >= 0.45 && since < 0.45 + 3;
      if (gone) {
        ctx.strokeStyle = "rgba(154,107,67,0.35)";
        ctx.setLineDash([0.12, 0.1]);
        ctx.lineWidth = 0.04;
        ctx.strokeRect(x + 0.08, y + 0.08, 0.84, 0.84);
        ctx.setLineDash([]);
        continue;
      }
      const shake = since >= 0 && since < 0.45 ? Math.sin(t * 90) * 0.04 : 0;
      ctx.fillStyle = C.crumble;
      ctx.beginPath();
      ctx.roundRect(x + 0.03 + shake, y + 0.03, 0.94, 0.94, 0.08);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.fillRect(x + 0.08 + shake, y + 0.06, 0.84, 0.08);
      ctx.strokeStyle = C.crumbleLine;
      ctx.lineWidth = 0.05;
      ctx.beginPath();
      ctx.moveTo(x + 0.2 + shake, y + 0.3);
      ctx.lineTo(x + 0.45 + shake, y + 0.55);
      ctx.lineTo(x + 0.4 + shake, y + 0.85);
      ctx.moveTo(x + 0.45 + shake, y + 0.55);
      ctx.lineTo(x + 0.8 + shake, y + 0.45);
      ctx.stroke();
    }

    // Moving platforms.
    for (const m of lv.movers ?? []) {
      const p = moverAt(m, t);
      ctx.fillStyle = C.mover;
      ctx.beginPath();
      ctx.roundRect(p.x, p.y, m.w, m.h, 0.1);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      ctx.fillRect(p.x + 0.06, p.y + 0.04, m.w - 0.12, 0.07);
      ctx.fillStyle = C.moverDark;
      for (let k = 0.25; k < m.w; k += 0.5) ctx.fillRect(p.x + k, p.y + m.h * 0.4, 0.18, m.h * 0.3);
    }

    for (const gh of ghosts) drawTalo(ctx, { x: gh.x, y: gh.y, g: gh.g, face: gh.face, color: gh.color, alpha: gh.dead ? 0.15 : 0.5, t, dead: gh.dead });

    if (me) {
      const r = me.r;
      // The trail: recent spots, kept while moving fast or right after a turn.
      const speed = Math.hypot(r.vx, r.vy);
      this.trail.push({ x: r.x, y: r.y, age: 0 });
      for (const p of this.trail) p.age += dt;
      this.trail = this.trail.filter((p) => p.age < 0.18).slice(-10);
      if ((speed > 9 || this.zoom > 0) && r.dead === 0) {
        for (const p of this.trail) {
          ctx.globalAlpha = 0.25 * (1 - p.age / 0.18);
          ctx.fillStyle = me.color;
          ctx.beginPath();
          ctx.roundRect(p.x - HALF * 0.8, p.y - HALF * 0.8, HALF * 1.6, HALF * 1.6, HALF * 0.5);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      // Feet step while walking on a floor.
      const [gx, gy] = DIR_VEC[r.g];
      const along = Math.abs(r.vx * gy - r.vy * gx);
      if (r.grounded && along > 0.5) this.walk += dt * along * 2.2;
      drawTalo(ctx, {
        x: r.x,
        y: r.y,
        g: r.g,
        face: r.face,
        color: me.color,
        alpha: r.dead > 0 ? 0.25 : 1,
        t,
        charged: r.charge,
        squash: this.squash,
        walk: r.grounded ? this.walk : -1,
        dead: r.dead > 0,
      });
    }

    // Particles.
    this.bits = this.bits.filter((b) => {
      b.age += dt;
      if (b.age >= b.life) return false;
      b.vx += b.gx * dt;
      b.vy += b.gy * dt;
      b.vx *= 1 - dt * 1.5;
      b.vy *= 1 - dt * 1.5;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      const k = 1 - b.age / b.life;
      ctx.globalAlpha = Math.min(1, k * 2);
      ctx.fillStyle = b.color;
      const s = b.size * (b.square ? 1 : 0.6 + (1 - k));
      if (b.square) ctx.fillRect(b.x - s / 2, b.y - s / 2, s, s);
      else {
        ctx.beginPath();
        ctx.arc(b.x, b.y, s, 0, Math.PI * 2);
        ctx.fill();
      }
      return true;
    });
    ctx.globalAlpha = 1;
    ctx.restore();

    // Ghosts' names, upright on screen.
    ctx.font = "600 12px system-ui, sans-serif";
    ctx.textAlign = "center";
    const cos = Math.cos(cam.angle);
    const sin = Math.sin(cam.angle);
    for (const gh of ghosts) {
      const dx = gh.x - cam.x;
      const dy = gh.y - cam.y;
      const sx = w / 2 + (dx * cos - dy * sin) * cam.scale;
      const sy = h / 2 + (dx * sin + dy * cos) * cam.scale - cam.scale * 0.7;
      if (sx < -40 || sy < -20 || sx > w + 40 || sy > h + 20) continue;
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      const tw = ctx.measureText(gh.name).width + 10;
      ctx.fillRect(sx - tw / 2, sy - 13, tw, 17);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(gh.name, sx, sy);
    }
  }
}

/** A talo: rounded square in the player's color, eyes looking where it walks, feet toward its gravity. */
function drawTalo(
  ctx: CanvasRenderingContext2D,
  o: { x: number; y: number; g: Dir; face: -1 | 1; color: string; alpha: number; t: number; charged?: boolean; squash?: number; walk?: number; dead?: boolean },
) {
  const { t, face } = o;
  ctx.save();
  ctx.globalAlpha = o.alpha;
  ctx.translate(o.x, o.y);
  ctx.rotate(-DIR_ANGLE[o.g]);
  const s = HALF;
  // Squash/stretch around the feet (local +y is toward the floor).
  const q = o.squash ?? 0;
  const sy = 1 + q;
  const sx = 1 - q * 0.6;
  ctx.translate(0, s);
  ctx.scale(sx, sy);
  ctx.translate(0, -s);

  // Feet: two dark ovals, stepping while walking.
  if (o.walk !== undefined && o.walk >= 0) {
    ctx.fillStyle = "#111111";
    for (const k of [-1, 1]) {
      const lift = Math.max(0, Math.sin(o.walk * 6 + (k > 0 ? Math.PI : 0))) * 0.06;
      ctx.beginPath();
      ctx.ellipse(k * s * 0.45, s - lift + 0.02, s * 0.28, s * 0.14, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.fillStyle = o.color;
  ctx.beginPath();
  ctx.roundRect(-s, -s, s * 2, s * 2, s * 0.55);
  ctx.fill();
  // A lighter cheek band on top: a bit of volume without gradients.
  ctx.fillStyle = "rgba(255,255,255,0.16)";
  ctx.beginPath();
  ctx.roundRect(-s * 0.7, -s * 0.88, s * 1.4, s * 0.28, s * 0.14);
  ctx.fill();
  // The gravity charge: a small yellow dot on top while it's available.
  if (o.charged) {
    ctx.fillStyle = "#FFD400";
    ctx.beginPath();
    ctx.arc(0, -s - 0.12, 0.07 + Math.sin(t * 6) * 0.01, 0, Math.PI * 2);
    ctx.fill();
  }
  if (o.dead) {
    ctx.strokeStyle = "#111111";
    ctx.lineWidth = 0.045;
    ctx.lineCap = "round";
    for (const ex of [-0.13, 0.13]) {
      ctx.beginPath();
      ctx.moveTo(ex - 0.06, -0.12);
      ctx.lineTo(ex + 0.06, 0);
      ctx.moveTo(ex + 0.06, -0.12);
      ctx.lineTo(ex - 0.06, 0);
      ctx.stroke();
    }
  } else {
    const blink = Math.floor(t * 10) % 37 === 0;
    for (const ex of [-0.13, 0.13]) {
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.ellipse(ex + face * 0.06, -0.06, 0.1, blink ? 0.02 : 0.11, 0, 0, Math.PI * 2);
      ctx.fill();
      if (!blink) {
        ctx.fillStyle = "#111111";
        ctx.beginPath();
        ctx.arc(ex + face * 0.1, -0.05 + q * 0.08, 0.05, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}
