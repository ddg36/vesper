import { Icon } from '../Icon.js';
import { PiSessionSummary } from './PiSessionSummary.js';
import { renderizarContenido, StreamingMarkdown, scrollAlFondo, estaCercaDelFondo } from '../../modules/ai-chat/scripts/chat/renderizar.js?v=v3-streaming-block-cache';
import { combinarPartesRicas, parsearMensajeRico } from '../../modules/ai-chat/scripts/chat/mensajes.js';
import { copiarMensaje, añadirANotas, leerMensaje } from '../../modules/ai-chat/scripts/chat/acciones-rapidas.js?v=v2-scratchpad-destination-picker';
import { ToolVisualCard } from '../shared/cloud-tool-visual.js';

const html = (...args) => globalThis.html(...args);

// Extraído literal del render de mensajes de ai-chat.js (visibleMessages.map
// + el bloque de turno en vivo) -- mismas clases CSS (ai-chat.css ya está
// cargado global, así que sale con el mismo aspecto sin copiar estilos),
// mismos componentes (ToolVisualCard, renderizarContenido). Recortado de lo
// que es exclusivo de la tab principal y no aplica acá: turnos de nube
// (editar/regenerar contra el proveedor), avatar, sesiones duo -- un mensaje
// sin _piTurn.userEntryId simplemente no ofrece "Regenerar", degrada limpio.
const rolTu = () => html`<span class="inline-flex gap-1.5"><${Icon} name="user" size=${14}/> Tú</span>`;
const rolAsistente = name => html`<span class="inline-flex gap-1.5"><${Icon} name="bot" size=${14}/> ${name}</span>`;
const rolTerminal = () => html`<span class="inline-flex gap-1.5"><${Icon} name="terminal" size=${14}/> Terminal</span>`;

const quickActionsClass = 'message-quick-actions flex flex-wrap gap-1.5 mt-2 pt-2 border-t border-aurora-border opacity-50 transition-opacity';
const actionChipClass = 'action-chip inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-semibold rounded-full bg-aurora-surface border border-aurora-border text-aurora-text-dim cursor-pointer whitespace-nowrap transition hover:border-aurora-accent hover:text-aurora-text active:scale-95';

function parteRica(p, i, msgKey, ctx) {
  if (p.tipo === 'thinking') {
    const key = `${msgKey}:thinking:${i}`;
    const abierto = ctx.isThinkingExpanded(key);
    return html`
      <div key=${key} class="">
        <button class="" aria-expanded=${abierto} onClick=${() => ctx.toggleThinking(key)}>
          <${Icon} name=${abierto ? 'chevronDown' : 'chevronRight'} size=${13}/> Thinking
        </button>
        ${abierto && html`
          <div class="" ref=${el => {
            if (!el) return;
            if (!el.__auroraFollowBound) {
              el.__auroraFollowBound = true;
              el.addEventListener('scroll', () => { el.dataset.auroraFollow = estaCercaDelFondo(el) ? '1' : '0'; });
            }
            if (el.dataset.auroraFollow !== '0') scrollAlFondo(el);
          }}><pre>${p.contenido}</pre></div>
        `}
      </div>
    `;
  }
  if (p.tipo === 'text') {
    return html`<div key=${`${msgKey}:text:${i}`} class="" dangerouslySetInnerHTML=${{ __html: renderizarContenido(p.contenido) }}></div>`;
  }
  if (p.tipo === 'notice') {
    return html`
      <div key=${`${msgKey}:notice:${p.id || i}`} class=${'pi-turn-notice pi-turn-notice--' + (p.tone || 'info')}>
        <${Icon} name=${p.tone === 'error' ? 'warning' : p.tone === 'success' ? 'check' : 'refresh'} size=${13}/>
        <span>${p.contenido}</span>
      </div>
    `;
  }
  if (p.tipo === 'tool') {
    const key = `${msgKey}:tool:${i}`;
    const abierto = ctx.isToolExpanded(key);
    return html`
      <div key=${key} class=${'message tool-execution ' + (p.isError ? 'tool-error' : 'tool-success')}>
        <button class="" aria-expanded=${abierto} onClick=${() => ctx.toggleTool(key)}>
          <span class=""><${Icon} name=${abierto ? 'chevronDown' : 'chevronRight'} size=${12}/></span>
          <span class=""><${Icon} name=${p.isError ? 'warning' : 'check'} size=${13}/></span>
          <span class="">${p.nombre}</span>
          <span class="">${String(p.args || '').replace(/\s+/g, ' ').slice(0, 100)}</span>
        </button>
        ${abierto && html`
          <div class="">
            <pre class="">${p.args}</pre>
            ${p.output != null && html`<div class=""><pre>${p.output}</pre></div>`}
          </div>
        `}
      </div>
    `;
  }
  return null;
}

function puedeRegenerar(msg) {
  return msg?.role === 'assistant' && Boolean(msg._piTurn?.userEntryId) && msg._piTurn?.userEntryId !== 'pendiente';
}

function MensajeAsistente(msg, idx, ctx) {
  const msgKey = msg._uiId || (msg.id != null ? `db:${msg.id}` : `legacy:${msg.role}:${msg.ts || 'sin-ts'}:${idx}`);
  const parsed = Array.isArray(msg._piTurn?.blocks)
    ? msg._piTurn.blocks.map(block => block.tipo === 'tool' ? { ...block, nombre: block.nombre || block.name } : block)
    : combinarPartesRicas(parsearMensajeRico(msg.content));
  return html`
    <div key=${msgKey} class="">
      <div class="">
        <span class="">${rolAsistente(ctx.assistantName)}</span>
        <span class="">${new Date(msg.ts || Date.now()).toLocaleTimeString()}</span>
        ${msg.id && html`
          <button class=${'msg-pin-btn' + (ctx.estaFijado(msg) ? ' fijado' : '')} onClick=${() => ctx.togglePin(msg)}
            title=${ctx.estaFijado(msg) ? 'Desfijar mensaje' : 'Fijar mensaje'}
          ><${Icon} name="pin" size=${14}/></button>
        `}
      </div>
      ${msg._toolVisual
        ? html`<${ToolVisualCard} visual=${msg._toolVisual} />`
        : parsed.length ? parsed.map((p, i) => parteRica(p, i, msgKey, ctx)) : html`
            <div class="" dangerouslySetInnerHTML=${{ __html: renderizarContenido(msg.content) }}></div>
          `}
      <div class=${quickActionsClass}>
        <button class=${actionChipClass} onClick=${() => copiarMensaje(msg.content)} title="Copiar al portapapeles"><${Icon} name="copy" size=${14}/> Copiar</button>
        <button class=${actionChipClass} onClick=${() => añadirANotas(msg.content)} title="Añadir a Scratchpad"><${Icon} name="note" size=${14}/> A Scratchpad</button>
        ${puedeRegenerar(msg) && html`
          <button class=${actionChipClass} onClick=${() => ctx.onRegenerar?.(msg)} title="Regenerar respuesta"><${Icon} name="refresh" size=${14}/> Regenerar</button>
        `}
        <button class=${actionChipClass} onClick=${() => leerMensaje(msg.content)} title="Leer mensaje"><${Icon} name="volume" size=${14}/> Leer</button>
      </div>
    </div>
  `;
}

function MensajeUsuario(msg, idx, ctx) {
  const msgKey = msg._uiId || (msg.id != null ? `db:${msg.id}` : `legacy:${msg.role}:${msg.ts || 'sin-ts'}:${idx}`);
  return html`
    <div key=${msgKey} class="">
      <div class="">
        <span class="">${rolTu()}</span>
        <span class="">${new Date(msg.ts || Date.now()).toLocaleTimeString()}</span>
        ${msg.id && html`
          <button class=${'msg-pin-btn' + (ctx.estaFijado(msg) ? ' fijado' : '')} onClick=${() => ctx.togglePin(msg)}
            title=${ctx.estaFijado(msg) ? 'Desfijar mensaje' : 'Fijar mensaje'}
          ><${Icon} name="pin" size=${14}/></button>
        `}
      </div>
      <div class="" dangerouslySetInnerHTML=${{ __html: renderizarContenido(msg.content) }}></div>
      ${(msg.content || '').trim() && html`
        <div class="flex-wrap gap-2 mt-2">
          <button class=${actionChipClass} onClick=${() => copiarMensaje(msg.content)} title="Copiar al portapapeles"><${Icon} name="copy" size=${14}/> Copiar</button>
        </div>
      `}
    </div>
  `;
}

// Bash del usuario (`!comando`): NO es pregunta ni respuesta. Es una corrida
// de shell real, con su propio encabezado y estética de consola. El prompt
// `$` y la salida en monoespaciado hacen que se lea como terminal de un
// vistazo y no se confunda con la conversación LLM de al lado.
function MensajeTerminal(msg, idx, ctx) {
  const msgKey = msg._uiId || (msg.id != null ? `db:${msg.id}` : `legacy:terminal:${msg.ts || 'sin-ts'}:${idx}`);
  // Los terminales consecutivos llegan agrupados en un solo mensaje con
  // `_terminales`. Se apilan dentro de la misma card para no repetir el
  // encabezado "Terminal" una vez por comando.
  const items = Array.isArray(msg._terminales) && msg._terminales.length ? msg._terminales : [msg];
  const norm = items.map(m => {
    const t = m._terminal || {};
    return {
      t,
      comando: String(t.command ?? m.content ?? '').replace(/^!{1,2}\s*/, ''),
      salida: t.output ?? (m.content || ''),
      fallo: t.isError || !!t.cancelled || (t.exitCode != null && t.exitCode !== 0),
      ts: m.ts || m.timestamp,
    };
  });
  const algunFallo = norm.some(n => n.fallo);
  const algunSilencioso = norm.some(n => n.t.excludeFromContext);
  const abierto = ctx.isToolExpanded(msgKey);
  const ultimoTs = norm[norm.length - 1]?.ts || msg.ts || Date.now();
  const titulo = norm.length > 1 ? `Terminal · ${norm.length} comandos` : 'Terminal';
  return html`
    <div key=${msgKey} class=${'message terminal' + (algunFallo ? ' terminal-error' : '')}>
      <div class="">
        <span class=""><${Icon} name="terminal" size=${14}/> ${titulo}</span>
        <span class="">${new Date(ultimoTs).toLocaleTimeString()}</span>
        ${algunSilencioso && html`<span class="" title="Uno o más comandos usan !! y no entran al contexto del modelo">sin contexto</span>`}
        ${msg.id && html`
          <button class=${'msg-pin-btn' + (ctx.estaFijado(msg) ? ' fijado' : '')} onClick=${() => ctx.togglePin(msg)}
            title=${ctx.estaFijado(msg) ? 'Desfijar' : 'Fijar'}
          ><${Icon} name="pin" size=${14}/></button>
        `}
      </div>
      <button class="" aria-expanded=${abierto} onClick=${() => ctx.toggleTool(msgKey)}>
        <${Icon} name=${abierto ? 'chevronDown' : 'chevronRight'} size=${12}/>
        <span class="">${norm.length === 1 ? norm[0].comando : (abierto ? 'Ocultar comandos' : 'Ver comandos')}</span>
      </button>
      ${norm.map((n, i) => html`
        <div key=${`${msgKey}:cmd:${i}`} class="">
          <button class="" aria-expanded=${abierto || norm.length === 1} onClick=${() => ctx.toggleTool(msgKey)}>
            <span class="">$</span>
            <span class="">${n.comando}</span>
            ${n.t.exitCode != null && n.t.exitCode !== 0 && html`<span class="">exit ${n.t.exitCode}</span>`}
          </button>
          ${n.salida && (abierto || norm.length === 1
            ? html`<div class=""><pre>${n.salida}</pre></div>`
            : html`<div class=""><pre>${String(n.salida).split('\n').slice(0, 3).join('\n')}</pre></div>`)}
        </div>
      `)}
    </div>
  `;
}

function BloqueEnVivo(liveBlocks, cargando, assistantName, ctx) {
  return html`
    <div class="">
      <div class="">
        <span class="">${rolAsistente(assistantName)}</span>
        <span class="">●</span>
      </div>
      ${liveBlocks.map((b, i) => {
        const blockKey = b.id || `live:${b.tipo}:${i}`;
        if (b.tipo === 'thinking') {
          const abierto = ctx.isThinkingExpanded(blockKey);
          return html`
            <div key=${blockKey} class="">
              <button class="" aria-expanded=${abierto} onClick=${() => ctx.toggleThinking(blockKey)}>
                <${Icon} name=${abierto ? 'chevronDown' : 'chevronRight'} size=${13}/> Thinking
              </button>
              ${abierto && html`<div class=""><pre>${b.contenido}</pre></div>`}
            </div>
          `;
        }
        if (b.tipo === 'text') {
          return html`<${StreamingMarkdown} key=${blockKey} text=${b.contenido} />`;
        }
        if (b.tipo === 'notice') {
          return html`
            <div key=${blockKey} class=${'pi-turn-notice pi-turn-notice--' + (b.tone || 'info')}>
              <${Icon} name=${b.tone === 'error' ? 'warning' : b.tone === 'success' ? 'check' : 'refresh'} size=${13}/>
              <span>${b.contenido}</span>
            </div>
          `;
        }
        if (b.tipo === 'tool') {
          const abierto = ctx.isToolExpanded(blockKey);
          return html`
            <div key=${blockKey} class=${'message tool-execution ' + (b.status === 'error' ? 'tool-error' : b.status === 'running' ? 'tool-running' : 'tool-success')}>
              <button class="" aria-expanded=${abierto} onClick=${() => ctx.toggleTool(blockKey)}>
                <span class=""><${Icon} name=${abierto ? 'chevronDown' : 'chevronRight'} size=${12}/></span>
                <span class=""><${Icon} name=${b.status === 'running' ? 'refresh' : b.status === 'error' ? 'warning' : 'check'} size=${13}/></span>
                <span class="">${b.name}</span>
                <span class="">${b.args}</span>
              </button>
              ${abierto && html`
                <div class="">
                  <pre class="">${b.argsFull || b.args}</pre>
                  ${b.output && html`<div class=""><pre>${b.output}</pre></div>`}
                </div>
              `}
            </div>
          `;
        }
        return null;
      })}
      ${cargando && liveBlocks[liveBlocks.length - 1]?.tipo === 'text' && html`<span class="">▋</span>`}
    </div>
  `;
}

export function MessageThread({
  messages = [], streamingText = '', liveBlocks = [], cargando = false,
  assistantName = 'Asistente', onRegenerar,
  isThinkingExpanded = () => false, toggleThinking = () => {},
  isToolExpanded = () => false, toggleTool = () => {},
  estaFijado = () => false, togglePin = () => {},
}) {
  const ctx = { assistantName, onRegenerar, isThinkingExpanded, toggleThinking, isToolExpanded, toggleTool, estaFijado, togglePin };
  const hayThinkingEnVivo = liveBlocks.some(b => b.tipo === 'thinking');
  return html`
    ${messages.map((msg, idx) => msg.role === 'compaction' || msg.role === 'branch_summary'
      ? html`<${PiSessionSummary} key=${msg._uiId || idx} message=${msg} />`
      : msg.role === 'terminal' ? MensajeTerminal(msg, idx, ctx)
      : msg.role === 'assistant' ? MensajeAsistente(msg, idx, ctx) : msg.role === 'user' ? MensajeUsuario(msg, idx, ctx) : null)}
    ${(streamingText || liveBlocks.length > 0) && BloqueEnVivo(liveBlocks, cargando, assistantName, ctx)}
    ${cargando && !streamingText && !hayThinkingEnVivo && liveBlocks.length === 0 && html`
      <div class="">
        <div class=""><span class="">${rolAsistente(assistantName)}</span></div>
        <div class="">
          <span class="inline-flex gap-1.5"><${Icon} name="brain" size=${14}/> Pensando…</span>
        </div>
      </div>
    `}
  `;
}
