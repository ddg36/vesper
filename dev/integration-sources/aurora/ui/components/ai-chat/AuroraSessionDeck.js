const html = (...args) => globalThis.html(...args);
const { useState } = globalThis.preactHooks;

import { AuroraSlider } from '../AuroraSlider.js';
import { Icon } from '../Icon.js';

/**
 * Cámara de sesiones: todos los panes permanecen montados y el track sólo se
 * desplaza para elegir cuál queda visible. Nunca renderiza condicionalmente el
 * pane activo.
 */
export function AuroraSessionDeck({
  sessions = [],
  tabs = sessions,
  activeId,
  activeTabId = activeId,
  onSelect,
  onMemberSelect,
  onRemove,
  mode = 'focus',
  onModeChange,
  overviewFocusId = null,
  onOverviewFocusChange,
  getPresentation = () => 'provider',
  onPresentationChange,
  renderAuroraPane,
  position = 'bottom',
  onPositionChange,
  visibilityMode = 'mini',
  onVisibilityCycle,
  zoomPreview = false,
  onZoomPreviewChange,
  notifications = [],
  onNotificationOpen,
  onNotificationDismiss,
  onNotificationForward,
  renderPane,
  getLabel = session => session?.label || session?.provider || 'Cloud',
  getStatus = session => session?.status || 'idle',
}) {
  const [inboxOpen, setInboxOpen] = useState(false);
  const [gridMaximized, setGridMaximized] = useState(false);
  const activeIndex = Math.max(0, sessions.findIndex(session => session.id === activeId));
  const activeTab = tabs.find(session => session.id === activeTabId);
  const gridFocus = mode === 'overview'
    && sessions.some(session => String(session.id) === String(overviewFocusId))
      ? String(overviewFocusId)
      : null;
  const selectFromDeck = (id, session) => {
    onSelect?.(id, session);
    if (mode === 'overview') {
      setGridMaximized(false);
      onOverviewFocusChange?.(String(id));
    }
  };
  const visibilityTitle = visibilityMode === 'full'
    ? 'Vista completa · cambiar a mini'
    : visibilityMode === 'hidden'
      ? 'Vista oculta · volver a completa'
      : 'Vista mini · cambiar a oculta';
  return html`
    <div class=${`is-${mode}${zoomPreview ? ' is-zoom-preview' : ''}${gridFocus ? ' has-grid-focus' : ''}${gridFocus && gridMaximized ? ' is-grid-maximized' : ''}`}
      data-session-count=${sessions.length} data-mode=${mode} data-grid-focus=${gridFocus || ''}>
      <div class="aurora-session-deck__nav">
        <${AuroraSlider}
          items=${tabs}
          activeId=${activeTabId}
          onSelect=${selectFromDeck}
          ariaLabel="Sesiones de Aurora"
          renderControl=${(session, { selected }) => {
            if (!session.isDuo || !Array.isArray(session.members)) return null;
            return html`
              <div key=${session.id} role="tab" aria-selected=${selected}
                class=${`aurora-slider__item aurora-session-deck__duo-tab${selected ? ' is-active' : ''}`}
                aria-label=${session.label || 'Sesión Duo'}>
                ${session.members.map(member => html`
                  <button key=${member.id} type="button"
                    class=${`aurora-session-deck__duo-member${String(member.id) === String(activeId) ? ' is-active' : ''}`}
                    onClick=${event => {
                      event.stopPropagation();
                      onMemberSelect?.(member.id, session, member);
                      if (mode === 'overview') onOverviewFocusChange?.(String(member.id));
                    }}
                    aria-pressed=${String(member.id) === String(activeId)}
                    aria-label=${`Mostrar ${member.label} en el Duo`}
                    title=${`Ver la sesión de ${member.label}`}>
                    <span class=${`aurora-session-deck__tab-dot is-${member.status || 'ready'}`} aria-hidden="true"></span>
                    <span>${member.label}</span>
                  </button>
                `)}
              </div>
            `;
          }}
          renderItem=${session => html`
            <span class=${`aurora-session-deck__tab-dots${session.isDuo ? ' is-duo' : ''}`} aria-hidden="true">
              ${(Array.isArray(session.statuses) && session.statuses.length ? session.statuses : [getStatus(session)]).map((status, index) => html`
                <span key=${`${session.id}:${index}`} class=${`aurora-session-deck__tab-dot is-${status}`}></span>
              `)}
            </span>
            <span>${getLabel(session)}</span>
            ${session.autoContinue && html`<span class="aurora-session-deck__autocontinue" title="Autocontinuar activo en esta sesión">»</span>`}
            ${session.needsAttention && html`<span class="aurora-session-deck__attention" title="Respuesta nueva">1</span>`}
          `}
        />
        <button type="button" class=${`aurora-session-deck__inbox${inboxOpen ? ' is-active' : ''}`}
          onClick=${() => setInboxOpen(value => !value)}
          aria-expanded=${inboxOpen} aria-label="Buzón de sesiones" title="Buzón de sesiones">
          <${Icon} name="inbox" size=${14}/>
          ${notifications.length > 0 && html`<span class="aurora-session-deck__inbox-count">${notifications.length}</span>`}
        </button>
        <button type="button" class=${`aurora-session-deck__zoom${zoomPreview ? ' is-active' : ''}`}
          onClick=${() => onZoomPreviewChange?.(!zoomPreview)}
          aria-pressed=${zoomPreview}
          aria-label=${zoomPreview ? 'Desactivar vista reducida' : 'Activar vista reducida'}
          title=${zoomPreview ? 'Zoom preview activo · volver a escala real' : 'Zoom preview · vista reducida opcional'}>
          <${Icon} name="zoomOut" size=${14}/>
        </button>
        <button type="button" class=${`aurora-session-deck__mode${mode === 'overview' ? ' is-active' : ''}`}
          onClick=${() => onModeChange?.(mode === 'overview' ? 'focus' : 'overview')}
          aria-pressed=${mode === 'overview'} aria-label=${mode === 'overview' ? 'Ver sesión activa' : 'Ver todas las sesiones'}
          title=${mode === 'overview' ? 'Volver a la sesión activa' : 'Ver todas las sesiones'}>
          <${Icon} name=${mode === 'overview' ? 'expand' : 'grid'} size=${14}/>
        </button>
        <button type="button" class="aurora-session-deck__position"
          onClick=${() => onPositionChange?.(position === 'top' ? 'bottom' : 'top')}
          aria-label=${position === 'top' ? 'Mover sesiones al pie' : 'Mover sesiones a cabecera'}
          title=${position === 'top' ? 'Mover sesiones al pie' : 'Mover sesiones a cabecera'}>
          <${Icon} name=${position === 'top' ? 'arrowDown' : 'arrowUp'} size=${14}/>
        </button>
        ${sessions.length > 0 && html`
          <button type="button" class=${`aurora-session-deck__visibility is-${visibilityMode}`}
            onClick=${onVisibilityCycle} aria-label=${visibilityTitle} title=${visibilityTitle}>
            <${Icon} name=${visibilityMode === 'full' ? 'chevronDown' : visibilityMode === 'hidden' ? 'eye' : 'eyeOff'} size=${13}/>
          </button>
          <button type="button" class="aurora-session-deck__remove" onClick=${() => onRemove?.(activeTabId, activeTab)}
            aria-label="Cerrar sesión activa" title="Cerrar sesión activa">
            <${Icon} name="close" size=${13}/>
          </button>
        `}
      </div>
      ${inboxOpen && html`
        <div class="aurora-session-deck__inbox-panel" role="region" aria-label="Resultados pendientes de sesiones">
          ${notifications.length === 0 ? html`
            <span class="aurora-session-deck__inbox-empty">No hay resultados esperando al coordinador.</span>
          ` : notifications.map(item => html`
            <article key=${item.id} class=${`aurora-session-deck__notice is-${item.status || 'ready'}`}>
              <button type="button" class="aurora-session-deck__notice-main"
                onClick=${() => onNotificationOpen?.(item)} title=${`Abrir ${item.label}`}>
                <span class="aurora-session-deck__notice-title">${item.label}</span>
                <span class="aurora-session-deck__notice-preview">${item.preview || 'Terminó y espera atención.'}</span>
              </button>
              <button type="button" class="aurora-session-deck__notice-action"
                disabled=${item.state === 'delivering'} onClick=${() => onNotificationForward?.(item)}
                title="Entregar al coordinador"><${Icon} name="arrowUp" size=${13}/></button>
              <button type="button" class="aurora-session-deck__notice-action is-dismiss"
                onClick=${() => onNotificationDismiss?.(item.id)} title="Descartar">
                <${Icon} name="close" size=${12}/></button>
            </article>
          `)}
        </div>
      `}
      <div class="">
        <div class="" style=${`--aurora-session-index:${activeIndex}`}>
          ${sessions.map(session => {
            const sessionId = String(session.id);
            const focused = gridFocus === sessionId;
            const status = getStatus(session);
            const busy = ['running', 'thinking', 'working'].includes(status);
            const presentation = getPresentation(session) === 'aurora' ? 'aurora' : 'provider';
            return html`
            <div key=${session.id}
              class=${`${focused ? ' is-grid-source' : ''}`}
              data-slot-index=${sessions.indexOf(session)} data-slot-label=${getLabel(session)}>
              <section
                class=${`${session.id === activeId ? ' is-active' : ''}${focused ? ' is-grid-focused' : ''}${mode === 'overview' && presentation === 'aurora' ? ' is-aurora-view' : ''}`}
                data-session-id=${session.id}
                data-active=${session.id === activeId ? 'true' : 'false'}
              >
                ${mode === 'overview' && html`
                  <header class="">
                    <button type="button" class=""
                      onClick=${() => selectFromDeck(session.id, session)}
                      title=${focused ? getLabel(session) : `Traer ${getLabel(session)} al frente`}>
                      <span class=${`aurora-session-deck__tab-dot is-${status}`}></span>
                      <span>${getLabel(session)}</span>
                      ${session.autoContinue && html`<span class="aurora-session-deck__autocontinue" title="Autocontinuar activo">»</span>`}
                      ${session.needsAttention && html`<span class="aurora-session-deck__attention">Nueva</span>`}
                    </button>
                    <span class="">
                      ${session.allowPresentationToggle !== false && html`
                        <button type="button" class="is-presentation"
                          onClick=${() => onPresentationChange?.(session.id, presentation === 'aurora' ? 'provider' : 'aurora')}
                          title=${presentation === 'aurora' ? 'Mostrar sitio original' : 'Mostrar Aurora Chat'}
                          aria-label=${presentation === 'aurora' ? 'Mostrar sitio original' : 'Mostrar Aurora Chat'}>
                          ${presentation === 'aurora' ? 'W' : 'A'}
                        </button>
                      `}
                      ${focused && html`
                        <button type="button" class="is-minimize" onClick=${() => {
                          setGridMaximized(false);
                          onOverviewFocusChange?.(null);
                        }}
                          title="Minimizar y volver al grid" aria-label="Minimizar y volver al grid">−</button>
                      `}
                      <button type="button" class="is-expand" onClick=${() => {
                        if (focused) setGridMaximized(value => !value);
                        else selectFromDeck(session.id, session);
                      }}
                        title=${focused
                          ? gridMaximized ? 'Restaurar ventana flotante' : 'Maximizar dentro de GridSessions'
                          : 'Abrir como ventana flotante'}
                        aria-label=${focused
                          ? gridMaximized ? 'Restaurar ventana flotante' : 'Maximizar dentro de GridSessions'
                          : 'Abrir como ventana flotante'}
                        aria-pressed=${focused ? gridMaximized : false}>${focused && gridMaximized ? '❐' : '□'}</button>
                      ${session.closable !== false && html`
                        <button type="button" class="" disabled=${busy}
                          onClick=${() => {
                            if (focused) setGridMaximized(false);
                            onRemove?.(session.id, session);
                          }}
                          title=${busy ? 'La sesión sigue trabajando' : `Cerrar ${getLabel(session)}`}
                          aria-label=${busy ? 'La sesión sigue trabajando' : `Cerrar ${getLabel(session)}`}>×</button>
                      `}
                    </span>
                  </header>
                `}
                ${renderPane?.(session)}
                ${mode === 'overview' && presentation === 'aurora' && html`
                  <div class="">${renderAuroraPane?.(session)}</div>
                `}
                ${mode === 'overview' && !focused && html`
                  <button type="button" class=""
                    onClick=${() => selectFromDeck(session.id, session)}
                    title=${`Abrir ${getLabel(session)} como ventana flotante`}
                    aria-label=${`Abrir ${getLabel(session)} como ventana flotante`}></button>
                `}
              </section>
            </div>
          `;})}
        </div>
      </div>
    </div>
  `;
}
