import { Icon } from '../index.js';
import { applyRescuedSteeringEdit } from './steering-focus.js';

const html = (...args) => globalThis.html(...args);
const { useEffect, useRef } = globalThis.preactHooks;

export function AuroraSteeringComposer({
  open, value = '', provider = 'Cloud', paneId = 'cloud', state = 'idle',
  queuedChars = 0, onInput, onSubmit, onClose, lastMessage = '', onCopyLast,
} = {}) {
  const inputRef = useRef(null);
  const rootRef = useRef(null);
  const leaseIdRef = useRef(`steering-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const selectionRef = useRef({ start: 0, end: 0, direction: 'none' });
  const leaseActiveRef = useRef(false);

  const publishLease = active => {
    leaseActiveRef.current = Boolean(active);
    const lease = {
      leaseId: leaseIdRef.current, paneId, kind: 'cloud-steering',
    };
    if (active) globalThis.__auroraInputFocusLease = lease;
    else if (globalThis.__auroraInputFocusLease?.leaseId === lease.leaseId) {
      globalThis.__auroraInputFocusLease = null;
    }
    try {
      window.parent.postMessage({
        type: 'AURORA_INPUT_FOCUS_LEASE', active: Boolean(active),
        ...lease,
      }, '*');
    } catch (_) {}
  };
  const rememberSelection = () => {
    const input = inputRef.current;
    if (!input) return;
    selectionRef.current = {
      start: Number(input.selectionStart || 0),
      end: Number(input.selectionEnd || 0),
      direction: input.selectionDirection || 'none',
    };
  };
  const restoreFocus = () => {
    if (!open || !leaseActiveRef.current) return;
    const input = inputRef.current;
    if (!input || input.disabled) return;
    const selection = selectionRef.current;
    try {
      input.focus({ preventScroll: true });
      input.setSelectionRange(selection.start, selection.end, selection.direction);
    } catch (_) {}
  };
  const applyRescuedInput = detail => {
    if (!open || !leaseActiveRef.current) return false;
    const input = inputRef.current;
    if (!input || input.disabled) return false;
    const edit = applyRescuedSteeringEdit(input.value, selectionRef.current, detail);
    try {
      input.value = edit.value;
      input.setSelectionRange(edit.start, edit.end);
      rememberSelection();
      onInput?.(input.value);
      restoreFocus();
      return true;
    } catch (_) { return false; }
  };

  useEffect(() => {
    if (open) queueMicrotask(() => inputRef.current?.focus?.());
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const onMessage = event => {
      const data = event.data || {};
      if (data.leaseId !== leaseIdRef.current || (data.paneId || data.__llmPane || 'cloud') !== paneId) return;
      if (data.type === 'AURORA_INPUT_FOCUS_RESTORE') queueMicrotask(restoreFocus);
      else if (data.type === 'AURORA_INPUT_FOCUS_RESCUE' || data.type === 'AURORA_CLOUD_FOCUS_INPUT') applyRescuedInput(data);
      else if (data.type === 'AURORA_INPUT_FOCUS_RELEASE' || data.type === 'AURORA_CLOUD_FOCUS_RELEASE') publishLease(false);
    };
    const onPointerDown = event => {
      if (!rootRef.current?.contains(event.target)) publishLease(false);
    };
    window.addEventListener('message', onMessage);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('message', onMessage);
      document.removeEventListener('pointerdown', onPointerDown, true);
      publishLease(false);
    };
  }, [open, paneId]);
  if (!open) return null;
  const sending = state === 'sending';
  const queued = state === 'queued';
  return html`
    <section ref=${rootRef} class="aurora-steering-composer" aria-label="Mensaje de steering de Aurora">
      <header class="aurora-steering-composer__header">
        <span class="aurora-steering-composer__mark"><${Icon} name="link" size=${13}/></span>
        <div class="aurora-steering-composer__title">
          <strong>Mensaje para la próxima tool</strong>
          <small>${provider} · ${paneId}${queued ? ` · ${queuedChars.toLocaleString()} caracteres en cola` : ''}</small>
        </div>
        ${lastMessage && html`
          <button type="button" class="composer-icon-btn" title="Copiar último mensaje del proveedor"
            aria-label="Copiar último mensaje" onClick=${() => onCopyLast?.(lastMessage)}>
            <${Icon} name="copy" size=${13}/>
          </button>
        `}
        <button type="button" class="composer-icon-btn" title="Cerrar" aria-label="Cerrar steering"
          onClick=${() => { publishLease(false); onClose?.(); }}><${Icon} name="close" size=${13}/></button>
      </header>
      <div class="aurora-steering-composer__field">
        <textarea
          data-testid="aurora-steering-textbox"
          ref=${inputRef}
          maxlength="12000"
          value=${value}
          disabled=${sending}
          placeholder="Corrige, añade contexto o cambia la dirección sin tocar el textbox del proveedor…"
          onFocus=${() => { rememberSelection(); publishLease(true); }}
          onSelect=${rememberSelection}
          onInput=${event => { rememberSelection(); onInput?.(event.target.value); }}
          onKeyDown=${event => {
            if (event.key === 'Tab') publishLease(false);
            if (event.key === 'Escape') { event.preventDefault(); publishLease(false); onClose?.(); return; }
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault(); publishLease(false); onSubmit?.();
            }
          }}
        ></textarea>
        <button type="button" class="aurora-steering-composer__send"
          disabled=${sending || !String(value).trim()}
          title="Adjuntar a la próxima Aurora Tool · Enter"
          aria-label="Adjuntar steering a la próxima tool"
          onClick=${() => { publishLease(false); onSubmit?.(); }}>
          <${Icon} name=${sending ? 'refresh' : 'send'} size=${14}/>
        </button>
      </div>
      <footer>Enter adjunta · Shift+Enter crea una línea · no modifica el composer del iframe</footer>
    </section>
  `;
}
