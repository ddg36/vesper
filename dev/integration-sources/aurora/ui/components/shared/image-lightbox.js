import { Toast } from './toast.js';

const html = (...args) => globalThis.html(...args);
const { useState, useRef, useEffect } = globalThis.preactHooks;

let _cont = null;
function ensureCont() {
  if (_cont && document.body.contains(_cont)) return _cont;
  _cont = document.createElement('div');
  document.body.appendChild(_cont);
  return _cont;
}

function LightboxView({ src, alt, editable, onSave, onClose }) {
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const imgRef = useRef(null);
  const dragRef = useRef(null);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // El <img> nativo arranca su propio drag-and-drop del navegador (arrastrar
  // para copiar/soltar la imagen) que se come el mousedown antes de que
  // llegue nuestro pan -- por eso "la manito no funcionaba".
  useEffect(() => {
    function onMove(e) {
      if (!dragRef.current) return;
      const { startX, startY, origin } = dragRef.current;
      setPan({ x: origin.x + (e.clientX - startX), y: origin.y + (e.clientY - startY) });
    }
    function onUp() { dragRef.current = null; setDragging(false); }
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  function onStageMouseDown(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startY: e.clientY, origin: pan };
    setDragging(true);
  }

  function onWheel(e) {
    e.preventDefault();
    setScale(s => Math.min(6, Math.max(0.5, +(s + (e.deltaY < 0 ? 0.2 : -0.2)).toFixed(2))));
  }

  function rotate(delta) { setRotation(r => (r + delta + 360) % 360); setPan({ x: 0, y: 0 }); setDirty(true); }
  function flip(axis) { axis === 'h' ? setFlipH(f => !f) : setFlipV(f => !f); setDirty(true); }

  function applyEdit() {
    const img = imgRef.current;
    if (!img) return;
    const canvas = document.createElement('canvas');
    const swap = rotation % 180 !== 0;
    canvas.width = swap ? img.naturalHeight : img.naturalWidth;
    canvas.height = swap ? img.naturalWidth : img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(rotation * Math.PI / 180);
    ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    let dataUrl;
    try {
      dataUrl = canvas.toDataURL('image/png');
    } catch {
      // Canvas "tainted" -- imagen remota sin CORS, no se puede exportar.
      Toast.show('No se puede guardar: la imagen viene de una URL externa sin permiso CORS.', 'error');
      return;
    }
    onSave?.(dataUrl);
    onClose();
  }

  return html`
    <div class="sp-lightbox-overlay" onClick=${onClose}>
      <div
        class=${'sp-lightbox-stage' + (dragging ? ' is-dragging' : '')}
        onClick=${e => e.stopPropagation()}
        onWheel=${onWheel}
        onMouseDown=${onStageMouseDown}
      >
        <img
          ref=${imgRef}
          src=${src}
          alt=${alt || ''}
          draggable="false"
          onDragStart=${e => e.preventDefault()}
          style=${`transform: translate(${pan.x}px, ${pan.y}px) scale(${scale}) rotate(${rotation}deg) scaleX(${flipH ? -1 : 1}) scaleY(${flipV ? -1 : 1})`}
        />
      </div>
      <div class="sp-lightbox-toolbar" onClick=${e => e.stopPropagation()}>
        <button type="button" onClick=${() => setScale(s => Math.max(0.5, +(s - 0.25).toFixed(2)))} title="Alejar">−</button>
        <span class="sp-lightbox-zoom-value">${Math.round(scale * 100)}%</span>
        <button type="button" onClick=${() => setScale(s => Math.min(6, +(s + 0.25).toFixed(2)))} title="Acercar">+</button>
        <button type="button" onClick=${() => { setScale(1); setPan({ x: 0, y: 0 }); }} title="Zoom real">1:1</button>
        ${editable && html`
          <span class="sp-lightbox-sep"></span>
          <button type="button" onClick=${() => rotate(-90)} title="Rotar izquierda">⟲</button>
          <button type="button" onClick=${() => rotate(90)} title="Rotar derecha">⟳</button>
          <button type="button" onClick=${() => flip('h')} title="Espejo horizontal">⇋</button>
          <button type="button" onClick=${() => flip('v')} title="Espejo vertical">⇕</button>
          ${dirty && html`<button type="button" class="sp-lightbox-save" onClick=${applyEdit} title="Guardar cambios">Guardar</button>`}
        `}
        <span class="sp-lightbox-sep"></span>
        <button type="button" onClick=${onClose} title="Cerrar (Esc)">✕</button>
      </div>
    </div>
  `;
}

export const Lightbox = {
  open({ src, alt, editable = false, onSave } = {}) {
    if (!src) return;
    const cont = ensureCont();
    const close = () => preact.render(null, cont);
    preact.render(html`<${LightboxView} src=${src} alt=${alt} editable=${editable} onSave=${onSave} onClose=${close} />`, cont);
  },
};
