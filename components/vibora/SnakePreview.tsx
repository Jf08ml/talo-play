"use client";

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Painter, type Mood } from "@/lib/viboraDraw";
import type { ViboraScene } from "@/lib/vibora3d";
import { useViboraView } from "./view";
import { PROGRESS_EVENT, loadProgress, type SnakeLook, type ViboraProgress } from "@/lib/viboraProgress";
import { pushProgress, syncProgress } from "@/lib/viboraProgressSync";
import { useAccount } from "@/components/AccountProvider";

/**
 * Signed in with Google: brings the account's progress here once, then
 * sends every change up (a moment after it happens).
 */
export function useViboraAccountSync() {
  const { user } = useAccount();
  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let timer = 0;
    let ready = false;
    syncProgress(uid)
      .then(() => (ready = true))
      .catch(console.error);
    const changed = () => {
      if (!ready) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => pushProgress(uid, loadProgress()), 1200);
    };
    window.addEventListener(PROGRESS_EVENT, changed);
    return () => {
      window.removeEventListener(PROGRESS_EVENT, changed);
      if (timer) {
        window.clearTimeout(timer);
        pushProgress(uid, loadProgress());
      }
    };
  }, [uid]);
}

/** The saved progress, kept in sync with `storeProgress` (any tab of this page). */
export function useViboraProgress(): ViboraProgress | null {
  const raw = useSyncExternalStore(
    (cb) => {
      window.addEventListener(PROGRESS_EVENT, cb);
      window.addEventListener("storage", cb);
      return () => {
        window.removeEventListener(PROGRESS_EVENT, cb);
        window.removeEventListener("storage", cb);
      };
    },
    () => {
      try {
        return localStorage.getItem("vibora.progreso") ?? "{}";
      } catch {
        return "{}";
      }
    },
    () => ""
  );
  // `raw` is what changes; the parsed progress (with today's reset) comes from it.
  return useMemo(() => (raw === "" ? null : loadProgress()), [raw]);
}

/**
 * A snake with a look, wiggling (lobby and «Personalizar»): the 3D model where
 * the game would show 3D, the light 2D drawing on weak devices (or if WebGL fails).
 */
export default function SnakePreview({ look, color, className = "" }: { look: SnakeLook; color: string; className?: string }) {
  const { view, quality } = useViboraView();
  const wrapRef = useRef<HTMLDivElement>(null);
  const lookRef = useRef({ look, color });
  useEffect(() => {
    lookRef.current = { look, color };
  });
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || !view) return;
    const canvas = document.createElement("canvas");
    canvas.className = "absolute inset-0 h-full w-full";
    wrap.appendChild(canvas);
    let raf = 0;
    let stopped = false;
    let scene: ViboraScene | null = null;

    const body = (w: number, h: number, t: number, r: number, k: number) => {
      const out: number[] = [];
      const len = w - r * 4;
      for (let i = 0; i <= 60; i++) out.push(w - r * 2 - (i / 60) * len, h / 2 + Math.sin(i / 7 - t / 380) * h * k);
      return out;
    };
    const mood = (t: number): Mood => (Math.sin(t / 900) > 0.92 ? "feliz" : "normal");

    const run2d = () => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const painter = new Painter(ctx);
      const draw = (t: number) => {
        raf = requestAnimationFrame(draw);
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = canvas.clientWidth;
        const h = canvas.clientHeight;
        if (canvas.width !== Math.round(w * dpr)) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        const r = Math.min(14, h / 6);
        const b = body(w, h, t, r, 0.18);
        const a = Math.atan2(b[1] - b[3], b[0] - b[2]);
        const { look: l, color: c } = lookRef.current;
        painter.snake({ id: "preview", name: "", color: c, body: b, a, mass: 80, r, shielded: false, boosting: false, look: l }, t, t / 6, 0, a, mood(t));
      };
      raf = requestAnimationFrame(draw);
    };

    if (view === "2d") run2d();
    else {
      import("@/lib/vibora3d")
        .then((m) => {
          if (stopped) return;
          try {
            scene = new m.ViboraScene(canvas, quality === "baja" ? "baja" : "alta", true);
          } catch (err) {
            console.error(err);
            return run2d();
          }
          const s3 = scene;
          // The snake in map units, centered, its head to the right.
          const W = 300;
          const H = 120;
          const draw = (t: number) => {
            raf = requestAnimationFrame(draw);
            const { look: l, color: c } = lookRef.current;
            const b = body(W, H, t, 18, 0.3).map((v, i) => (i % 2 ? v - H / 2 : v - W / 2 - 20));
            const a = Math.atan2(b[1] - b[3], b[0] - b[2]);
            s3.setPreviewCamera(canvas.clientWidth, canvas.clientHeight, Math.min(2, window.devicePixelRatio || 1), W);
            s3.render(
              {
                snakes: [{ id: "preview", color: c, body: b, a, r: 18, look: l, mood: mood(t), lookAt: a + Math.sin(t / 700) * 0.6, shielded: false, boosting: false, magnet: false, danger: 0, odo: t / 6 }],
                pellets: [],
                drops: [],
                powers: [],
                deadly: false,
              },
              t
            );
          };
          raf = requestAnimationFrame(draw);
        })
        .catch(() => !stopped && run2d());
    }
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      scene?.dispose();
      canvas.remove();
    };
  }, [view, quality]);
  return <div ref={wrapRef} className={`relative h-full w-full ${className}`} />;
}
