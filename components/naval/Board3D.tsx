"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { BoardView, LandKind, NavalScene } from "@/lib/naval3d";
import { playSound } from "@/lib/sfx";

export interface BoardPointer {
  down?: (idx: number, e: PointerEvent<HTMLCanvasElement>) => void;
  move?: (idx: number, e: PointerEvent<HTMLCanvasElement>) => void;
  up?: (idx: number, e: PointerEvent<HTMLCanvasElement>) => void;
  leave?: () => void;
}

/**
 * Batalla naval's 3D board (lib/naval3d.ts). `incoming` animates a shot that
 * just landed on this board (a new `key` = a new shot); `onLand` hears its
 * result once the shell arrives. Without WebGL it renders `fallback`.
 */
export default function Board3D({
  view,
  incoming,
  incomingFrom,
  onLand,
  pointer,
  onKey,
  label,
  className = "",
  fallback,
  overlay,
}: {
  view: BoardView;
  incoming: { key: string; idx: number } | null;
  incomingFrom: "near" | "far";
  onLand?: (idx: number, kind: LandKind, ship: number) => void;
  pointer?: BoardPointer;
  onKey?: (e: KeyboardEvent<HTMLCanvasElement>) => void;
  label: string;
  className?: string;
  fallback: ReactNode;
  overlay?: ReactNode;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<NavalScene | null>(null);
  const [failed, setFailed] = useState(false);
  const landRef = useRef(onLand);
  const viewRef = useRef(view);
  useEffect(() => {
    landRef.current = onLand;
    viewRef.current = view;
  });
  const seenKey = useRef<string | null>(incoming?.key ?? null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let scene: NavalScene | null = null;
    let cancelled = false;
    import("@/lib/naval3d")
      .then(({ NavalScene }) => {
        if (cancelled) return;
        try {
          scene = new NavalScene(canvas, {
            incomingFrom,
            onLand: (idx, kind, ship) => {
              playSound(kind === "miss" ? "splash" : "boom");
              if (kind === "sunk") window.setTimeout(() => playSound("sink"), 250);
              landRef.current?.(idx, kind, ship);
            },
          });
        } catch (err) {
          console.error(err);
          setFailed(true);
          return;
        }
        sceneRef.current = scene;
        scene.set(viewRef.current);
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      scene?.dispose();
      sceneRef.current = null;
    };
  }, [incomingFrom]);

  // A new shot: fly it before the view (which already has it) is applied.
  useEffect(() => {
    if (!incoming || incoming.key === seenKey.current) return;
    seenKey.current = incoming.key;
    playSound("shell");
    sceneRef.current?.shoot(incoming.idx);
  }, [incoming]);

  useEffect(() => {
    sceneRef.current?.set(view);
  }, [view]);

  if (failed) return <>{fallback}</>;

  const at = (e: PointerEvent<HTMLCanvasElement>) => sceneRef.current?.pick(e.clientX, e.clientY) ?? -1;

  return (
    <div className={`relative w-full ${className}`}>
      <canvas
        ref={canvasRef}
        tabIndex={0}
        aria-label={label}
        className="block aspect-[4/3] w-full touch-none rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-talo-hero"
        onPointerDown={(e) => {
          if (!pointer?.down) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          pointer.down(at(e), e);
        }}
        onPointerMove={(e) => pointer?.move?.(at(e), e)}
        onPointerUp={(e) => pointer?.up?.(at(e), e)}
        onPointerLeave={() => pointer?.leave?.()}
        onKeyDown={onKey}
      />
      {overlay}
    </div>
  );
}
