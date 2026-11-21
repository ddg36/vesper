const { html } = globalThis;

// Radix hace el thumb del scrollbar con JS propio; acá alcanza con
// scrollbar nativo pero angosto y con el mismo lenguaje visual de Aurora
// (vía ::-webkit-scrollbar + scrollbar-width para Firefox/Gecko).
export function ScrollArea({ className = '', style, children }) {
  return html`<div class=${['au-scroll-area', className].filter(Boolean).join(' ')} style=${style}>${children}</div>`;
}

export function ScrollBar() { return null; }


export function Demo() {
  const items = Array.from({ length: 30 }, (_, i) => `Elemento ${i + 1}`);
  return html`
    <div class="flex gap-6">
      <${ScrollArea} className="au-scroll-area-demo-v">
        <div class="au-scroll-area-demo-list">
          ${items.map(it => html`<div class="au-scroll-area-demo-item" key=${it}>${it}<//>`)}
        </div>
      <//>
      <${ScrollArea} className="au-scroll-area-demo-h">
        <div class="au-scroll-area-demo-row">
          ${items.slice(0, 12).map(it => html`<div class="au-scroll-area-demo-chip" key=${it}>${it}<//>`)}
        </div>
      <//>
    </div>
  `;
}
