"use client";

import { useEffect, useRef, useState } from "react";
import { subscribePads, type EmpujonesState, type PadWire } from "@/lib/empujonesRoom";
import type { PresenceMap } from "@/lib/presence";
import { installUnlock } from "@/lib/sfx";
import { runIsland } from "./island";

interface Note {
  id: number;
  text: string;
  color: string;
}

/**
 * The island on a phone ("celular" view). The connected person with the
 * lowest id runs it for everyone (`host`, like the big screen does); the
 * rest draw what it publishes. Who runs it moves on when that person leaves.
 */
export default function PhoneIsland({
  roomId,
  state,
  presence,
  myId,
  className = "",
}: {
  roomId: string;
  state: EmpujonesState;
  presence: PresenceMap;
  myId: string;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  const presenceRef = useRef(presence);
  const padsRef = useRef<Record<string, PadWire>>({});
  const [feed, setFeed] = useState<Note[]>([]);

  useEffect(() => {
    stateRef.current = state;
    presenceRef.current = presence;
  });
  useEffect(() => installUnlock(), []);

  const ids = Object.keys(presence).sort();
  const role = ids.length && ids[0] === myId ? "host" : "view";

  useEffect(() => {
    if (role !== "host") return;
    return subscribePads(roomId, (p) => {
      padsRef.current = p;
    });
  }, [role, roomId]);

  useEffect(() => {
    if (!canvasRef.current) return;
    let noteId = 0;
    return runIsland({
      canvas: canvasRef.current,
      roomId,
      role,
      myId,
      state: () => stateRef.current,
      presence: () => presenceRef.current,
      pads: () => padsRef.current,
      onAlive: () => {},
      onNote: (text, color) => {
        const n = { id: ++noteId, text, color };
        setFeed((f) => [...f.slice(-2), n]);
        setTimeout(() => setFeed((f) => f.filter((x) => x.id !== n.id)), 3000);
      },
    });
  }, [role, roomId, myId]);

  return (
    <div className={`overflow-hidden bg-[#2D5BFF] ${className}`}>
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      {feed.length > 0 && (
        <div className="pointer-events-none absolute inset-x-2 top-2 flex flex-col items-center gap-1">
          {feed.map((n) => (
            <span key={n.id} className="animate-celebration-in flex max-w-full items-center gap-1.5 truncate rounded-xl bg-black/65 px-3 py-1 text-xs font-bold text-white">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: n.color }} />
              {n.text}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
