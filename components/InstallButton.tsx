"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppWindow, Compass, Download, Ellipsis, EllipsisVertical, ExternalLink, Menu, Share, SquarePlus, X, type LucideIcon } from "lucide-react";
import { installBrowser, installMode, promptInstall, subscribeInstall, type InstallBrowser } from "@/lib/install";
import { trackEvent } from "@/lib/analytics";
import { readName } from "@/hooks/useClientIdentity";
import { useAccount } from "./AccountProvider";
import { TaloMark } from "./TaloLogo";

/** The home's row was closed in this session (sessionStorage): it comes back on the next visit. */
const CLOSED_KEY = "talo.app.cerrado";

/**
 * The home's row only shows to someone who already played (has a name or
 * entered a room, `talo.jugada.*`) and didn't close it in this session:
 * asking a first visit to install is too soon.
 */
function rowWanted(): boolean {
  try {
    if (sessionStorage.getItem(CLOSED_KEY)) return false;
    if (readName()) return true;
    for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith("talo.jugada.")) return true;
  } catch {}
  return false;
}

/**
 * «Instalar Talo» (lib/install.ts): opens the browser's install prompt, or
 * shows this browser's steps by hand (`GUIDES`: Safari, Chrome, Edge or
 * Firefox on iPhone, an app's own browser, Firefox on Android, Safari on a
 * Mac). Renders
 * nothing where it can't help (already installed, or a browser without
 * install). `card` is the home's slim, dismissible row (between the room
 * code and the catalog); otherwise a plain button.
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
      sessionStorage.setItem(CLOSED_KEY, "1");
    } catch {}
    trackEvent("install_app", { step: "closed" });
    setWanted(false);
  };

  const go = async () => {
    if (mode === "steps") {
      trackEvent("install_app", { step: "steps", browser: installBrowser() ?? "" });
      return setSteps(true);
    }
    trackEvent("install_app", { step: "prompt" });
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
      {steps && <Steps browser={installBrowser() ?? "ios-safari"} onClose={() => setSteps(false)} />}
    </>
  );
}

type Step = [LucideIcon, ReactNode];

const ADD_IOS: Step = [
  SquarePlus,
  <>
    Elige <b>Agregar a inicio</b> y después <b>Agregar</b>.
  </>,
];
const IOS_NOTE = "Talo queda en tu pantalla de inicio como una app. Las notificaciones en iPhone solo funcionan desde ahí.";

/** Each browser's way by hand (lib/install.ts `installBrowser`). */
const GUIDES: Record<InstallBrowser, { title: string; steps: Step[]; note: string }> = {
  "ios-safari": {
    title: "Instalar Talo",
    steps: [
      [
        Share,
        <>
          Toca <b>Compartir</b> (el cuadrado con la flecha). Si no lo ves, está dentro del botón <b>⋯</b>.
        </>,
      ],
      ADD_IOS,
    ],
    note: IOS_NOTE,
  },
  "ios-chrome": {
    title: "Instalar Talo",
    steps: [
      [
        Share,
        <>
          Toca <b>Compartir</b>, arriba a la derecha de la barra de direcciones.
        </>,
      ],
      ADD_IOS,
    ],
    note: IOS_NOTE,
  },
  "ios-edge": {
    title: "Instalar Talo",
    steps: [
      [
        Menu,
        <>
          Toca el menú <b>≡</b> de abajo y luego <b>Compartir</b>.
        </>,
      ],
      ADD_IOS,
    ],
    note: IOS_NOTE,
  },
  "ios-firefox": {
    title: "Instalar Talo",
    steps: [
      [
        Menu,
        <>
          Toca el menú <b>≡</b> abajo a la derecha y luego <b>Compartir</b>.
        </>,
      ],
      ADD_IOS,
    ],
    note: IOS_NOTE,
  },
  "ios-otro": {
    title: "Instalar Talo",
    steps: [
      [
        Compass,
        <>
          Abre esta página en <b>Safari</b>: copia el enlace y pégalo ahí.
        </>,
      ],
      [
        Share,
        <>
          En Safari toca <b>Compartir</b> y luego <b>Agregar a inicio</b>.
        </>,
      ],
    ],
    note: "Este navegador no deja instalar páginas; Safari sí. " + IOS_NOTE,
  },
  app: {
    title: "Abre Talo en tu navegador",
    steps: [
      [
        Ellipsis,
        <>
          Toca el menú de la app (<b>⋯</b> o <b>⋮</b>, arriba o abajo) y elige <b>Abrir en el navegador</b>.
        </>,
      ],
      [
        ExternalLink,
        <>
          Ya en el navegador, vuelve a tocar <b>Instalar</b>.
        </>,
      ],
    ],
    note: "Dentro de TikTok, Instagram o Facebook no se puede instalar Talo; desde tu navegador sí.",
  },
  "android-firefox": {
    title: "Instalar Talo",
    steps: [
      [
        EllipsisVertical,
        <>
          Toca el menú <b>⋮</b> de Firefox.
        </>,
      ],
      [
        SquarePlus,
        <>
          Elige <b>Instalar</b> (o <b>Agregar a la pantalla de inicio</b>) y confirma.
        </>,
      ],
    ],
    note: "Talo queda en tu pantalla de inicio como una app.",
  },
  "mac-safari": {
    title: "Instalar Talo",
    steps: [
      [
        AppWindow,
        <>
          En la barra de menús de arriba, abre <b>Archivo</b>.
        </>,
      ],
      [
        SquarePlus,
        <>
          Elige <b>Agregar al Dock</b> y después <b>Agregar</b>.
        </>,
      ],
    ],
    note: "Talo queda en tu Dock y se abre en su propia ventana, como una app.",
  },
};

function Steps({ browser, onClose }: { browser: InstallBrowser; onClose: () => void }) {
  const guide = GUIDES[browser];
  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label={guide.title}>
      <div className="talo-light w-full max-w-sm rounded-t-[28px] bg-white p-6 sm:rounded-[28px]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <p className="font-display text-[26px] leading-tight">{guide.title}</p>
          <button onClick={onClose} aria-label="Cerrar" className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] hover:bg-talo-surface">
            <X className="h-5 w-5" />
          </button>
        </div>
        <ol className="mt-4 flex flex-col gap-4 text-[17px]">
          {guide.steps.map(([Icon, text], i) => (
            <li key={i} className="flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-talo-surface">
                <Icon className="h-5 w-5" />
              </span>
              <span>{text}</span>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-[14px] text-talo-text-3">{guide.note}</p>
      </div>
    </div>
  );
}
