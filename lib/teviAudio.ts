import { isMuted } from "./sfx";

/**
 * ¡Te vi, Talo!'s own synthesized sounds, on top of the shared ones
 * (lib/sfx.ts): the sonar's ping, the audience's murmur (it never says where
 * anyone is: its volume is how many reacted, not who or where), a lid
 * popping open and the rustle of a container. Muted with the site's switch.
 */

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (isMuted() || typeof window === "undefined") return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return ctx;
  } catch {
    return null;
  }
}

function noise(c: AudioContext, seconds: number): AudioBufferSourceNode {
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * seconds), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  return src;
}

/** The sonar: two falling pings. */
export function sonarPing() {
  const c = audio();
  if (!c) return;
  for (const [delay, f] of [
    [0, 1320],
    [0.32, 990],
  ] as const) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = "sine";
    const t = c.currentTime + delay;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.5);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + 0.65);
  }
}

/** The audience murmuring (louder with more reactions). */
export function murmur(amount: number) {
  const c = audio();
  if (!c) return;
  const src = noise(c, 1.2);
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 520;
  bp.Q.value = 1.4;
  const g = c.createGain();
  const t = c.currentTime;
  const peak = Math.min(0.18, 0.05 + amount * 0.03);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.25);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 1.15);
  src.connect(bp).connect(g).connect(c.destination);
  src.start(t);
}

/** A lid popping open (pitched up when someone was inside). */
export function lidPop(found: boolean) {
  const c = audio();
  if (!c) return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = "triangle";
  const t = c.currentTime;
  o.frequency.setValueAtTime(found ? 300 : 180, t);
  o.frequency.exponentialRampToValueAtTime(found ? 900 : 120, t + 0.16);
  g.gain.setValueAtTime(0.3, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + 0.25);
}

/** A short rustle (a container shaking nearby). */
export function rustle(volume = 1) {
  const c = audio();
  if (!c) return;
  const src = noise(c, 0.35);
  const hp = c.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 1800;
  const g = c.createGain();
  const t = c.currentTime;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.12 * volume, t + 0.04);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
  src.connect(hp).connect(g).connect(c.destination);
  src.start(t);
}

let chaseTimer = 0;
let chaseBeat = 0;

/** A low heartbeat thump (two beats, like a real heart). */
function thump(c: AudioContext, at: number, f: number, gain: number) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(f, at);
  o.frequency.exponentialRampToValueAtTime(f * 0.55, at + 0.18);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + 0.25);
}

/**
 * The chase: a heartbeat that speeds up while it lasts (the hider being
 * seen, or the seeker with someone in sight). Call with false to stop.
 */
export function setChase(on: boolean) {
  if (!on) {
    if (chaseTimer) window.clearTimeout(chaseTimer);
    chaseTimer = 0;
    chaseBeat = 0;
    return;
  }
  if (chaseTimer) return;
  const beat = () => {
    const c = audio();
    if (c) {
      const t = c.currentTime;
      thump(c, t, 70, 0.32);
      thump(c, t + 0.16, 58, 0.22);
      // A tense high tick over it.
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = "triangle";
      o.frequency.setValueAtTime(chaseBeat % 2 ? 660 : 880, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.04, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      o.connect(g).connect(c.destination);
      o.start(t);
      o.stop(t + 0.14);
    }
    chaseBeat++;
    chaseTimer = window.setTimeout(beat, Math.max(380, 640 - chaseBeat * 18));
  };
  beat();
}
