/**
 * What a ¡Te vi, Talo! screen draws each frame, already filtered for the one
 * looking (lib/teviSim.ts decides what each role sees). The 3D scene
 * (lib/tevi3d.ts) and the flat 2D one (lib/teviDraw.ts) draw the very same
 * thing: neither decides anything.
 */

import type { Tell } from "./teviMap";

export type TaloMood = "normal" | "asustado" | "contento" | "atrapado" | "mareado" | "contando" | "buscando";

export interface TaloDraw {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
  a: number;
  moving: boolean;
  /** Seeking (the seeker, or a found one with contagio): wears the cap. */
  seeker: boolean;
  me: boolean;
  mood: TaloMood;
  /** Popping out of a spot at the reveal (0 → 1). */
  pop: number;
  /** Seen from inside a spot (my own talo while hidden): drawn faint. */
  ghost: boolean;
  /** The hat (cosmetic id). */
  hat: string;
}

export interface BoxDraw {
  ci: number;
  /** Rustling (0–1). */
  rustle: number;
  /** Lid open (0–1): after an opening, and at the reveal. */
  open: number;
  /** My own spot (I'm inside, or my decoy): outlined. */
  mine: boolean;
  /** In reach for my button: highlighted. */
  target: boolean;
  /** Feet, a bulge or a silhouette showing (with the color of whoever's inside). */
  tell: Tell;
  tellColor: string;
  /** The round's special spot (golden). */
  special: boolean;
}

export interface PrintDraw {
  x: number;
  y: number;
  a: number;
  side: 0 | 1;
  /** 1 fresh → 0 gone. */
  life: number;
  style: string;
}

export interface FrameView {
  time: number;
  talos: TaloDraw[];
  boxes: BoxDraw[];
  prints: PrintDraw[];
  stars: { x: number; y: number; fade: number }[];
  /** The viewer's eyes, for the fog (null = see everything: the reveal). */
  eye: { x: number; y: number; r: number } | null;
  /** Where the camera looks. */
  focus: { x: number; y: number };
  /** The seeker counting with eyes closed, seen by the seeker (and its audience). */
  blind: boolean;
  sonar: { x: number; y: number; r: number; life: number } | null;
  reveal: boolean;
}
