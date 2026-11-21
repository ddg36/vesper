const html = (...args) => globalThis.html(...args);

import { Empty, Icon } from '../index.js';

const LOCAL_STARTERS = [
  ['search', 'Investigar', 'Investiga esta página y separa hechos de inferencias.'],
  ['note', 'Convertir', 'Convierte el contexto actual en una nota accionable.'],
  ['warning', 'Cuestionar', 'Busca contradicciones, riesgos y supuestos débiles.'],
];

const CLOUD_STARTERS = [
  ['search', 'Investigar', 'Investiga este tema, contrasta fuentes y resume los hallazgos.'],
  ['code', 'Construir', 'Propón una solución completa, con pasos verificables.'],
  ['warning', 'Revisar', 'Revisa el contexto, detecta riesgos y sugiere mejoras concretas.'],
];

/** Estado inicial contextual y reutilizable del lienzo de Aurora Chat. */
export function AuroraSessionEmptyState({
  variant = 'none',
  assistantName = 'Asistente',
  providerName = 'Cloud',
  offline = false,
  onCreateLocal,
  onPrompt,
}) {
  if (variant === 'none') {
    return html`
      <div class="">
        <${Empty} icon="grid" title="Sin sesiones abiertas">
          Elige abajo ${assistantName} o un proveedor Cloud y pulsa + para abrir una sesión independiente.
        <//>
        <div class="" aria-label="Cómo comenzar">
          <span><b>1</b> Elige el tipo</span>
          <span><b>2</b> Pulsa +</span>
          <span><b>3</b> Trabaja en su pestaña</span>
        </div>
        <button type="button" class="" onClick=${onCreateLocal}>
          <${Icon} name="plus" size=${14}/><span>Crear sesión de ${assistantName}</span>
        </button>
        <p class="">Cada sesión conserva su propio proveedor, conversación y proceso.</p>
      </div>
    `;
  }

  const isCloud = variant === 'cloud';
  const title = isCloud
    ? `${providerName} · sesión Cloud`
    : (offline ? `${assistantName} sin conexión` : `${assistantName} · IA local`);
  const description = isCloud
    ? `Lista para comenzar. Los mensajes y herramientas de esta pestaña pertenecen solamente a ${providerName}.`
    : (offline
      ? 'Inicia el servidor local de Aurora para volver a conectar esta sesión.'
      : `${assistantName} está lista para trabajar y mantiene su propio hilo local.`);
  const starters = isCloud ? CLOUD_STARTERS : LOCAL_STARTERS;

  return html`
    <div class=${`ai-chat-empty-stage--${variant}`}>
      ${!isCloud && html`<div class="" aria-hidden="true"><i></i><i></i></div>`}
      <${Empty} icon=${isCloud ? 'cloud' : 'bot'} title=${title}>${description}<//>
      ${(!offline || isCloud) && html`
        <div class="">
          ${starters.map(([icon, label, prompt]) => html`
            <button type="button" onClick=${() => onPrompt?.(prompt)}>
              <${Icon} name=${icon} size=${15}/><span>${label}</span>
            </button>
          `)}
        </div>
      `}
    </div>
  `;
}
