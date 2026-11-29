"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useAccount } from "@/components/AccountProvider";
import { PROGRESS_EVENT, loadProgress, type BingoProgress } from "@/lib/bingoProgress";
import { pushProgress, quiet, syncProgress } from "@/lib/bingoProgressSync";

/** The saved progress, kept in step with `storeProgress` (null on the server render). */
export function useBingoProgress(): BingoProgress | null {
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
        return localStorage.getItem("bingo.progreso") ?? "{}";
      } catch {
        return "{}";
      }
    },
    () => ""
  );
  // `raw` is what changes; the parsed progress comes from it.
  return useMemo(() => (raw === "" ? null : loadProgress()), [raw]);
}

/**
 * Signed in with Google: the account's progress comes here once (a guest's
 * progress is merged into it), then every change goes up a moment later.
 */
export function useBingoAccountSync() {
  const { user } = useAccount();
  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let timer = 0;
    let ready = false;
    // Only once the account answered do changes go up (a refusal leaves it all on this device).
    syncProgress(uid)
      .then(() => (ready = true))
      .catch(quiet);
    const changed = () => {
      if (!ready) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => pushProgress(uid, loadProgress()), 1200);
    };
    window.addEventListener(PROGRESS_EVENT, changed);
    return () => {
      window.removeEventListener(PROGRESS_EVENT, changed);
      if (timer && ready) {
        window.clearTimeout(timer);
        pushProgress(uid, loadProgress());
      }
    };
  }, [uid]);
}
