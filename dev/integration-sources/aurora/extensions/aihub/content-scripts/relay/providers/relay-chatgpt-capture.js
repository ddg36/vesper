(() => {
  'use strict';

  // Debe ejecutarse en MAIN/document_start, antes de que ChatGPT construya
  // ProseMirror. Envuelve MutationObserver para que CDP (cdp-deliver.js) pueda
  // llegar al DOMObserver interno de ProseMirror y capturar su EditorView.
  //
  // OJO memoria: ChatGPT crea MutationObservers sin parar (React, virtual
  // scroll, ProseMirror). Guardar TODOS en un array pinnea sus targets/closures
  // y filtra nodos detached para siempre. Por eso:
  //   - ring buffer de los últimos N
  //   - se descartan los targets ya desconectados en cada push
  //   - cuando CDP ya capturó __pmView, se restaura el MutationObserver nativo
  //     y se vacía el array: el intercept ya cumplió su función.
  if (window.__auroraPmProbeInstalled) return;
  window.__auroraPmProbeInstalled = true;

  const MAX = 16;
  const Original = window.MutationObserver;
  const captured = [];
  window.__auroraPmCaptured = captured;

  const podar = () => {
    for (let i = captured.length - 1; i >= 0; i -= 1) {
      const t = captured[i]?.target;
      if (t && t.isConnected === false) captured.splice(i, 1);
    }
    while (captured.length > MAX) captured.shift();
  };

  let instalado = true;
  const restaurar = () => {
    if (!instalado) return;
    instalado = false;
    try { window.MutationObserver = Original; } catch (_) {}
    captured.length = 0;
  };

  function AuroraMutationObserver(callback) {
    const instance = new Original(callback);
    const observe = instance.observe.bind(instance);
    instance.observe = function(target, options) {
      if (instalado) {
        // Sólo interesa el observer que mira DIRECTO al composer ProseMirror.
        // Cualquier otro es ruido que no hace falta retener.
        const relevante = target instanceof Element
          && (target.classList?.contains('ProseMirror') || target.id === 'prompt-textarea'
            || target.closest?.('#prompt-textarea, .ProseMirror'));
        if (relevante) {
          // ChatGPT may call observe() repeatedly for the same observer.
          // Retain one reference per target/callback instead of 16 copies.
          const old = captured.findIndex(item => item.target === target && item.callback === callback);
          if (old >= 0) captured.splice(old, 1);
          captured.push({ target, callback });
          podar();
        }
      }
      return observe(target, options);
    };
    return instance;
  }
  AuroraMutationObserver.prototype = Original.prototype;
  window.MutationObserver = AuroraMutationObserver;

  // Cuando CDP deja __pmView listo, desmontar el intercept.
  let pv;
  try {
    Object.defineProperty(window, '__pmView', {
      configurable: true,
      get() { return pv; },
      set(v) { pv = v; if (v && v.dispatch) setTimeout(restaurar, 0); },
    });
  } catch (_) {
    const iv = setInterval(() => {
      if (window.__pmView?.dispatch) { clearInterval(iv); restaurar(); }
    }, 2000);
  }
})();
