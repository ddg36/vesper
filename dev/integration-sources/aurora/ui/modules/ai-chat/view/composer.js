import { cycleModel } from '../../../components/shared/ai-chat-ws.js';
import { cargarComandos, iconoComando } from '../scripts/chat/comandos.js';
import { renderizarContenido } from '../scripts/chat/renderizar.js';
import { guardarModelo } from '../scripts/chat/parametros.js';
import { Button, Chip, Icon, useFloatingMenu } from '../../../components/index.js';
import { ConfirmDialog } from '../../../components/shared/confirm-dialog.js';

const html = (...args) => globalThis.html(...args);

const Toast = () => globalThis.Toast || { show() {}, setStatus() {} };

const AI_URLS = {
  gemini:     'https://gemini.google.com',
  claude:     'https://claude.ai',
  chatgpt:    'https://chatgpt.com',
  perplexity: 'https://www.perplexity.ai',
  qwen:       'https://chat.qwen.ai',
  deepseek:   'https://chat.deepseek.com',
  custom:     '',
};
const AI_LABELS = { gemini: 'Gemini', chatgpt: 'ChatGPT', claude: 'Claude', perplexity: 'Perplexity', meta: 'Meta AI', qwen: 'Qwen', deepseek: 'DeepSeek', custom: 'Custom' };

export function Composer({
  cloudVisible, cloudAiLabel, cloudExpanded, cloudHidden, cloudMenu, setCloudMenu,
  closeCloud, toggleCloud, cycleCloudPanel, elegirCloudAi, recargarCloudIframe, cloudUrl,
  duoActivo, toggleDuo,
  aiChatOnline, canvasVisibleVal, toggleCanvas, ttsEnabled, toggleAutoVoz,
  widgets, colaMensajes,
  slashSel, setSlashSel, slashCmds, slashIdx, comandosVal, elegirComando,
  mensaje, setMensaje, pendingImageDataUrlVal, previewMd, setPreviewMd,
  handlePaste, handleDrop, offline, lastEscapeTimeRef, dobleEscapeAbreArbol, enviarMensaje,
  plusOpen, setPlusOpen, cargarImagen,
  grabandoVal, transcVal, toggleMic, cargandoVal, detenerGeneracion,
  statsSesion, assistantName = 'Asistente',
}) {
  const slashMenu = useFloatingMenu({ anchor: 'above', matchWidth: true, openControlled: slashSel >= 0, onRequestClose: () => setSlashSel(-1) });
  return html`
    <div class="flex-col shrink-0 w-full min-w-0 border-t border-aurora-border">

      <div class="pt-1.5 flex-wrap">
        <${Chip}
          active=${cloudVisible}
          class="overflow-hidden px-0"
        >
          <button
            style="background:transparent;border:none;cursor:pointer;padding:0 6px 0 10px;height:100%;color:inherit;font-size:inherit;font-weight:inherit;display:flex;align-items:center;gap:4px"
            onClick=${() => cloudVisible ? closeCloud() : toggleCloud()}
            onContextMenu=${e => { e.preventDefault(); setCloudMenu({ x: e.clientX, y: e.clientY }); }}
            title=${cloudVisible ? 'Clic derecho: opciones · Clic: cerrar' : 'Activar Cloud Backend'}
          ><${Icon} name="cloud" size=${14}/> ${cloudVisible ? cloudAiLabel : 'Cloud'}</button>
          ${cloudVisible && html`
            <button
              style="background:transparent;border:none;border-left:1px solid var(--aurora-border);cursor:pointer;padding:0 6px;height:100%;color:inherit;font-size:10px;display:flex;align-items:center"
              onClick=${cycleCloudPanel}
              title=${cloudExpanded ? 'Full → Mini' : cloudHidden ? 'Oculto → Full' : 'Mini → Oculto'}
            ><${Icon} name=${cloudExpanded ? 'chevronDown' : cloudHidden ? 'eye' : 'eyeOff'} size=${14}/></button>
          `}
        <//>
        <${Chip}
          active=${duoActivo}
          onClick=${toggleDuo}
          title=${`Modo Duo — ${assistantName} y la AI de la nube conversan por turnos`}
        ><${Icon} name="users" size=${14}/> ${duoActivo ? 'Duo…' : 'Duo'}<//>
        <span class=${'text-[10px] px-1 ' + (aiChatOnline ? 'text-aurora-success' : 'text-aurora-error')} title=${aiChatOnline ? `${assistantName} · AI local conectada` : `${assistantName} · AI local sin conexión`}>●</span>

        <span class="flex-1"></span>

        <${Button}
          iconOnly
          active=${canvasVisibleVal}
          onClick=${toggleCanvas}
          title=${canvasVisibleVal ? 'Cerrar Canvas' : 'Canvas — panel de código'}
        ><${Icon} name="code" size=${16}/><//>
        <${Button}
          iconOnly
          active=${ttsEnabled}
          onClick=${toggleAutoVoz}
          title=${ttsEnabled ? 'Desactivar voz' : 'Activar voz'}
        ><${Icon} name=${ttsEnabled ? 'volume' : 'volumeOff'} size=${16}/><//>
      </div>

      ${cloudMenu && html`
        <div
          class=""
          style=${{ position: 'fixed', top: Math.max(8, cloudMenu.y - 180) + 'px', left: cloudMenu.x + 'px', zIndex: 9999 }}
        >
          ${Object.keys(AI_URLS).filter(id => id !== 'custom').map(id => html`
            <button key=${id} class="" onClick=${() => elegirCloudAi(id)}>
              <${Icon} name="cloud" size=${15}/><span>${AI_LABELS[id]}</span>
            </button>
          `)}
          <button class="" onClick=${async () => {
            const url = await ConfirmDialog.show({ title: 'URL custom', message: 'URL del proveedor', input: { value: cloudUrl } });
            if (url) elegirCloudAi('custom', url);
          }}>
            <${Icon} name="globe" size=${15}/><span>URL custom…</span>
          </button>
          <button class="" onClick=${() => { recargarCloudIframe(cloudUrl); setCloudMenu(null); }}>
            <${Icon} name="refresh" size=${15}/><span>Recargar</span>
          </button>
        </div>
        <div class="fixed inset-0" style="z-index:9998" onClick=${() => setCloudMenu(null)}></div>
      `}

      <div class="" style="z-index:5">
        ${Object.entries(widgets).filter(([, w]) => (w.placement || 'aboveEditor') === 'aboveEditor').map(([key, w]) => html`
          <div key=${'w-' + key} class="">
            ${w.lines.map((linea, i) => html`<div key=${i}>${linea}</div>`)}
          </div>
        `)}
        ${(colaMensajes.steering.length > 0 || colaMensajes.followUp.length > 0) && html`
          <div class="">
            ${colaMensajes.steering.map((m, i) => html`
              <span key=${'s' + i} class="" title="Se entrega apenas termine el turno actual">
                <${Icon} name="link" size=${13}/> ${String(m).slice(0, 60)}
              </span>
            `)}
            ${colaMensajes.followUp.map((m, i) => html`
              <span key=${'f' + i} class="" title=${`Se entrega cuando ${assistantName} termine del todo`}>
                <${Icon} name="clock" size=${13}/> ${String(m).slice(0, 60)}
              </span>
            `)}
          </div>
        `}
        <${slashMenu.FloatingMenu} class="">
          ${slashCmds.length === 0 && html`
            <div class="">
              ${comandosVal.length ? 'Sin comandos que coincidan' : 'Cargando comandos de pi…'}
            </div>
          `}
          ${slashCmds.map((c, i) => html`
            <div
              key=${c.name}
              class=${'slash-item' + (i === slashIdx ? ' slash-item--sel' : '')}
              onMouseDown=${e => { e.preventDefault(); elegirComando(c); }}
              onMouseEnter=${() => setSlashSel(i)}
            >
              <span class=""><${Icon} name=${iconoComando(c.source)} size=${14}/></span>
              <span class="">/${c.name}</span>
              <span class="">${(c.description || '').split('\n')[0].slice(0, 90)}</span>
            </div>
          `)}
        <//>
        <div ref=${slashMenu.anchorRef} class=${'composer-box' + (mensaje.trim() || pendingImageDataUrlVal ? ' composer-box--expanded' : '')}>

          ${previewMd && mensaje.trim() && html`
            <div class="py-1.5 mb-1 max-h-40 overflow-y-auto border-b border-aurora-border/50 prose-chat"
              dangerouslySetInnerHTML=${{ __html: renderizarContenido(mensaje) }} />
          `}

          <textarea
            class=""
            value=${mensaje}
            onInput=${e => {
              const v = e.target.value;
              setMensaje(v);
              if (v.startsWith('/') && !v.includes('\n')) {
                cargarComandos();
                setSlashSel(s => (s < 0 ? 0 : s));
              } else {
                setSlashSel(-1);
              }
            }}
            onKeyDown=${e => {
              if (slashSel >= 0) {
                if (e.key === 'ArrowDown' && slashCmds.length) { e.preventDefault(); setSlashSel((slashIdx + 1) % slashCmds.length); return; }
                if (e.key === 'ArrowUp' && slashCmds.length)   { e.preventDefault(); setSlashSel((slashIdx - 1 + slashCmds.length) % slashCmds.length); return; }
                if (e.key === 'Tab' && slashCmds.length) { e.preventDefault(); elegirComando(slashCmds[slashIdx]); return; }
                if (e.key === 'Escape') { setSlashSel(-1); return; }
              }
              if (e.key === 'Escape' && !mensaje.trim()) {
                const ahora = Date.now();
                if (ahora - lastEscapeTimeRef.current < 500) {
                  lastEscapeTimeRef.current = 0;
                  dobleEscapeAbreArbol();
                } else {
                  lastEscapeTimeRef.current = ahora;
                }
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                setSlashSel(-1);
                enviarMensaje();
                return;
              }
              if (e.altKey && (e.key === 'm' || e.key === 'M')) {
                e.preventDefault();
                cycleModel().then(m => {
                  if (m) {
                    guardarModelo(m.id);
                    Toast().show(`Modelo: ${m.provider}/${m.id}`, 'info');
                  } else {
                    Toast().show('No hay más modelos para ciclar', 'info');
                  }
                });
              }
            }}
            onPaste=${handlePaste}
            onDrop=${handleDrop}
            onDragOver=${e => e.preventDefault()}
            placeholder=${offline ? 'AI local sin conexión…' : 'Pregunta lo que quieras'}
            rows="1"
          />

          <div class="">
            <div class="">
              <${Button}
                iconOnly
                title="Más opciones"
                onClick=${e => {
                  if (!plusOpen) {
                    const r = e.currentTarget.getBoundingClientRect();
                    setPlusOpen({ x: r.left, y: r.top });
                  } else {
                    setPlusOpen(null);
                  }
                }}
              ><${Icon} name="plus" size=${16}/><//>
            </div>
            <${Button}
              iconOnly
              active=${previewMd}
              title="Vista previa Markdown"
              onClick=${() => setPreviewMd(p => !p)}
            ><${Icon} name="eye" size=${16}/><//>
            <${Button}
              iconOnly
              active=${slashSel >= 0}
              title="Comandos pi (/)"
              onClick=${() => {
                if (slashSel >= 0) { setSlashSel(-1); return; }
                cargarComandos();
                if (!mensaje.startsWith('/')) setMensaje('/');
                setSlashSel(0);
                document.querySelector('.composer-textarea')?.focus();
              }}
            >/<//>
            ${plusOpen && html`
              <div
                class=""
                style=${{ position: 'fixed', bottom: (window.innerHeight - plusOpen.y + 8) + 'px', left: plusOpen.x + 'px', zIndex: 9999 }}
              >
                <label class="" onClick=${() => setPlusOpen(null)}>
                  <${Icon} name="paperclip" size=${15}/><span>Adjuntar archivo</span>
                  <input type="file" accept=".pdf,image/*,.txt,.md,.csv,.json" style="display:none"
                    onChange=${e => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (file.type.startsWith('image/')) {
                        cargarImagen(file);
                      } else if (file.type === 'application/pdf' || file.name.endsWith('.pdf')) {
                        Toast().show('PDF recibido — próximamente extracción de texto', 'info', 3000);
                      } else {
                        const reader = new FileReader();
                        reader.onload = ev => {
                          const texto = ev.target.result;
                          setMensaje(`\`\`\`\n${texto.slice(0, 3000)}${texto.length > 3000 ? '\n…(truncado)' : ''}\n\`\`\`\n`);
                          Toast().show(`${file.name} cargado`, 'success');
                        };
                        reader.readAsText(file);
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
                <button class="" onClick=${() => { Toast().show('Mapear DOM requiere la extensión de browser (FASE extensions)', 'warning', 2500); setPlusOpen(null); }}>
                  <${Icon} name="globe" size=${15}/><span>Mapear DOM</span>
                </button>
              </div>
              <div class="fixed inset-0" style="z-index:9998" onClick=${() => setPlusOpen(null)}></div>
            `}

            <div class="flex-1"></div>

            <${Button}
              iconOnly
              active=${grabandoVal}
              onClick=${toggleMic}
              title=${transcVal ? 'Transcribiendo…' : (grabandoVal ? 'Soltar para transcribir' : 'Dictar')}
            ><${Icon} name=${transcVal ? 'refresh' : (grabandoVal ? 'stop' : 'mic')} size=${16}/><//>

            ${cargandoVal
              ? html`<${Button} iconOnly shape="circle" variant="danger" onClick=${detenerGeneracion} title="Detener">■<//>`
              : html`<${Button}
                  iconOnly
                  shape="circle"
                  variant="primary"
                  onClick=${() => enviarMensaje()}
                  disabled=${(!mensaje.trim() && !pendingImageDataUrlVal) || offline}
                  icon="send"
                ><//>`
            }
          </div>
        </div>
      </div>
      ${statsSesion && html`
        <div class="pb-1 text-[10px] text-aurora-text-muted font-mono whitespace-nowrap" title="Tokens de esta sesión">${statsSesion}</div>
      `}
    </div>
  `;
}
