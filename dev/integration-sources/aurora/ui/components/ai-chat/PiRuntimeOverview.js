const html = (...args) => globalThis.html(...args);

function basename(path = '') {
  const bits = String(path).split('/').filter(Boolean);
  return bits[bits.length - 1] || path;
}

function displayContext(path = '') {
  const home = '/home/';
  if (path.includes('/.pi/agent/')) return `.pi/agent/${basename(path)}`;
  return path.startsWith(home) ? `~/${path.split('/').slice(3).join('/')}` : path;
}

function Section({ label, items = [], map = value => value }) {
  if (!items.length) return null;
  return html`
    <div class="">
      <div class="">[${label}]</div>
      <div class="">${items.map(map).join(', ')}</div>
    </div>
  `;
}

export function PiRuntimeOverview({ info, forgeCount = 0, preferences = {} }) {
  const runtime = info?.piRuntime || {};
  const update = runtime.update || {};
  const changelog = runtime.changelog || {};
  const version = info?.piVersion || update.current || '';
  const nativeForgeCount = runtime.forge_count != null ? Number(runtime.forge_count) : Number(forgeCount || 0);
  if (!info) return null;
  return html`
    <section class="" aria-label="Pi runtime">
      <div class="">
        <strong>Pi${version ? ` v${version}` : ''}</strong>
        <span class=${`${info.degraded ? 'is-error' : 'is-ready'}`}>${info.degraded ? 'degradado' : 'RPC activo'}</span>
      </div>
      <details class="" open=${!preferences.quietStartup}>
      <summary>Recursos de Pi</summary>
      <div class="">/ comandos · herramientas nativas Pi · historial y contexto de Aurora</div>
      <div class="">Pi puede explicar sus funciones y usar sus recursos cargados desde esta sesión.</div>

      <${Section} label="Context" items=${runtime.context || []} map=${displayContext} />
      <${Section} label="Skills" items=${runtime.skills || []} />
      <${Section} label="Extensions" items=${runtime.extensions || []} />

      ${nativeForgeCount > 0 && html`<div class="">Tool Forge: ${nativeForgeCount} capacidad${nativeForgeCount === 1 ? '' : 'es'} activa${nativeForgeCount === 1 ? '' : 's'} incorporada${nativeForgeCount === 1 ? '' : 's'}</div>`}
      </details>

      ${update.available && html`
        <div class="">
          <strong>Update Available</strong>
          <span>Nueva versión ${update.latest}. Ejecuta <code>pi update</code></span>
          <a href=${update.url || 'https://pi.dev/changelog'} target="_blank" rel="noreferrer">Changelog</a>
        </div>
      `}

      ${changelog.show && (changelog.notes || []).length > 0 && html`
        <details class="" open=${!preferences.collapseChangelog}>
          <summary>Últimos cambios · v${changelog.version || version}</summary>
          <ul>${changelog.notes.map(note => html`<li>${note}</li>`)}</ul>
        </details>
      `}
    </section>
  `;
}
