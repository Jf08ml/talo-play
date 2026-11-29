"use client";

import { BOT_OPTIONS, DEFAULT_SETTINGS, createTeviRoom, normalizeMeta, type TeviSettings } from "@/lib/tevi";
import { MAPS, MAP_IDS } from "@/lib/teviMap";
import { SEEK_OPTIONS, type BotLevel } from "@/lib/teviSim";
import { saveRoomSettings } from "@/lib/roomSettings";
import { choices, type GameSettings } from "@/components/RoomSettings";

export const LEVEL_HINT: Record<BotLevel, string> = {
  facil: "Se esconden donde pueden y buscan sin mucho plan: para aprender.",
  medio: "Usan el sonar, siguen huellas y a veces dejan señuelos.",
  dificil: "Leen cada pista, se cambian de escondite y buscan con método.",
};

/** The map, how long the seeking lasts, bots, and the extras (each can be turned off). */
export const SETTINGS: GameSettings<TeviSettings> = {
  game: "tevi",
  initial: DEFAULT_SETTINGS,
  fields: [
    {
      kind: "choice",
      key: "map",
      label: "Mapa",
      options: [{ value: "azar", label: "Al azar" }, ...MAP_IDS.map((id) => ({ value: id, label: MAPS[id].name }))],
      hint: (v) => (v.map === "azar" ? "Cada ronda en un mapa distinto." : MAPS[v.map]?.hint),
    },
    {
      kind: "choice",
      key: "seek",
      label: "Tiempo para buscar",
      options: choices(SEEK_OPTIONS, (n) => (n ? `${n} s` : "Según el mapa")),
      hint: () => "Antes, todos tienen 12 segundos para esconderse. Los mapas grandes dan más tiempo.",
    },
    {
      kind: "choice",
      key: "bots",
      label: "Bots",
      layout: 6,
      options: choices(BOT_OPTIONS, (n) => (n ? `${n}` : "No")),
      hint: (v) => (v.bots ? "Se suman a la sala (hasta 8 en total) y siempre se ven como bots." : "Solo los de la sala (con menos de 3, se suman bots igual)."),
    },
    {
      kind: "choice",
      key: "botLevel",
      label: "Cómo juegan los bots",
      options: [
        { value: "facil", label: "Fácil" },
        { value: "medio", label: "Medio" },
        { value: "dificil", label: "Difícil" },
      ],
      hint: (v) => LEVEL_HINT[v.botLevel],
    },
    { kind: "toggle", key: "huellas", label: "Huellas", hint: "Al caminar dejas pisadas por unos segundos: el buscador puede seguirlas." },
    { kind: "toggle", key: "estrellitas", label: "Estrellitas", hint: "Aparecen estrellas mientras te buscan: salir a juntarlas suma, pero te expone." },
    { kind: "toggle", key: "especial", label: "Escondite especial", hint: "Uno dorado por ronda: si sobrevives ahí sumas 4, pero cada tanto hay que aguantar." },
    { kind: "toggle", key: "contagio", label: "Contagio", hint: "Los que encuentran salen a buscar con el buscador." },
    { kind: "toggle", key: "anticamp", label: "Escondites que se delatan", hint: "Si alguien se queda 40 segundos en el mismo lugar, el escondite empieza a moverse solo." },
  ],
  create: (v, hostId) => createTeviRoom(hostId, v),
  save: (roomId, v) => saveRoomSettings(roomId, "tevi/state", { ...v }, { botLevel: v.botLevel }),
  fromMeta: (meta) => {
    const m = normalizeMeta(meta);
    return { map: m.map, seek: m.seek, bots: m.bots, botLevel: m.botLevel, anticamp: m.anticamp, contagio: m.contagio, huellas: m.huellas, estrellitas: m.estrellitas, especial: m.especial };
  },
};
