import { tvDpr, tvModeOn } from "@/lib/tvMode";
import { BODY_R, FALL_TIME, ISLAND_R } from "./empujones";

/**
 * Empujones' big-screen drawing: the island seen from above on flat water,
 * the talos (flat bodies with eyes, like the brand's), splashes and bumps.
 * Plain 2D canvas, flat colors (no gradients or glows).
 */

const WATER = "#2D5BFF";
const WATER_LINE = "rgba(255,255,255,0.22)";
const CLIFF = "#C9A25B";
const SAND = "#F4D58D";
const GRASS = "#3DBE6E";
const GRASS_LINE = "rgba(17,17,17,0.08)";
const INK = "#111111";
const WARN = "#FF5FA2";
const SHALLOW = "#4F7BFF";
const CLIFF_DARK = "#A88444";

/** The coast's wobble (×radius): a small, fixed bump pattern so the island isn't a perfect circle. */
const coast = (a: number) => 1 + 0.018 * Math.sin(5 * a + 1.3) + 0.012 * Math.sin(9 * a + 0.4) + 0.008 * Math.sin(14 * a + 2.1);

/** Fixed scenery on the grass, in island units: tufts and flowers (drawn while the grass reaches them). */
const SCENERY = Array.from({ length: 70 }, (_, i) => {
  const h = (n: number) => {
    const v = Math.sin(i * 91.7 + n * 47.3) * 43758.5453;
    return v - Math.floor(v);
  };
  const r = Math.sqrt(h(1)) * (ISLAND_R - 0.6);
  const a = h(2) * Math.PI * 2;
  return { x: Math.cos(a) * r, y: Math.sin(a) * r, r, flower: h(3) < 0.35, color: ["#FFFFFF", "#FFD400", "#FF5FA2"][Math.floor(h(4) * 3)] };
});
/** Cracks on the sand, at fixed angles, that open as the island shrinks. */
const CRACKS = Array.from({ length: 9 }, (_, i) => ({ a: i * 0.698 + Math.sin(i * 3.1) * 0.3, bend: Math.sin(i * 7.7) * 0.4 }));

function islandPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, phase = 0) {
  ctx.beginPath();
  for (let i = 0; i <= 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const r = R * coast(a + phase);
    if (i === 0) ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    else ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  ctx.closePath();
}

export interface DrawBody {
  id: string;
  x: number;
  y: number;
  face: number;
  color: string;
  name: string;
  bracing: boolean;
  dashing: boolean;
  stunned: boolean;
  /** Seconds since it went over the edge (0 = on the island). */
  falling: number;
  out: boolean;
  /** Not connected: drawn faded. */
  away?: boolean;
  /** Mine (on a phone that shows the island): a yellow tag and an arrow over it. */
  me?: boolean;
}

interface Particle {
  kind: "splash" | "drop" | "crumb" | "star";
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
}

export class IslandPainter {
  private ctx: CanvasRenderingContext2D;
  private parts: Particle[] = [];
  private time = 0;
  private lastRadius = ISLAND_R;
  private crumbAcc = 0;
  private font = "system-ui, sans-serif";
  /** Where the talos were last frame (eased "trail" behind a dash). */
  private trails = new Map<string, { x: number; y: number }[]>();

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
    try {
      this.font = getComputedStyle(document.body).fontFamily || this.font;
    } catch {
      // Keep the fallback.
    }
  }

  splash(x: number, y: number, color: string) {
    this.parts.push({ kind: "splash", x, y, vx: 0, vy: 0, age: 0, life: 1, size: 1, color });
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 2 + Math.random() * 3;
      this.parts.push({ kind: "drop", x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, age: 0, life: 0.6 + Math.random() * 0.3, size: 0.12 + Math.random() * 0.1, color: "#FFFFFF" });
    }
  }

  bump(x: number, y: number, strong: boolean) {
    const n = strong ? 8 : 3;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = (strong ? 4 : 2) + Math.random() * 2;
      this.parts.push({ kind: "star", x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, age: 0, life: 0.35 + Math.random() * 0.2, size: strong ? 0.22 : 0.14, color: "#FFD400" });
    }
  }

  /** Back to a whole island and no particles (a new round). */
  reset() {
    this.parts = [];
    this.trails.clear();
    this.lastRadius = ISLAND_R;
  }

  draw(bodies: DrawBody[], radius: number, warn: boolean, dt: number) {
    const { canvas, ctx } = this;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const base = Math.min(2, window.devicePixelRatio || 1);
    // Modo TV: within the TV's pixel budget, scaled up by the browser.
    const dpr = tvModeOn() ? tvDpr(base, w, h) : base;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    this.time += dt;
    const t = this.time;
    // The whole island fits, with room for the names and splashes around it.
    const k = Math.min(w, h * 0.94) / (2 * (ISLAND_R + 2.2));
    const cx = w / 2;
    const cy = h * 0.54;
    const sx = (x: number) => cx + x * k;
    const sy = (y: number) => cy + y * k;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Water, with ripples moving out from the island.
    ctx.fillStyle = WATER;
    ctx.fillRect(0, 0, w, h);
    ctx.lineWidth = Math.max(1.5, k * 0.06);
    for (let i = 0; i < 4; i++) {
      const p = (t * 0.25 + i / 4) % 1;
      ctx.strokeStyle = `rgba(255,255,255,${0.28 * (1 - p)})`;
      ctx.beginPath();
      ctx.arc(cx, cy, (Math.max(radius, 0.5) + 0.4 + p * 4.5) * k, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.strokeStyle = WATER_LINE;
    ctx.lineWidth = Math.max(1.5, k * 0.05);
    for (let i = 0; i < 26; i++) {
      // Little wave marks spread over the water, drifting.
      const a = i * 2.39996;
      const r = ISLAND_R + 1 + ((i * 37) % 11) * 0.9;
      const x = sx(Math.cos(a) * r + Math.sin(t * 0.5 + i) * 0.3);
      const y = sy(Math.sin(a) * r);
      ctx.beginPath();
      ctx.moveTo(x - k * 0.35, y);
      ctx.quadraticCurveTo(x, y - k * 0.22, x + k * 0.35, y);
      ctx.stroke();
    }

    // Bits of the edge crumble into the water while it shrinks.
    if (radius < this.lastRadius - 1e-4 && radius > 0) {
      this.crumbAcc += dt;
      while (this.crumbAcc > 0.035) {
        this.crumbAcc -= 0.035;
        const a = Math.random() * Math.PI * 2;
        const r = radius + 0.1;
        this.parts.push({ kind: "crumb", x: Math.cos(a) * r, y: Math.sin(a) * r, vx: Math.cos(a) * 0.8, vy: Math.sin(a) * 0.8, age: 0, life: 0.7, size: 0.18 + Math.random() * 0.2, color: Math.random() < 0.5 ? SAND : CLIFF });
      }
    }
    this.lastRadius = radius;

    // The island: shallow water around it, foam, a layered cliff, sand, grass with tufts and flowers.
    if (radius > 0.05) {
      const R = radius * k;
      ctx.fillStyle = SHALLOW;
      islandPath(ctx, cx, cy + k * 0.2, R + k * 0.9, 0.3);
      ctx.fill();
      // Foam: a dashed white line hugging the coast, crawling around.
      ctx.strokeStyle = "rgba(255,255,255,0.75)";
      ctx.lineWidth = Math.max(2, k * 0.09);
      ctx.setLineDash([k * 0.5, k * 0.35]);
      ctx.lineDashOffset = -t * k * 0.6;
      islandPath(ctx, cx, cy + k * 0.3, R + k * (0.22 + Math.sin(t * 2) * 0.05));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = CLIFF_DARK;
      islandPath(ctx, cx, cy + k * 0.42, R);
      ctx.fill();
      ctx.fillStyle = CLIFF;
      islandPath(ctx, cx, cy + k * 0.22, R);
      ctx.fill();
      ctx.fillStyle = warn && Math.floor(t * 4) % 2 === 0 ? WARN : SAND;
      islandPath(ctx, cx, cy, R);
      ctx.fill();
      // Cracks open on the sand once it starts shrinking.
      const shrink = Math.min(1, Math.max(0, (ISLAND_R - radius) / (ISLAND_R * 0.5)));
      if (shrink > 0) {
        ctx.strokeStyle = "rgba(120,84,30,0.55)";
        ctx.lineWidth = Math.max(1.2, k * 0.05);
        ctx.lineCap = "round";
        for (const c of CRACKS) {
          const len = k * (0.25 + shrink * 0.6);
          const x0 = cx + Math.cos(c.a) * R * coast(c.a);
          const y0 = cy + Math.sin(c.a) * R * coast(c.a);
          const ia = c.a + Math.PI;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x0 + Math.cos(ia + c.bend) * len * 0.5, y0 + Math.sin(ia + c.bend) * len * 0.5);
          ctx.lineTo(x0 + Math.cos(ia - c.bend) * len, y0 + Math.sin(ia - c.bend) * len);
          ctx.stroke();
        }
      }
      const grassR = Math.max(0, R - k * 0.45);
      if (grassR > 0) {
        ctx.fillStyle = GRASS;
        islandPath(ctx, cx, cy, grassR, 1.7);
        ctx.fill();
        ctx.strokeStyle = GRASS_LINE;
        ctx.lineWidth = Math.max(1, k * 0.05);
        for (let r = 2.2; r * k < grassR; r += 2.2) {
          ctx.beginPath();
          ctx.arc(cx, cy, r * k, 0, Math.PI * 2);
          ctx.stroke();
        }
        // Tufts and flowers, only where the grass still reaches.
        const reach = grassR / k - 0.25;
        for (const sc of SCENERY) {
          if (sc.r > reach) continue;
          const x = sx(sc.x);
          const y = sy(sc.y);
          if (sc.flower) {
            ctx.fillStyle = sc.color;
            for (let p = 0; p < 4; p++) {
              ctx.beginPath();
              ctx.arc(x + Math.cos(p * 1.57) * k * 0.07, y + Math.sin(p * 1.57) * k * 0.07, k * 0.055, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.fillStyle = "#FF7A1A";
            ctx.beginPath();
            ctx.arc(x, y, k * 0.04, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.strokeStyle = "#2E9A57";
            ctx.lineWidth = Math.max(1, k * 0.04);
            const sway = Math.sin(t * 2 + sc.x) * k * 0.03;
            ctx.beginPath();
            ctx.moveTo(x - k * 0.1, y);
            ctx.lineTo(x - k * 0.05 + sway, y - k * 0.16);
            ctx.moveTo(x, y);
            ctx.lineTo(x + sway, y - k * 0.2);
            ctx.moveTo(x + k * 0.1, y);
            ctx.lineTo(x + k * 0.06 + sway, y - k * 0.15);
            ctx.stroke();
          }
        }
      }
      ctx.fillStyle = "rgba(17,17,17,0.12)";
      ctx.beginPath();
      ctx.arc(cx, cy, k * 0.25, 0, Math.PI * 2);
      ctx.fill();
    }

    // Particles under the talos (splashes, crumbs), stars over them.
    this.parts = this.parts.filter((p) => (p.age += dt) < p.life);
    for (const p of this.parts) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.92;
      p.vy *= 0.92;
    }
    const fade = (p: Particle) => 1 - p.age / p.life;
    for (const p of this.parts) {
      if (p.kind === "splash") {
        const q = p.age / p.life;
        ctx.strokeStyle = `rgba(255,255,255,${0.9 * (1 - q)})`;
        ctx.lineWidth = Math.max(2, k * 0.12 * (1 - q));
        for (const m of [1, 0.55]) {
          ctx.beginPath();
          ctx.ellipse(sx(p.x), sy(p.y), (0.3 + q * 1.8 * m) * k, (0.3 + q * 1.8 * m) * k * 0.8, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (p.kind === "drop" || p.kind === "crumb") {
        ctx.globalAlpha = fade(p);
        ctx.fillStyle = p.color;
        const s = p.size * k * (p.kind === "crumb" ? fade(p) : 1);
        ctx.fillRect(sx(p.x) - s / 2, sy(p.y) - s / 2, s, s);
        ctx.globalAlpha = 1;
      }
    }

    // Talos: the fallen sink under the rest, so draw them first; higher on screen first.
    const order = [...bodies].filter((b) => !b.out).sort((a, b) => (b.falling > 0 ? 1 : 0) - (a.falling > 0 ? 1 : 0) || a.y - b.y);
    for (const b of order) this.drawTalo(b, sx(b.x), sy(b.y), k, t);

    for (const p of this.parts) {
      if (p.kind !== "star") continue;
      ctx.globalAlpha = fade(p);
      ctx.fillStyle = p.color;
      star(ctx, sx(p.x), sy(p.y), p.size * k);
      ctx.globalAlpha = 1;
    }

    // Names over everyone still in.
    const fontPx = Math.max(13, Math.min(26, k * 0.42));
    ctx.font = `700 ${fontPx}px ${this.font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const b of order) {
      if (b.falling > 0) continue;
      const x = sx(b.x);
      const y = sy(b.y) - BODY_R * k - fontPx * 0.95;
      const tw = ctx.measureText(b.name).width + fontPx * 0.9;
      ctx.globalAlpha = b.away ? 0.55 : 1;
      ctx.fillStyle = b.me ? "#FFD400" : "rgba(17,17,17,0.78)";
      roundRect(ctx, x - tw / 2, y - fontPx * 0.72, tw, fontPx * 1.44, fontPx * 0.72);
      ctx.fill();
      ctx.fillStyle = b.me ? "#111111" : "#FFFFFF";
      ctx.fillText(b.name, x, y + 1);
      if (b.me) {
        // A little bobbing arrow over the tag.
        const ay = y - fontPx * 1.25 + Math.sin(t * 6) * fontPx * 0.15;
        ctx.fillStyle = "#FFD400";
        ctx.beginPath();
        ctx.moveTo(x - fontPx * 0.45, ay - fontPx * 0.5);
        ctx.lineTo(x + fontPx * 0.45, ay - fontPx * 0.5);
        ctx.lineTo(x, ay);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  private drawTalo(b: DrawBody, x: number, y: number, k: number, t: number) {
    const { ctx } = this;
    const fall = b.falling > 0 ? Math.min(1, b.falling / FALL_TIME) : 0;
    const scale = 1 - fall * 0.75;
    let r = BODY_R * k * scale;
    if (b.bracing) r *= 1.08;

    // Dash trail: a few faded copies behind.
    const trail = this.trails.get(b.id) ?? [];
    if (b.dashing) trail.unshift({ x, y });
    else trail.length = Math.max(0, trail.length - 1);
    trail.length = Math.min(trail.length, 5);
    this.trails.set(b.id, trail);
    trail.forEach((p, i) => {
      if (i === 0) return;
      ctx.globalAlpha = 0.25 * (1 - i / trail.length);
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * (1 - i * 0.08), 0, Math.PI * 2);
      ctx.fill();
    });
    // Speed lines behind a dash.
    if (b.dashing && trail.length > 1) {
      const tail = trail[trail.length - 1];
      const dx = x - tail.x;
      const dy = y - tail.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      ctx.strokeStyle = "rgba(255,255,255,0.7)";
      ctx.lineWidth = Math.max(1.5, r * 0.08);
      ctx.lineCap = "round";
      for (const o of [-0.6, 0, 0.6]) {
        ctx.beginPath();
        ctx.moveTo(x - (dx / len) * r * 1.1 + nx * r * o, y - (dy / len) * r * 1.1 + ny * r * o);
        ctx.lineTo(x - (dx / len) * r * 2.4 + nx * r * o, y - (dy / len) * r * 2.4 + ny * r * o);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = b.away ? 0.6 : 1 - fall * 0.5;

    // Shadow on the ground (not while falling).
    if (!fall) {
      ctx.fillStyle = "rgba(17,17,17,0.22)";
      ctx.beginPath();
      ctx.ellipse(x, y + r * 0.55, r * 0.95, r * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Body, a bit squashed when bracing, wobbling when stunned.
    const wob = b.stunned ? Math.sin(t * 40) * 0.08 : 0;
    const rx = r * (b.bracing ? 1.12 : 1 + wob);
    const ry = r * (b.bracing ? 0.9 : 1 - wob);
    ctx.fillStyle = b.color;
    ctx.strokeStyle = INK;
    ctx.lineWidth = Math.max(2, r * (b.bracing ? 0.2 : 0.11));
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Eyes looking where it's going (scared while falling, dizzy when stunned).
    const fx = Math.cos(b.face);
    const fy = Math.sin(b.face);
    const er = r * 0.27;
    // Side by side like the brand's talos, nudged toward where it's going.
    const ex = x + fx * r * 0.22;
    const ey = y - r * 0.16 + fy * r * 0.16;
    for (const side of [-1, 1]) {
      const cxE = ex + side * er * 1.15;
      const cyE = ey;
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(cxE, cyE, er, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = INK;
      if (b.stunned) {
        const a = t * 14 * side;
        ctx.beginPath();
        ctx.arc(cxE + Math.cos(a) * er * 0.4, cyE + Math.sin(a) * er * 0.4, er * 0.4, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const look = fall ? 0 : 0.42;
        ctx.beginPath();
        ctx.arc(cxE + fx * er * look, cyE + fy * er * look, er * (fall ? 0.3 : 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Bracing: a frown of effort; falling: an "O".
    if (b.bracing || fall) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(1.5, r * 0.1);
      const mx = x + fx * r * 0.22;
      const my = y + r * 0.32 + fy * r * 0.12;
      ctx.beginPath();
      if (fall) ctx.arc(mx, my, r * 0.14, 0, Math.PI * 2);
      else {
        ctx.moveTo(mx - r * 0.2, my);
        ctx.lineTo(mx + r * 0.2, my);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}

function star(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const r = i % 2 ? s * 0.4 : s;
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
