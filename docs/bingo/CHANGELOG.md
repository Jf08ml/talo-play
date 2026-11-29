# Bingo Talo — CHANGELOG

## Fase 4 — Progreso sin dinero y accesibilidad (2026-11-28)

- `lib/bingoProgress.ts` (puro, con tests):
  - XP y niveles; estrellitas que solo se ganan jugando.
  - Tienda directa sin azar (sellos, marcos, voces, efectos).
  - Álbum de 4 salas temáticas con estampas «1 de N», siempre una que falta.
  - 3 misiones diarias con un cambio gratis, racha semanal que nunca castiga, hitos y 35 logros (4 secretos).
  - `applyRound` aplica una ronda y devuelve la recompensa.
- `lib/bingoProgressSync.ts`: progreso en la cuenta (`bingoProgress/{uid}`), unido por la XP más alta y la suma de compras, estampas y logros. La regla está en `database.rules.json` y se publicó el mismo día.
- UI:
  - `ProgressCard` en el lobby, con nivel, estrellitas, racha, misiones con cambio y sala temática, y hojas de Álbum, Tienda y Logros.
  - `RewardPanel` después de cada ronda, en Solo y en salas (una vez por ronda, `bingo.ultimaRonda`).
  - Lo equipado se aplica: colores del sello, marco del cartón, voz del locutor, colores del confeti y tinte de la sala.
- Accesibilidad (`components/bingo/prefs.tsx`):
  - Alto contraste, modo daltónico y reducir movimiento (`bingo-calm`), compartidos por Solo, salas y pantalla grande.
  - Botón de preferencias durante la partida.
- Rendimiento: `PlayerArea` memorizado. Con la CPU 4 veces más lenta y 4 cartones va a 108 fps en celular, sobre el build de producción.
- `Confetti` (componente común) acepta `colors`.

## Fase 2 — Fiesta Talo y audio propio (2026-11-28)

- `lib/bingo.ts`:
  - Casillas especiales (`specialCells`, sembradas por cartón y ronda).
  - Puntos por precisión (`markPoints`, `comboMult`).
  - Escarcha con vecinas, ayudantes (`HELPERS`) y `missedCells`/`bestMissed` para el Radar.
- `lib/bingoFiesta.ts` (puro, con tests): `MyCards`, `tap`, `applyHelper`, `claimCard`, `cardHints` y `withMarks`, compartidos por Solo y salas.
- `components/bingo/PlayerArea.tsx`: barra de Fiesta (puntos, combo, medidor, cargas, 4 ayudantes), pestañas o grilla de cartones y BINGO fijo abajo. Teclas B, 1–4 y Q/W/E/T.
- `CardGrid`: íconos de casillas especiales, resaltado del Radar («¡ESTE!»), texto flotante de puntos, alto contraste, modo daltónico y modo compacto.
- Solo:
  - De 1 a 4 cartones también para los bots, que llevan su propio combo.
  - Fiesta: 300 puntos a repartir más los puntos de cada uno; Clásico: 100 más 5 por marca.
- Salas:
  - `meta.mode` y `meta.cards`; cartones `number[][]`; `claimBingo` con el índice del cartón.
  - Foto de marcas `"puntos;3,7|12"`; `podiumScores`.
  - Las rondas públicas alternan Fiesta y Clásico.
  - En el teclado, R abre las reacciones (ahora 1–4 cambian de cartón).
- «¡Brindis Talo!», «¡Duelo final!» con platillo, «¡Por un pelito!» y «Rey del combo». El podio pone primero a quien cantó BINGO.
- Audio: 14 sonidos nuevos sintetizados en `lib/sfx.ts`.

## Fase 3b — Público, moderación y Fiesta presencial (2026-11-28)

- **Mundos públicos** `BINGO1`–`BINGO3`:
  - `enterOnline` elige el más concurrido con lugar y evita los que tienen a alguien que bloqueaste; `ensureWorld` lo crea si no existe.
  - `nextOnlineRound` encadena las rondas con `onlineMeta` (patrones rápidos y un Exprés cada cuatro).
  - Bots hasta 6, sin chat ni voz.
- **Observar**: `?mirar=1` y `setWatching`: entrar sin cartón y pasar a jugar desde la próxima ronda.
- **Frases predefinidas** sumadas a las reacciones: «¡Suerte a todos!», «¡Uy, casi!», «¡Bien jugado!», «¡Otra ronda!».
- **Moderación** (`components/bingo/moderation.tsx`): al tocar un talo se abre el menú para silenciar, bloquear (en el dispositivo) o reportar (por `feedback`).
- **Al final**: «Agregar a amigos» (con el código de amigo del jugador, si tiene cuenta) y «Seguir jugando juntos» (`followUp`).
- **Fiesta presencial** (`app/bingo/[roomId]/pantalla`): QR gigante, tómbola, locutor en voz alta, mesa y podio. `useBingoClock` pasa a ser compartido.
- **En el resto de Talo**: «Jugar ya» de la home suma el mundo público de Bingo, y el lobby tiene tres pestañas: Amigos, En línea y Solo.

## Fase 3a — Salas con amigos (2026-11-28)

- `lib/bingoRoom.ts`:
  - Salas en RTDB: `startBingo` reparte los cartones y suma los bots de relleno.
  - `drawNext` saca una bola por transacción, guardada por la cantidad de bolas.
  - `claimBingo` valida contra el cartón y las bolas, con ventana de empate (`tieUntil`) y espera tras un BINGO falso.
  - `finishRound` reparte los puntos y `playAgain` arranca otra ronda.
  - Fotos de las marcas para «¡A 1!» y para reconectar, y reacciones predefinidas.
- `components/bingo/RoomGame.tsx`: el mismo escenario que Solo manejado por el estado de la sala. Cualquier cliente mantiene el reloj, el anfitrión de los bots los juega, quien llega tarde mira, hay reacciones con globos y en celular el BINGO queda fijo abajo.
- `app/bingo/[roomId]`: sala de espera con la configuración (`app/bingo/settings.tsx`), podio con «¡Otra ronda!» y ranking.
- Lobby con pestañas «Con amigos» y «Solo». En el catálogo: de 1 a 12 jugadores, para pareja, amigos y grupo.
- `parts.tsx`: `TableStrip` y `ClockRing` pasan a ser compartidos por Solo y las salas.

## Fase 1 — Núcleo (2026-11-28)

- Reglas puras en `lib/bingo.ts`:
  - Variantes Clásico 75 (5×5, centro libre) y Exprés (3×3, 30 bolas, regla propia de Talo).
  - Siete patrones con sus formas: línea, 4 esquinas, X, T, marco, lleno y silueta Talo.
  - Validador de BINGO que ignora marcas de números no cantados.
  - Tómbola con CSPRNG y orden sembrado para el desafío.
  - Frases del Talo Locutor y personalidades de bots.
- Tests con `node:test` y `tsx` (`npm test`): 22 casos, incluidos 10.000 cartones por variante.
- Motor de partida local en `lib/bingoSolo.ts`:
  - Cuenta regresiva, bolas, bots Veloz, Despistado y Teatrero.
  - Reclamos con ventana de empate (todo BINGO válido antes de la siguiente bola comparte el primer lugar).
  - BINGO falso con 2 s de espera.
  - Puntos: 100 repartidos entre los ganadores más 5 por marca correcta.
  - Títulos y top 10 del Desafío del Día.
- Pantalla en `components/bingo/SoloGame.tsx` y `parts.tsx`:
  - Locutor, tómbola SVG, bola gigante, últimas bolas, reloj y mini-mapa del patrón.
  - Mesa de talos con «¡A N!», globos y expresiones.
  - Cartón con sello animado, roving focus y ARIA.
  - BINGO fijo abajo en celular.
  - Banners «¡Duelo final!» y «¡BINGO de X!», confeti y podio con `GameResults`.
- Lobby en `app/bingo/page.tsx`: Solo (variante, patrón, velocidad, bots, marcado automático, locutor en voz alta, vibración) y Desafío del Día.
- Registro en el catálogo: estante Cartas y dados, ícono, ilustración en `GameArt`, guía completa y SEO.
- Animaciones nuevas en `globals.css`: `stamp`, `ball-out`, `drum-spin`, `boing` y `float-up`.
- Arreglo general: el lobby de un juego de 1 jugador dice «1 jugador», no «1 jugadores».
