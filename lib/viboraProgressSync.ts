import { get, ref, set } from "firebase/database";
import { getDb } from "./firebase";
import { DEFAULT_LOOK, loadProgress, storeProgress, today, type ViboraProgress } from "./viboraProgress";

/**
 * Viborita's progress on the account (`viboraProgress/{uid}`, only its owner
 * reads and writes it): signed in with Google, the level, look and missions
 * follow you to other devices. The copy with more experience wins, so
 * playing on two devices never loses a level.
 */

const path = (uid: string) => `viboraProgress/${uid}`;

function wire(p: ViboraProgress) {
  return { xp: Math.floor(p.xp), look: p.look, day: p.day, missions: p.missions, done: p.done, lives: p.lives, best: p.best, cuts: p.cuts };
}

/** The remote copy if it's ahead of the local one (today's missions only if they're today's). */
export function mergeProgress(local: ViboraProgress, remote: Partial<ViboraProgress> | null): ViboraProgress {
  if (!remote || typeof remote.xp !== "number" || remote.xp <= local.xp) return local;
  const day = today();
  return {
    ...local,
    ...remote,
    xp: remote.xp,
    look: { ...DEFAULT_LOOK, ...remote.look },
    missions: remote.day === day ? (remote.missions ?? {}) : local.missions,
    done: remote.day === day ? (remote.done ?? []) : local.done,
    best: Math.max(local.best, remote.best ?? 0),
    day,
  };
}

/** Brings the account's copy here (if it's ahead) or sends this one up (if this one is). */
export async function syncProgress(uid: string): Promise<ViboraProgress> {
  const local = loadProgress();
  const snap = await get(ref(getDb(), path(uid)));
  const remote = snap.exists() ? (snap.val() as Partial<ViboraProgress>) : null;
  const merged = mergeProgress(local, remote);
  if (merged !== local) storeProgress(merged);
  else if (!remote || (remote.xp ?? 0) < local.xp || JSON.stringify(remote.look) !== JSON.stringify(local.look)) await pushProgress(uid, local);
  return merged;
}

export function pushProgress(uid: string, p: ViboraProgress) {
  return set(ref(getDb(), path(uid)), wire(p)).catch(console.error);
}
