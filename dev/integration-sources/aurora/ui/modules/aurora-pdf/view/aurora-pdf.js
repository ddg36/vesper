import { rangosMarcados, tramosDeItem } from './marcas.js';
import { hdrs } from '../../../components/shared/api.js';
import { Button } from '../../../components/basics/button/Button.js';
import { NativeSelect } from '../../../components/basics/native-select/NativeSelect.js';
import { Slider } from '../../../components/basics/slider/Slider.js';
import { Badge } from '../../../components/basics/badge/Badge.js';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from '../../../components/basics/empty/Empty.js';

const html = (...args) => globalThis.html(...args);
const { useState, useRef, useCallback, useEffect, useMemo } = globalThis.preactHooks;

const pdfjsLib = globalThis.pdfjsLib;
pdfjsLib.GlobalWorkerOptions.workerSrc = '/ui/vendor/pdf.worker.min.js';

const MOTORES = [
  ['auto', 'Auto (local → Pi)'],
  ['local', 'Modelo local'],
  ['pi', 'Pi'],
];

const TIPOS = [
  ['general', 'General'],
  ['cientifico', 'Científico/Técnico'],
  ['argumentativo', 'Argumentativo'],
  ['narrativo', 'Narrativo'],
  ['legal', 'Legal'],
];

const NIVELES = ['Mínimo', 'Bajo', 'Medio', 'Alto', 'Máximo'];
const nivelTexto = (v) => NIVELES[Math.min(NIVELES.length - 1, Math.floor(v * NIVELES.length))];

// El marcado corre en el backend (/pi/marcar): modelo local primero -- así el
// documento no sale de la máquina -- y Pi como respaldo. Ahí mismo se valida
// que el modelo no haya reescrito el texto en vez de sólo marcarlo.
async function pedirMarcado(texto, motor, intensidad, tipo) {
  const respuesta = await fetch('/pi/marcar', {
    method: 'POST',
    headers: hdrs(),
    body: JSON.stringify({ texto, motor, intensidad, tipo }),
  });
  const data = await respuesta.json();
  if (!data?.ok) throw new Error(data?.error || `El backend respondió ${respuesta.status}`);
  return data.texto;
}

// Mismo color que el bold-hud del resto de Aurora (VS Code, navegador,
// terminal): /vscode/accent ya resuelve el modo verde/aurora/custom. El lab
// no corre aplicarTema(), así que --accent acá sería el violeta por defecto.
async function aplicarColorDeMarca() {
  try {
    const r = await fetch('/vscode/accent', { headers: hdrs() });
    const data = await r.json();
    if (data?.color) {
      document.documentElement.style.setProperty('--pdf-marca-color', data.color);
    }
  } catch (_) { /* se queda con el color por defecto del CSS */ }
}

// Texto de la página + el offset donde arranca cada item, para poder mapear
// después las marcas a coordenadas reales del PDF.
function armarTexto(items) {
  let texto = '';
  const offsets = [];
  for (const item of items) {
    offsets.push(texto.length);
    texto += (item.str || '') + (item.hasEOL ? '\n' : '');
  }
  return { texto, offsets };
}

function Visor({ pagina, rangos, asistido, escala }) {
  const canvasRef = useRef(null);
  const capaRef = useRef(null);

  useEffect(() => {
    let cancelado = false;
    (async () => {
      const canvas = canvasRef.current;
      const capa = capaRef.current;
      if (!canvas || !capa || !pagina) return;

      const viewport = pagina.getViewport({ scale: escala });
      const dpr = globalThis.devicePixelRatio || 1;
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      capa.style.width = `${viewport.width}px`;
      capa.style.height = `${viewport.height}px`;

      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // MODO NATIVO: el PDF tal cual, pintado por pdf.js. Fidelidad total.
      await pagina.render({ canvasContext: ctx, viewport }).promise;
      if (cancelado) return;

      capa.replaceChildren();
      if (!asistido || !rangos.length) return;

      // MODO ASISTIDO: sólo se re-dibujan las líneas QUE TIENEN marcas, tapando
      // esa línea del canvas. El resto de la página queda intacto -- así la
      // pérdida de fidelidad se limita a lo que igual queríamos destacar.
      const contenido = await pagina.getTextContent();
      if (cancelado) return;
      const { offsets } = armarTexto(contenido.items);
      const medidor = document.createElement('canvas').getContext('2d');

      contenido.items.forEach((item, indice) => {
        const tramos = tramosDeItem(item.str || '', offsets[indice], rangos);
        if (tramos.length <= 1 && !tramos[0]?.marcado) return;

        const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
        const alto = Math.hypot(tx[2], tx[3]);
        const ancho = item.width * viewport.scale;
        if (!alto || !ancho) return;

        const linea = document.createElement('div');
        linea.style.position = 'absolute';
        linea.style.left = `${tx[4]}px`;
        linea.style.top = `${tx[5] - alto}px`;
        linea.style.fontSize = `${alto}px`;
        linea.style.lineHeight = `${alto}px`;
        linea.style.whiteSpace = 'pre';
        linea.style.transformOrigin = '0 0';
        linea.style.background = 'var(--aurora-bg)';

        for (const tramo of tramos) {
          const span = document.createElement('span');
          span.textContent = tramo.texto;
          if (tramo.marcado) { span.style.fontWeight = '800'; span.style.color = 'var(--pdf-marca-color, #3ecf6a)'; }
          linea.appendChild(span);
        }

        capa.appendChild(linea);
        // Forzar el ancho exacto del original: la fuente del sistema nunca
        // mide igual que la incrustada en el PDF, y sin esto el texto
        // superpuesto se desalinea del resto del renglón.
        medidor.font = `${alto}px ${getComputedStyle(linea).fontFamily}`;
        const medido = medidor.measureText(item.str || '').width;
        if (medido > 0) linea.style.transform = `scaleX(${ancho / medido})`;
      });
    })();
    return () => { cancelado = true; };
  }, [pagina, rangos, asistido, escala]);

  return html`
    <div style="position:relative;line-height:0;box-shadow:0 10px 34px rgba(0,0,0,.35);">
      <canvas ref=${canvasRef}></canvas>
      <div ref=${capaRef} style="position:absolute;inset:0;pointer-events:none;overflow:hidden;"></div>
    </div>
  `;
}

export default function AuroraPdf() {
  const [doc, setDoc] = useState(null);
  const [nombre, setNombre] = useState('');
  const [indice, setIndice] = useState(0);
  const [pagina, setPagina] = useState(null);
  const [textoPagina, setTextoPagina] = useState('');
  const [marcados, setMarcados] = useState({});
  const [asistido, setAsistido] = useState(false);
  const [intensidad, setIntensidad] = useState(0.5);
  const [tipo, setTipo] = useState('general');
  const [motor, setMotor] = useState('auto');
  const [escala, setEscala] = useState(1.3);
  const [estado, setEstado] = useState('idle');
  const [mensaje, setMensaje] = useState('');
  const inputRef = useRef(null);

  useEffect(() => { aplicarColorDeMarca(); }, []);

  const clave = `${indice}|${intensidad}|${tipo}`;
  const marcado = marcados[clave];
  // Memoizado a propósito: el Visor lo tiene como dependencia de su efecto y
  // un array nuevo en cada render reiniciaba el dibujado antes de terminar
  // (el render del canvas es async), dejando la capa siempre vacía.
  const rangos = useMemo(
    () => ((asistido && marcado) ? rangosMarcados(textoPagina, marcado) : []),
    [asistido, marcado, textoPagina],
  );

  const abrir = useCallback(async (archivo) => {
    if (!archivo) return;
    if (archivo.type && archivo.type !== 'application/pdf') {
      setEstado('error');
      setMensaje('Este archivo no es un PDF. Intentá con uno válido.');
      return;
    }
    setEstado('cargando');
    setMensaje(`Abriendo ${archivo.name}…`);
    try {
      const buffer = await archivo.arrayBuffer();
      const cargado = await pdfjsLib.getDocument({ data: buffer }).promise;
      setDoc(cargado);
      setNombre(archivo.name);
      setIndice(0);
      setMarcados({});
      setAsistido(false);
      setEstado('listo');
      setMensaje(`${cargado.numPages} página(s)`);
    } catch (error) {
      setEstado('error');
      setMensaje(error?.message || String(error));
    }
  }, []);

  // Cargar la página visible y su texto.
  useEffect(() => {
    let cancelado = false;
    (async () => {
      if (!doc) { setPagina(null); setTextoPagina(''); return; }
      const p = await doc.getPage(indice + 1);
      if (cancelado) return;
      const contenido = await p.getTextContent();
      if (cancelado) return;
      setPagina(p);
      setTextoPagina(armarTexto(contenido.items).texto);
    })();
    return () => { cancelado = true; };
  }, [doc, indice]);

  const resaltar = useCallback(async () => {
    if (!textoPagina.trim()) {
      setEstado('error');
      setMensaje('Esta página no tiene texto: es una imagen. Haría falta OCR.');
      return;
    }
    setEstado('resaltando');
    setMensaje(`Marcando la página ${indice + 1}…`);
    try {
      const resultado = await pedirMarcado(textoPagina, motor, intensidad, tipo);
      setMarcados(previos => ({ ...previos, [clave]: resultado }));
      setAsistido(true);
      setEstado('listo');
      setMensaje(`Página ${indice + 1} marcada`);
    } catch (error) {
      setEstado('error');
      setMensaje(error?.message || String(error));
    }
  }, [textoPagina, motor, intensidad, tipo, clave, indice]);

  const ocupado = estado === 'cargando' || estado === 'resaltando';
  const sinTexto = Boolean(doc) && !textoPagina.trim();
  const estadoTono = estado === 'error' ? 'destructive' : (estado === 'resaltando' || estado === 'cargando') ? 'secondary' : 'outline';

  return html`
    <div class="flex flex-col h-full min-h-0">
      <header class="flex items-center gap-2 px-3 py-2 flex-wrap" style="border-bottom:1px solid var(--aurora-border);">
        <strong style="color:var(--aurora-text);">Aurora PDF<//>
        <${Button} variant="outline" size="sm" icon="upload" disabled=${ocupado} onClick=${() => inputRef.current?.click()}>Abrir PDF<//>
        <input ref=${inputRef} type="file" accept="application/pdf" hidden
          onChange=${e => abrir(e.currentTarget.files?.[0])} />

        ${doc && html`
          <${Button} variant="ghost" size="sm" iconOnly icon="chevronLeft" disabled=${indice === 0} onClick=${() => setIndice(i => i - 1)} title="Página anterior" />
          <span class="text-xs" style="color:var(--aurora-text-dim);">${indice + 1} / ${doc.numPages}<//>
          <${Button} variant="ghost" size="sm" iconOnly icon="chevronRight" disabled=${indice >= doc.numPages - 1} onClick=${() => setIndice(i => i + 1)} title="Página siguiente" />
          <${Button} variant="ghost" size="sm" iconOnly icon="minus" onClick=${() => setEscala(s => Math.max(0.5, s - 0.2))} title="Alejar" />
          <span class="text-xs" style="color:var(--aurora-text-dim);">${Math.round(escala * 100)}%<//>
          <${Button} variant="ghost" size="sm" iconOnly icon="plus" onClick=${() => setEscala(s => Math.min(3, s + 0.2))} title="Acercar" />
          <${NativeSelect} value=${tipo} disabled=${ocupado} onChange=${e => setTipo(e.currentTarget.value)}>
            ${TIPOS.map(([v, t]) => html`<option value=${v}>${t}</option>`)}
          <//>
          <${NativeSelect} value=${motor} disabled=${ocupado} onChange=${e => setMotor(e.currentTarget.value)}>
            ${MOTORES.map(([v, t]) => html`<option value=${v}>${t}</option>`)}
          <//>
          <${Button} variant="outline" size="sm" disabled=${ocupado || sinTexto} onClick=${resaltar}>
            ${marcado ? 'Volver a marcar' : 'Marcar página'}
          <//>
          <${Button}
            variant=${asistido ? 'primary' : 'outline'} size="sm"
            disabled=${!marcado}
            title=${asistido ? 'Ver el PDF original' : 'Ver con las marcas encima'}
            onClick=${() => setAsistido(a => !a)}
          >${asistido ? '◉ Asistido' : '○ Nativo'}<//>
        `}
        <span class="flex-1"></span>
        ${mensaje && html`<${Badge} variant=${estadoTono}>${mensaje}<//>`}
      </header>

      ${doc && html`
        <div class="flex items-center gap-3 px-3 py-1.5 text-xs" style="border-bottom:1px solid var(--aurora-border);color:var(--aurora-text-dim);">
          <label for="pdf-slider">Intensidad<//>
          <${Slider} className="w-32" value=${[intensidad]} min=${0} max=${1} step=${0.05} disabled=${ocupado}
            onValueChange=${vals => setIntensidad(vals[0])} />
          <span>${nivelTexto(intensidad)}<//>
          ${nombre && html`<span class="truncate">${nombre}<//>`}
        </div>
      `}

      <section class="flex-1 min-h-0 overflow-auto flex items-center justify-center p-6">
        ${!doc
          ? html`
            <div class="w-full h-full flex items-center justify-center rounded-lg"
              style="border:2px dashed var(--aurora-border);"
              onDragOver=${e => e.preventDefault()}
              onDrop=${e => { e.preventDefault(); abrir(e.dataTransfer?.files?.[0]); }}>
              <${Empty}>
                <${EmptyHeader}>
                  <${EmptyMedia} icon="upload" />
                  <${EmptyTitle}>Arrastrá tu PDF acá<//>
                  <${EmptyDescription}>O usá "Abrir PDF" arriba.<//>
                <//>
              <//>
            </div>`
          : html`
            ${sinTexto && html`<p class="text-xs text-center mb-2" style="color:var(--aurora-text-dim);">
              Esta página no tiene capa de texto — es una <strong style="color:var(--aurora-text);">imagen escaneada<//>.
              Se ve igual que el original, pero no hay nada que marcar sin OCR.
            <//>`}
            <${Visor} pagina=${pagina} rangos=${rangos} asistido=${asistido} escala=${escala} />
          `}
      </section>
    </div>
  `;
}
