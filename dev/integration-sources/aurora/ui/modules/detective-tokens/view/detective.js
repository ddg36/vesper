const html = (...args) => globalThis.html(...args);
const { useState, useEffect, useRef } = globalThis.preactHooks;
import { estimar, guardarAnalisis, cargarHistorial } from '../scripts/analizar.js';
import { crearAutosave } from '../../../components/shared/autosave.js';
import { registerAIView } from '../../../components/shared/ai-view-actions.js';
import { Textarea } from '../../../components/basics/textarea/Textarea.js';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '../../../components/basics/empty/Empty.js';
import { ToolPage, ToolHeader, ToolSection, MetricStrip, Metric } from '../../../components/advanced/tool-page/ToolPage.js';

export default function DetectiveTokens() {
  const [texto, setTexto] = useState('');
  const [historial, setHistorial] = useState([]);
  const [msg, setMsg] = useState('');
  const autosave = useRef(null);

  const est = estimar(texto);

  const recargar = () => cargarHistorial().then(h => setHistorial(h || [])).catch(() => {});

  if (!autosave.current) {
    autosave.current = crearAutosave({
      delay: 2000,
      save: async (texto) => guardarAnalisis(texto, estimar(texto)),
      canSave: ({ texto }) => Boolean(texto?.trim().length > 20),
      onSaved: recargar,
      onMessage: (m) => setMsg(m === 'guardado' ? 'análisis guardado' : m),
    });
  }

  useEffect(() => { recargar(); }, []);

  useEffect(() => registerAIView({
    id: 'detective',
    description: 'Estimador local del peso de texto antes de enviarlo a un modelo.',
    actions: {
      status: { description: 'Devuelve texto, estimación e historial actuales.', readOnly: true, run: () => ({ chars: est.chars, words: est.palabras, tokens: est.tokens, breakdown: est.breakdown, saved: historial.length }) },
      estimate: { description: 'Estima tokens sin modificar la interfaz.', input: { text: { type: 'string', required: true, maxLength: 500000 } }, readOnly: true, run: ({ text }) => estimar(text) },
      inspect: { description: 'Coloca texto en Detective y devuelve su estimación.', input: { text: { type: 'string', required: true, maxLength: 500000 } }, run: ({ text }) => { setTexto(text); return estimar(text); } },
    },
  }), [est.tokens, est.chars, est.palabras, historial.length]);

  const onInput = (e) => {
    const t = e.target.value;
    setTexto(t);
    autosave.current.schedule(t, { texto: t });
  };

  return html`
    <${ToolPage}>
      <${ToolHeader} icon="search" eyebrow="Inspección" title="Detective de tokens" description="Mide el peso del texto antes de enviarlo a un modelo." />
      <${ToolSection} title="Texto a inspeccionar" description="Estimación local con ajustes para CJK y símbolos de código.">
        <${Textarea} className="w-full font-mono resize-y" rows="8" placeholder="Pegá texto acá para estimar tokens…" value=${texto} onInput=${onInput} spellcheck="false" />
        <div class="text-[11px] mt-2" style="color:var(--aurora-text-dim);">
          base ${est.breakdown.base} · CJK ${est.breakdown.cjk} · símbolos código ${est.breakdown.simbolos_codigo}
          ${msg && html`<span class="ml-2" style="color:var(--aurora-success,#4ade80);">${msg}<//>`}
        </div>
      <//>
      <${MetricStrip}>
        <${Metric} icon="braces" label="Tokens est." value=${est.tokens} accent />
        <${Metric} icon="file-text" label="Caracteres" value=${est.chars} />
        <${Metric} icon="note" label="Palabras" value=${est.palabras} />
        <${Metric} icon="braces" label="Chars/token" value=${est.chars > 0 ? (est.chars / Math.max(1, est.tokens)).toFixed(1) : '—'} />
      <//>
      <${ToolSection} title="Historial de análisis" meta=${`${historial.length} guardados`} flush>
        ${historial.length === 0 && html`
          <${Empty}>
            <${EmptyHeader}>
              <${EmptyMedia} icon="braces" />
              <${EmptyTitle}>Los análisis útiles reaparecerán aquí.<//>
            <//>
          <//>
        `}
        ${historial.map(h => html`
          <div key=${h.texto_hash} class="flex items-center gap-3 px-3 py-2" style="border-bottom:1px solid var(--aurora-divider);font-size:11px;">
            <code style="color:var(--aurora-text-dim);">${h.texto_hash}<//>
            <span style="color:var(--aurora-text-dim);">${h.chars} chars<//>
            <strong style="color:var(--aurora-text);margin-left:auto;">${h.tokens_est} tokens<//>
          </div>
        `)}
      <//>
    <//>
  `;
}
