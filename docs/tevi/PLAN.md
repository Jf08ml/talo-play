# ¡Te vi, Talo!

Las escondidas en 3D, en cuatro mapas, en `/te-vi-talo` (id `tevi`). Este documento cuenta cómo se llevó el plan del moderador (núcleo del MVP, Fase 0) a lo que ya usa Talo, **sin servidor propio**: nada de Colyseus, Fly.io, App Check ni Firestore. Todo corre sobre Firebase Realtime Database, como el resto de los juegos.

## Del plan a Talo

| El plan pedía | Cómo quedó |
| --- | --- |
| Servidor autoritativo a 20 Hz (Colyseus) | No hay autoridad. Cada teléfono mueve su talo y publica su pose (`poses/{id}`, ~10 Hz). Los bots y los ausentes los corre el *bot host* (el conectado con el id más bajo), como en El gran golpe. |
| El servidor decide capturas | Cada escondite es una hoja `box/g{n}/c{i}`. Esconderse, salir, dejar el señuelo y abrir son transacciones sobre esa hoja. Si alguien sale justo cuando el buscador abre, gana uno solo. La captura (`capture`) es otra transacción sobre el estado, protegida por la fase y por quién busca. |
| Temporizadores (`phaseEndsAt`) | Hora del servidor: `startedAt` + 12 s para esconderse + el tiempo de búsqueda. Cualquier cliente cierra la ronda (`closeRound`). |
| `@view()`, una vista por rol, y un test que falle si el buscador recibe campos secretos | **Esto no se puede sin servidor.** Quien abra DevTools puede leer en qué escondite está cada uno. Es el mismo trato que Batalla naval o El impostor. Lo que sí se respeta: las pantallas y los bots solo usan lo que su rol ve (`seekerObservation` y `hiderObservation` en `lib/teviSim.ts`). |
| Anti-cheat (intenciones, topes de velocidad) | No hay. El cliente dice dónde está. Igual que en los demás juegos sin autoridad. |
| Reconexión de unos 15 s | Quien falta más de `GONE_MS` (15 s) pasa a `auto` y lo juega el bot host desde su última pose. Al volver, `joinTevi` lo devuelve. |
| Firestore para perfiles y partidas | Ranking de Talo (`useAwardMatch`). Puntos, veces que buscó cada uno y «quién encontró a quién» viven en el estado de la sala. |
| App Check y límites de mensajes | No aplica. Las reglas de `rooms/` son las de siempre. |
| Medir la Fase 0 | Eventos de GA `tevi_round_end` (rol, ganó, sobrevivió, capturas, `dead_pct`, aperturas y `hinted_pct`) y `tevi_rematch`. |

## El núcleo, tal como quedó

- **Sala**: privadas desde 2 personas, con bots opcionales (al menos 3 en total). Públicas `TEVI01`–`TEVI04` (tienen I, 0 y 1, así que `generateRoomCode` nunca las genera) de 4 a 6. Con menos de 4 personas, a los 6 s aparece «Entrar con IA» o «Esperar humanos», y los bots completan hasta 6. «Contra bots» desde el lobby.
- **Ronda**: 2,5 s de preparación, 12 s para esconderse (el buscador ve la pantalla negra), 60, 80 o 100 s de búsqueda (80 por defecto y en línea) y 10 s de revelación.
- **Victoria y puntos** (`POINTS`): el buscador gana si encuentra a todos; si no, los escondidos. Sobrevivir suma 3, «¡Casi me encuentra!» 1 (hasta 3), un señuelo mordido 2, cada captura 2, encontrar a todos 3 más y acertar la apuesta 1.
- **Rotación**: busca la persona que menos buscó en la sala. Si hay una sola persona, los bots también buscan, por turnos.
- **Contenedores**: 20 puntos fijos en La Juguetería, de los que cada ronda enciende 12 a 14 según la semilla (`activeContainers`). Hay ocho tipos: caja, baúl, regalo, canasto, tambor, casita, barril y ropero.
- **Abrir vacío**: el buscador queda 1,1 s mareado (1,8 s si era un señuelo).
- **Sonar**: cada 15 s marca un área de 4 m de radio cerca del escondido más cercano, desplazada hasta 2,6 m, y dice si está caliente, tibio o frío. Nunca marca el lugar exacto.
- **Señuelo**: uno por ronda, en un escondite vacío a menos de 5 m. Se mueve solo cada unos 3 s desde que empieza la búsqueda.
- **Anti-acampada** (opción de sala, encendida por defecto): un escondite con la misma persona adentro por 40 s empieza a moverse. Se ve igual que un señuelo, a propósito.
- **Controles**: joystick flotante y dos botones grandes por rol. Escondido: «Esconderse» y «Señuelo». Buscador: «Abrir» (o «¡Te vi!» si hay alguien a la vista y al alcance) y «Sonar». Para salir del escondite se empuja el joystick, no hay botón. En teclado: WASD o flechas, Espacio o E, y Q.
- **Capturados**: ven con los ojos del buscador (misma cámara y misma niebla). Tienen emojis (con el murmullo del público, que no dice dónde está nadie) y una apuesta gratis «¿quién sobrevive?».
- **Bots**: fácil, medio y difícil, con estilos. Escondidos: quieto, nervioso y astuto. Buscadores: metódico, olfato y apurado. Reciben la misma observación que una persona de su rol y siempre se ven como bots («Nombre · bot»).
- **Vista**: 3D (three.js, `lib/tevi3d.ts`) o 2D desde arriba (`lib/teviDraw.ts`), con las mismas reglas y la misma niebla, que es el polígono de visión. Si el 3D va lento, pasa solo a 2D.
- **Rivalidad**: «Ana te encontró 3 veces», con los conteos `found` de la sala, en los avisos y en los resultados.

## Lo que se sumó después del núcleo

El plan dejaba esto fuera del MVP, para medirlo de a una cosa. Se pidió todo junto, así que cada extra es **una opción de sala que se puede apagar**: así se puede comparar con y sin cada uno.

- **Mapas** (`MAPS` en `lib/teviMap.ts`): La Juguetería (26×18 m), La Casa (42×28 m, siete ambientes con puertas), La Lavandería (30×20 m, con torres de lavarropas que tapan la vista) y El Teatro (40×26 m: escenario, bastidores, butacas y hall). Cada mapa tiene sus escondites, cuántos se encienden por ronda y su tiempo de búsqueda. La sala elige uno o «al azar».
- **Escondites humanos** (`SPOTS`, 18 tipos). Además de las cajas, baúles y regalos están la cama, la mesa con mantel, el sillón, la cortina, el perchero, la alfombra, la pila de ropa, la planta, la bañera y la trampilla del escenario. Cada uno define:
  - cuántos caben, de 1 a 3 (al abrirlo se encuentra a todos los de adentro);
  - hasta dónde se ve desde adentro;
  - qué delata de cerca: los pies (cortina, perchero), el bulto (alfombra, ropa) o la silueta (planta, sillón);
  - el verbo del buscador («Mirar debajo», «Correr la cortina»…);
  - si se puede caminar por encima (la alfombra y la trampilla, sí).
- **Huellas**: cada cliente arma las pisadas a partir de las poses de quien camina al aire libre, y duran 7 s. El buscador (también el bot) las ve en su campo visual y puede seguirlas. Si terminan junto a un escondite, ese escondite queda sospechoso.
- **Estrellitas**: aparecen por el mapa durante la búsqueda, cada una en un lugar que sale de la semilla. Se toman con una transacción en `stars/g{n}/s{i}`, suman 1 punto y reaparecen en otro lugar a los 12 s. Los bots escondidos salen a buscarlas cuando no ven al buscador.
- **Escondite especial**: uno por ronda, dorado, para una sola persona y sin nada que delate. Sobrevivir adentro suma 4. Cada unos 11 s aparece «¡Aguanta!»: hay que mantener apretado el botón grande (o Espacio) 0,9 s dentro de una ventana de 3 s. Si no, el escondite se sacude 3 s (`loud` en su hoja), igual que un señuelo.
- **Contagio**: los encontrados se levantan a los 2,5 s y salen a buscar, con sus propias capturas y sus puntos. No tienen sonar. El ranking pasa a ser por puntos. En las mesas públicas, una de cada cuatro rondas es de contagio.
- **Cosméticos** (`lib/teviProgress.ts`): experiencia por ronda, niveles con la curva de la Arena, tres misiones por día, 10 sombreros y 6 formas de huella que se desbloquean por nivel. Son solo apariencia: las huellas de todos son del mismo color oscuro y solo cambia el dibujo. Se guarda en `tevi.progreso` y, con cuenta, en `teviProgress/{uid}`; la regla nueva está en `database.rules.json` y hay que desplegarla con `firebase deploy --only database`.

- **Persecuciones**: al salir de un escondite hay un pique (`DASH_MS` a `DASH_MULT`, se recarga en `DASH_COOLDOWN_MS`). Si el buscador te ve al aire libre aparece «¡Te vio!» y suena un latido (`setChase`); el buscador recibe «¡Ahí hay uno!». Si te tuvo a la vista `ESCAPE_SEEN_MS` y te pierde `ESCAPE_LOST_MS`, sumas «¡Escapaste!» (+2, hasta dos por ronda, `addEscape`). Portazo: si te metes en un escondite habiendo sido visto hace menos de `SLAM_RECENT_MS`, ese escondite y los dos más cercanos se sacuden a la vez (`slamAround`, `loud`), así el buscador duda.

Sigue sin hacerse el «cascabel», que era una variante a probar en la Fase 0.

## Lo que dice la simulación (antes de medir con personas)

`lib/tevi.test.ts` juega rondas completas sin pantalla en los cuatro mapas, con los bots reales en los dos lados y las reglas nuevas: lugar para varios, pistas, huellas y el sonar. Son 12 rondas por nivel y por mapa, con 5 escondidos.

- Con las cifras del primer plan (La Juguetería, 12–14 escondites, 80 s), **un buscador que barre en orden alcanza a abrirlos todos**: la primera versión del bot encontraba a todos con una mediana de 38 s. El riesgo para la meta de la Fase 0 (que sobreviva entre el 30 y el 50 %) es el buscador metódico.
- Para que los bots fueran parejos, el buscador bot camina más lento, mira alrededor después de cada apertura y se olvida de lo que abrió. Los escondidos bot se reparten, huyen sin trabarse y se mudan a escondites que vieron abrir.

Supervivencia hoy, por mapa y nivel de los bots:

| Mapa | Fácil | Medio | Difícil |
| --- | --- | --- | --- |
| La Juguetería | 33 % | 22 % | 8 % |
| La Casa | 50 % | 50 % | 7 % |
| La Lavandería | 30 % | 15 % | 3 % |
| El Teatro | 40 % | 42 % | 8 % |

- La Lavandería primero era tan abierta que con bots difíciles no sobrevivía nadie. Por eso tiene torres de lavarropas que tapan la vista.
- Si con personas la supervivencia queda por debajo del 30 %, las palancas son: más escondites encendidos por ronda, más lejos entre sí, una pequeña demora al abrir, pistas que se vean desde menos distancia, o probar el cascabel.
