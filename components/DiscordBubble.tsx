"use client";

import { useEffect, useState } from "react";
import { MessagesSquare, X } from "lucide-react";
import { trackEvent } from "@/lib/analytics";
import { DISCORD_URL, discordPending, markDiscordSeen } from "@/lib/discord";
import { gameToAnnounce } from "@/lib/newGames";

const DELAY_MS = 6000;

/**
 * "Ya tenemos Discord": once per browser, a card over the Ideas button on the
 * light pages (rendered by `SiteFooter`). Closing it or joining hides it for
 * good. It yields to a new game's notice (it shows on a later visit), and the
 * Ideas bubble waits while it is pending: one bubble at a time.
 */
export default function DiscordBubble() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!discordPending() || gameToAnnounce()) return;
    const t = setTimeout(() => setOpen(true), DELAY_MS);
    return () => clearTimeout(t);
  }, []);

  if (!open) return null;
  const close = () => {
    markDiscordSeen();
    setOpen(false);
    trackEvent("discord", { where: "burbuja", step: "cerrar" });
  };
  const join = () => {
    markDiscordSeen();
    setOpen(false);
    trackEvent("discord", { where: "burbuja", step: "abrir" });
  };

  return (
    <div
      role="status"
      className="fixed bottom-[76px] right-4 z-[60] flex w-[min(320px,calc(100vw-32px))] items-center gap-3 rounded-2xl border-2 border-talo-ink bg-white p-3 pr-10 text-talo-ink shadow-[4px_4px_0_#111] sm:bottom-[92px] sm:right-6"
    >
      <button
        onClick={close}
        aria-label="Cerrar"
        className="absolute right-1.5 top-1.5 grid h-9 w-9 place-items-center rounded-lg text-talo-text-3 hover:bg-talo-surface"
      >
        <X className="h-4 w-4" />
      </button>
      <span className="grid h-16 w-16 shrink-0 place-items-center rounded-[14px] bg-[#5865F2] text-white">
        <MessagesSquare className="h-8 w-8" strokeWidth={2.2} />
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-[13px] font-extrabold uppercase tracking-wide text-talo-text-3">¡Ya tenemos Discord!</span>
        <span className="text-[15px] font-semibold leading-tight">
          Busca con quién jugar, comparte ideas y entérate antes de los juegos nuevos.
        </span>
        <a
          href={DISCORD_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={join}
          className="mt-1 inline-flex min-h-9 items-center self-start rounded-xl bg-talo-ink px-3 text-[14px] font-bold text-white hover:bg-black"
        >
          Unirme
        </a>
      </span>
    </div>
  );
}
