const SERVERS = [
  { url: "http://localhost:7780" },
  { url: "http://127.0.0.1:7780" }
];

const STORAGE_KEY = "aihub:lastServer";
const frame = document.getElementById("vesperFrame");
const status = document.getElementById("status");
const retry = document.getElementById("retry");
const _outerParams = new URLSearchParams(location.search);
const _navigationType = (() => {
  try {
    return performance.getEntriesByType('navigation')?.[0]?.type || 'navigate';
  } catch (_) {
    return 'navigate';
  }
})();
// Una newtab creada de cero abre Inicio; una recarga/restauración conserva el
// estado durable de Vesper. No usamos sessionStorage: tras chrome.runtime.reload()
// ese storage puede desaparecer y convertir una restauración en un falso fresh.
let _openHomeOnNextLoad = _navigationType === 'navigate'
  && !_outerParams.has('tab')
  && !_outerParams.has('homeMode')
  && !_outerParams.has('homeInstance')
  && !_outerParams.has('vesper_helper');

let _bridge = null;
function ensureBridge(serverUrl) {
  if (_bridge) {
    _bridge.setServerUrl?.(serverUrl);
    return _bridge;
  }
  _bridge = initVesperBridge(frame, { serverUrl, surface: 'newtab' });
  return _bridge;
}

function setStatus(text, state) {
  status.textContent = text;
  status.dataset.state = state;
}

function getSavedServer() {
  return new Promise((resolve) => {
    if (!chrome?.storage?.local) {
      resolve(localStorage.getItem(STORAGE_KEY));
      return;
    }
    chrome.storage.local.get([STORAGE_KEY], (result) => {
      resolve(result[STORAGE_KEY] || null);
    });
  });
}

function saveServer(url) {
  if (chrome?.storage?.local) {
    chrome.storage.local.set({ [STORAGE_KEY]: url });
    return;
  }
  localStorage.setItem(STORAGE_KEY, url);
}

async function canReach(serverUrl) {
  const controller = new AbortController();
  window.setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(`${serverUrl}/health`, {
      method: "GET",
      mode: "no-cors",
      cache: "no-store",
      signal: controller.signal
    });
    return response.ok || response.type === "opaque";
  } catch {
    return false;
  }
}

async function connect(forceFresh = false) {
  setStatus("Conectando...", "pending");
  retry.disabled = true;

  const savedUrl = await getSavedServer();
  const servers = [
    ...SERVERS.filter(s => s.url === 'http://localhost:7780'),
    ...SERVERS.filter(s => s.url !== 'http://localhost:7780' && s.url === savedUrl),
    ...SERVERS.filter(s => s.url !== 'http://localhost:7780' && s.url !== savedUrl),
  ];

  for (const server of servers) {
    if (await canReach(server.url)) {
      saveServer(server.url);
      setStatus("Conectado", "ok");
      retry.disabled = false;
      ensureBridge(server.url);
      // Si el iframe YA está mostrando la UI de este server y no es un retry
      // explícito, NO recargarlo: la UI reconecta su propio WebSocket sola.
      // Recargar acá reseteaba el layout abierto — pasa en máquinas cargadas
      // por muchos iframes, donde un visibilitychange durante 'pending'
      // (connect lento) vuelve a entrar acá.
      const yaEnUI = frame.src && frame.src !== 'about:blank' && frame.src.startsWith(server.url + '/ui/');
      if (yaEnUI && !forceFresh) return;
      loadFrame(`${server.url}/ui/`, forceFresh);
      return;
    }
  }

  setStatus("Sin conexión", "error");
  retry.disabled = false;
}

function loadFrame(url, forceFresh = false) {
  if (!url) return;
  const target = new URL(url);
  target.searchParams.set('surface', 'newtab');
  target.searchParams.set('fresh', _openHomeOnNextLoad ? '1' : '0');
  // Una instancia de Home abierta como tab independiente conserva su routing
  // en la URL exterior; el wrapper lo propaga al iframe real de Vesper.
  const outer = new URLSearchParams(location.search);
  for (const key of ['tab', 'homeMode', 'homeInstance']) {
    const value = outer.get(key);
    if (value) target.searchParams.set(key, value);
  }
  if (forceFresh) target.searchParams.set('_r', Date.now());
  const fresh = target.href;
  _openHomeOnNextLoad = false;
  // DIAG: cazar "Vesper se actualizó sola". Sólo estas 2 rutas reescriben el
  // iframe de Vesper en el shell newtab; si el layout se resetea sin verse
  // esto en consola, el reset vino de dentro de la propia UI, no del shell.
  console.warn('[vesper-shell] recargando iframe Vesper', { url: fresh, forceFresh, stack: new Error().stack });
  frame.src = fresh;
}

retry.addEventListener("click", () => {
  console.warn('[vesper-shell] retry: reconectando');
  frame.src = "about:blank";
  connect(true);
});

connect();

document.addEventListener("visibilitychange", () => {
  // Sólo recuperar si de verdad no hay UI cargada (arranque en frío o error).
  // Si el iframe ya tiene Vesper, connect() ahora es no-op para él — pero ni
  // siquiera lo llamamos: la UI maneja su propia reconexión.
  const sinUI = !frame.src || frame.src === "about:blank";
  if (document.visibilityState === "visible" && !retry.disabled
      && sinUI && status.dataset.state !== "ok") {
    connect();
  }
});
