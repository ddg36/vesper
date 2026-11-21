# Mapa de la extensión — la idea

## Lo de fondo

Aurora **no es dueña** de todo lo que ves en pantalla. Corre **encerrada
en su propia página**, separada de una página más grande que la contiene.
Esa **página de afuera** es la que **en verdad decide** qué otras
ventanas existen al lado de Aurora (las de ChatGPT, Gemini, etc.), dónde
están paradas y qué tamaño tienen.

Aurora solo puede **pedir** dónde y cómo se paran esas ventanas. **No
puede tocarlas directo**, porque no están conectadas entre sí — son
**independientes** una de la otra, aunque se vean juntas en la pantalla.

Pero esas ventanas **no son mudas**: todo el tiempo están produciendo
**información** — lo que el otro proveedor está respondiendo, si está
trabajando, si terminó. Esa información **sale de ahí y le llega a
Aurora**. Entonces lo que pasa en realidad es esto: las ventanas son **de
la extensión**, la información que sale de ellas **viaja hacia Aurora**,
y Aurora la **toma y la muestra** como si fuera parte de su propia
conversación. Por eso se siente como **una sola cosa integrada** — pero
por debajo son **piezas separadas**, y Aurora **arma la sensación de
integración** juntando lo que le va llegando de cada una.

Eso explica el bug que arreglamos hoy: **dos partes distintas** de Aurora
pedían cosas **por separado**, y la pieza de afuera que escucha esos
pedidos **no distinguía** de cuál de las dos venía cada uno — entonces un
pedido **borraba** lo que la otra parte había armado, pensando que ya no
hacía falta.

## La pieza que hace realidad lo que Aurora pide

Aparte de Aurora, corre **otra pieza — separada, afuera** — que escucha
esos pedidos y los **ejecuta de verdad**: prende esas otras ventanas, las
mueve, las esconde, las apaga. Aurora **nunca las toca directamente**,
solo le dice a esta pieza qué necesita. Ahí vivía el problema de hoy.

## La pieza con permisos reales sobre el navegador

Hay otra pieza más, todavía más separada, que es la **única con permiso**
para tocar el navegador **de verdad** — abrir una pestaña, meter algo
dentro de una página, sacar una captura de pantalla. **Nadie más puede
hacer eso directamente**; todo pasa por pedírselo a esta pieza. Corre
**todo el tiempo**, esté Aurora abierta o no.

## Lo que se mete dentro de páginas que no son de Aurora

Después hay un grupo de piezas chicas que **entran dentro de páginas
ajenas** — YouTube, ChatGPT, Gemini — a hacer un trabajo puntual cada
una. Hay **dos formas bien distintas** de estar ahí adentro, y la
diferencia es **de fondo**, no de detalle:

- Algunas **participan de la conversación en tu lugar**: escriben,
  mandan, leen la respuesta — actuando **en nombre del asistente local**
  cuando le pediste que use esa página como herramienta.
- Otras **solo observan** una conversación que vos ya estás teniendo:
  viven adentro de esas mismas ventanas que aparecen al lado de Aurora, y
  su único trabajo es **sacar de ahí lo que está pasando** — la
  respuesta, si sigue trabajando, si terminó — y **mandárselo a Aurora**.
  **Nunca escriben ni mandan nada por su cuenta**; son las que alimentan
  la sensación de que todo es una sola conversación cuando en realidad es
  Aurora **recibiendo pedazos** de una ventana que no es suya.

El resto son **ayudantes sueltos**, cada uno resolviendo un problema
**chico y puntual**: sacar el texto de una página, evitar que un login se
rompa por quedar encerrado adentro de varias ventanas anidadas, evitar
que una página crea que está escondida y se pause sola sin que se lo
pidieran.

## Pendientes para la migración MCP a Vesper

Este documento explica el modelo de piezas. El diagnóstico técnico y las
pruebas de aceptación aún pendientes antes de portarlo a Rust se siguen en
[`MCP_VESPER_MIGRATION.md`](MCP_VESPER_MIGRATION.md). En particular, una
extensión habilitada no implica que la sesión WebSocket del MCP esté lista;
CDP y la conexión de extensión son transportes distintos.


## Video Distiller · Preview experimental

El content script content-scripts/video-distiller-preview.js está registrado
en Aurora Hub para los iframes marcados de la aplicación local Video Distiller.
El interruptor está en Aurora → Ajustes → Add-ons.

Solo interviene en /embed/ con avd_preview=1 y origen padre local
autorizado (puerto 8765; reserva futura de 1420 para Vesper). No reemplaza
YouTube Captures, no modifica páginas watch y no requiere otra extensión.

Esta personalización de overlays internos de YouTube es experimental y puede
contravenir los requisitos de interfaz del reproductor incrustado.
La documentación de integración está en
../../youtube-videos/INTEGRACION_AURORA_VESPER.md.

## Vesper Desktop companion

Aurora Hub is the only browser extension. Its Vesper connection is maintained
here in `background/vesper-bridge.js` and `vesper-pair.html/js`; the popup's
**Vincular Vesper Desktop** action opens pairing. There is no separate Vesper
browser extension or Edge Add-ons distribution to build or synchronize.

The bridge connects to Vesper's local HTTP/WebSocket service on port 7785.
Create an extension code in Vesper Settings -> Devices and redeem it in the
pairing page. The read-only `capture_page_context` command checks an explicit
site allowlist and browser permissions before returning page text. Aurora's
existing CDP tools retain their own capabilities and permissions.

Token storage and revocation are separate from Aurora's MCP credentials.
The Windows installer consumes the reviewed copy under
`vesper/dev/integration-sources/aurora/extensions/aihub/`. Reload an installed Aurora Hub
only after live AI work finishes; source cleanup does not require a reload.
