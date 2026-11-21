const html = (...args) => globalThis.html(...args);
const { useState } = globalThis.preactHooks;

import { Icon } from '../../../components/index.js?v=v1-home-editor';

const STRATEGY_LABELS = Object.freeze({
  current: 'Abrir aquí',
  'new-tab': 'Nueva tab',
  background: 'Segundo plano',
});

export function HomeEditor({
  modules = [], state = {},
  onReorder = () => {}, onNudge = () => {}, onTogglePinned = () => {}, onToggleVisible = () => {},
  onOpenStrategy = () => {}, onReset = () => {}, onDone = () => {},
}) {
  const [dragId, setDragId] = useState('');
  const hidden = new Set(state.hiddenModules || []);
  const pinned = new Set(state.pinnedModules || []);
  const strategies = state.moduleOpenStrategies || {};

  const drop = (event, targetId) => {
    event.preventDefault();
    const sourceId = dragId || event.dataTransfer?.getData?.('text/plain') || '';
    setDragId('');
    if (sourceId && targetId && sourceId !== targetId) onReorder(sourceId, targetId);
  };

  return html`
    <section class="" aria-label="Editar Home">
      <header class="">
        <div>
          <span class=""><${Icon} name="edit" size=${16}/></span>
          <span><h1>Editar Home</h1><p>Ordena el shell sin cambiar la lógica interna de cada módulo.</p></span>
        </div>
        <div class="">
          <button type="button" class="is-secondary" onClick=${onReset}><${Icon} name="refresh" size=${12}/> Restaurar</button>
          <button type="button" class="" onClick=${onDone}><${Icon} name="check" size=${12}/> Listo</button>
        </div>
      </header>

      <div class="" role="list" aria-label="Módulos de Home">
        <div class="" aria-hidden="true">
          <span>Módulo</span><span>Visible</span><span>Fijado</span><span>Clic principal</span><span>Orden</span>
        </div>
        ${modules.map((module, index) => {
          const isHidden = hidden.has(module.id);
          const isPinned = pinned.has(module.id);
          const strategy = strategies[module.id] || 'current';
          const draggable = module.capabilities?.draggable !== false;
          return html`
            <div
              key=${module.id}
              role="listitem"
              class=${`${isHidden ? 'is-hidden' : ''} ${dragId === module.id ? 'is-dragging' : ''}`}
              onDragOver=${event => { if (dragId && dragId !== module.id) event.preventDefault(); }}
              onDrop=${event => drop(event, module.id)}
            >
              <div class="">
                <span
                  class=""
                  title=${draggable ? 'Arrastrar para reordenar' : 'Orden fijo'}
                  draggable=${draggable}
                  onDragStart=${event => {
                    if (!draggable) return;
                    setDragId(module.id);
                    event.dataTransfer?.setData?.('text/plain', module.id);
                    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragEnd=${() => setDragId('')}
                ><${Icon} name="menu" size=${12}/></span>
                <span class=""><${Icon} name=${module.icon} size=${14}/></span>
                <span><strong>${module.title}</strong><small>${module.metadata?.detail || module.id}</small></span>
              </div>

              <button
                type="button"
                class=${`${!isHidden ? 'is-on' : ''}`}
                aria-pressed=${!isHidden}
                title=${isHidden ? `Mostrar ${module.title}` : `Ocultar ${module.title}`}
                onClick=${() => onToggleVisible(module.id, isHidden)}
              ><${Icon} name=${isHidden ? 'eyeOff' : 'eye'} size=${12}/><span>${isHidden ? 'Oculto' : 'Visible'}</span></button>

              <button
                type="button"
                class=${`${isPinned ? 'is-on' : ''}`}
                aria-pressed=${isPinned}
                title=${isPinned ? `Desfijar ${module.title}` : `Fijar ${module.title}`}
                onClick=${() => onTogglePinned(module.id, !isPinned)}
              ><${Icon} name="pin" size=${12}/><span>${isPinned ? 'Fijado' : 'Fijar'}</span></button>

              <label class="">
                <span class="">Clic principal para ${module.title}</span>
                <select value=${strategy} onChange=${event => onOpenStrategy(module.id, event.currentTarget.value)}>
                  ${Object.entries(STRATEGY_LABELS).map(([value, label]) => html`<option key=${value} value=${value}>${label}</option>`)}
                </select>
              </label>

              <div class="">
                <button type="button" disabled=${index === 0} title="Mover a la izquierda" aria-label=${`Mover ${module.title} a la izquierda`} onClick=${() => onNudge(module.id, -1)}><${Icon} name="chevronLeft" size=${12}/></button>
                <button type="button" disabled=${index === modules.length - 1} title="Mover a la derecha" aria-label=${`Mover ${module.title} a la derecha`} onClick=${() => onNudge(module.id, 1)}><${Icon} name="chevronRight" size=${12}/></button>
              </div>
            </div>
          `;
        })}
      </div>

      <footer class="">
        <span><${Icon} name="info" size=${12}/> El clic principal respeta esta estrategia. Alt+1…5 siempre cambia dentro de Home; Ctrl/Cmd+click y middle-click siguen siendo atajos explícitos de nueva tab.</span>
      </footer>
    </section>
  `;
}

export default HomeEditor;
