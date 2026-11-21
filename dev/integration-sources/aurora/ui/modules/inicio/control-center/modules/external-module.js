const html = (...args) => globalThis.html(...args);
const { useEffect, useState } = globalThis.preactHooks;

import { agenteEstado } from '../../../../components/shared/agent-eye.js';
import { Button } from '../../../../components/basics/button/Button.js';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription, EmptyContent } from '../../../../components/basics/empty/Empty.js';

export default function ExternalModule({ module, services, instance }) {
  const target = module.metadata?.topLevelTab || '';
  const isAgent = module.id === 'agent';
  const [agentState, setAgentState] = useState(() => agenteEstado.value);

  useEffect(() => {
    if (!isAgent) return undefined;
    const sync = value => {
      const state = String(value || 'idle');
      setAgentState(state);
      const runtimeActive = ['corriendo', 'pausado', 'working', 'running'].includes(state);
      if (instance?.id) services.patchInstanceState?.(instance.id, { runtimeActive, runtimeState: state });
    };
    sync(agenteEstado.value);
    return agenteEstado.subscribe(sync);
  }, [isAgent, instance?.id]);

  return html`
    <div class="flex flex-col gap-4 w-full max-w-[900px] mx-auto px-6 py-10">
      <${Empty}>
        <${EmptyHeader}>
          <${EmptyMedia} icon=${module.icon} />
          <${EmptyTitle}>${module.title}<//>
          <${EmptyDescription}>
            ${isAgent
              ? 'El nuevo Agent Mode se migrará aquí sin desmontar las ejecuciones activas. Mientras tanto usa el Control Center existente.'
              : 'AI Chat se montará aquí como módulo persistente. Mientras termina la migración, la conversación actual sigue disponible en su vista existente.'}
          <//>
        <//>
        <${EmptyContent}>
          ${isAgent && instance?.state?.objective && html`
            <div class="text-[12px] mb-3" style="color:var(--aurora-text-dim);">
              <strong style="color:var(--aurora-text);">Objetivo preparado:<//> ${instance.state.objective}
            </div>
          `}
          <${Button} variant="outline" size="sm" icon="chevronRight" onClick=${() => services.setTopLevelTab(target)}>Abrir ${module.title} actual<//>
          <p class="text-[11px] mt-3 m-0" style="color:var(--aurora-text-dim);">
            Instancia ${instance?.id ? instance.id.split(':').at(-1).slice(0, 8) : 'default'}${isAgent ? ` · runtime ${agentState}` : ''} · Este puente evita duplicar lógica durante la migración.
          <//>
        <//>
      <//>
    </div>
  `;
}
