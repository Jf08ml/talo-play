"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bot, Globe, Users } from "lucide-react";
import GameLobby from "@/components/GameLobby";
import { CreateRoomForm } from "@/components/RoomSettings";
import { CARD, PRIMARY_BUTTON, chipClass, segmentClass } from "@/components/ui";
import { DEFAULT_SETTINGS, createTeviRoom, enterOnline, onlineCount } from "@/lib/tevi";
import { MAPS, MAP_IDS } from "@/lib/teviMap";
import TeviCard from "@/components/tevi/TeviCard";
import type { BotLevel } from "@/lib/teviSim";
import { useClientIdentity } from "@/hooks/useClientIdentity";
import { trackEvent } from "@/lib/analytics";
import { LEVEL_HINT, SETTINGS } from "./settings";

type Tab = "bots" | "online" | "amigos";

export default function TeviHome() {
  const [tab, setTab] = useState<Tab>("bots");
  return (
    <GameLobby game="tevi">
      <div className="flex flex-col gap-3">
        <TeviCard />
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-900/80 p-1 ring-1 ring-slate-700/60">
          <button onClick={() => setTab("bots")} className={`flex items-center justify-center gap-1.5 ${segmentClass(tab === "bots")}`}>
            <Bot className="h-4 w-4" /> Contra bots
          </button>
          <button onClick={() => setTab("online")} className={`flex items-center justify-center gap-1.5 ${segmentClass(tab === "online")}`}>
            <Globe className="h-4 w-4" /> En línea
          </button>
          <button onClick={() => setTab("amigos")} className={`flex items-center justify-center gap-1.5 ${segmentClass(tab === "amigos")}`}>
            <Users className="h-4 w-4" /> Amigos
          </button>
        </div>
        {tab === "bots" && <BotsCard />}
        {tab === "online" && <OnlineCard />}
        {tab === "amigos" && <CreateRoomForm settings={SETTINGS} />}
      </div>
    </GameLobby>
  );
}

function BotsCard() {
  const router = useRouter();
  const identity = useClientIdentity();
  const [bots, setBots] = useState(4);
  const [level, setLevel] = useState<BotLevel>("medio");
  const [map, setMap] = useState("azar");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    if (!identity.clientId) return;
    setBusy(true);
    setError(null);
    try {
      const id = await createTeviRoom(identity.clientId, { ...DEFAULT_SETTINGS, map, bots, botLevel: level }, true);
      trackEvent("create_room", { game: "tevi", mode: "bots" });
      router.push(`/te-vi-talo/${id}`);
    } catch (err) {
      console.error(err);
      setError("No se pudo empezar. Prueba de nuevo.");
      setBusy(false);
    }
  };
  return (
    <div className={`${CARD} flex flex-col gap-4`}>
      <div>
        <h2 className="font-display text-lg text-slate-100">Tú contra la computadora</h2>
        <p className="mt-1 text-sm text-slate-400">Una ronda de escondidas. A veces buscas tú y a veces te toca esconderte.</p>
      </div>
      <div>
        <p className="mb-1.5 text-[13px] font-bold text-white/60">Mapa</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {["azar", ...MAP_IDS].map((id) => (
            <button key={id} onClick={() => setMap(id)} className={chipClass(map === id)}>
              {id === "azar" ? "Al azar" : MAPS[id].name}
            </button>
          ))}
        </div>
        {map !== "azar" && <p className="mt-1.5 text-xs text-slate-400">{MAPS[map].hint}</p>}
      </div>
      <div>
        <p className="mb-1.5 text-[13px] font-bold text-white/60">Bots</p>
        <div className="grid grid-cols-3 gap-2">
          {[3, 4, 5].map((n) => (
            <button key={n} onClick={() => setBots(n)} className={chipClass(bots === n)}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-[13px] font-bold text-white/60">Cómo juegan</p>
        <div className="grid grid-cols-3 gap-2">
          {(["facil", "medio", "dificil"] as const).map((l) => (
            <button key={l} onClick={() => setLevel(l)} className={chipClass(level === l)}>
              {l === "facil" ? "Fácil" : l === "medio" ? "Medio" : "Difícil"}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-slate-400">{LEVEL_HINT[level]}</p>
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}
      <button onClick={go} disabled={busy || !identity.clientId} className={PRIMARY_BUTTON}>
        {busy ? "Preparando los escondites…" : "Jugar"}
      </button>
    </div>
  );
}

function OnlineCard() {
  const router = useRouter();
  const [count, setCount] = useState<number | null>(null);
  const [entering, setEntering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    onlineCount().then(setCount).catch(console.error);
  }, []);
  const enter = async () => {
    setEntering(true);
    setError(null);
    try {
      const id = await enterOnline();
      trackEvent("create_room", { game: "tevi", mode: "online" });
      router.push(`/te-vi-talo/${id}`);
    } catch (err) {
      console.error(err);
      setError("No se pudo entrar. Prueba de nuevo.");
      setEntering(false);
    }
  };
  return (
    <div className={`${CARD} flex flex-col gap-4`}>
      <div>
        <h2 className="font-display text-lg text-slate-100">Con gente de todos lados</h2>
        <p className="mt-1 text-sm text-slate-400">
          Mesas de 4 a 6, una ronda atrás de la otra, y el buscador cambia en cada una. Si hay poca gente, puedes esperar o entrar con bots (siempre se ven como bots).
        </p>
      </div>
      {count !== null && count > 0 && (
        <p className="flex items-center gap-2 text-sm text-lime-200">
          <span className="h-2 w-2 animate-pulse rounded-full bg-lime-400" /> {count} jugando ahora
        </p>
      )}
      {error && <p className="text-sm text-red-400">{error}</p>}
      <button onClick={enter} disabled={entering} className={PRIMARY_BUTTON}>
        {entering ? "Buscando mesa…" : "Jugar en línea"}
      </button>
    </div>
  );
}
