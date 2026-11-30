/**
 * Canvas features newer than some TVs' browsers (Tizen and webOS ship old
 * Chromiums): `roundRect` arrived in Chrome 99 / Safari 16. Without it, drawing
 * a name tag throws, and a game loop that throws stops drawing — the TV looks
 * frozen as soon as someone joins. Imported for its side effect by the modules
 * that draw tags.
 */
type Radii = number | DOMPointInit | (number | DOMPointInit)[];

function corner(r: number | DOMPointInit | undefined): number {
  if (typeof r === "number") return r;
  return r?.x ?? 0;
}

function polyRoundRect(this: CanvasPath, x: number, y: number, w: number, h: number, radii: Radii = 0) {
  const list = Array.isArray(radii) ? radii : [radii];
  // CSS-like shorthand: 1 → all, 2 → (tl+br, tr+bl), 3 → (tl, tr+bl, br), 4 → each.
  const [a, b = a, c = a, d = b] = list.map(corner);
  let tl = a, tr = b, br = c, bl = d;
  if (list.length === 2) [tl, tr, br, bl] = [a, b, a, b];
  else if (list.length === 3) [tl, tr, br, bl] = [a, b, c, b];
  const k = Math.min(1, Math.abs(w) / Math.max(1e-6, tl + tr, bl + br), Math.abs(h) / Math.max(1e-6, tl + bl, tr + br));
  [tl, tr, br, bl] = [tl * k, tr * k, br * k, bl * k];
  this.moveTo(x + tl, y);
  this.lineTo(x + w - tr, y);
  this.arcTo(x + w, y, x + w, y + tr, tr);
  this.lineTo(x + w, y + h - br);
  this.arcTo(x + w, y + h, x + w - br, y + h, br);
  this.lineTo(x + bl, y + h);
  this.arcTo(x, y + h, x, y + h - bl, bl);
  this.lineTo(x, y + tl);
  this.arcTo(x, y, x + tl, y, tl);
  this.closePath();
}

if (typeof window !== "undefined") {
  for (const C of [window.CanvasRenderingContext2D, window.Path2D, (window as { OffscreenCanvasRenderingContext2D?: { prototype: CanvasPath } }).OffscreenCanvasRenderingContext2D]) {
    const proto = C?.prototype as (CanvasPath & { roundRect?: unknown }) | undefined;
    if (proto && typeof proto.roundRect !== "function") proto.roundRect = polyRoundRect;
  }
}

export {};
