(() => {
  'use strict';
  // Puente de add-ons de aihub: pregunta al service worker qué add-ons están
  // encendidos, lo refleja en document.documentElement.dataset (para los content
  // scripts MAIN) y desmonta en caliente los add-ons ISOLATED que se apaguen.
  // Encender un add-on apagado requiere recargar la tab (su script ya no está).
  if (globalThis.__auroraAddonsBridge) return;
  globalThis.__auroraAddonsBridge = true;

  // clave de flag  ->  atributo dataset  (default: encendido si no viene)
  const DATASET = {
    boldGreen: 'auroraBoldGreen',
    ramAligerador: 'auroraRamAligerador',
    addonSteering: 'auroraAddonSteering',
    addonProgreso: 'auroraAddonProgreso',
    addonYtCaptures: 'auroraAddonYtCaptures',
    addonYtNoAmbient: 'auroraAddonYtNoAmbient',
    autoApprove: 'auroraAutoApprove',
  };
  const DEFAULT_ON = new Set([
    'boldGreen', 'addonSteering', 'addonProgreso', 'addonYtCaptures', 'addonYtNoAmbient', 'autoApprove',
  ]);
  // add-ons ISOLATED que se pueden desmontar en caliente al apagarlos. Además de
  // dispose(), se limpia el global: si no, re-encender re-inyecta el script y su
  // guarda `previous?.build === BUILD` lo haría retornar sin re-montar.
  const DISPOSERS = {
    addonSteering: () => {
      try { globalThis.__auroraSteeringControl?.dispose?.('addon_off'); } catch (_) {}
      globalThis.__auroraSteeringControl = null;
    },
    addonProgreso: () => {
      try { globalThis.__auroraVigiliaProgress?.dispose?.('addon_off'); } catch (_) {}
      globalThis.__auroraVigiliaProgress = null;
    },
    boldGreen: () => {
      try { globalThis.__auroraBoldHud?.dispose?.(); } catch (_) {}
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
    try { window.postMessage({ type: 'AURORA_ADDONS_APPLIED', states: { ...estados } }, '*'); } catch (_) {}
  }

  function preguntar() {
    try {
      chrome.runtime.sendMessage({ type: 'AURORA_ADDONS_GET' }, resp => {
        if (chrome.runtime.lastError) return;
        aplicar(resp?.states || {});
      });
    } catch (_) {}
  }

  try {
    chrome.runtime.onMessage.addListener(msg => {
      if (msg?.type === 'AURORA_ADDONS') aplicar(msg.states || {});
    });
  } catch (_) {}

  aplicar({});
  preguntar();
})();
