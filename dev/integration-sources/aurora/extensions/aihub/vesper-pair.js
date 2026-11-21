// Aurora Hub owns the Vesper Desktop pairing and capture bridge.
// Pair only through Vesper's one-time device code. No account credential is embedded.
const API = 'http://127.0.0.1:7785';
const KEY = 'vesperUnifiedSessionToken';
const status = document.getElementById('status');
const message = document.getElementById('message');
async function showStatus() {
  try {
    const result = await chrome.runtime.sendMessage({ type: 'vesper-status' });
    status.textContent = result?.connected ? 'Conectado a Vesper :7785'
      : result?.paired ? 'Vinculado, buscando Vesper :7785'
      : 'Sin vincular. Crea un código en Settings → Devices.';
  } catch { status.textContent = 'Servicio de extensión no disponible.'; }
}
document.getElementById('pair').addEventListener('submit', async event => {
  event.preventDefault();
  message.textContent = '';
  const code = document.getElementById('code').value.trim();
  if (!code) return;
  try {
    const response = await fetch(API + '/api/pair/redeem', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, label: 'Aurora Hub' })
    });
    if (!response.ok) throw new Error('Código inválido o caducado (HTTP ' + response.status + ')');
    const paired = await response.json();
    if (paired.client !== 'extension' || !paired.token) throw new Error('Vesper no devolvió una sesión de extensión.');
    await chrome.storage.local.set({ [KEY]: paired.token });
    document.getElementById('code').value = '';
    await chrome.runtime.sendMessage({ type: 'vesper-reconnect' });
    message.textContent = 'Extensión vinculada. Se conectará automáticamente.';
    await showStatus();
  } catch (error) { message.textContent = error?.message || String(error); }
});
async function selectedSite() {
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  let tab = active;
  if (!/^https?:\/\//.test(tab?.url || '') && tab?.url?.startsWith(chrome.runtime.getURL(''))) {
    const saved = await chrome.storage.session.get('vesperConnectTargetTabId');
    if (Number.isInteger(saved.vesperConnectTargetTabId)) tab = await chrome.tabs.get(saved.vesperConnectTargetTabId).catch(() => null);
  }
  if (!/^https?:\/\//.test(tab?.url || '')) throw new Error('Abre primero un sitio HTTP(S).');
  return new URL(tab.url);
}
document.getElementById('site-access').addEventListener('click', async () => {
  try {
    const site = await selectedSite();
    const granted = await chrome.permissions.request({ origins: [site.origin + '/*'] });
    if (granted) {
      const key = 'vesperUnifiedAllowedOrigins';
      const stored = await chrome.storage.local.get(key);
      const origins = Array.isArray(stored[key]) ? stored[key] : [];
      await chrome.storage.local.set({ [key]: [...new Set([...origins, site.origin])].slice(-64) });
    }
    message.textContent = granted ? 'Lectura de este sitio concedida. Revocable desde Vesper → Quitar acceso.' : 'Acceso a este sitio no concedido.';
  } catch (error) { message.textContent = String(error?.message || error); }
});
document.getElementById('site-revoke').addEventListener('click', async () => {
  try {
    const site = await selectedSite();
    const key = 'vesperUnifiedAllowedOrigins';
    const stored = await chrome.storage.local.get(key);
    const origins = Array.isArray(stored[key]) ? stored[key] : [];
    await chrome.storage.local.set({ [key]: origins.filter(origin => origin !== site.origin) });
    message.textContent = 'Lectura revocada para ' + site.host;
  } catch (error) { message.textContent = String(error?.message || error); }
});
document.getElementById('open').addEventListener('click', () => chrome.tabs.create({ url: API + '/' }));
document.getElementById('forget').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'vesper-disconnect' });
  message.textContent = 'Sesión local desvinculada. Revoca el dispositivo en Settings → Devices.';
  await showStatus();
});
void showStatus();
