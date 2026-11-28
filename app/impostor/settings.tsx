"use client";

import { createImpostorRoom, normalizeMeta, type ClueMode } from "@/lib/impostor";
import { IMPOSTOR_CATEGORIES, type ImpostorCategory } from "@/lib/impostorWords";
import { saveRoomSettings } from "@/lib/roomSettings";
import type { GameSettings } from "@/components/RoomSettings";

type Settings = { categories: ImpostorCategory[]; clueMode: ClueMode; impostorHint: boolean; lastChance: boolean };

export const SETTINGS: GameSettings<Settings> = {
  game: "impostor",
  initial: { categories: IMPOSTOR_CATEGORIES.map((c) => c.id), clueMode: "app", impostorHint: true, lastChance: false },
  fields: [
    {
      kind: "choice",
      key: "clueMode",
      label: "¿Dónde dan las pistas?",
      layout: "segment",
      options: [
        { value: "app", label: "En la app" },
        { value: "voz", label: "En voz alta" },
      ],
      hint: (v) =>
        v.clueMode === "app"
          ? "Por turnos, cada uno escribe su pista, las vueltas que quieran. Ideal a distancia."
          : "Están juntos: la app reparte las cartas y organiza la votación.",
    },
    {
      kind: "multi",
      key: "categories",
      label: "Categorías",
      options: IMPOSTOR_CATEGORIES.map((c) => ({ value: c.id, label: `${c.emoji} ${c.label}` })),
    },
    { kind: "toggle", key: "impostorHint", label: "El impostor sabe la categoría", hint: "Más fácil para él." },
    {
      kind: "toggle",
      key: "lastChance",
      label: "Última chance del impostor",
      hint: "Si lo descubren, puede arriesgar la palabra: si acierta, gana igual.",
    },
  ],
  problem: (v) => (v.categories.length === 0 ? "Elige al menos una categoría." : null),
  create: (v, hostId) => createImpostorRoom(v, hostId),
  save: (roomId, v) => saveRoomSettings(roomId, "impostor/state", v),
  fromMeta: (meta) => normalizeMeta(meta),
};
