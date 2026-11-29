import { get, ref, set } from "firebase/database";
import { getDb } from "./firebase";
import { loadProgress, normalize, storeProgress, type BingoProgress } from "./bingoProgress";

/**
 * Bingo Talo's progress on the account (`bingoProgress/{uid}`, only its owner
 * reads and writes it). Signed in, it's the source of truth and this device
 * keeps a cache; a guest's local progress is carried over (merged) the first
 * time they sign in. The copy with more experience wins; owned items,
 * stamps and achievements are joined, so nothing earned is ever lost.
 */

const path = (uid: string) => `bingoProgress/${uid}`;

function wire(p: BingoProgress) {
  return { ...p, xp: Math.floor(p.xp), stars: Math.max(0, Math.floor(p.stars)) };
}

export function mergeProgress(local: BingoProgress, remote: Partial<BingoProgress> | null): BingoProgress {
  if (!remote) return local;
  const r = normalize(remote);
  const ahead = r.xp >= local.xp ? r : local;
  const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];
  const album: BingoProgress["album"] = {};
  for (const t of new Set([...Object.keys(local.album), ...Object.keys(r.album)]) as Set<keyof BingoProgress["album"]>) {
    album[t] = [...new Set([...(local.album[t] ?? []), ...(r.album[t] ?? [])])].sort((a, b) => a - b);
  }
  return {
    ...ahead,
    owned: union(local.owned, r.owned),
    achievements: union(local.achievements, r.achievements),
    helpersUsed: union(local.helpersUsed, r.helpersUsed),
    album,
    rounds: Math.max(local.rounds, r.rounds),
    bingos: Math.max(local.bingos, r.bingos),
    marks: Math.max(local.marks, r.marks),
  };
}

/** Brings the account's copy and this device's together, and keeps both. */
export async function syncProgress(uid: string): Promise<BingoProgress> {
  const local = loadProgress();
  const snap = await get(ref(getDb(), path(uid)));
  const merged = mergeProgress(local, snap.exists() ? (snap.val() as Partial<BingoProgress>) : null);
  storeProgress(merged);
  await set(ref(getDb(), path(uid)), wire(merged));
  return merged;
}

export function pushProgress(uid: string, p: BingoProgress) {
  return set(ref(getDb(), path(uid)), wire(p)).catch(quiet);
}

/**
 * The account copy can be refused (rules not deployed yet, offline): the
 * progress stays on this device, which is the cache anyway, so it only warns.
 */
export function quiet(err: unknown) {
  console.warn("Bingo: el progreso queda en este dispositivo (la cuenta no respondió).", err instanceof Error ? err.message : err);
}
