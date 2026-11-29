"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Download, Share, SquarePlus, X } from "lucide-react";
import { installMode, promptInstall, subscribeInstall } from "@/lib/install";
import { trackEvent } from "@/lib/analytics";
import { readName } from "@/hooks/useClientIdentity";
import { useAccount } from "./AccountProvider";
import { TaloMark } from "./TaloLogo";

/** When the home's row was closed (ms); it comes back after `CLOSED_DAYS`. */
const CLOSED_KEY = "talo.app.cerrado";
const CLOSED_DAYS = 30;

/**
 * The home's row only shows to someone who already played (has a name or
 * entered a room, `talo.jugada.*`) and didn't close it in the last month:
 * asking a first visit to install is too soon.
 */
function rowWanted(): boolean {
  try {
    const closed = Number(localStorage.getItem(CLOSED_KEY));
    if (closed && Date.now() - closed < CLOSED_DAYS * 86_400_000) return false;
    if (readName()) return true;
    for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith("talo.jugada.")) return true;
  } catch {}
  return false;
}

/**
 * «Instalar Talo» (lib/install.ts): opens the browser's install prompt, or on
 * iPhone/iPad shows the two steps (Compartir → Agregar a inicio). Renders
 * nothing where it can't help (already installed, or a browser without
 * install). `card` is the home's slim, dismissible row (last on the page, so
 * it never competes with playing); otherwise a plain button.
 */
export default function InstallButton({ card = false, className = "" }: { card?: boolean; className?: string }) {
  const [mounted, setMounted] = useState(false);
  const [wanted, setWanted] = useState(!card);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- whether it can be installed is only known in the browser
    setMounted(true);
    if (card) setWanted(rowWanted());
  }, [card]);
  const mode = useSyncExternalStore(subscribeInstall, installMode, () => "none" as const);
  const [steps, setSteps] = useState(false);
  const { user } = useAccount();
  if (!mounted || mode === "none" || !wanted) return null;

  const close = () => {
    try {
      localStorage.setItem(CLOSED_KEY, String(Date.now()));
    } catch {}
    trackEvent("install_app", { step: "closed" });
    setWanted(false);
  };

  const go = async () => {
    trackEvent("install_app", { step: mode === "prompt" ? "prompt" : "ios" });
    if (mode === "ios") return setSteps(true);
    const ok = await promptInstall();
    if (ok) trackEvent("install_app", { step: "accepted" });
  };

  return (
    <>
      {card ? (
        <div className={`flex items-center gap-3 rounded-[18px] border border-talo-line bg-white py-3 pl-3 pr-2 sm:gap-4 sm:pl-4 ${className}`}>
          <span className="hidden h-10 w-10 shrink-0 sm:flex items-center justify-center rounded-xl bg-talo-hero">
            <TaloMark className="h-6 w-6" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[16px] font-bold leading-tight">Ten Talo en tu pantalla de inicio</p>
            <p className="mt-0.5 text-[14px] leading-snug text-talo-text-2">
              Se abre con un toque y en pantalla completa{user ? ", y te avisa cuando un amigo te invita" : ""}.
            </p>
          </div>
          <button
            onClick={go}
            className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-[12px] bg-talo-ink px-4 text-[15px] font-bold text-white transition hover:bg-black"
          >
            <Download className="h-4 w-4" /> Instalar
          </button>
          <button onClick={close} aria-label="No mostrar" className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] text-talo-text-2 hover:bg-talo-surface">
            <X className="h-5 w-5" />
          </button>
        </div>
      ) : (
        <button onClick={go} className={`flex items-center justify-center gap-2 ${className}`}>
          <Download className="h-5 w-5" /> Instalar Talo
        </button>
      )}
      {steps && <IosSteps onClose={() => setSteps(false)} />}
    </>
  );
}

function IosSteps({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label="Instalar Talo">
      <div className="talo-light w-full max-w-sm rounded-t-[28px] bg-white p-6 sm:rounded-[28px]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <p className="font-display text-[26px] leading-tight">Instalar Talo</p>
          <button onClick={onClose} aria-label="Cerrar" className="grid h-11 w-11 place-items-center rounded-[14px] hover:bg-talo-surface">
            <X className="h-5 w-5" />
          </button>
        </div>
        <ol className="mt-4 flex flex-col gap-4 text-[17px]">
          <li className="flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-talo-surface">
              <Share className="h-5 w-5" />
            </span>
            <span>
              Toca <b>Compartir</b> en la barra de Safari.
            </span>
          </li>
          <li className="flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-talo-surface">
              <SquarePlus className="h-5 w-5" />
            </span>
            <span>
              Elige <b>Agregar a inicio</b> y después <b>Agregar</b>.
            </span>
          </li>
        </ol>
        <p className="mt-4 text-[14px] text-talo-text-3">Talo queda en tu pantalla de inicio como una app. Las notificaciones en iPhone solo funcionan desde ahí.</p>
      </div>
    </div>
  );
}
