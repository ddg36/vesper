const html = (...args) => globalThis.html(...args);
const { useState } = globalThis.preactHooks;

import { Icon } from '../Icon.js';

const ICONS = Object.freeze([
  { id: 'grid', label: 'General' },
  { id: 'bookmark', label: 'Lectura' },
  { id: 'globe', label: 'Web' },
  { id: 'terminal', label: 'Código' },
  { id: 'users', label: 'Equipo' },
]);

const COLORS = Object.freeze([
  { id: '', label: 'Tema' },
  { id: '#8b5cf6', label: 'Violeta' },
  { id: '#22d3ee', label: 'Cian' },
  { id: '#f59e0b', label: 'Ámbar' },
  { id: '#10b981', label: 'Verde' },
  { id: '#f43f5e', label: 'Rosa' },
]);

function automaticProfileName(now = new Date()) {
  try {
    const stamp = new Intl.DateTimeFormat('es', {
      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
    }).format(now).replace('.', '');
    return `Sesión ${stamp}`;
  } catch (_) {
    return `Sesión ${now.toLocaleString()}`;
  }
}

function safeColor(value) {
  return COLORS.some(item => item.id === value) ? value : '';
}

function profileScope(profile, extension) {
  if (profile?.browserInstanceId && extension?.browserInstanceId
    && profile.browserInstanceId !== extension.browserInstanceId) return 'Otro navegador';
  return 'Este navegador';
}

export function SessionProfiles({ profiles = [], tabs = [], extension = null, onCreate = () => {}, onActivate = () => {}, onDelete = () => {} }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('grid');
  const [color, setColor] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async event => {
    event?.preventDefault?.();
    if (busy) return;
    setBusy(true);
    try {
      await onCreate(name.trim() || automaticProfileName(), { icon, color });
      setName('');
    } finally {
      setBusy(false);
    }
  };

  const activate = async profile => {
    if (busy) return;
    setBusy(true);
    try {
      await onActivate(profile);
    } finally {
      setBusy(false);
    }
  };

  return html`
    <section class=${`${open ? 'is-open' : ''}`} aria-label="Workspaces guardados">
      <div class="">
        <button type="button" class="" aria-expanded=${open} onClick=${() => setOpen(value => !value)}>
          <span class=""><${Icon} name="grid" size=${13}/></span>
          <span class="">
            <strong>Workspaces</strong>
            <small>${profiles.length ? `${profiles.length} guardado${profiles.length === 1 ? '' : 's'}` : 'Inicio rápido de pestañas'}</small>
          </span>
          <span class="">${profiles.length}</span>
          <${Icon} name=${open ? 'chevronDown' : 'chevronRight'} size=${12}/>
        </button>
        ${extension && html`<span class="" title="Extensión conectada"><i></i>Listo</span>`}
      </div>
      ${open && html`
        <div class="">
          <form class="" onSubmit=${save}>
            <div class="">
              <span class=""><${Icon} name="duplicateTab" size=${14}/></span>
              <span>
                <strong>Capturar sesión actual</strong>
                <small>${tabs.length} pestaña${tabs.length === 1 ? '' : 's'} · se abrirán después en un workspace propio</small>
              </span>
            </div>
            <div class="">
              <input value=${name} maxlength="80" placeholder="Nombre opcional: Trabajo, Lectura…" onInput=${event => setName(event.currentTarget.value)}/>
              <button type="button" class="" disabled=${busy} onClick=${save}>
                <${Icon} name="save" size=${12}/> Guardar actuales
              </button>
            </div>
            <div class="">
              <div class="" aria-label="Icono del workspace">
                ${ICONS.map(item => html`
                  <button type="button" class=${icon === item.id ? 'is-selected' : ''} title=${item.label} aria-label=${item.label} aria-pressed=${icon === item.id} onClick=${() => setIcon(item.id)}>
                    <${Icon} name=${item.id} size=${13}/>
                  </button>
                `)}
              </div>
              <div class="" aria-label="Color del workspace">
                ${COLORS.map(item => html`
                  <button type="button" class=${color === item.id ? 'is-selected' : ''} title=${item.label} aria-label=${item.label} aria-pressed=${color === item.id} onClick=${() => setColor(item.id)}>
                    <i style=${item.id ? `--choice-color:${item.id}` : ''}></i>
                  </button>
                `)}
              </div>
            </div>
          </form>
          <div class="">
            ${profiles.map(profile => {
              const accent = safeColor(profile.color);
              const tabCount = (profile.tabs || []).length;
              const splitCount = profile.splitGroups?.length || 0;
              return html`
                <article class="" key=${profile.id} style=${accent ? `--profile-color:${accent}` : ''}>
                  <span class="" aria-hidden="true"></span>
                  <span class=""><${Icon} name=${profile.icon || 'grid'} size=${13}/></span>
                  <span class="">
                    <strong>${profile.name}</strong>
                    <small>${tabCount} pestaña${tabCount === 1 ? '' : 's'}${splitCount ? ` · ${splitCount} split` : ''} · ${profileScope(profile, extension)}</small>
                  </span>
                  <button type="button" class="" title="Abrir workspace" disabled=${busy || !extension} onClick=${() => activate(profile)}>
                    <${Icon} name="play" size=${11}/> Abrir
                  </button>
                  <button type="button" class="" title="Eliminar workspace" disabled=${busy} onClick=${() => onDelete(profile)}>
                    <${Icon} name="trash" size=${11}/>
                  </button>
                </article>
              `;
            })}
            ${!profiles.length && html`
              <div class="">
                <${Icon} name="grid" size=${15}/>
                <span>Guarda las pestañas actuales para crear tu primer workspace.</span>
              </div>
            `}
          </div>
          ${!extension && html`<small class="">Conecta la extensión para abrir workspaces.</small>`}
        </div>
      `}
    </section>
  `;
}

export default SessionProfiles;
