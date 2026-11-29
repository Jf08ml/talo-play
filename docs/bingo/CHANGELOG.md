# Bingo Talo — CHANGELOG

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
