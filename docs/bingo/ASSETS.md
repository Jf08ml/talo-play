# Bingo Talo — modelos y sonidos

Todo es opcional. El juego ya funciona con SVG y DOM livianos, y nada de esto debe bloquear la carga inicial: los modelos se cargarían de forma diferida, como en Viborita y Minigolf.

## Modelos Meshy

**Estilo para todos:** «toy style, rounded, chunky, glossy plastic, flat bright colors, low poly, game asset».

**Formato:** `.glb`, que se comprime con meshopt y texturas webp de 256 px (como `public/models/vibora/`).

| Archivo | Prompt | Triángulos |
|---|---|---|
| `tombola.glb` | Cartoon bingo drum cage on a small stand, round wire cage with a crank handle, toy style, rounded and chunky, glossy plastic, yellow frame with ink outlines, low poly, game asset | 3.000–5.000 |
| `bola.glb` | Cartoon bingo ball, glossy plastic sphere with a white round label area on the front, toy style, low poly, game asset (single color, recolored by code) | 300–600 |
| `sello.glb` | Cartoon bingo dauber stamp, chunky rounded handle and a round felt tip, toy style, glossy plastic, low poly, game asset | 800–1.500 |
| `microfono.glb` | Cartoon toy microphone, round yellow grille and a short black handle, chunky, glossy plastic, low poly, game asset | 500–1.000 |
| `atril.glb` | Cartoon game-show podium for a host, rounded front panel, toy style, glossy plastic, flat bright colors, low poly | 1.000–2.000 |
| `estrella.glb` | Cartoon puffy star token, rounded edges, glossy plastic, toy style, low poly (para las casillas Estrella de Fiesta Talo) | 500–1.000 |
| `cubito-hielo.glb` | Cartoon ice cube with rounded edges, glossy, toy style, low poly (para las casillas Escarchadas) | 300–600 |

Las salas temáticas de la fase 4 llevarían un decorado propio cada una: Parque de Juguetes, Feria Nocturna, Playa Talo y Estación Espacial. Sus prompts se escriben cuando se diseñe cada sala.

## Sonidos

Desde la fase 2, el juego tiene sus propios sonidos, sintetizados con Web Audio en `lib/sfx.ts`. No usan archivos y se silencian con el botón de siempre (`talo.sonido`):

| Sonido | Nombre | Cuándo |
|---|---|---|
| Sello «pop» | `stamp` | Marcar una casilla |
| Despegar | `unstamp` | Desmarcar |
| Tómbola | `drum` | Cada bola |
| Redoble | `drumroll` | Alguien queda «¡A 1!» |
| Platillo | `cymbal` | «¡Duelo final!» |
| Fanfarria | `fanfare` | BINGO válido |
| «Boing» | `boing` | BINGO falso |
| Cuenta regresiva / largada | `count` / `go` | 3-2-1 y primera bola |
| Choque de vasitos | `clink` | «¡Brindis Talo!» |
| Escarcha | `ice` | Casilla escarchada y Rompehielos |
| Subida | `combo` | Sube el multiplicador |
| Carga | `power` | Ayudante cargado o usado |
| Destello | `star` | Casilla Estrella, compra, subir de nivel |
