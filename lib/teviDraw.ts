import { taloShape } from "./talos";
import { isRect, sightPolygon, spotHalf, type FloorKind, type SpotKind, type TeviMap } from "./teviMap";
import type { FrameView, PrintDraw, TaloDraw } from "./teviView";

/**
 * ¡Te vi, Talo! flat, seen from above (the light mode for modest phones and
 * the fallback without WebGL): the same `FrameView` as the 3D scene, with the
 * same fog (the sight polygon), drawn on a 2D canvas.
 */

const KIND_COLOR: Record<SpotKind, [string, string]> = {
  caja: ["#C8925A", "#A87440"],
  cofre: ["#FF5FA2", "#FFD400"],
  regalo: ["#2D5BFF", "#FFD400"],
  cesto: ["#D9A55B", "#B4823F"],
  tambor: ["#FF7A1A", "#FFFFFF"],
  casita: ["#FFF1D6", "#8A4DFF"],
  barril: ["#2D5BFF", "#FFD400"],
  ropero: ["#E8A6C8", "#F4C3DB"],
  cama: ["#FFFFFF", "#8A4DFF"],
  mesa: ["#C98B54", "#F87171"],
  sillon: ["#00B26B", "#FFFFFF"],
  cortina: ["#8A4DFF", "#C4B5FD"],
  perchero: ["#94A3B8", "#FF5FA2"],
  alfombra: ["#FF7A1A", "#FFD400"],
  ropa: ["#FF5FA2", "#2D5BFF"],
  planta: ["#2F9E55", "#E07A4F"],
  banera: ["#F8FAFC", "#7DD3FC"],
  escenario: ["#6B4426", "#4A2E19"],
};

const FLOOR_COLOR: Record<FloorKind, [string, string]> = {
  madera: ["#E4BE8A", "rgba(120,80,40,0.25)"],
  baldosa: ["#DCE7EC", "rgba(120,140,150,0.4)"],
  moqueta: ["#C9B8EA", "rgba(80,60,120,0.12)"],
  cemento: ["#BCC3C9", "rgba(0,0,0,0.1)"],
  escenario: ["#8A5A3A", "rgba(40,20,10,0.3)"],
  alfombra: ["#B8323F", "rgba(255,212,0,0.2)"],
};

const HAT_COLOR: Record<string, string> = {
  gorro: "#2D5BFF",
  mono: "#FF5FA2",
  flor: "#FFFFFF",
  auriculares: "#111827",
  corona: "#FFD400",
  copa: "#111827",
  vikingo: "#94A3B8",
  helice: "#FF7A1A",
  aureola: "#FFE680",
};

export class Painter2D {
  private ctx: CanvasRenderingContext2D;
  private map: TeviMap;
  private base: HTMLCanvasElement;
  private fog: HTMLCanvasElement;
  private cam = { x: 0, y: 0, ready: false };
  private last = 0;

  constructor(ctx: CanvasRenderingContext2D, map: TeviMap) {
    this.ctx = ctx;
    this.map = map;
    this.base = this.paintBase();
    this.fog = document.createElement("canvas");
  }

  /** Floors, walls, shelves and furniture, once (24 px a meter). */
  private paintBase(): HTMLCanvasElement {
    const m = this.map;
    const S = 24;
    const c = document.createElement("canvas");
    c.width = m.w * S;
    c.height = m.h * S;
    const g = c.getContext("2d")!;
    g.scale(S, S);
    g.fillStyle = m.theme.bg;
    g.fillRect(0, 0, m.w, m.h);
    for (const f of m.floors) {
      const [fill, line] = FLOOR_COLOR[f.f];
      g.fillStyle = fill;
      g.fillRect(f.x, f.y, f.w, f.h);
      g.strokeStyle = line;
      g.lineWidth = 0.04;
      const step = f.f === "baldosa" ? 1 : 0.6;
      for (let y = f.y; y < f.y + f.h; y += step) {
        g.beginPath();
        g.moveTo(f.x, y);
        g.lineTo(f.x + f.w, y);
        g.stroke();
      }
      if (f.f === "baldosa")
        for (let x = f.x; x < f.x + f.w; x += 1) {
          g.beginPath();
          g.moveTo(x, f.y);
          g.lineTo(x, f.y + f.h);
          g.stroke();
        }
    }
    g.fillStyle = "#FF5FA2";
    g.beginPath();
    g.arc(m.start.x, m.start.y, 1.7, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "#FFD400";
    g.lineWidth = 0.18;
    g.beginPath();
    g.arc(m.start.x, m.start.y, 1.25, 0, Math.PI * 2);
    g.stroke();
    const toys = ["#FF5FA2", "#2D5BFF", "#00B26B", "#FF7A1A", "#8A4DFF", "#FFD400"];
    let n = 0;
    for (const s of m.walls) {
      if (s.kind === "pared") {
        g.fillStyle = m.theme.wall;
        g.fillRect(s.x, s.y, s.w, s.h);
        g.fillStyle = m.theme.trim;
        const long = s.w >= s.h;
        if (long) g.fillRect(s.x, s.y + s.h / 2 - 0.04, s.w, 0.08);
        else g.fillRect(s.x + s.w / 2 - 0.04, s.y, 0.08, s.h);
        continue;
      }
      if (s.kind === "mueble" || s.look === "lavarropas") {
        g.fillStyle = s.look === "lavarropas" ? "#F4F6F8" : s.look === "butacas" ? "#5B1A26" : s.look === "tarima" ? "#5E3A22" : "#C98B54";
        g.beginPath();
        g.roundRect(s.x, s.y, s.w, s.h, 0.1);
        g.fill();
        if (s.look === "lavarropas") {
          g.strokeStyle = "#7DD3FC";
          g.lineWidth = 0.08;
          const long = s.w >= s.h;
          const L = long ? s.w : s.h;
          for (let k = 0.5; k < L; k += 1) {
            g.beginPath();
            g.arc(long ? s.x + k : s.x + s.w / 2, long ? s.y + s.h / 2 : s.y + k, 0.25, 0, Math.PI * 2);
            g.stroke();
          }
        }
        continue;
      }
      g.fillStyle = "#8E5530";
      g.beginPath();
      g.roundRect(s.x - 0.05, s.y - 0.05, s.w + 0.1, s.h + 0.1, 0.12);
      g.fill();
      g.fillStyle = "#B9763F";
      g.beginPath();
      g.roundRect(s.x + 0.05, s.y + 0.05, s.w - 0.1, s.h - 0.1, 0.08);
      g.fill();
      const long = s.w >= s.h;
      const L = long ? s.w : s.h;
      for (let k = 0.35; k < L - 0.2; k += 0.5) {
        g.fillStyle = toys[n++ % toys.length];
        g.beginPath();
        g.arc(long ? s.x + k : s.x + s.w / 2, long ? s.y + s.h / 2 : s.y + k, 0.16, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.strokeStyle = m.theme.wall;
    g.lineWidth = 0.4;
    g.strokeRect(0.2, 0.2, m.w - 0.4, m.h - 0.4);
    return c;
  }

  draw(v: FrameView, w: number, h: number, dpr: number) {
    const ctx = this.ctx;
    const dt = this.last ? Math.min(0.1, v.time - this.last) : 0.016;
    this.last = v.time;
    const m = this.map;
    const across = v.reveal ? Math.min(m.w, m.h) * 0.95 : 15;
    const z = Math.min(w, h) / across;
    if (!this.cam.ready) this.cam = { x: v.focus.x, y: v.focus.y, ready: true };
    this.cam.x += (v.focus.x - this.cam.x) * Math.min(1, dt * 6);
    this.cam.y += (v.focus.y - this.cam.y) * Math.min(1, dt * 6);
    const clamp = (c: number, size: number, view: number) => (view >= size ? size / 2 : Math.max(view / 2, Math.min(size - view / 2, c)));
    const cx = clamp(this.cam.x, m.w, w / z);
    const cy = clamp(this.cam.y, m.h, h / z);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = m.theme.bg;
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(z, z);
    ctx.translate(-cx, -cy);
    ctx.drawImage(this.base, 0, 0, m.w, m.h);

    for (const p of v.prints) this.print(p);

    for (const b of v.boxes) {
      const c = m.containers[b.ci];
      const [body, accent] = KIND_COLOR[c.kind];
      const [hw, hh] = spotHalf(c);
      const wob = b.rustle ? Math.sin(v.time * 40) * 0.07 * b.rustle : 0;
      ctx.save();
      ctx.translate(c.x + wob, c.y);
      ctx.rotate(wob);
      if (b.special) {
        ctx.strokeStyle = "#FFD400";
        ctx.lineWidth = 0.12;
        ctx.globalAlpha = 0.6 + 0.4 * Math.sin(v.time * 4);
        ctx.beginPath();
        ctx.ellipse(0, 0, hw + 0.45, hh + 0.45, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      if (b.target || b.mine) {
        ctx.strokeStyle = b.mine ? "#22D3EE" : "#FFD400";
        ctx.lineWidth = 0.1;
        ctx.globalAlpha = b.target ? 0.7 + 0.3 * Math.sin(v.time * 8) : 1;
        ctx.beginPath();
        ctx.ellipse(0, 0, hw + 0.28, hh + 0.28, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = "rgba(0,0,0,0.18)";
      ctx.beginPath();
      ctx.ellipse(0.06, 0.1, hw, hh, 0, 0, Math.PI * 2);
      ctx.fill();
      this.spot(c.kind, hw, hh, body, accent, isRect(c), b.open, b.tell ? b.tellColor : "");
      if (b.special) {
        ctx.fillStyle = "#FFD400";
        this.star(0, -hh - 0.45 + Math.sin(v.time * 3) * 0.08, 0.22);
      }
      ctx.restore();
    }

    for (const s of v.stars) {
      ctx.globalAlpha = s.fade;
      ctx.fillStyle = "#FFD400";
      ctx.strokeStyle = "#B88A00";
      ctx.lineWidth = 0.05;
      this.star(s.x, s.y + Math.sin(v.time * 3 + s.x) * 0.06, 0.28, true);
      ctx.globalAlpha = 1;
    }

    if (v.sonar) {
      ctx.strokeStyle = `rgba(255,212,0,${Math.min(0.9, v.sonar.life * 1.4)})`;
      ctx.lineWidth = 0.14;
      ctx.setLineDash([0.4, 0.25]);
      ctx.beginPath();
      ctx.arc(v.sonar.x, v.sonar.y, v.sonar.r * (0.85 + 0.15 * Math.sin(v.time * 6)), 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Fog: dark everywhere outside the sight polygon.
    if (v.eye) {
      const fw = Math.ceil(w * dpr);
      const fh = Math.ceil(h * dpr);
      if (this.fog.width !== fw || this.fog.height !== fh) {
        this.fog.width = fw;
        this.fog.height = fh;
      }
      const f = this.fog.getContext("2d")!;
      f.setTransform(1, 0, 0, 1, 0, 0);
      f.globalCompositeOperation = "source-over";
      f.clearRect(0, 0, fw, fh);
      f.fillStyle = "rgba(11,8,22,0.66)";
      f.fillRect(0, 0, fw, fh);
      f.setTransform(dpr * z, 0, 0, dpr * z, dpr * (w / 2 - cx * z), dpr * (h / 2 - cy * z));
      f.globalCompositeOperation = "destination-out";
      f.beginPath();
      sightPolygon(m, v.eye.x, v.eye.y, v.eye.r, 120).forEach((p, i) => (i ? f.lineTo(p.x, p.y) : f.moveTo(p.x, p.y)));
      f.closePath();
      f.fill();
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.fog, 0, 0);
      ctx.restore();
    }

    for (const t of [...v.talos].sort((a, b) => a.y - b.y)) this.talo(t, v.time, z);
    ctx.restore();
  }

  private star(x: number, y: number, r: number, stroke = false) {
    const ctx = this.ctx;
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const rr = k % 2 ? r * 0.45 : r;
      const a = (k / 10) * Math.PI * 2 - Math.PI / 2;
      if (k) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      else ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fill();
    if (stroke) ctx.stroke();
  }

  private print(p: PrintDraw) {
    const ctx = this.ctx;
    ctx.save();
    const side = p.side ? 0.09 : -0.09;
    ctx.translate(p.x + Math.cos(p.a + Math.PI / 2) * side, p.y + Math.sin(p.a + Math.PI / 2) * side);
    ctx.rotate(p.a + Math.PI / 2);
    ctx.globalAlpha = 0.5 * p.life + 0.1;
    ctx.fillStyle = "#3B2A1A";
    if (p.style === "estrellas") this.star(0, 0, 0.12);
    else if (p.style === "corazones") {
      ctx.beginPath();
      ctx.arc(-0.04, -0.02, 0.05, 0, Math.PI * 2);
      ctx.arc(0.04, -0.02, 0.05, 0, Math.PI * 2);
      ctx.moveTo(-0.09, 0);
      ctx.lineTo(0, 0.1);
      ctx.lineTo(0.09, 0);
      ctx.fill();
    } else if (p.style === "zapatillas") {
      ctx.beginPath();
      ctx.ellipse(0, 0, 0.065, 0.14, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.ellipse(0, 0.02, 0.06, 0.075, 0, 0, Math.PI * 2);
      for (const [x, y] of [
        [-0.06, -0.08],
        [0, -0.1],
        [0.06, -0.08],
      ]) {
        ctx.moveTo(x + 0.03, y);
        ctx.arc(x, y, 0.03, 0, Math.PI * 2);
      }
      ctx.fill();
    }
    ctx.restore();
  }

  /** A spot from above, centered at the origin. */
  private spot(kind: SpotKind, hw: number, hh: number, body: string, accent: string, rect: boolean, open: number, tell: string) {
    const ctx = this.ctx;
    const r = Math.max(hw, hh);
    ctx.fillStyle = body;
    ctx.beginPath();
    if (rect) ctx.roundRect(-hw, -hh, hw * 2, hh * 2, 0.12);
    else if (kind === "cesto" || kind === "tambor" || kind === "barril" || kind === "planta" || kind === "alfombra" || kind === "ropa") ctx.ellipse(0, 0, hw, hh * (kind === "alfombra" ? 0.8 : 1), 0, 0, Math.PI * 2);
    else ctx.roundRect(-hw, -hh * 0.85, hw * 2, hh * 1.7, 0.12);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 0.08;
    switch (kind) {
      case "regalo":
        ctx.fillRect(-0.06, -hh * 0.85, 0.12, hh * 1.7);
        ctx.fillRect(-hw, -0.06, hw * 2, 0.12);
        break;
      case "tambor":
      case "barril":
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.7, 0, Math.PI * 2);
        ctx.stroke();
        break;
      case "cofre":
        ctx.fillRect(-hw, -0.05, hw * 2, 0.1);
        break;
      case "casita":
        ctx.beginPath();
        ctx.moveTo(-hw, -hh * 0.2);
        ctx.lineTo(0, -hh * 0.95);
        ctx.lineTo(hw, -hh * 0.2);
        ctx.fill();
        break;
      case "ropero":
        ctx.fillRect(-0.02, -hh * 0.85, 0.04, hh * 1.7);
        break;
      case "cama": {
        // Blanket and pillow.
        const alongX = hw >= hh;
        if (alongX) {
          ctx.fillRect(-hw * 0.4, -hh, hw * 1.4, hh * 2);
          ctx.fillStyle = "#F1F5F9";
          ctx.fillRect(-hw + 0.1, -hh * 0.6, 0.35, hh * 1.2);
        } else {
          ctx.fillRect(-hw, -hh * 0.4, hw * 2, hh * 1.4);
          ctx.fillStyle = "#F1F5F9";
          ctx.fillRect(-hw * 0.6, -hh + 0.1, hw * 1.2, 0.35);
        }
        break;
      }
      case "mesa":
        ctx.lineWidth = 0.1;
        ctx.strokeRect(-hw + 0.08, -hh + 0.08, hw * 2 - 0.16, hh * 2 - 0.16);
        break;
      case "sillon":
        ctx.fillRect(-hw, -hh, hw * 2, hh * 0.45);
        break;
      case "cortina":
      case "perchero":
        for (let k = -2; k <= 2; k++) ctx.fillRect(k * hw * 0.35 - 0.04, -hh * 0.7, 0.08, hh * 1.4);
        break;
      case "alfombra":
        ctx.beginPath();
        ctx.ellipse(0, 0, hw * 0.78, hh * 0.6, 0, 0, Math.PI * 2);
        ctx.stroke();
        break;
      case "ropa":
        for (let k = 0; k < 5; k++) {
          ctx.fillStyle = ["#FFD400", "#00B26B", "#FFFFFF", "#8A4DFF", "#2D5BFF"][k];
          ctx.beginPath();
          ctx.arc(Math.cos(k * 1.3) * r * 0.45, Math.sin(k * 1.3) * r * 0.45, r * 0.3, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      case "planta":
        for (let k = 0; k < 6; k++) {
          ctx.fillStyle = k % 2 ? "#3FBF6A" : "#2F9E55";
          ctx.beginPath();
          ctx.ellipse(Math.cos(k) * r * 0.5, Math.sin(k) * r * 0.5, r * 0.45, r * 0.25, k, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      case "banera":
        ctx.beginPath();
        ctx.roundRect(-hw + 0.12, -hh + 0.12, hw * 2 - 0.24, hh * 2 - 0.24, 0.3);
        ctx.fill();
        break;
      case "escenario":
        for (let k = -1; k <= 1; k++) ctx.fillRect(-hw, k * hh * 0.5 - 0.02, hw * 2, 0.04);
        break;
      default:
        ctx.fillRect(-hw, -0.04, hw * 2, 0.08);
    }
    // An open spot: a dark mouth.
    if (open > 0.02) {
      ctx.fillStyle = `rgba(20,14,30,${0.75 * open})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, hw * 0.7, hh * 0.6, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // What gives someone away up close.
    if (tell && open < 0.05) {
      ctx.fillStyle = tell;
      ctx.strokeStyle = "#111";
      ctx.lineWidth = 0.03;
      if (kind === "cortina" || kind === "perchero") {
        for (const sd of [-1, 1]) {
          ctx.beginPath();
          ctx.ellipse(sd * 0.12, hh + 0.08, 0.07, 0.1, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      } else if (kind === "alfombra" || kind === "ropa") {
        ctx.fillStyle = "rgba(255,255,255,0.35)";
        ctx.beginPath();
        ctx.ellipse(0, 0, r * 0.45, r * 0.35, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(hw * 0.9, -hh * 0.9, 0.2, Math.PI, 0);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  private talo(t: TaloDraw, time: number, z: number) {
    const ctx = this.ctx;
    const shape = taloShape(t.id);
    const R = 0.38;
    const hop = t.moving ? Math.abs(Math.sin(time * 11)) * 0.06 : 0;
    const pop = t.pop > 0 && t.pop < 1 ? Math.sin(t.pop * Math.PI) * 0.5 : 0;
    ctx.save();
    ctx.translate(t.x, t.y - hop - pop);
    ctx.globalAlpha = t.ghost ? 0.5 : 1;
    if (t.mood === "asustado") ctx.translate(Math.sin(time * 50) * 0.03, 0);
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.beginPath();
    ctx.ellipse(0, R * 0.9 + hop + pop, R * 0.9, R * 0.35, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = t.color;
    ctx.beginPath();
    if (shape === "dado") ctx.roundRect(-R, -R, R * 2, R * 2, R * 0.4);
    else if (shape === "tano" || shape === "sombra") ctx.roundRect(-R * 0.75, -R * 1.15, R * 1.5, R * 2.15, [R * 0.75, R * 0.75, R * 0.2, R * 0.2]);
    else if (shape === "mora") ctx.roundRect(-R * 1.15, -R * 0.8, R * 2.3, R * 1.7, [R, R, R * 0.2, R * 0.2]);
    else ctx.arc(0, 0, shape === "pipo" ? R * 0.85 : R, 0, Math.PI * 2);
    ctx.fill();
    if (t.seeker) {
      ctx.fillStyle = "#FFD400";
      ctx.beginPath();
      ctx.ellipse(0, -R * 0.85, R * 0.8, R * 0.35, 0, Math.PI, 0);
      ctx.fill();
      ctx.fillRect(-R * 0.1, -R * 0.9, R * 1.1, R * 0.16);
    } else if (t.hat !== "ninguno" && HAT_COLOR[t.hat]) {
      ctx.fillStyle = HAT_COLOR[t.hat];
      ctx.beginPath();
      if (t.hat === "corona") {
        ctx.moveTo(-R * 0.6, -R * 0.85);
        for (let k = 0; k <= 4; k++) ctx.lineTo(-R * 0.6 + k * R * 0.3, k % 2 ? -R * 1.05 : -R * 1.35);
        ctx.lineTo(R * 0.6, -R * 0.85);
      } else if (t.hat === "aureola") {
        ctx.ellipse(0, -R * 1.35, R * 0.55, R * 0.18, 0, 0, Math.PI * 2);
        ctx.lineWidth = 0.06;
        ctx.strokeStyle = HAT_COLOR.aureola;
        ctx.stroke();
      } else if (t.hat === "copa") {
        ctx.rect(-R * 0.4, -R * 1.6, R * 0.8, R * 0.75);
        ctx.rect(-R * 0.75, -R * 0.9, R * 1.5, R * 0.12);
      } else {
        ctx.ellipse(0, -R * 0.85, R * 0.75, R * 0.38, 0, Math.PI, 0);
      }
      if (t.hat !== "aureola") ctx.fill();
    }
    const lx = Math.cos(t.a) * 0.05;
    const ly = Math.sin(t.a) * 0.05;
    for (const sd of [-1, 1]) {
      const ex = sd * R * 0.36;
      const ey = -R * 0.15;
      ctx.strokeStyle = "#111";
      ctx.fillStyle = "#111";
      ctx.lineWidth = 0.05;
      if (t.mood === "atrapado") {
        ctx.beginPath();
        ctx.moveTo(ex - 0.07, ey - 0.07);
        ctx.lineTo(ex + 0.07, ey + 0.07);
        ctx.moveTo(ex + 0.07, ey - 0.07);
        ctx.lineTo(ex - 0.07, ey + 0.07);
        ctx.stroke();
      } else if (t.mood === "contento") {
        ctx.beginPath();
        ctx.arc(ex, ey + 0.03, 0.07, Math.PI, 0);
        ctx.stroke();
      } else if (t.mood === "contando") {
        ctx.beginPath();
        ctx.moveTo(ex - 0.07, ey);
        ctx.lineTo(ex + 0.07, ey);
        ctx.stroke();
      } else {
        const big = t.mood === "asustado" ? 1.3 : 1;
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(ex, ey, 0.1 * big, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#111";
        ctx.beginPath();
        ctx.arc(ex + lx, ey + ly, 0.05 * (t.mood === "asustado" ? 0.7 : 1), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (t.mood === "mareado" || t.mood === "atrapado") {
      ctx.fillStyle = "#FFD400";
      for (let k = 0; k < 3; k++) {
        const a = time * 5 + (k / 3) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * R * 0.8, -R * 1.25 + Math.sin(a) * 0.08, 0.07, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const label = t.me ? "Tú" : t.name;
    const fs = Math.max(0.26, 12 / z);
    ctx.font = `bold ${fs}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const tw = ctx.measureText(label).width + fs * 0.9;
    ctx.fillStyle = t.me ? "#FFD400" : t.seeker ? "#FF5FA2" : "rgba(17,17,17,0.78)";
    ctx.beginPath();
    ctx.roundRect(-tw / 2, -R * 1.75 - fs * 0.75, tw, fs * 1.45, fs * 0.7);
    ctx.fill();
    ctx.fillStyle = t.me || t.seeker ? "#111" : "#fff";
    ctx.fillText(label, 0, -R * 1.75);
    ctx.restore();
  }
}
