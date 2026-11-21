const html = (...args) => globalThis.html(...args);
const { useEffect, useRef, useState } = globalThis.preactHooks;

import { registerAIView } from '../../../components/shared/ai-view-actions.js';
import { getJSON, postJSON } from '../../../components/shared/api.js';
import { Icon } from '../../../components/basics/_shared/Icon.js';
import { Button } from '../../../components/basics/button/Button.js';
import { Spinner } from '../../../components/basics/spinner/Spinner.js';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription, EmptyContent } from '../../../components/basics/empty/Empty.js';

// Aurora no instala ComfyUI. Si corre (AURORA_COMFYUI_URL, def localhost:8188)
// se embebe su UI de nodos en un iframe; si no, mensaje claro. Las acciones
// de la AI (encolar workflow, cola, historial, interrumpir) van por el proxy
// /comfyui/api/* para saltar el CORS.
export default function ComfyUI() {
  const [estado, setEstado] = useState({ loading: true });
  const iframeRef = useRef(null);

  const chequear = () => getJSON('/comfyui/status')
    .then(setEstado)
    .catch(err => setEstado({ ok: false, reachable: false, error: err?.message || String(err) }));

  useEffect(() => { chequear(); const t = setInterval(chequear, 15000); return () => clearInterval(t); }, []);

  useEffect(() => registerAIView({
    id: 'comfyui',
    description: 'ComfyUI local: encola workflows, consulta cola/historial e interrumpe la generación.',
    actions: {
      status: {
        description: 'Dice si ComfyUI está accesible y su system_stats.',
        readOnly: true,
        run: () => getJSON('/comfyui/status'),
      },
      queue: {
        description: 'Cola actual de ComfyUI (running + pending).',
        readOnly: true,
        run: () => getJSON('/comfyui/api/queue'),
      },
      history: {
        description: 'Historial de ejecuciones recientes.',
        readOnly: true,
        run: () => getJSON('/comfyui/api/history'),
      },
      object_info: {
        description: 'Catálogo de nodos disponibles (para armar un workflow válido).',
        readOnly: true,
        run: () => getJSON('/comfyui/api/object_info'),
      },
      queue_prompt: {
        description: 'Encola un workflow. Pasá el objeto "prompt" (grafo API de ComfyUI) y opcional "client_id".',
        run: ({ prompt, client_id } = {}) => {
          if (!prompt || typeof prompt !== 'object') throw new Error('Falta el grafo "prompt"');
          return postJSON('/comfyui/api/prompt', client_id ? { prompt, client_id } : { prompt });
        },
      },
      interrupt: {
        description: 'Interrumpe la generación en curso.',
        run: () => postJSON('/comfyui/api/interrupt', {}),
      },
    },
  }), []);

  const url = estado.url || 'http://localhost:8188';

  // flex:1 + min-height:0 -> llena .aurora-main (flex column). position:absolute
  // sin un ancestro relative se escapaba al viewport y dejaba la tab en blanco.
  const FILL = 'flex:1;min-height:0;min-width:0;display:flex;flex-direction:column';

  if (estado.loading) {
    return html`
      <div class="flex items-center justify-center gap-2" style=${`${FILL};color:var(--aurora-text-dim)`}>
        <${Spinner} size=${15} /><span>Buscando ComfyUI…<//>
      </div>
    `;
  }

  if (!estado.reachable) {
    return html`
      <div class="flex items-center justify-center" style=${FILL}>
        <${Empty}>
          <${EmptyHeader}>
            <${EmptyMedia} icon="spark" />
            <${EmptyTitle}>ComfyUI no está accesible<//>
            <${EmptyDescription}>
              Aurora esperaba encontrarlo en <code>${url}<//>.
              Arrancá ComfyUI (o poné <code>AURORA_COMFYUI_URL<//> con su dirección) y volvé a esta tab.
              ${estado.error && html`<br/><small style="opacity:.7">${estado.error}<//>`}
            <//>
          <//>
          <${EmptyContent}>
            <${Button} variant="outline" size="sm" onClick=${chequear}>Reintentar<//>
          <//>
        <//>
      </div>
    `;
  }

  return html`
    <div style=${FILL}>
      <div class="flex items-center gap-2 px-2.5 py-1" style="font-size:11px;color:var(--aurora-text-dim);border-bottom:1px solid var(--aurora-border);">
        <${Icon} name="spark" size=${13} />
        ComfyUI · ${url}
        <span class="flex-1"></span>
        <${Button} variant="outline" size="sm" onClick=${() => iframeRef.current && (iframeRef.current.src = url)}>Recargar<//>
        <a class="au-button au-button-outline au-button-sm" style="text-decoration:none;" href=${url} target="_blank" rel="noreferrer">Abrir aparte</a>
      </div>
      <iframe
        ref=${iframeRef}
        src=${url}
        title="ComfyUI"
        style="flex:1;border:0;width:100%;background:#202020"
      ></iframe>
    </div>
  `;
}
