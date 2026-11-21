crear nuevas 2 carpetas. <sugiere nombre>

# Propuesta de nombres

## basics
1 - [] Button — botón normal, para hacer clic y disparar una acción
2 - [] Input / Textbox — caja de texto para escribir
3 - [] Select — lista desplegable para elegir una opción
4 - [] Icon — un dibujito (svg) solo, sin texto
5 - [] Status (badge) — etiqueta chica de estado, ej. "ok", "error", "cargando"
6 - [] Chip — etiqueta redondeada, tipo tag, a veces con botón de quitar
7 - [] Panel — el recuadro/tarjeta que envuelve contenido
8 - [] List — lista vertical de items
9 - [] Toolbar — barra con botones en fila, arriba de una sección
10 - [] Dropdown — panel flotante que aparece al hacer clic (menú, opciones)
11 - [] Context Menu — como el Dropdown pero al hacer clic derecho, sigue el cursor. Hoy no existe uno solo compartido, cada tab (scratchpad, library) hizo el suyo por su cuenta
12 - [] Disclosure — sección que se abre/cierra (acordeón), con título y contador
13 - [] Empty (estado vacío) — cartel de "no hay nada acá" con icono y texto
14 - [] Slider — tabs/items en fila horizontal que se pueden scrollear con flechas
15 - [] Range — control tipo control deslizante, para elegir un número arrastrando

## complex
1 - [] Charts (Gauge, Donut, Sparkline, BarList) — gráficos, para mostrar números/estadísticas
2 - [] Split (SplitPane, SplitDivider, SplitToggle) — divide la pantalla en 2 paneles lado a lado
3 - [] Confirm Dialog — ventana chica que pregunta "¿estás seguro?" antes de una acción
4 - [] Destination Dialog — ventana para elegir "a dónde mando esto" (ej. mandar nota a prompts)
5 - [] Agent Eye — el ojito/indicador flotante que muestra que la IA está activa
6 - [] Syntax Editor — caja de texto pero para código, con colores por sintaxis
7 - [] Tool Shell — el armazón/layout que usa cada tab-herramienta (título, cuerpo, etc.)
8 - [] Icon Tabs — como el Slider, pero cada item lleva un ícono (los tabs de arriba)
9 - [] Chat Message / Chat List — burbuja de mensaje de chat + la lista de burbujas
10 - [] Markdown — convierte texto markdown en el html con estilo final
11 - [] File Tree — árbol de carpetas/archivos, para navegar
12 - [] Image Lightbox — al hacer clic en una imagen, se agranda en el centro de la pantalla
13 - [] Json Block — muestra un JSON formateado y legible



---
## titulo explicativo de propuesta
- los basicos son componentes faciles de recordar, como botones, tipo de texto textbox, etc.
- los que ya tienen su propio nombre son los complex, un widget puede tener elementos basicos como texto, botones, o svg. por eso se les dice widgets. 
- split, etc
<!-- -escribiremos como si estubieramos empezando de cero. ayudame con esta lista, en mi formato. solo complementando no es necesario mas -->
# como trabajar.
- trabajaremos en un renovado ui studio.  que tendra una logica nueva. para uqe nos ayude en esta labor. 
 - crear un nuevo boton que permita trabajar en componentes basicos. y otro en componentes complex, ayudame aca a hacer una imagincaion de como seria. 

### imaginación: 2 botones nuevos en UI Studio

hoy el selector de herramienta tiene: Constructor | Código | Pizarrón. se suman dos más, al mismo nivel.

**botón "Básicos"**
1 - [] el panel izquierdo ("Componentes de Aurora") muestra la lista de `basics/` de este documento en vez de los 8 curados de siempre
2 - [] cada item usa el check ✅/⬜ que ya tiene en este `.md`
3 - [] clic en un item → abre directo su archivo real en Código en vivo (ej. `basics/button/Button.js` + `button.css` lado a lado)
4 - [] como cada básico es 1-2 archivos, el editor los muestra juntos, sin árbol de carpetas

**botón "Complex"**
1 - [] mismo panel, pero con la lista de `complex/` de este documento
2 - [] como un complejo puede tener varios archivos (ej. Charts = Gauge+Donut+Sparkline+BarList+index), acá aparece un mini árbol de archivos del widget
3 - [] si el complejo depende de un básico (Icon Tabs usa Slider), el Inspector lo muestra como link — clic y salta a ese básico

**compartido entre los dos**
1 - [] reusan el mismo editor en vivo + inspector que ya existe hoy en UI Studio
2 - [] solo cambia qué lista alimenta el panel izquierdo, y si es 1 archivo o varios

### como implementar?
1 - [] hacer logica simple de que se conecta a aurora/ui/components, para que el cambio sea real y cuando se escribe pues hay cambios reales en la carpeta, como ver archivos en tiempo real guardados. utilizaremos ui studio para eso. y que tambien ui studio autodescubra el codigo de esa carpeta, asi si escribes ahi, ui studio lo pueda capturar para trabajar.
2 - [] solo por este caso utilizaremos las visuales originales de ui studio para trabajar rapidamente, por que vamo a retrabajar toda la ui, como componentes, haremos como si empezamos de cero. pero no tanto desde cero. ya existen esos componentes lo que no existe es el orden ni la visualizacion correcta, por eso nacio ui studio.
3 - [] quitar todas las visuales a todo aurora. vamos a retrabajarlo desde cero.
**nota sobre la 69 — ya existe algo así, no hay que inventarlo de cero:**
1 - [] "Vista Aurora" (dentro de `src/labs_studio.py`) ya lee/escribe archivos REALES de `ui/` por ruta (`read_studio_source` / `save_studio_source`) — es el mismo mecanismo, solo hay que apuntarlo a `ui/components/basics/` y `ui/components/complex/`
2 - [] el "autodescubrir" también existe como patrón: `discover_lab_apps()` ya escanea una carpeta y arma una lista — se puede copiar esa idea para escanear `basics/`/`complex/` en vez de escribir la lista a mano en este `.md` para siempre
3 - [] o sea: la lógica "nueva" es en realidad reusar 2 mecanismos que UI Studio ya tiene, apuntados a una carpeta distinta

### orden acordado
1 - [] primero: dejar `basics/` y `complex/` completos y validados en UI Studio (todo pensado, sin apuro)
2 - [] auditar también los módulos que se hicieron su propio botón/input/etc a mano en vez de usar el componente compartido (Aurora "por su cuenta" sin respetar el kit) — quedan como candidatos a reemplazar en el swap
3 - [] recién ahí, swap incremental módulo por módulo hacia los reales de `basics/`/`complex/` — nunca todos de una, Aurora se queda usable en cada paso
# Tareas en orden/ a cumplir primero esto. 
1 - [x] crear las 2 carpetas `basics/` y `complex/` (renombrada de `complejos/`)
2 - [x] crear una carpeta dentro de basics llamado `themes/`
3 - [x] crear una carpeta dentro de basics llamado `backgrounds/`
4 - [x] hacer paso por paso la recuperacion de los estilos de `ui studio/`
   - [x] verificación: UI Studio está 100% conectado a sus CSS. `ui.css` (733 líneas) es el master que importa todos los CSS del proyecto (78 `@import`). `style-builder.css` y `pizarron.css` ya vienen importados en `ui.css` (líneas 55-56). No hay CSS huérfanos ni rotos. Solo `scene-preview.css` es standalone (intencional, preview de dev).
5 - [x] crear la logica para que cuando creemos algo de compontentes se guarde segun nombre y tipo en la carpeta correspondientes, ui/components/basics/ o complex/ pero mejor renombrar complejos con su nombre en ingles, complex? o que podria ser, sugerencia.
   - [x] renombrado: `components-/` → `components-complex/` ✅
   - [x] lógica Python creada en `src/ui_studio/save_component.py` (flexible: acepta cualquier nombre + tipo)
   - [x] endpoint `/labs/ui-studio/save-component` + `/labs/ui-studio/components/{type}` en `labs_studio.py`
   - [x] 2 botones en toolbar de `live-code.js`: "Basic" (morado) + "Complex" (ámbar)
   - [x] CSS en `style-builder.css` para los botones nuevos
   - sugerencia: `complex` (corto, directo, se entiende) · alternativa: `composites` (término estándar en UI/UX para componentes multi-parte) · el doc ya los llama "widgets" pero `complex` es más limpio
6 - [x] crear la carpeta ui/components/ordenado