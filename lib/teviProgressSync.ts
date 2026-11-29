import { get, ref, set } from "firebase/database";
import { getDb } from "./firebase";
import { DEFAULT_LOOK, loadProgress, storeProgress, today, type TeviProgress } from "./teviProgress";

/**
 * ¡Te vi, Talo!'s progress on the account (`teviProgress/{uid}`, only its
 * owner reads and writes it): signed in with Google, the level, look and
 * missions follow you to other devices. The copy with more experience wins.
 */

const path = (uid: string) => `teviProgress/${uid}`;

function wire(p: TeviProgress) {
  return { xp: Math.floor(p.xp), look: p.look, day: p.day, missions: p.missions, done: p.done, rounds: p.rounds, found: p.found, stars: p.stars };
}

/** The remote copy if it's ahead of the local one (today's missions only if they're today's). */
export function mergeProgress(local: TeviProgress, remote: Partial<TeviProgress> | null): TeviProgress {
  if (!remote || typeof remote.xp !== "number" || remote.xp <= local.xp) return local;
  const day = today();
  return {
    ...local,
    ...remote,
    xp: remote.xp,
    look: { ...DEFAULT_LOOK, ...remote.look },
    missions: remote.day === day ? (remote.missions ?? {}) : local.missions,
    done: remote.day === day ? (remote.done ?? []) : local.done,
    day,
  };
}

/** Brings the account's copy here (if it's ahead) or sends this one up (if this one is). */
export async function syncProgress(uid: string): Promise<TeviProgress> {
  const local = loadProgress();
  const snap = await get(ref(getDb(), path(uid)));
  const remote = snap.exists() ? (snap.val() as Partial<TeviProgress>) : null;
  const merged = mergeProgress(local, remote);
  if (merged !== local) storeProgress(merged);
  else if (!remote || (remote.xp ?? 0) < local.xp || JSON.stringify(remote.look) !== JSON.stringify(local.look)) await pushProgress(uid, local);
  return merged;
}

export function pushProgress(uid: string, p: TeviProgress) {
  return set(ref(getDb(), path(uid)), wire(p)).catch(console.error);
}
