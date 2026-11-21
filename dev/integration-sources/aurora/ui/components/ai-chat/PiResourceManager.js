import { AutoFitChips, Button, Chip, Icon, Input } from '../index.js';

const html = (...args) => globalThis.html(...args);
const { useState } = globalThis.preactHooks;
const labels = { extensions: 'Extensiones', skills: 'Skills', prompts: 'Prompts', themes: 'Temas' };

export function PiResourceManager({ data, onToggle, onPackage, onReload }) {
  const [query, setQuery] = useState('');
  const [type, setType] = useState('all');
  const [scope, setScope] = useState('all');
  const [source, setSource] = useState('');
  const [local, setLocal] = useState(false);
  const [removeArmed, setRemoveArmed] = useState(null);
  const resources = (data.resources || []).filter(resource =>
    (type === 'all' || resource.type === type) &&
    (scope === 'all' || resource.scope === scope) &&
    `${resource.path} ${resource.source} ${resource.type}`.toLowerCase().includes(query.toLowerCase()));
  return html`<div class="pi-resource-manager">
    <div class="">Paquetes configurados</div>
    <div class="">
      ${(data.packages || []).map(pkg => html`
        <div class="" key=${`${pkg.scope}:${pkg.source}`}>
          <div class="">
            <span class=""><${Icon} name="package" size=${13}/></span>
            <span class="">${pkg.source}</span>
            <span class="">${pkg.scope === 'project' ? 'proyecto' : 'global'}${pkg.filtered ? ' · filtrado' : ''}</span>
          </div>
          <${Button} size="sm" title="Actualizar paquete" onClick=${() => onPackage({ operation: 'update', source: pkg.source })}>Actualizar<//>
          <${Button} size="sm" title="Quitar paquete" onClick=${() => {
            if (removeArmed === `${pkg.scope}:${pkg.source}`) onPackage({ operation: 'remove', source: pkg.source, local: pkg.scope === 'project' });
            else setRemoveArmed(`${pkg.scope}:${pkg.source}`);
          }}>${removeArmed === `${pkg.scope}:${pkg.source}` ? 'Confirmar' : 'Quitar'}<//>
        </div>`)}
      ${!(data.packages || []).length && html`<div class="">No hay paquetes configurados.</div>`}
    </div>
    <div class="">Instalar paquete o ruta</div>
    <${Input} value=${source} onInput=${event => setSource(event.target.value)} placeholder="npm:paquete, Git URL o ruta local" />
    <${AutoFitChips}>
      <${Chip} active=${!local} onClick=${() => setLocal(false)}>Global<//>
      <${Chip} active=${local} onClick=${() => setLocal(true)}>Proyecto<//>
      <${Chip} disabled=${!source.trim()} onClick=${() => source.trim() && onPackage({ operation: 'install', source: source.trim(), local })}>Instalar<//>
    <//>
    <div class="">Recursos individuales</div>
    <${Input} value=${query} onInput=${event => setQuery(event.target.value)} placeholder="Buscar recurso de Pi" autofocus />
    <${AutoFitChips}>
      <${Chip} active=${type === 'all'} onClick=${() => setType('all')}>Todos<//>
      ${Object.entries(labels).map(([id, label]) => html`<${Chip} active=${type === id} onClick=${() => setType(id)}>${label}<//>`)}
    <//>
    <${AutoFitChips}>
      <${Chip} active=${scope === 'all'} onClick=${() => setScope('all')}>Global y proyecto<//>
      <${Chip} active=${scope === 'user'} onClick=${() => setScope('user')}>Global<//>
      <${Chip} active=${scope === 'project'} onClick=${() => setScope('project')}>Proyecto<//>
      ${data.requiresReload && html`<${Chip} onClick=${onReload}>Recargar Pi para aplicar<//>`}
    <//>
    <div class="">${resources.length} recursos · los cambios se guardan en la configuración nativa de Pi.</div>
    <div class="">
      ${resources.map(resource => html`
        <button type="button" key=${resource.key}
          class=${'comando-overlay-item' + (resource.enabled ? ' comando-overlay-item--actual' : '')}
          aria-pressed=${resource.enabled}
          title=${resource.path}
          onClick=${() => onToggle({ key: resource.key, enabled: !resource.enabled })}>
          <span class=""><${Icon} name=${resource.enabled ? 'check' : 'plus'} size=${13}/></span>
          <span class="">${resource.path.split('/').filter(Boolean).at(-1) || resource.path}</span>
          <span class="">${labels[resource.type]} · ${resource.scope === 'project' ? 'proyecto' : 'global'} · ${resource.origin === 'package' ? resource.source : 'directo'}</span>
        </button>`)}
      ${!resources.length && html`<div class="">No hay recursos que coincidan.</div>`}
    </div>
  </div>`;
}
