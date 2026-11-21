const html = (...args) => globalThis.html(...args);
const { useState } = globalThis.preactHooks;
import { Icon } from '../Icon.js';

const SIDE_LABELS = { left: 'Izquierda', right: 'Derecha' };

function ParticipantPicker({ side, value, sessions, otherId, onChange }) {
  const [open, setOpen] = useState(false);
  const selected = sessions.find(session => String(session.id) === String(value));
  return html`
    <div class="">
      <button type="button" class="" onClick=${() => setOpen(v => !v)} aria-expanded=${open}
        title=${`Elegir participante ${SIDE_LABELS[side].toLowerCase()}`}>
        <span class="">${side === 'left' ? 'I' : 'D'}</span>
        <span class="">${selected?.label || SIDE_LABELS[side]}</span><span>▴</span>
      </button>
      ${open && html`
        <div class="" role="menu">
          <div class="">Panel ${SIDE_LABELS[side].toLowerCase()}</div>
          ${sessions.map(session => html`
            <button type="button" role="menuitemradio" aria-checked=${String(session.id) === String(value)}
              disabled=${String(session.id) === String(otherId)} onClick=${() => { onChange?.(String(session.id)); setOpen(false); }}>
              <span class=${`is-${session.status || 'ready'}`}></span><span>${session.label}</span>
              ${String(session.id) === String(value) && html`<${Icon} name="check" size=${12}/>`}
            </button>`)}
        </div>
        <button type="button" class="" aria-label="Cerrar selector" onClick=${() => setOpen(false)}></button>`}
    </div>`;
}

export function AuroraDuoSetupMenu({
  sessions = [], providerOptions = [], assistantName = 'IA local', active = false,
  initialLeftId = null, initialRightId = null, onJoin, onCreate, onDisable, onClose,
}) {
  const [mode, setMode] = useState('root');
  const [leftId, setLeftId] = useState(initialLeftId || sessions[0]?.id || '');
  const [rightId, setRightId] = useState(initialRightId || sessions.find(item => String(item.id) !== String(leftId))?.id || '');
  const [leftKind, setLeftKind] = useState('local');
  const [rightKind, setRightKind] = useState(providerOptions.find(item => item.id !== 'local')?.id || 'gemini');
  const [busy, setBusy] = useState(false);
  const submit = async action => {
    if (busy) return;
    setBusy(true);
    try { await action(); } finally { setBusy(false); }
  };
  return html`
    <div class="" role="dialog" aria-label="Configurar Duo">
      <div class="">
        ${mode !== 'root' && html`<button type="button" onClick=${() => setMode('root')} title="Volver">‹</button>`}
        <strong>${mode === 'join' ? 'Unir sesiones' : mode === 'new' ? 'Duo nuevo' : 'Configurar Duo'}</strong>
        <button type="button" onClick=${onClose} title="Cerrar"><${Icon} name="close" size=${12}/></button>
      </div>
      ${mode === 'root' && html`
        <button type="button" class="" disabled=${sessions.length < 2} onClick=${() => setMode('join')}>
          <${Icon} name="link" size=${15}/><span><strong>Unir sesiones abiertas</strong><small>${sessions.length < 2 ? 'Necesitas al menos dos sesiones' : 'Conservan su memoria e historial'}</small></span>
        </button>
        <button type="button" class="" onClick=${() => setMode('new')}>
          <${Icon} name="plus" size=${15}/><span><strong>Crear Duo nuevo</strong><small>Dos sesiones limpias e independientes</small></span>
        </button>
        ${active && html`<button type="button" class="is-danger" onClick=${onDisable}>
          <${Icon} name="close" size=${15}/><span><strong>Salir de este Duo</strong><small>Las sesiones permanecen abiertas</small></span>
        </button>`}
      `}
      ${mode === 'join' && html`
        <label>Izquierda<select value=${leftId} onChange=${e => setLeftId(e.currentTarget.value)}>
          ${sessions.map(session => html`<option value=${session.id} disabled=${String(session.id) === String(rightId)}>${session.label}</option>`)}</select></label>
        <label>Derecha<select value=${rightId} onChange=${e => setRightId(e.currentTarget.value)}>
          ${sessions.map(session => html`<option value=${session.id} disabled=${String(session.id) === String(leftId)}>${session.label}</option>`)}</select></label>
        <button type="button" class="" disabled=${busy || !leftId || !rightId || String(leftId) === String(rightId)}
          onClick=${() => submit(() => onJoin?.(leftId, rightId))}>${busy ? 'Uniendo…' : 'Unir en Duo'}</button>
      `}
      ${mode === 'new' && html`
        <label>Izquierda<select value=${leftKind} onChange=${e => setLeftKind(e.currentTarget.value)}>
          ${providerOptions.map(item => html`<option value=${item.id}>${item.id === 'local' ? assistantName : item.label}</option>`)}</select></label>
        <label>Derecha<select value=${rightKind} onChange=${e => setRightKind(e.currentTarget.value)}>
          ${providerOptions.map(item => html`<option value=${item.id}>${item.id === 'local' ? assistantName : item.label}</option>`)}</select></label>
        <button type="button" class="" disabled=${busy}
          onClick=${() => submit(() => onCreate?.(leftKind, rightKind))}>${busy ? 'Creando…' : 'Crear y unir'}</button>
      `}
    </div>
    <button type="button" class="" aria-label="Cerrar configuración Duo" onClick=${onClose}></button>
  `;
}

export function AuroraDuoControls({ config, sessions = [], running = false, activeSide = null, onChange }) {
  const patch = value => onChange?.({ ...config, ...value });
  return html`
    <div class=${`${running ? ' is-running' : ''}`} data-testid="aurora-duo-controls">
      <${ParticipantPicker} side="left" value=${config.leftId} otherId=${config.rightId} sessions=${sessions} onChange=${leftId => patch({ leftId })}/>
      <span class=${`${activeSide ? ` is-${activeSide}` : ''}`} title="Orden de colaboración">⇄</span>
      <${ParticipantPicker} side="right" value=${config.rightId} otherId=${config.leftId} sessions=${sessions} onChange=${rightId => patch({ rightId })}/>
      <select class="" value=${config.route} disabled=${running} onChange=${e => patch({ route: e.currentTarget.value })} title="Destino de este turno">
        <option value="both">Completo</option><option value="left">Solo izq.</option><option value="right">Solo der.</option>
      </select>
      ${config.route === 'both' && html`<button type="button" class="" disabled=${running}
        onClick=${() => patch({ first: config.first === 'right' ? 'left' : 'right' })} title="Cambiar quién responde primero">
        ${config.first === 'right' ? 'D → I' : 'I → D'}</button>`}
    </div>`;
}
