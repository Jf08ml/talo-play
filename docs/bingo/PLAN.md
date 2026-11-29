# Bingo Talo — PLAN

Un bingo social y rejugable dentro de Talo. Se vuelve por los amigos, la variedad y lo cosmético; nunca por dinero ni por presión.

## 0. Lo que ya hay en Talo (y se reutiliza)

| Necesidad | Lo que existe | Uso en Bingo |
|---|---|---|
| Stack | Next.js 16 (App Router) + React 19, Tailwind v4, Firebase Realtime Database (RTDB) y Storage | Igual |
| Registrar el juego | `lib/games.ts` (catálogo, `GAME_ORDER`, `CATEGORIES`), `GameIcon`, `GameArt`, `lib/guides.ts`, `layout.tsx` con `gameMetadata`/`gameJsonLd` | Bingo en el estante **Cartas y dados** (violeta `#8A4DFF`) |
| Salas por link | `rooms/{id}` + `meta`, `WaitingRoom`, `RoomHeader` (invitar, reglas, chat, voz), `InviteCard`, `RoomSettings`, `BackToRoomButton` | Fase 3 |
| Identidad | `useClientIdentity` (id + nombre + color sin registro), cuentas de Google opcionales (`AccountProvider`) | Invitados sin registro |
| Talos | `components/Talo.tsx` (expresiones), `playerTalo(id, color, size)` | Cada jugador es su talo; el locutor es un talo |
| Marca | Tinta `#111111`, amarillo `#FFD400`, color del estante (`gameColors`), fuentes Dela Gothic One / Albert Sans | HUD y cartón |
| Sonido | `lib/sfx.ts` (Web Audio sintetizado, silencio compartido `talo.sonido`) | Se le suman sonidos de bingo |
| Confeti y podio | `Confetti`, `GameResults` (`components/Results.tsx`) | Podio final |
| Progreso | Patrón de Arena/Carreras/Viborita: `lib/*Progress.ts` local + `*ProgressSync.ts` en `xProgress/{uid}` | Fase 4 |
| Rankings del día | Minigolf/Puentes: top 10 en `rooms/_x/dia/d{yyyymmdd}` | Desafío del Día |
| Reacciones/moderación | Plaza (frases predefinidas, reportes, silenciar), `blocks`, amigos | Fase 3 |

## 1. Honestidad sobre el backend

**Talo no tiene servidor propio.** Todo corre en los navegadores y el tiempo real lo da Firebase RTDB (con transacciones). Solo hay una ruta de servidor (`app/api/voz/token`).

Qué significa para los puntos de «El servidor manda»:

| Requisito | Cómo se cumple en Talo hoy | Qué falta para cumplirlo del todo |
|---|---|---|
| CSPRNG | Cada bola se sortea con `crypto.getRandomValues` (`secureInt`) | — |
| El cliente nunca recibe el orden futuro | En salas, la bola se sortea **cuando hace falta**, dentro de una transacción; el orden futuro no existe en ningún lado | — |
| Semilla guardada para auditoría | Se guarda la lista de bolas cantadas con su hora (`balls`) | Con un servidor, la semilla del CSPRNG |
| Validar cada marca y cada BINGO | El BINGO se valida **dentro de la transacción** contra las bolas cantadas y el cartón guardado en la sala | Un cliente modificado con DevTools puede escribir lo que quiera: es el mismo límite que el resto de Talo (aceptado en `CLAUDE.md`) |
| Limitar la frecuencia de marcas | Las marcas son locales; solo se guarda la foto del cartón para reconectar, con escrituras espaciadas | — |
| Progreso, álbum, inventario y rankings en el servidor | En RTDB bajo `bingoProgress/{uid}` con reglas de solo-dueño (como Arena) | Validarlos de verdad requiere un servidor (Cloud Functions o una ruta con `firebase-admin`) |

**Opción si se quiere autoridad real:** una ruta `app/api/bingo/*` con `firebase-admin` (sortea, guarda la semilla y valida reclamos) y reglas que solo dejen escribir al servidor. Necesita credenciales de servicio, que hoy no están. Queda como decisión pendiente.

**Fase 1 no usa red**, salvo el ranking del Desafío del Día.

## 2. Reglas

- **Clásico 75**: cartón 5×5, B 1–15, I 16–30, N 31–45 (centro libre Talo), G 46–60, O 61–75. Patrones: línea, 4 esquinas, X, T, marco, cartón lleno, silueta Talo (talo con los dos ojos sin marcar). Marcado manual (se puede desmarcar); auto-marcado como opción de accesibilidad. Sin poderes ni ventaja por velocidad.
- **Exprés** (regla propia de Talo): cartón 3×3, 30 bolas (1–10 / 11–20 / 21–30), gana el cartón lleno, < 90 s.
- **Fiesta Talo** (fase 2): 1–4 cartones, combo por precisión, casillas especiales y talos-ayudantes; siempre hay una sala clásica al lado.
- **Marcas que cuentan**: solo números cantados. Tocar un número que no salió da un aviso sin castigo.
- **Falso BINGO**: rebote gracioso, «¡Casi, te falta una!» y 2 s de espera. Nadie queda eliminado.
- **Empates**: todo BINGO válido antes de la siguiente bola comparte el primer lugar y se reparten **puntos**.

## 3. Archivos

```
lib/bingo.ts                pura: variantes, cartones, patrones, validadores, tómbola, frases del locutor, bots
lib/bingo.test.ts           tests (node:test + tsx): 10.000 cartones, todos los patrones
lib/bingoSolo.ts            (fase 1) motor de una partida local: tiempos, bots, reclamos, puntaje
lib/bingoRoom.ts            (fase 3) salas en RTDB
lib/bingoProgress.ts        (fase 4) XP, estrellitas, álbum, logros, misiones
app/bingo/page.tsx          lobby: Solo, Desafío del Día (y luego salas)
app/bingo/layout.tsx        SEO del juego
app/bingo/[roomId]/…        (fase 3) sala
components/bingo/
  SoloGame.tsx              pantalla de juego local
  Caller.tsx                locutor, tómbola, bola gigante, últimas bolas, reloj
  CardGrid.tsx              el cartón (pulgar y teclado, ARIA)
  PatternMap.tsx            mini-mapa del patrón
  Table.tsx                 los talos de la mesa con «¡A 1!»
docs/bingo/                 PLAN, README, CHANGELOG, ASSETS
```

## 4. Modelo de datos (salas, fase 3)

```
rooms/{id}/meta            { game: "bingo", hostId, variant, pattern, speed, cards, bots, mode: "clasico"|"fiesta" }
rooms/{id}/bingo/state     { status: waiting|countdown|playing|checking|finished, gameNo, startedAt,
                             players: {id: {name, color}}, bots: {id: {name, kind}},
                             cards: {id: [Card…]},               // fijos por partida
                             balls: [{n, at}],                     // cantadas, en orden, con hora del servidor
                             claims: {id: {at, ball, ok}},         // reclamos y su resultado
                             winners: [id…], scores: {id: puntos} }
rooms/{id}/bingo/marks/g{n}/{id}   foto de mis marcas (para reconectar), escrita cada ~1 s
rooms/{id}/bingo/fx/g{n}/{pushId}  reacciones y stickers (frases predefinidas)
rooms/_bingo/dia/d{yyyymmdd}       top 10 del Desafío del Día
bingoProgress/{uid}                progreso (reglas de solo-dueño)
```

## 5. Eventos de red (nombres del pedido → Talo)

| Evento | En Talo |
|---|---|
| `room:join` | `joinPresence` + transacción `joinBingo` |
| `game:start` | transacción `startBingo` (genera cartones, `startedAt` con cuenta regresiva) |
| `ball:drawn` | transacción `drawNext(expectedCount)` desde cualquier cliente al vencer el tiempo (idempotente por la cantidad de bolas) |
| `mark` | local + foto en `marks/` |
| `bingo:claim` | transacción `claimBingo(id, cardIndex, marks)` |
| `bingo:result` | el mismo estado: `claims[id].ok`, y al cerrarse la ventana (la siguiente bola) `winners` |
| `power:use` | (fase 2, Fiesta) local: los ayudantes solo tocan tu propio cartón |
| `emote` | push a `fx/` |
| `game:end` | `status: finished` |

## 6. Riesgos

1. **Sin servidor autoritativo** (§1): se puede hacer trampa con DevTools. Mitigación: validar dentro de la transacción; documentado.
2. **Relojes**: las bolas usan la hora del servidor (`serverNow`); el que dibuja la bola es cualquier cliente cuando vence el tiempo, con guarda por cantidad.
3. **Rendimiento en celulares modestos**: SVG/DOM livianos, sin `shadowBlur`, animaciones con `transform`/`opacity`, `prefers-reduced-motion`.
4. **Alcance**: el pedido son 4 fases grandes; se entregan por fases, cada una funcionando.
5. **Lenguaje**: nada de «premio», «jackpot», «apostar», «pagar» ni «dinero»; revisado con un grep antes de cada entrega.

## 7. Fases

1. **Núcleo** (hecha): reglas puras + tests, tómbola 2D, Solo contra 3–7 bots con personalidad (identificados), Desafío del Día, pulgar y teclado, Talo Locutor.
2. **Hecha**: estilo y show completos, audio propio, Fiesta Talo, «¡Duelo final!», «¡Brindis Talo!», podio con títulos.
3. **Hecha**: salas por link, lobby, público, observar, amigos, reacciones, moderación, reconexión, Fiesta presencial (pantalla + QR).
4. **Hecha salvo peñas y regalos o intercambios entre amigos** (necesitan reglas nuevas en Firebase y quedaron para el final): progreso, álbum, tienda sin azar, accesibilidad completa, prueba con CPU limitada.
