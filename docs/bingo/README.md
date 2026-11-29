# Bingo Talo

Bingo social de Talo, en `/bingo`. Gratis, sin dinero, sin apuestas ni azar pagado. Plan completo en [PLAN.md](PLAN.md).

## Qué es real, qué es local y qué falta

### Real (funciona hoy)

- **Reglas puras** (`lib/bingo.ts`): cartones de 75 bolas (5×5, centro libre) y de Exprés (3×3, 30 bolas). Siete patrones: línea, 4 esquinas, X, T, marco, cartón lleno y silueta Talo. Validador de BINGO que solo cuenta marcas de números cantados. Tómbola con CSPRNG (`crypto.getRandomValues`). Frases del locutor y personalidades de bots.
- **Tests** (`npm test`, `lib/bingo.test.ts`): 10.000 cartones por variante sin repetidos ni rangos inválidos, todas las formas de todos los patrones (completas ganan, con una menos no), marcas de números no cantados, centro libre, orden sembrado y tómbola.
- **Solo contra 3, 5 o 7 bots** (`lib/bingoSolo.ts`, `components/bingo/SoloGame.tsx`):
  - Bots Veloz, Despistado y Teatrero, identificados como bots en la mesa y en el podio. El Teatrero a veces canta un BINGO falso y se avergüenza.
  - Cuenta regresiva 3-2-1, locutor con frases, tómbola, bola gigante, últimas bolas y reloj hasta la siguiente bola.
  - Mesa de talos con «¡A 2!» y «¡A 1!» y redoble cuando alguien queda a una, más «¡Duelo final!».
  - Sello con *squash & stretch* y «+5», y BINGO falso con rebote, «¡Casi, te falta una!» y 2 s de espera.
  - Revisión del cartón casilla por casilla, confeti y podio con títulos («Ojo de lince», «Rey del drama», «Por un pelito»). Los empates se reparten los puntos.
- **Desafío del Día**: mismo cartón, mismas bolas y patrón del día para todos, sin bots, un intento por día en el dispositivo. El top 10 se guarda en Firebase (`rooms/_bingo/dia/d{día}`), como en Minigolf.
- **Pulgar y teclado**:
  - Celular: cartón abajo y BINGO fijo al pie, celdas de 44 px o más, números de 20 px o más y 8 px de separación.
  - Teclado: flechas, Espacio o Enter para marcar, B para cantar BINGO y M para silenciar. El foco siempre se ve.
- **Accesibilidad básica**: ARIA de cuadrícula, anuncio de cada bola por `aria-live`, locutor en voz alta opcional (Web Speech), marcado automático opcional, vibración que se puede apagar y `prefers-reduced-motion` respetado.

### Local (sin red)

- Toda la partida Solo corre en el navegador. Solo el top 10 del Desafío del Día usa Firebase.
- Las opciones y preferencias se guardan en `localStorage` (`bingo.opciones`, `bingo.preferencias`, `bingo.dia`).

### Pendiente (fases 2 a 4, ver PLAN.md §7)

- **Fase 2**: audio propio de bingo (por ahora usa los sonidos comunes de Talo: «place», «dice», «tick», «good», «bad», «win»), la variante Fiesta Talo (1–4 cartones, combo por precisión, casillas especiales, talos-ayudantes) y el «¡Brindis Talo!».
- **Fase 3**: salas con amigos por link, juego público con observadores, reacciones y stickers, moderación, reconexión con tu cartón y Fiesta presencial (pantalla grande y QR).
- **Fase 4**: progreso (XP y estrellitas), tienda sin azar, álbum de estampas, peñas, racha semanal, misiones y logros, accesibilidad completa (alto contraste, modo daltónico, interruptor de movimiento) y prueba en celular con CPU limitada.
- **Autoridad de servidor**: Talo no tiene servidor propio (PLAN.md §1). En salas, el BINGO se validará dentro de una transacción de Firebase. Un cliente modificado podría hacer trampa, igual que en el resto de Talo.

## Lo que se probó y lo que no

- `npm test`: 22 tests en verde.
- `npm run build` y `npm run lint` sin errores.
- **Partida Solo de punta a punta**, con Puppeteer en Chrome en tiempo real, en computadora (1280×800) y en celular (390×844): del lobby al podio, con marcado automático y la tecla B, sin errores en consola.
- **No probado**: el Desafío del Día de punta a punta (escribiría una entrada de prueba en el ranking real), la jugabilidad completa solo con el pulgar en un celular físico y el rendimiento con CPU limitada.
