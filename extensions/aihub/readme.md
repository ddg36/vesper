# Mapa de la extensión — la idea

## Lo de fondo

Vesper **no es dueña** de todo lo que ves en pantalla. Corre **encerrada
en su propia página**, separada de una página más grande que la contiene.
Esa **página de afuera** es la que **en verdad decide** qué otras
ventanas existen al lado de Vesper (las de ChatGPT, Gemini, etc.), dónde
están paradas y qué tamaño tienen.

Vesper solo puede **pedir** dónde y cómo se paran esas ventanas. **No
puede tocarlas directo**, porque no están conectadas entre sí — son
**independientes** una de la otra, aunque se vean juntas en la pantalla.

Pero esas ventanas **no son mudas**: todo el tiempo están produciendo
**información** — lo que el otro proveedor está respondiendo, si está
trabajando, si terminó. Esa información **sale de ahí y le llega a
Vesper**. Entonces lo que pasa en realidad es esto: las ventanas son **de
la extensión**, la información que sale de ellas **viaja hacia Vesper**,
y Vesper la **toma y la muestra** como si fuera parte de su propia
conversación. Por eso se siente como **una sola cosa integrada** — pero
por debajo son **piezas separadas**, y Vesper **arma la sensación de
integración** juntando lo que le va llegando de cada una.

Eso explica el bug que arreglamos hoy: **dos partes distintas** de Vesper
pedían cosas **por separado**, y la pieza de afuera que escucha esos
pedidos **no distinguía** de cuál de las dos venía cada uno — entonces un
pedido **borraba** lo que la otra parte había armado, pensando que ya no
hacía falta.

## La pieza que hace realidad lo que Vesper pide

Aparte de Vesper, corre **otra pieza — separada, afuera** — que escucha
esos pedidos y los **ejecuta de verdad**: prende esas otras ventanas, las
mueve, las esconde, las apaga. Vesper **nunca las toca directamente**,
solo le dice a esta pieza qué necesita. Ahí vivía el problema de hoy.

## La pieza con permisos reales sobre el navegador

Hay otra pieza más, todavía más separada, que es la **única con permiso**
para tocar el navegador **de verdad** — abrir una pestaña, meter algo
dentro de una página, sacar una captura de pantalla. **Nadie más puede
hacer eso directamente**; todo pasa por pedírselo a esta pieza. Corre
**todo el tiempo**, esté Vesper abierta o no.

## Lo que se mete dentro de páginas que no son de Vesper

Después hay un grupo de piezas chicas que **entran dentro de páginas
ajenas** — YouTube, ChatGPT, Gemini — a hacer un trabajo puntual cada
una. Hay **dos formas bien distintas** de estar ahí adentro, y la
diferencia es **de fondo**, no de detalle:

- Algunas **participan de la conversación en tu lugar**: escriben,
  mandan, leen la respuesta — actuando **en nombre del asistente local**
  cuando le pediste que use esa página como herramienta.
- Otras **solo observan** una conversación que vos ya estás teniendo:
  viven adentro de esas mismas ventanas que aparecen al lado de Vesper, y
  su único trabajo es **sacar de ahí lo que está pasando** — la
  respuesta, si sigue trabajando, si terminó — y **mandárselo a Vesper**.
  **Nunca escriben ni mandan nada por su cuenta**; son las que alimentan
  la sensación de que todo es una sola conversación cuando en realidad es
  Vesper **recibiendo pedazos** de una ventana que no es suya.

El resto son **ayudantes sueltos**, cada uno resolviendo un problema
**chico y puntual**: sacar el texto de una página, evitar que un login se
rompa por quedar encerrado adentro de varias ventanas anidadas, evitar
que una página crea que está escondida y se pause sola sin que se lo
pidieran.
