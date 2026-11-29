/**
 * «Instalar Talo»: the browser's install prompt is caught as soon as it fires
 * (`beforeinstallprompt`, Chrome/Edge/Android) and kept here until someone
 * taps the button; where there's no prompt (iPhone/iPad in each browser,
 * apps' own browsers, Firefox on Android, Safari on a Mac) the button explains
 * that browser's steps instead (`installBrowser`). Nothing shows once Talo
 * runs as the installed app.
 */

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: InstallPromptEvent | null = null;
let installed = false;
let listening = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function listenInstall() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    installed = true;
    emit();
  });
}

export function subscribeInstall(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: fullscreen)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

export function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/**
 * Where we are, for explaining the steps by hand when there's no prompt.
 * Chromium browsers (Chrome, Edge, Samsung…) on Android and computers aren't
 * here: they fire `beforeinstallprompt` when Talo can be installed, and they
 * stay quiet when it already is — telling those to install would nag people
 * who did.
 */
export type InstallBrowser =
  | "ios-safari"
  | "ios-chrome"
  | "ios-edge"
  | "ios-firefox"
  | "ios-otro"
  | "app" // TikTok, Instagram, Facebook… inside their own app
  | "android-firefox"
  | "mac-safari";

export function installBrowser(): InstallBrowser | null {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  // Same list as lib/account.ts `inAppBrowser` (kept apart so this doesn't pull Firebase Auth).
  if (/FBAN|FBAV|Instagram|musical_ly|BytedanceWebview|TikTok|Line\/|Snapchat|; wv\)/i.test(ua)) return "app";
  if (isIos()) {
    if (/CriOS/.test(ua)) return "ios-chrome";
    if (/EdgiOS/.test(ua)) return "ios-edge";
    if (/FxiOS/.test(ua)) return "ios-firefox";
    if (/Safari\//.test(ua) && !/OPiOS|YaBrowser|DuckDuckGo|GSA\//.test(ua)) return "ios-safari";
    return "ios-otro";
  }
  if (/Android/.test(ua) && /Firefox\//.test(ua)) return "android-firefox";
  // Safari 17+ on a Mac: Archivo → Agregar al Dock.
  const safari = /Macintosh/.test(ua) && /Version\/(\d+).*Safari\//.exec(ua);
  if (safari && !/Chrome|Chromium|Edg\/|Firefox/.test(ua) && Number(safari[1]) >= 17) return "mac-safari";
  return null;
}

/** What the install button can do here: open the browser's prompt, explain this browser's steps, or nothing. */
export function installMode(): "prompt" | "steps" | "none" {
  if (typeof window === "undefined" || installed || isStandalone()) return "none";
  if (deferred) return "prompt";
  return installBrowser() ? "steps" : "none";
}

/** Opens the browser's install prompt; true if the person accepted. */
export async function promptInstall(): Promise<boolean> {
  const e = deferred;
  if (!e) return false;
  deferred = null;
  await e.prompt();
  const { outcome } = await e.userChoice;
  emit();
  return outcome === "accepted";
}
