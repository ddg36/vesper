import { Button } from '../index.js';
const html = (...args) => globalThis.html(...args);

export function authLink(value) {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : null; }
  catch { return null; }
}

export function reduceAuthFlow(previous, event) {
  if (event.type === 'end') return null;
  if (event.type === 'start') return { provider: event.provider, events: [] };
  if (!previous) return null;
  // Progress may be emitted repeatedly during device polling. Keep the latest
  // event of each kind so it cannot push the authorization link/code away.
  return { ...previous, events: [...previous.events.filter(item => item.type !== event.type), event] };
}

export function PiAuthDetails({ flow }) {
  const links = flow.events.flatMap(event => event.type === 'auth_url' ? [{ url: event.url, label: 'Abrir autorización' }]
    : event.type === 'device_code' ? [{ url: event.verificationUri, label: 'Introducir código en el proveedor' }]
    : event.links || []).filter(link => authLink(link.url));
  const device = flow.events.findLast(event => event.type === 'device_code');
  const message = flow.events.findLast(event => event.message || event.instructions);
  return html`<div>
        <p class="">${message?.message || message?.instructions || 'Esperando la autorización del proveedor…'}</p>
        ${device && html`<p class="">Código: <code>${device.userCode}</code></p>`}
        ${links.map(link => html`<p class=""><a href=${authLink(link.url)} target="_blank" rel="noopener noreferrer">${link.label || link.url}</a></p>`)}
  </div>`;
}

export function PiAuthFlow({ flow, onCancel }) {
  return html`
    <div class="" onKeyDown=${event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel(); } }}>
      <div class="" role="dialog" aria-modal="true" aria-label="Autenticación de Pi">
        <div class="">Conectar ${flow.provider}</div>
        <${PiAuthDetails} flow=${flow} />
        <div class=""><${Button} autofocus onClick=${onCancel}>Cancelar autenticación<//></div>
      </div>
    </div>
  `;
}
