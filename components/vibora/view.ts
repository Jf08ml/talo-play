"use client";

import { useEffect, useState } from "react";
import { useQuality } from "@/hooks/useQuality";

export type ViboraView = "2d" | "3d";

const VIEW_KEY = "vibora.vista";

/**
 * Whether this device can take the 3D view by default: computers yes; on a
 * phone only with enough memory and cores (the rest start in 2D, which is
 * light). The player's choice always wins.
 */
function strongDevice(): boolean {
  if (window.matchMedia("(pointer: fine)").matches) return true;
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (nav.deviceMemory ?? 4) >= 4 && (navigator.hardwareConcurrency ?? 4) >= 6;
}

/** The view (3D or the light 2D) and, in 3D, the quality, remembered in this browser. */
export function useViboraView() {
  const [view, setViewState] = useState<ViboraView | null>(null);
  const [quality, toggleQuality] = useQuality("vibora.calidad");
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(VIEW_KEY);
    } catch {
      // Not remembered.
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the device after mounting.
    setViewState(saved === "2d" || saved === "3d" ? saved : strongDevice() ? "3d" : "2d");
  }, []);
  const setView = (next: ViboraView) => {
    setViewState(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Not remembered.
    }
  };
  return { view, setView, quality, toggleQuality };
}
