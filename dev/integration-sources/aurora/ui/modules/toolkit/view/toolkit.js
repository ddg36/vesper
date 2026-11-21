const html = (...args) => globalThis.html(...args);
const { useState, useEffect, useRef } = globalThis.preactHooks;
import { HERRAMIENTAS } from '../scripts/herramientas.js';
import { sendToAIChat, fetchModels, cancelarMensaje } from '../../../components/shared/ai-chat-ws.js';
import { renderMarkdown } from '../../../components/shared/markdown.js';
import { copiarTexto } from '../../../components/shared/clipboard.js';
import { registerAIView } from '../../../components/shared/ai-view-actions.js';
import { ToolForge } from './tool-forge.js';
import { Button } from '../../../components/basics/button/Button.js';
import { Textarea } from '../../../components/basics/textarea/Textarea.js';
import { NativeSelect } from '../../../components/basics/native-select/NativeSelect.js';
import { Card, CardContent } from '../../../components/basics/card/Card.js';
import { Item, ItemMedia, ItemContent, ItemTitle, ItemDescription } from '../../../components/basics/item/Item.js';
import { ToggleGroup, ToggleGroupItem } from '../../../components/basics/toggle-group/ToggleGroup.js';
import { ToolPage, ToolHeader, ToolSection } from '../../../components/advanced/tool-page/ToolPage.js';

export default function Toolkit() {
  const [herramienta, setHerramienta] = useState(HERRAMIENTAS[0]);
  const [entrada, setEntrada] = useState('');
  const [salida, setSalida] = useState('');
  const [generando, setGenerando] = useState(false);
  const [modelos, setModelos] = useState([]);
  const [modelo, setModelo] = useState('');
  const [err, setErr] = useState('');
  const [seccion, setSeccion] = useState(globalThis.__auroraOpenForge ? 'forge' : 'rapidas');
  const salidaRef = useRef('');

  useEffect(() => {
    globalThis.__auroraOpenForge = false;
    fetchModels().then(ms => {
      setModelos(ms);
      if (ms.length && !modelo) setModelo(ms[0].id || ms[0]);
    });
  }, []);

  useEffect(() => registerAIView({
    id: 'toolkit',
    description: 'Herramientas rápidas y Tool Forge de Aurora.',
    actions: {
      resume: {
        description: 'Resume qué herramienta, sección y salida están activas.',
        readOnly: true,
        run: () => ({
          section: seccion, generating: generando,
          selectedTool: herramienta?.id || null,
          inputChars: entrada.length, outputChars: salida.length,
          models: modelos.length,
        }),
      },
      list_tools: {
        description: 'Lista las herramientas rápidas visibles en Toolkit.',
        readOnly: true,
        run: () => HERRAMIENTAS.map(item => ({ id: item.id, name: item.nombre, description: item.descripcion })),
      },
      open_forge: {
        description: 'Abre la sección Tool Forge sin ejecutar ni aprobar paquetes.',
        run: () => { setSeccion('forge'); return { section: 'forge' }; },
      },
      select_tool: {
        description: 'Selecciona una herramienta rápida por id, sin ejecutarla.',
        input: { id: { type: 'string', required: true } },
        run: ({ id }) => {
          const found = HERRAMIENTAS.find(item => item.id === id);
          if (!found) throw new Error(`Herramienta Toolkit desconocida: ${id}`);
          setHerramienta(found);
          setSeccion('rapidas');
          return { selectedTool: found.id, name: found.nombre };
        },
      },
    },
  }), [seccion, generando, herramienta, entrada, salida, modelos]);

  const ejecutar = async () => {
    if (!entrada.trim() || generando) return;
    setGenerando(true);
    setErr('');
    setSalida('');
    salidaRef.current = '';
    try {
      await sendToAIChat({
        message: entrada,
        model: modelo,
        system: herramienta.system,
        pure_system: true,
        onToken: (t) => {
          salidaRef.current += t;
          setSalida(salidaRef.current);
        },
      });
    } catch (e) {
      setErr(e.message);
    }
    setGenerando(false);
  };

  const copiar = () => copiarTexto(salida);

  return html`
    <${ToolPage} wide>
      <${ToolHeader} icon="toolkit" eyebrow="Transformación" title="Toolkit" description="Una operación clara sobre el texto activo." actions=${html`
        <${ToggleGroup} type="single" value=${seccion} onValueChange=${v => setSeccion(v || seccion)}>
          <${ToggleGroupItem} value="rapidas">Rápidas<//>
          <${ToggleGroupItem} value="forge" icon="package">Forge<//>
        <//>
      `} />

      ${seccion === 'forge' ? html`<${ToolForge} />` : html`

      <${ToggleGroup} type="single" value=${herramienta.id} onValueChange=${id => { const found = HERRAMIENTAS.find(h => h.id === id); if (found) setHerramienta(found); }}>
        ${HERRAMIENTAS.map(h => html`
          <${ToggleGroupItem} key=${h.id} value=${h.id} className="au-card-toggle-item">
            <${ItemMedia} icon=${h.icono} />
            <${ItemContent}>
              <${ItemTitle}>${h.nombre}<//>
              <${ItemDescription}>${h.descripcion}<//>
            <//>
          <//>
        `)}
      <//>

      <${ToolSection} title=${herramienta.nombre} description=${herramienta.descripcion}>
        <${Textarea} className="w-full font-mono resize-y" rows="6" placeholder=${`Texto para "${herramienta.nombre}"…`} value=${entrada} onInput=${e => setEntrada(e.target.value)} spellcheck="false" />
        <div class="flex items-center gap-2 mt-2 flex-wrap">
          <${NativeSelect} className="min-w-0 flex-shrink" value=${modelo} onChange=${e => setModelo(e.target.value)}>
            ${modelos.map(m => { const id = m.id || m; return html`<option key=${id} value=${id}>${id}</option>`; })}
          <//>
          <span class="flex-1"></span>
          ${generando && html`<${Button} variant="danger" size="sm" icon="stop" onClick=${cancelarMensaje}>Cancelar<//>`}
          <${Button} variant="primary" size="sm" icon="play" onClick=${ejecutar} disabled=${generando || !entrada.trim()}>${generando ? 'Generando…' : herramienta.nombre}<//>
        </div>
      <//>

      ${err && html`<div class="text-xs mb-2" style="color:var(--aurora-error,#f87171);opacity:.8;">${err}<//>`}

      ${(salida || generando) && html`
        <${Card} size="sm"><${CardContent} className="relative">
          <${Button} variant="ghost" size="sm" iconOnly icon="copy" onClick=${copiar} title="Copiar" className="absolute top-2 right-2" />
          <div class="text-sm pr-8" style="color:var(--aurora-text);" dangerouslySetInnerHTML=${{ __html: renderMarkdown(salida || '…') }} />
        <//><//>
      `}
      `}
    <//>
  `;
}
