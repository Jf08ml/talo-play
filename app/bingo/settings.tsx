"use client";

import { MonitorPlay, Smartphone } from "lucide-react";
import { roomPath } from "@/lib/games";
import { PATTERNS, SPEEDS, VARIANTS, patternsFor, type PatternId, type Variant } from "@/lib/bingo";
import { FILL_OPTIONS, createBingoRoom, normalizeMeta, type BingoSettings } from "@/lib/bingoRoom";
import { saveRoomSettings } from "@/lib/roomSettings";
import { choices, type GameSettings } from "@/components/RoomSettings";
import { PatternMap } from "@/components/bingo/parts";

/** A room's settings: where it's seen, Fiesta Talo or classic, cards each, variant, pattern, speed and bots to fill the table. */
export const SETTINGS: GameSettings<BingoSettings> = {
  game: "bingo",
  initial: { view: "celular", mode: "fiesta", cards: 1, variant: "clasico", pattern: "linea", speed: 5, fill: 0 },
  fields: [
    {
      kind: "choice",
      key: "view",
      label: "Dónde se ve",
      layout: 2,
      options: [
        { value: "celular", label: "Cada uno en su celular", icon: Smartphone },
        { value: "pantalla", label: "En una pantalla grande", icon: MonitorPlay },
      ],
      hint: (v) =>
        v.view === "pantalla"
          ? "Para jugar juntos en el mismo lugar: la tómbola, el locutor en voz alta y la mesa se ven en una tele o un proyector (abre la sala desde la computadora conectada). Cada uno entra con el QR y juega sus cartones en su celular."
          : "Cada uno ve la tómbola y juega desde su celular o su computadora. Sirve también para jugar a distancia.",
    },
    {
      kind: "choice",
      key: "mode",
      label: "Modo",
      layout: "segment",
      options: [
        { value: "fiesta", label: "Fiesta Talo" },
        { value: "clasico", label: "Mesa clásica" },
      ],
      hint: (v) =>
        v.mode === "fiesta"
          ? "Combos por marcar a tiempo, casillas Estrella, Estampa y Escarchada, y cuatro talos-ayudantes. Los puntos salen de la precisión."
          : "El bingo de siempre: marcas, cantas y listo.",
    },
    { kind: "choice", key: "cards", label: "Cartones por jugador", layout: 4, options: choices([1, 2, 3, 4] as const, (n) => String(n)) },
    {
      kind: "choice",
      key: "variant",
      label: "Variante",
      layout: "segment",
      options: (Object.keys(VARIANTS) as Variant[]).map((v) => ({ value: v, label: VARIANTS[v].label })),
      onPick: (value, v) => ({ pattern: patternsFor(value as Variant).includes(v.pattern) ? v.pattern : patternsFor(value as Variant)[0] }),
      hint: (v) =>
        v.variant === "clasico" ? "Cartón de 5×5 con las 75 bolas y el centro libre." : "Regla propia de Talo: cartón de 3×3, 30 bolas, gana el cartón lleno.",
    },
    {
      kind: "choice",
      key: "pattern",
      label: "Patrón para ganar",
      layout: 4,
      show: (v) => v.variant === "clasico",
      options: patternsFor("clasico").map((p: PatternId) => ({
        value: p,
        label: (
          <span className="flex flex-col items-center gap-1">
            <PatternMap pattern={p} variant="clasico" size={28} />
            {PATTERNS[p].label}
          </span>
        ),
      })),
      hint: (v) => PATTERNS[v.pattern].hint,
    },
    { kind: "choice", key: "speed", label: "Una bola cada", options: choices(SPEEDS, (n) => `${n} s`) },
    {
      kind: "choice",
      key: "fill",
      label: "Bots de relleno",
      layout: 4,
      options: choices(FILL_OPTIONS, (n) => (n ? `Hasta ${n}` : "No")),
      hint: (v) => (v.fill ? `Si son menos de ${v.fill}, se suman bots (se ven como bots) hasta llenar la mesa.` : "Solo juegan los que están en la sala."),
    },
  ],
  create: (v, hostId) => createBingoRoom(hostId, v),
  // With a big screen, this device becomes the screen; the others join by its QR.
  afterCreate: (roomId, v) => (v.view === "pantalla" ? `${roomPath("bingo", roomId)}/pantalla` : roomPath("bingo", roomId)),
  createLabel: (v) => (v.view === "pantalla" ? "Crear sala y abrir la pantalla" : "Crear sala"),
  save: (roomId, v) => saveRoomSettings(roomId, "bingo/state", { ...v }),
  fromMeta: (meta) => {
    const m = normalizeMeta(meta);
    return { view: m.view ?? "celular", mode: m.mode ?? "clasico", cards: m.cards ?? 1, variant: m.variant, pattern: m.pattern, speed: m.speed, fill: m.fill };
  },
};
