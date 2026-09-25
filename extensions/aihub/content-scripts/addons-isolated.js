(() => {
  'use strict';
  // Puente de add-ons de aihub: pregunta al service worker qué add-ons están
  // encendidos, lo refleja en document.documentElement.dataset (para los content
  // scripts MAIN) y desmonta en caliente los add-ons ISOLATED que se apaguen.
  // Encender un add-on apagado requiere recargar la tab (su script ya no está).
  if (globalThis.__vesperAddonsBridge) return;
  globalThis.__vesperAddonsBridge = true;

  // clave de flag  ->  atributo dataset  (default: encendido si no viene)
  const DATASET = {
    boldGreen: 'vesperBoldGreen',
    ramAligerador: 'vesperRamAligerador',
    addonSteering: 'vesperAddonSteering',
    addonProgreso: 'vesperAddonProgreso',
    addonYtCaptures: 'vesperAddonYtCaptures',
    addonYtNoAmbient: 'vesperAddonYtNoAmbient',
  };
  const DEFAULT_ON = new Set([
    'addonSteering', 'addonProgreso', 'addonYtCaptures', 'addonYtNoAmbient',
  ]);
  // add-ons ISOLATED que se pueden desmontar en caliente al apagarlos. Además de
  // dispose(), se limpia el global: si no, re-encender re-inyecta el script y su
  // guarda `previous?.build === BUILD` lo haría retornar sin re-montar.
  const DISPOSERS = {
    addonSteering: () => {
      try { globalThis.__vesperSteeringControl?.dispose?.('addon_off'); } catch (_) {}
      globalThis.__vesperSteeringControl = null;
    },
    addonProgreso: () => {
      try { globalThis.__vesperVigiliaProgress?.dispose?.('addon_off'); } catch (_) {}
      globalThis.__vesperVigiliaProgress = null;
    },
    boldGreen: () => {
      try { globalThis.__vesperBoldHud?.dispose?.(); } catch (_) {}
      try { document.getElementById('bold-dynamic-style')?.remove(); } catch (_) {}
    },
  };

  let estados = {};

  function on(key) {
    return key in estados ? estados[key] === true : DEFAULT_ON.has(key);
  }

  function aplicar(nuevos) {
    const previo = estados;
    estados = (nuevos && typeof nuevos === 'object') ? nuevos : {};
    const root = document.documentElement;
    if (root) {
      for (const [key, attr] of Object.entries(DATASET)) root.dataset[attr] = on(key) ? '1' : '0';
    }
    for (const [key, disponer] of Object.entries(DISPOSERS)) {
      const antes = key in previo ? previo[key] === true : DEFAULT_ON.has(key);
      if (antes && !on(key)) { try { disponer(); } catch (_) {} }
    }
    try { window.postMessage({ type: 'VESPER_ADDONS_APPLIED', states: { ...estados } }, '*'); } catch (_) {}
  }

  function preguntar() {
    try {
      chrome.runtime.sendMessage({ type: 'VESPER_ADDONS_GET' }, resp => {
        if (chrome.runtime.lastError) return;
        aplicar(resp?.states || {});
      });
    } catch (_) {}
  }

  try {
    chrome.runtime.onMessage.addListener(msg => {
      if (msg?.type === 'VESPER_ADDONS') aplicar(msg.states || {});
    });
  } catch (_) {}

  aplicar({});
  preguntar();
})();
