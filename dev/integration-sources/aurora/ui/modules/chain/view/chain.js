const html = (...args) => globalThis.html(...args);
const { useState, useEffect } = globalThis.preactHooks;
import { ejecutarCadena, PLANTILLAS } from '../scripts/ejecutar.js';
import { fetchModels, cancelarMensaje } from '../../../components/shared/ai-chat-ws.js';
import { renderMarkdown } from '../../../components/shared/markdown.js';
import { registerAIView } from '../../../components/shared/ai-view-actions.js';
import { Button } from '../../../components/basics/button/Button.js';
import { Input } from '../../../components/basics/input/Input.js';
import { Textarea } from '../../../components/basics/textarea/Textarea.js';
import { NativeSelect } from '../../../components/basics/native-select/NativeSelect.js';
import { ToolPage, ToolHeader, ToolSection } from '../../../components/advanced/tool-page/ToolPage.js';

let nextId = 1;
const nuevoPaso = () => ({ id: nextId++, nombre: `Paso`, instruccion: '' });

export default function Chain() {
  const [pasos, setPasos] = useState([{ id: nextId++, nombre: 'Paso 1', instruccion: 'Resumí el texto del usuario en español.' }]);
  const [entrada, setEntrada] = useState('');
  const [salidas, setSalidas] = useState({});
  const [estado, setEstado] = useState({});
  const [corriendo, setCorriendo] = useState(false);
  const [modelos, setModelos] = useState([]);
  const [modelo, setModelo] = useState('');
  const [err, setErr] = useState('');
  const [abierto, setAbierto] = useState({});

  useEffect(() => {
    fetchModels().then(ms => {
      setModelos(ms);
      if (ms.length) setModelo(ms[0].id || ms[0]);
    });
  }, []);

  const setPaso = (id, campo, valor) =>
    setPasos(ps => ps.map(p => p.id === id ? { ...p, [campo]: valor } : p));

  const agregarPaso = () => setPasos(ps => [...ps, { ...nuevoPaso(), nombre: `Paso ${ps.length + 1}` }]);
  const quitarPaso = (id) => setPasos(ps => ps.filter(p => p.id !== id));
  const moverPaso = (i, dir) => setPasos(ps => {
    const j = i + dir;
    if (j < 0 || j >= ps.length) return ps;
    const copia = [...ps];
    [copia[i], copia[j]] = [copia[j], copia[i]];
    return copia;
  });

  const cargarPlantilla = (p) => {
    setPasos(p.pasos.map(x => ({ ...x, id: nextId++ })));
    setSalidas({});
    setEstado({});
  };

  const ejecutar = async (input = entrada) => {
    const source = String(input || '').trim();
    if (!source || corriendo) return;
    setCorriendo(true);
    setErr('');
    setSalidas({});
    setEstado({});
    try {
      await ejecutarCadena({
        pasos,
        entrada: source,
        model: modelo,
        onPasoInicio: (i) => setEstado(s => ({ ...s, [i]: 'corriendo' })),
        onToken: (i, texto) => setSalidas(s => ({ ...s, [i]: texto })),
        onPasoFin: (i) => setEstado(s => ({ ...s, [i]: 'ok' })),
      });
    } catch (e) {
      setErr(e.message);
    }
    setCorriendo(false);
    return { steps: pasos.length, outputs: salidas };
  };

  useEffect(() => registerAIView({
    id: 'chain',
    description: 'Transformación secuencial: cada salida alimenta el siguiente paso.',
    actions: {
      status: { description: 'Resume modelo, pasos y ejecución actuales.', readOnly: true, run: () => ({ model: modelo, running: corriendo, inputChars: entrada.length, steps: pasos.map((p, i) => ({ index: i, name: p.nombre, instruction: p.instruccion, status: estado[i] || 'pending' })) }) },
      list_templates: { description: 'Lista cadenas iniciales disponibles.', readOnly: true, run: () => PLANTILLAS.map(p => ({ name: p.nombre, steps: p.pasos })) },
      load_template: { description: 'Carga una plantilla conocida en el editor.', input: { name: { type: 'string', required: true } }, run: ({ name }) => { const item = PLANTILLAS.find(p => p.nombre === name); if (!item) throw new Error(`Plantilla desconocida: ${name}`); cargarPlantilla(item); return { name, steps: item.pasos.length }; } },
      execute: { description: 'Ejecuta la cadena visible con una entrada inicial.', input: { input: { type: 'string', required: true, maxLength: 120000 } }, run: ({ input }) => ejecutar(input) },
    },
  }), [modelo, corriendo, entrada.length, pasos, estado, salidas]);

  return html`
    <${ToolPage} wide>
      <${ToolHeader} icon="repeat" eyebrow="Flujo" title="Chain" description="La salida de cada paso se convierte en la entrada del siguiente." />
      <div class="flex flex-wrap gap-2">
        ${PLANTILLAS.map(p => html`
          <${Button} key=${p.nombre} variant="outline" size="sm" onClick=${() => cargarPlantilla(p)}>${p.nombre}<//>
        `)}
      </div>

      ${pasos.map((p, i) => html`
        <${ToolSection} key=${p.id} title=${`${i + 1}. ${p.nombre}`} meta=${estado[i] === 'corriendo' ? 'ejecutando' : estado[i] === 'ok' ? 'completado' : 'pendiente'}>
          <div class="flex items-center gap-2 mb-2">
            <span class="w-5 h-5 rounded-full text-[10px] flex items-center justify-center font-semibold shrink-0"
              style=${estado[i] === 'ok'
                ? 'background:color-mix(in srgb, var(--aurora-success,#4ade80) 25%, transparent);color:var(--aurora-success,#4ade80);'
                : estado[i] === 'corriendo'
                  ? 'background:color-mix(in srgb, var(--aurora-warning,#facc15) 25%, transparent);color:var(--aurora-warning,#facc15);'
                  : 'background:var(--aurora-surface-2);color:var(--aurora-text-dim);'}>${i + 1}<//>
            <${Input}
              className="flex-1 min-w-0"
              value=${p.nombre}
              onInput=${e => setPaso(p.id, 'nombre', e.target.value)}
            />
            <${Button} variant="ghost" size="sm" iconOnly icon="chevronLeft" onClick=${() => moverPaso(i, -1)} title="Subir" />
            <${Button} variant="ghost" size="sm" iconOnly icon="chevronRight" onClick=${() => moverPaso(i, 1)} title="Bajar" />
            <${Button} variant="ghost" size="sm" iconOnly icon="close" onClick=${() => quitarPaso(p.id)} title="Quitar paso" />
          </div>
          <${Textarea}
            className="w-full resize-y"
            rows="3"
            placeholder="Instrucción de este paso (system prompt)…"
            value=${p.instruccion}
            onInput=${e => setPaso(p.id, 'instruccion', e.target.value)}
            spellcheck="false"
          />
          ${salidas[i] != null && html`
            <div class="mt-2">
              <${Button} variant="outline" size="sm" active=${abierto[i] !== false} icon=${abierto[i] !== false ? 'chevronDown' : 'chevronRight'} onClick=${() => setAbierto(a => ({ ...a, [i]: !a[i] }))}>
                salida (${(salidas[i] || '').length} chars)
              <//>
              ${abierto[i] !== false && html`
                <div class="text-xs mt-1 p-2 rounded max-h-48 overflow-y-auto" style="background:var(--aurora-surface-1);color:var(--aurora-text-muted);"
                  dangerouslySetInnerHTML=${{ __html: renderMarkdown(salidas[i]) }} />
              `}
            </div>
          `}
        <//>
      `)}

      <${Button} variant="outline" size="sm" icon="plus" onClick=${agregarPaso}>Agregar paso<//>

      <${ToolSection} title="Entrada y ejecución" description="El material inicial que atravesará toda la cadena.">
        <${Textarea} className="w-full font-mono resize-y" rows="5" placeholder="Entrada inicial de la cadena…" value=${entrada} onInput=${e => setEntrada(e.target.value)} spellcheck="false" />
        <div class="flex items-center gap-2 mt-2 flex-wrap">
          <${NativeSelect} className="min-w-0 flex-shrink" value=${modelo} onChange=${e => setModelo(e.target.value)}>
            ${modelos.map(m => {
              const id = m.id || m;
              return html`<option key=${id} value=${id}>${id}</option>`;
            })}
          <//>
          <span class="flex-1"></span>
          ${corriendo && html`
            <${Button} variant="danger" size="sm" icon="stop" onClick=${cancelarMensaje}>Cancelar<//>
          `}
          <${Button} variant="primary" size="sm" icon="play"
            onClick=${ejecutar}
            disabled=${corriendo || !entrada.trim() || pasos.length === 0}
          >${corriendo ? 'Ejecutando…' : 'Ejecutar cadena'}<//>
        </div>
      <//>

      ${err && html`<div class="text-xs mt-2" style="color:var(--aurora-error,#f87171);opacity:.8;">${err}<//>`}
    <//>
  `;
}
