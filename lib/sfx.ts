/**
 * Short UI sounds for the 2D games, synthesized with Web Audio (no files):
 * a piece placed, a capture, "¡te toca!", right/wrong, a die, the last
 * seconds' tick, winning and the end of a game. Browser only.
 *
 * Browsers only let audio start after a user gesture, so the context is
 * created/resumed on the first tap or key anywhere (`installUnlock`); before
 * that, sounds are silently skipped. Muted state lives in `localStorage`
 * (`talo.sonido`) and is shared by every game; the 3D games and Pastelería
 * keep their own audio.
 */

export type SoundName =
  | "place"
  | "capture"
  | "turn"
  | "good"
  | "bad"
  | "dice"
  | "tick"
  | "win"
  | "end"
  | "flip"
  | "whoosh"
  | "shell"
  | "boom"
  | "splash"
  | "sink"
  // Bingo Talo
  | "stamp"
  | "unstamp"
  | "drum"
  | "drumroll"
  | "cymbal"
  | "fanfare"
  | "boing"
  | "count"
  | "go"
  | "clink"
  | "ice"
  | "combo"
  | "power"
  | "star";

const MUTE_KEY = "talo.sonido";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted: boolean | null = null;
const listeners = new Set<() => void>();

function readMuted(): boolean {
  if (muted === null) {
    try {
      muted = localStorage.getItem(MUTE_KEY) === "off";
    } catch {
      muted = false;
    }
  }
  return muted;
}

export function isMuted(): boolean {
  return typeof window === "undefined" ? false : readMuted();
}

export function setMuted(value: boolean) {
  muted = value;
  try {
    localStorage.setItem(MUTE_KEY, value ? "off" : "on");
  } catch {
    // Private mode: it just won't be remembered.
  }
  listeners.forEach((l) => l());
}

/** For `useSyncExternalStore`. */
export function subscribeMuted(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function unlock() {
  if (!ctx) {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    try {
      ctx = new Ctx();
    } catch {
      return;
    }
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
  }
  primeAudio(ctx);
}

/**
 * Gestures that may start audio. iOS only counts touchend/click (not
 * pointerdown/touchstart), so all of them are listened to.
 */
export const AUDIO_GESTURES = ["pointerdown", "touchend", "click", "keydown"] as const;

/**
 * Inside a gesture: resumes the context (also iOS's "interrupted" state after
 * a call or another app), plays a silent sample (iOS only unlocks a context
 * that started a sound within the gesture) and, on Safari 16.4+, asks for
 * "playback" so the ring/silent switch doesn't mute the game.
 */
export function primeAudio(c: AudioContext) {
  let session: { type: string } | undefined;
  try {
    session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
    if (session && session.type !== "playback") session.type = "playback";
  } catch {
    // Not supported: nothing to do.
  }
  // Older iOS: a silent <audio> playing in a loop puts the page in "playback" too.
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!session && ios) playSilentLoop();
  if (c.state !== "running") {
    c.resume().catch(() => {});
    try {
      const src = c.createBufferSource();
      src.buffer = c.createBuffer(1, 1, 22050);
      src.connect(c.destination);
      src.start(0);
    } catch {
      // Ignore: the next gesture tries again.
    }
  }
}

let silentLoop: HTMLAudioElement | null = null;

/** A short silent WAV (8 kHz, 8-bit) as a data URL. */
function silentWav(): string {
  const n = 800;
  const bytes = new Uint8Array(44 + n);
  const view = new DataView(bytes.buffer);
  const str = (o: number, s: string) => [...s].forEach((ch, i) => view.setUint8(o + i, ch.charCodeAt(0)));
  str(0, "RIFF");
  view.setUint32(4, 36 + n, true);
  str(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  str(36, "data");
  view.setUint32(40, n, true);
  bytes.fill(128, 44);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return `data:audio/wav;base64,${btoa(bin)}`;
}

function playSilentLoop() {
  try {
    if (!silentLoop) {
      silentLoop = new Audio(silentWav());
      silentLoop.loop = true;
      silentLoop.setAttribute("playsinline", "");
      silentLoop.setAttribute("x-webkit-airplay", "deny");
    }
    if (silentLoop.paused) silentLoop.play().catch(() => {});
  } catch {
    // No HTML audio: nothing to do.
  }
}

let installed = false;
/** Arms the audio on the page's taps/keys (idempotent; every gesture retries until it runs). */
export function installUnlock() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const go = () => unlock();
  for (const ev of AUDIO_GESTURES) window.addEventListener(ev, go, { capture: true, passive: true });
}

/** One enveloped oscillator note. */
function tone(freq: number, start: number, dur: number, type: OscillatorType, peak: number, slideTo?: number) {
  if (!ctx || !master) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + dur);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain).connect(master);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

/** A short burst of filtered noise (dice, captures). */
function noise(start: number, dur: number, peak: number, freq: number) {
  if (!ctx || !master) return;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = freq;
  const gain = ctx.createGain();
  gain.gain.value = peak;
  src.connect(filter).connect(gain).connect(master);
  src.start(start);
}

/** Noise swept through a bandpass from `f1` to `f2`: something rushing past. */
function sweep(start: number, dur: number, peak: number, f1: number, f2: number) {
  if (!ctx || !master) return;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.Q.value = 1.2;
  filter.frequency.setValueAtTime(f1, start);
  filter.frequency.exponentialRampToValueAtTime(f2, start + dur);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + dur * 0.4);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  src.connect(filter).connect(gain).connect(master);
  src.start(start);
}

const N = (semis: number) => 523.25 * Math.pow(2, semis / 12); // from C5

/** Plays a sound now (skipped while muted or before the first tap). */
export function playSound(name: SoundName) {
  if (typeof window === "undefined" || readMuted() || !ctx || ctx.state !== "running") return;
  const t = ctx.currentTime + 0.01;
  switch (name) {
    case "place":
      tone(220, t, 0.09, "triangle", 0.35, 140);
      noise(t, 0.03, 0.25, 1800);
      break;
    case "flip":
      tone(N(7), t, 0.06, "triangle", 0.18, N(12));
      break;
    case "capture":
      noise(t, 0.12, 0.5, 900);
      tone(160, t, 0.14, "square", 0.08, 90);
      break;
    case "turn":
      tone(N(4), t, 0.18, "sine", 0.22);
      tone(N(9), t + 0.11, 0.26, "sine", 0.22);
      break;
    case "good":
      tone(N(7), t, 0.12, "triangle", 0.25);
      tone(N(12), t + 0.08, 0.22, "triangle", 0.25);
      break;
    case "bad":
      tone(N(-5), t, 0.16, "sawtooth", 0.08, N(-9));
      tone(N(-9), t + 0.12, 0.22, "sawtooth", 0.08, N(-12));
      break;
    case "dice":
      for (let i = 0; i < 4; i++) noise(t + i * 0.055 + Math.random() * 0.02, 0.04, 0.4, 2500 + Math.random() * 1500);
      break;
    case "tick":
      tone(N(12), t, 0.04, "square", 0.06);
      break;
    case "whoosh":
      sweep(t, 0.3, 0.45, 500, 2600);
      break;
    case "shell":
      // A shell whistling down (Batalla naval).
      tone(1400, t, 0.6, "sine", 0.07, 500);
      sweep(t, 0.6, 0.12, 3000, 900);
      break;
    case "boom":
      noise(t, 0.5, 0.9, 120);
      noise(t, 0.25, 0.6, 600);
      tone(90, t, 0.45, "sine", 0.4, 40);
      break;
    case "splash":
      sweep(t, 0.45, 0.4, 2500, 700);
      noise(t + 0.05, 0.3, 0.25, 1400);
      break;
    case "sink":
      tone(180, t, 1.2, "sawtooth", 0.05, 55);
      sweep(t + 0.1, 1.1, 0.3, 900, 150);
      [0, 0.25, 0.45, 0.7].forEach((d, i) => tone(500 + i * 120, t + 0.3 + d, 0.08, "sine", 0.08, 900 + i * 150));
      break;
    case "win":
      [0, 4, 7, 12].forEach((s, i) => tone(N(s), t + i * 0.1, 0.25, "triangle", 0.22));
      tone(N(16), t + 0.4, 0.6, "triangle", 0.2);
      tone(N(19), t + 0.4, 0.6, "sine", 0.12);
      break;
    case "end":
      tone(N(7), t, 0.2, "sine", 0.18);
      tone(N(4), t + 0.16, 0.2, "sine", 0.18);
      tone(N(0), t + 0.32, 0.45, "sine", 0.18);
      break;

    // ---- Bingo Talo ----
    case "stamp":
      // A rubber stamp: a low thump and a soft «pop».
      tone(180, t, 0.08, "sine", 0.4, 90);
      noise(t, 0.04, 0.3, 1200);
      tone(N(5), t + 0.03, 0.06, "triangle", 0.12, N(12));
      break;
    case "unstamp":
      tone(N(12), t, 0.08, "triangle", 0.12, N(5));
      break;
    case "drum":
      // The drum turning, then a ball falling into the tray.
      for (let i = 0; i < 6; i++) noise(t + i * 0.05, 0.035, 0.22, 1800 + i * 150);
      tone(N(-3), t + 0.34, 0.12, "triangle", 0.3, N(-8));
      tone(N(4), t + 0.42, 0.08, "sine", 0.18);
      break;
    case "drumroll":
      for (let i = 0; i < 14; i++) noise(t + i * 0.045, 0.04, 0.12 + i * 0.012, 260);
      break;
    case "cymbal":
      noise(t, 0.7, 0.35, 7000);
      noise(t, 0.25, 0.25, 4200);
      break;
    case "fanfare":
      [0, 4, 7, 12, 7, 12, 16].forEach((sm, i) => tone(N(sm), t + i * 0.09, 0.22, "square", 0.07));
      tone(N(19), t + 0.66, 0.7, "triangle", 0.22);
      tone(N(12), t + 0.66, 0.7, "triangle", 0.14);
      break;
    case "boing":
      // A funny spring: a wobbling slide down.
      tone(N(0), t, 0.35, "sine", 0.3, N(-12));
      tone(N(3), t + 0.12, 0.3, "sine", 0.18, N(-7));
      break;
    case "count":
      tone(N(0), t, 0.12, "square", 0.08);
      break;
    case "go":
      tone(N(12), t, 0.3, "square", 0.09);
      tone(N(7), t, 0.3, "square", 0.05);
      break;
    case "clink":
      // Two little glasses touching («¡Brindis Talo!»).
      tone(N(24), t, 0.25, "sine", 0.16);
      tone(N(28), t + 0.06, 0.3, "sine", 0.12);
      tone(N(31), t + 0.12, 0.35, "sine", 0.08);
      break;
    case "ice":
      for (let i = 0; i < 5; i++) noise(t + i * 0.03, 0.03, 0.3, 5000 + Math.random() * 3000);
      tone(N(19), t + 0.1, 0.18, "triangle", 0.1, N(24));
      break;
    case "combo":
      tone(N(7), t, 0.07, "square", 0.08);
      tone(N(12), t + 0.06, 0.1, "square", 0.08);
      break;
    case "power":
      sweep(t, 0.35, 0.3, 600, 3200);
      tone(N(12), t + 0.2, 0.2, "triangle", 0.16, N(19));
      break;
    case "star":
      [12, 16, 19, 24].forEach((sm, i) => tone(N(sm), t + i * 0.05, 0.12, "triangle", 0.12));
      break;
  }
}
