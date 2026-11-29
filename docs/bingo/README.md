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
- **Salas con amigos por link** (`lib/bingoRoom.ts`, `app/bingo/[roomId]`, `components/bingo/RoomGame.tsx`):
  - Pestaña «Con amigos» del lobby, con la sala de espera de siempre: invitar, código, configuración del anfitrión (variante, patrón, velocidad de 3/5/7 s y bots de relleno hasta 4, 6 u 8), reglas, chat y voz.
  - Cada bola se sortea en una transacción al vencer el tiempo; la dispara cualquier cliente y la cantidad de bolas evita que se repita.
  - Cada BINGO se valida en una transacción contra el cartón repartido y las bolas cantadas. Los BINGOS válidos antes de la bola siguiente comparten el primer lugar.
  - Los bots de relleno, marcados como bots, los juega el conectado con el id más bajo, y si se va los toma otro.
  - **Reconexión**: el cartón queda guardado en la sala y las marcas se guardan cada medio segundo, así que al recargar vuelves con tu cartón y tus marcas.
  - **Observar**: quien llega con la ronda empezada mira y entra en la siguiente.
  - **Reacciones**: 8 stickers predefinidos (teclas 1–8); en celular se despliegan con un botón.
  - «¡Otra ronda!» sin salir de la sala, o «Volver a la sala» para cambiar la configuración. Ranking de Talo con `useAwardMatch`.
  - Una sala puede quedar «abierta» desde la sala de espera, con el sistema de salas abiertas que ya tiene Talo: aparece en «Salas abiertas» y entra quien quiera.
  - Al final: «Agregar a amigos» (con el código de amigo de los que tienen cuenta de Google) y «Seguir jugando juntos» (arma una sala privada y todos ven «X armó una sala: unirme»).
- **Mundos públicos** `BINGO1`–`BINGO3` (pestaña «En línea» del lobby y «Jugar ya» de la home):
  - Mesas de hasta 12 personas, con bots de relleno hasta 6 que se ven como bots.
  - Las rondas se encadenan solas: 14 s de resultados y otra ronda, con patrones rápidos que van rotando y un Exprés cada cuatro.
  - Sin chat ni voz: solo reacciones y frases predefinidas.
  - «Solo mirar» entra sin cartón, y desde la sala se puede pasar a jugar.
  - Un link directo a un mundo que no existe lo crea en el momento.
- **Moderación en un toque**: tocar el talo de una persona abre «Silenciar sus reacciones», «Bloquear» y «Reportar».
  - Silenciar y bloquear se guardan en el dispositivo; bloquear además evita que «Jugar en línea» te siente en la mesa de esa persona.
  - El reporte llega a los administradores como un mensaje en `feedback`, el mismo canal de «Ideas».
- **Fiesta presencial** (`/bingo/{código}/pantalla`, se abre desde la sala de espera):
  - La tele o el proyector muestra el QR gigante y quién entró; después la tómbola, la bola enorme, el locutor en voz alta, el patrón, la mesa y un QR chico en la esquina; y al final, el podio con «¡Otra ronda!».
  - La pantalla no es jugadora: no entra en la presencia, mantiene el reloj como cualquier cliente y los bots los juegan los celulares.
- **Desafío del Día**: mismo cartón, mismas bolas y patrón del día para todos, sin bots, un intento por día en el dispositivo. El top 10 se guarda en Firebase (`rooms/_bingo/dia/d{día}`), como en Minigolf.
- **Pulgar y teclado**:
  - Celular: cartón abajo y BINGO fijo al pie, celdas de 44 px o más, números de 20 px o más y 8 px de separación.
  - Teclado: flechas, Espacio o Enter para marcar, B para cantar BINGO y M para silenciar. El foco siempre se ve.
- **Fiesta Talo** (fase 2; `lib/bingoFiesta.ts`, `components/bingo/PlayerArea.tsx`), en Solo, en salas (`meta.mode`) y en una de cada dos rondas públicas:
  - De 1 a 4 cartones (`meta.cards`). En el celular hay uno grande con pestañas: un punto rojo avisa si se te pasó un número cantado en otro, y la pestaña dice «¡A 1!». En pantalla ancha van todos en grilla. Las teclas 1–4 cambian de cartón.
  - **Combo por precisión, no por velocidad**: marcar antes de la bola siguiente vale 25 por el multiplicador (×2 cada 3 seguidas, hasta ×4) y carga el medidor; marcar tarde vale la mitad. Un toque equivocado solo corta el combo.
  - **Casillas especiales**, de 2 a 3 por cartón y las mismas en todas las pantallas (semilla de la ronda): Estrella (+50), Estampa (suelta una estampa para el álbum) y Escarchada (dos toques, o uno si ya marcaste una vecina).
  - **Talos-ayudantes**, con una carga por cada medidor lleno (máximo 3): Radar (Q, resalta los números cantados que se te pasaron y el que te deja más cerca), Doble Sello (W, marca dos ya cantados), Rompehielos (E) y Escudo de Combo (T). Ninguno mira bolas futuras, marca números no cantados ni toca el cartón de otro.
  - **«¡Brindis Talo!»**: al primer BINGO bien cantado, toda la mesa brinda (cartel, sonido, talos contentos en vez de tristes) y todos suman estrellitas.
  - **«¡Duelo final!»** con platillo cuando dos o más quedan a una, y **«¡Por un pelito!»** para quien queda a una (con una estampa de regalo).
  - El podio pone primero a quienes cantaron BINGO y después ordena por puntos. Título nuevo: «Rey del combo».
- **Audio propio** (fase 2, sintetizado en `lib/sfx.ts`): sello, quitar sello, bombo, redoble, platillo, fanfarria, «boing» del BINGO falso, cuenta regresiva y largada, brindis, hielo, combo, carga de ayudante y estrella. Se silencia con el botón de siempre (`talo.sonido`).
- **Progreso** (fase 4; `lib/bingoProgress.ts`, tarjeta en el lobby y panel tras cada ronda):
  - XP y niveles (la curva de Arena). Estrellitas que solo se ganan jugando: por participar, por el brindis, por quedar a una, por jugar en grupo, por misiones y por logros. **No se compran.**
  - **Tienda directa, sin azar**: sellos (colores, dorado, arcoíris), marcos de cartón, voces del locutor (tono y velocidad) y efectos del BINGO (colores del confeti), cada cosa con su precio fijo y un nivel mínimo. Todo es solo de aspecto.
  - **Álbum** con 4 salas temáticas (Parque de Juguetes, Feria Nocturna, Playa Talo y Estación Espacial, que se abren en los niveles 1, 3, 6 y 10) de 8 estampas cada una. Una estampa siempre es una que te falta, con la misma probabilidad para todas, y el álbum lo muestra («próxima: 1 de 5»). Con la sala completa te dan estrellitas. La sala elegida tiñe el borde del locutor.
  - **Tres misiones al día**, opcionales y las mismas para todos ese día UTC, con un cambio gratis por día.
  - **Racha semanal**: alcanza con jugar un día por semana, y perder una semana no te quita nada.
  - **35 logros**, 4 secretos (se ven como «???»), con 10 estrellitas cada uno. Hitos que nunca se reinician.
  - Con cuenta de Google se guarda en `bingoProgress/{uid}` (solo lo lee y escribe su dueño). Al iniciar sesión se une con el del dispositivo: gana la XP más alta y se suman las compras, estampas y logros. Las reglas de esa ruta se publicaron el 2026-11-28.
- **Accesibilidad completa** (fase 4, `components/bingo/prefs.tsx`), en el lobby, en la sala de espera y en el botón de preferencias durante la partida:
  - **Alto contraste**: bordes más gruesos y sello negro con el número en amarillo.
  - **Modo daltónico**: cada columna lleva una figura (▲ ● ■ ◆ ★) además del color.
  - **Reducir movimiento**: corta rebotes, giros, pulsos y confeti (clase `bingo-calm`). Sin elegir nada, sigue `prefers-reduced-motion`.
  - Además, como antes: ARIA de cuadrícula, cada bola anunciada por `aria-live`, locutor en voz alta (con la voz equipada), marcado automático y vibración que se puede apagar.

### Local (sin red)

- Toda la partida Solo corre en el navegador. Solo el top 10 del Desafío del Día usa Firebase.
- Las opciones y preferencias se guardan en `localStorage` (`bingo.opciones`, `bingo.preferencias`, `bingo.dia`).
- El progreso sin cuenta vive en `bingo.progreso`, y la última recompensa de sala aplicada en `bingo.ultimaRonda`, para que al recargar no se cobre dos veces.

### Pendiente

- **Peñas y regalos o intercambios entre amigos** (fase 4): necesitan datos compartidos y reglas nuevas en Firebase (que solo amigos confirmados puedan dar o recibir). Quedaron para el final y se consultan antes de publicar esas reglas.
- **Pantalla grande con puntos y combos en vivo**: hoy la tele solo los muestra en el podio. Se pueden leer de las fotos de marcas (`marks/g{n}/{id}`).
- **Modo TV** en la pantalla de Bingo, como en las demás pantallas grandes. Probablemente no haga falta (es HTML y SVG livianos); conviene probar primero en una smart TV real.
- Límites honestos de la fase 3:
  - Bloquear es local: no usa los bloqueos de la cuenta, porque en la sala no se conoce la cuenta de los demás.
  - Las frases de las salas públicas son fijas: no hay chat filtrado con desconocidos.
- **Autoridad de servidor**: Talo no tiene servidor propio (PLAN.md §1). En salas, el BINGO se valida dentro de una transacción de Firebase. Los puntos de Fiesta los informa cada jugador en su foto de marcas y solo cuentan para el podio, no para el ganador. Un cliente modificado podría hacer trampa, igual que en el resto de Talo.

## Lo que se probó y lo que no

- `npm test`: 37 tests en verde (reglas, Fiesta Talo y progreso).
- `npm run build` y `npm run lint` sin errores.
- **Fases 2 y 4**, con Puppeteer sobre el build de producción (`next start`):
  - **Solo en Fiesta Talo con 4 cartones**, en celular (390×844) y en computadora (1280×800), del lobby al podio, usando los ayudantes con Q/W/E/T y las pestañas de cartón, sin errores en consola. El progreso quedó guardado: XP, estrellitas, estampas, misiones, racha y logros.
  - **Con la CPU 4 veces más lenta** (`Emulation.setCPUThrottlingRate`), con 4 cartones y 5 bots: 108 fps en celular (cuadro más lento: 42 ms) y 98 en computadora. En modo desarrollo daba 13 fps hasta que `PlayerArea` dejó de redibujarse 10 veces por segundo.
  - **Sala en Fiesta con 2 cartones**: Ana en computadora, Beto en celular y 2 bots. Beto recargó y recuperó sus marcas. Al final los dos vieron el brindis y el panel de recompensas, y Beto también «¡Por un pelito!». Sin errores. Las salas de prueba se borraron.
- **Fase 3**, con Puppeteer: sala con amigos de punta a punta (con reconexión), mundo público (con «Solo mirar» y rondas que se encadenan solas) y Fiesta presencial en 1920×1080. Las salas de prueba se borraron.
- **No probado**:
  - El progreso guardado en una cuenta de Google de punta a punta (las reglas ya están publicadas).
  - El Desafío del Día de punta a punta (escribiría una entrada de prueba en el ranking real).
  - «Agregar a amigos» con dos cuentas reales.
  - El reporte enviado.
  - La Fiesta presencial en una tele de verdad.
  - Un celular físico: la medición con CPU limitada es una emulación en Chrome de escritorio.
