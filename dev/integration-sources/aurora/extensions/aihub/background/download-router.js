/* Aurora optional download destination selector. Nothing is intercepted unless enabled. */
const AURORA_DL_MENU = 'aurora_download_choose_destination';
const AURORA_DL_SETTING = 'aurora_download_destinations_enabled';
const AURORA_DL_BRIDGE = 'http://127.0.0.1:17876';
const AURORA_DL_SKIP = new Set();
const AURORA_DL_REMOTE_CACHE = 'aurora_dl_remote_snapshot_v1';
let auroraDlLastCacheAt = 0;

function auroraDlCleanFilename(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(/[\\/<>:"|?*\x00-\x1f]/g, '_').trim().slice(0, 220);
  return cleaned === '.' || cleaned === '..' ? '' : cleaned;
}

function auroraDlFilenameFromDisposition(header) {
  if (!header) return '';
  const extended = header.match(/(?:^|;)\s*filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i);
  if (extended) {
    try {
      const decoded = decodeURIComponent(extended[1].trim().replace(/^"|"$/g, ''));
      if (decoded) return auroraDlCleanFilename(decoded);
    } catch (_) {}
  }
  const simple = header.match(/(?:^|;)\s*filename\s*=\s*(?:"([^"]+)"|([^;]+))/i);
  return auroraDlCleanFilename((simple?.[1] || simple?.[2] || '').trim());
}

async function auroraDlFindFilename(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return ''; }
  // Civitai's /api/download/models/{version} URLs end in a numeric ID,
  // but the version API supplies the actual safetensors filename.
  const match = /^\/api\/download\/models\/(\d+)(?:\/|$)/.exec(parsed.pathname);
  if (match && /(^|\.)civitai\.(red|com)$/i.test(parsed.hostname)) {
    try {
      const response = await fetch(`${parsed.origin}/api/v1/model-versions/${match[1]}`, {
        signal: AbortSignal.timeout(7000), credentials: 'omit', cache: 'no-store',
      });
      if (response.ok) {
        const info = await response.json();
        const files = Array.isArray(info.files) ? info.files : [];
        const wantedId = parsed.searchParams.get('fileId');
        const file = (wantedId && files.find(f => String(f.id) === wantedId))
          || files.find(f => /safetensors|checkpoint/i.test(f.name || ''))
          || files[0];
        if (file?.name) return auroraDlCleanFilename(file.name);
      }
    } catch (_) {}
  }
  try {
    // HEAD asks for headers only; it does not download multi-GB model contents.
    const response = await fetch(url, {
      method: 'HEAD', credentials: 'omit', redirect: 'follow',
      signal: AbortSignal.timeout(8000), cache: 'no-store',
    });
    const header = auroraDlFilenameFromDisposition(response.headers.get('Content-Disposition'));
    if (header) return header;
    const finalPath = new URL(response.url).pathname.split('/').filter(Boolean).pop() || '';
    const result = auroraDlCleanFilename(decodeURIComponent(finalPath));
    if (result && /\.[a-z0-9]{2,12}$/i.test(result)) return result;
  } catch (_) {}
  try {
    const last = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
    const result = auroraDlCleanFilename(last);
    if (/\.[a-z0-9]{2,12}$/i.test(result)) return result;
  } catch (_) {}
  return '';
}

// Intercept genuine browser downloads (including download buttons that are
// JavaScript-driven). The browser download is paused while the user chooses.
chrome.downloads.onCreated.addListener(item => {
  if (!item || !Number.isInteger(item.id)) return;
  // Never intercept an explicit CSV export, blob, data URL or local file.
  if (!/^https?:\/\//i.test(item.url || '')) return;
  if (AURORA_DL_SKIP.delete(item.id)) return;
  void (async () => {
    const state = await chrome.storage.local.get(AURORA_DL_SETTING);
    if (!state[AURORA_DL_SETTING]) return;
    // Extension downloads started via chrome.downloads.download() explicitly
    // belong to the laptop; do not intercept our own local selection.
    if (item.byExtensionId === chrome.runtime.id) return;
    try {
      await chrome.downloads.pause(item.id);
    } catch (error) {
      console.warn('[Aurora DL] Could not pause download:', error);
      return;
    }
    const key = crypto.randomUUID();
    const url = item.finalUrl || item.url;
    await chrome.storage.session.set({
      [`aurora_dl_${key}`]: {
        url,
        created: Date.now(),
        downloadId: item.id,
        filename: item.filename?.split(/[\\/]/).pop() || '',
      },
    });
    try {
      const chooser = await chrome.tabs.create({
        url: chrome.runtime.getURL(`download-picker.html?id=${encodeURIComponent(key)}`),
        active: true,
      });
      await chrome.storage.session.set({ ['aurora_dl_intercept_tab_' + chooser.id]: item.id });
    } catch (error) {
      console.warn('[Aurora DL] Picker could not open:', error);
      await chrome.downloads.resume(item.id).catch(() => {});
    }
  })().catch(error => console.warn('[Aurora DL] Download interception error:', error));
});

chrome.tabs.onRemoved.addListener(tabId => {
  // Closing the destination chooser without choosing must not strand a paused
  // Chrome download. Resume it normally; remote-confirmed jobs are canceled.
  const key = 'aurora_dl_intercept_tab_' + tabId;
  void (async () => {
    const saved = await chrome.storage.session.get(key);
    if (!Number.isInteger(saved[key])) return;
    await chrome.storage.session.remove(key);
    const items = await chrome.downloads.search({ id: saved[key] });
    const current = items[0];
    if (current?.state === 'in_progress' && current.paused) {
      await chrome.downloads.resume(current.id).catch(() => {});
    }
  })().catch(() => {});
});

function auroraDownloadMenuInit() {
  chrome.contextMenus.create({
    id: AURORA_DL_MENU,
    title: 'Aurora · Elegir destino de descarga…',
    contexts: ['link', 'image', 'video', 'audio'],
    visible: false,
  }, () => { void chrome.runtime.lastError; });
  chrome.storage.local.get(AURORA_DL_SETTING).then(data =>
    chrome.contextMenus.update(AURORA_DL_MENU, { visible: !!data[AURORA_DL_SETTING] }).catch(() => {}));
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[AURORA_DL_SETTING]) {
    chrome.contextMenus.update(AURORA_DL_MENU,
      { visible: !!changes[AURORA_DL_SETTING].newValue }).catch(() => {});
  }
});
chrome.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== AURORA_DL_MENU) return;
  const enabled = await chrome.storage.local.get(AURORA_DL_SETTING);
  if (!enabled[AURORA_DL_SETTING]) return;
  const url = info.linkUrl || info.srcUrl;
  if (!url || !/^https?:\/\//i.test(url)) return;
  const key = crypto.randomUUID();
  await chrome.storage.session.set({ [`aurora_dl_${key}`]: { url, created: Date.now() } });
  await chrome.tabs.create({ url: chrome.runtime.getURL(`download-picker.html?id=${encodeURIComponent(key)}`), active: true });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !String(msg.type || '').startsWith('AURORA_DL_')) return;
  (async () => {
    if (msg.type === 'AURORA_DL_CREATE') {
      const url = String(msg.url || '').trim();
      let parsed;
      try { parsed = new URL(url); } catch { throw Error('URL inválida'); }
      if (!['https:', 'http:'].includes(parsed.protocol) || !parsed.hostname || url.length > 8192)
        throw Error('Introduce un enlace de descarga HTTP o HTTPS válido');
      const id = crypto.randomUUID();
      await chrome.storage.session.set({
        [`aurora_dl_${id}`]: { url: parsed.href, manual: true, created: Date.now() },
      });
      return { id };
    }
    const settings = await chrome.storage.local.get(AURORA_DL_SETTING);
    const saved = msg.id
      ? (await chrome.storage.session.get(`aurora_dl_${msg.id}`))[`aurora_dl_${msg.id}`]
      : null;
    if (!settings[AURORA_DL_SETTING] && !saved?.manual)
      throw Error('Activa el selector de descargas o pega un enlace desde Aurora.');
    if (msg.type === 'AURORA_DL_RESOLVE') {
      const key = `aurora_dl_${msg.id}`;
      const saved = (await chrome.storage.session.get(key))[key];
      if (!saved || Date.now() - saved.created > 20 * 60 * 1000) throw Error('Enlace caducado. Usa el clic derecho de nuevo.');
      return { url: saved.url, intercepted: Number.isInteger(saved.downloadId), filename: saved.filename || '' };
    }
    if (msg.type === 'AURORA_DL_FILENAME') {
      if (!saved || Date.now() - saved.created > 20 * 60 * 1000)
        throw Error('Enlace caducado');
      return { filename: saved.filename || await auroraDlFindFilename(saved.url) };
    }
    if (msg.type === 'AURORA_DL_CANCEL') {
      const saved = (await chrome.storage.session.get(`aurora_dl_${msg.id}`))[`aurora_dl_${msg.id}`];
      if (Number.isInteger(saved?.downloadId)) await chrome.downloads.resume(saved.downloadId);
      return { resumed: Number.isInteger(saved?.downloadId) };
    }
    if (msg.type === 'AURORA_DL_LOCAL') {
      const saved = (await chrome.storage.session.get(`aurora_dl_${msg.id}`))[`aurora_dl_${msg.id}`];
      if (!saved) throw Error('Enlace caducado');
      if (Number.isInteger(saved.downloadId)) {
        await chrome.downloads.resume(saved.downloadId);
        return { downloadId: saved.downloadId, resumed: true };
      }
      const downloadId = await chrome.downloads.download({ url: saved.url, saveAs: true, conflictAction: 'uniquify' });
      AURORA_DL_SKIP.add(downloadId);
      return { downloadId };
    }
    if (msg.type === 'AURORA_DL_LOCAL_JOBS') {
      // Independent local branch: it must never wait for a sleeping SSH PC.
      const local = await chrome.downloads.search({ orderBy: ['-startTime'], limit: 1000 });
      return { local: local.map(item => ({
        id: item.id,
        name: item.filename?.split(/[\\/]/).pop() || 'Archivo',
        path: item.filename,
        url: item.url,
        status: item.state === 'complete' ? 'completed' : item.state === 'interrupted' ? 'failed' : item.paused ? 'paused' : 'downloading',
        downloaded: item.bytesReceived,
        total: item.totalBytes,
        error: item.error || '',
        created: Date.parse(item.startTime || '') / 1000 || 0,
        source: 'local',
      })) };
    }
    if (msg.type === 'AURORA_DL_REMOTE_JOBS') {
      let remote = [];
      let remoteError = '';
      let remoteDisk = null;
      let remoteSettings = null;
      let remoteCachedAt = 0;
      try {
        const res = await fetch(AURORA_DL_BRIDGE + '/jobs', {
          headers: { 'X-Aurora-Download-Bridge': 'extension-privileged' },
          signal: AbortSignal.timeout(20000),
        });
        const data = await res.json();
        if (!res.ok || data.error) throw Error(data.error || 'SSH HTTP ' + res.status);
        remote = data.jobs || [];
        remoteDisk = data.disk || null;
        remoteSettings = data.settings || null;
        if (Date.now() - auroraDlLastCacheAt > 10000) {
          auroraDlLastCacheAt = Date.now();
          const safeJobs = remote.slice(0, 1000).map(({ url, ...job }) => job);
          await chrome.storage.local.set({ [AURORA_DL_REMOTE_CACHE]: {
            savedAt: Date.now(), jobs: safeJobs, disk: remoteDisk, settings: remoteSettings,
          } }).catch(() => {});
        }
      } catch (error) {
        remoteError = String(error?.message || error);
        const cache = (await chrome.storage.local.get(AURORA_DL_REMOTE_CACHE))[AURORA_DL_REMOTE_CACHE];
        if (cache) {
          remote = cache.jobs || [];
          remoteDisk = cache.disk || null;
          remoteSettings = cache.settings || null;
          remoteCachedAt = cache.savedAt || 0;
        }
      }
      return { remote, remoteDisk, remoteSettings, remoteCachedAt, remoteError };
    }
    if (msg.type === 'AURORA_DL_SETTINGS') {
      const res = await fetch(AURORA_DL_BRIDGE + '/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Aurora-Download-Bridge': 'extension-privileged' },
        body: JSON.stringify({ max_concurrent: msg.maxConcurrent, speed_limit_kib: msg.speedLimitKiB }),
        signal: AbortSignal.timeout(20000),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw Error(data.error || 'No se pudieron actualizar los ajustes');
      return data;
    }
    if (msg.type === 'AURORA_DL_CONTROL') {
      const res = await fetch(AURORA_DL_BRIDGE + '/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Aurora-Download-Bridge': 'extension-privileged' },
        body: JSON.stringify({ id: msg.jobId, action: msg.action }),
        signal: AbortSignal.timeout(20000),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw Error(data.error || 'No se pudo modificar la descarga');
      return data;
    }
    if (msg.type === 'AURORA_DL_LOCAL_CONTROL') {
      if (!Number.isInteger(msg.jobId) || !['pause', 'resume', 'cancel', 'delete'].includes(msg.action))
        throw Error('Comando local inválido');
      if (msg.action === 'delete') await chrome.downloads.erase({ id: msg.jobId });
      else await chrome.downloads[msg.action](msg.jobId);
      return { ok: true };
    }
    if (!['AURORA_DL_STATUS', 'AURORA_DL_FOLDERS', 'AURORA_DL_REMOTE'].includes(msg.type)) throw Error('Operación no disponible');
    if (msg.type === 'AURORA_DL_REMOTE') {
      const saved = (await chrome.storage.session.get(`aurora_dl_${msg.id}`))[`aurora_dl_${msg.id}`];
      if (!saved) throw Error('Enlace caducado');
      msg.url = saved.url;
      msg.browserDownloadId = saved.downloadId;
    }
    const endpoint = msg.type === 'AURORA_DL_STATUS' ? '/status'
      : msg.type === 'AURORA_DL_FOLDERS' ? '/folders' : '/download';
    const req = msg.type === 'AURORA_DL_STATUS'
      ? { headers: { 'X-Aurora-Download-Bridge': 'extension-privileged' } } : {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Aurora-Download-Bridge': 'extension-privileged' },
      body: JSON.stringify(msg.type === 'AURORA_DL_FOLDERS' ? { path: msg.path } : { url: msg.url, path: msg.path, filename: msg.filename }),
    };
    const response = await fetch(AURORA_DL_BRIDGE + endpoint, { ...req, signal: AbortSignal.timeout(20000) });
    const data = await response.json();
    if (!response.ok || data.error) throw Error(data.error || `HTTP ${response.status}`);
    if (msg.type === 'AURORA_DL_REMOTE' && Number.isInteger(msg.browserDownloadId)) {
      // Only cancel laptop's paused download after the PC accepts the job.
      await chrome.downloads.cancel(msg.browserDownloadId);
      data.laptopDownloadCanceled = true;
    }
    return data;
  })().then(data => sendResponse({ ok: true, data }), error => sendResponse({ ok: false, error: String(error?.message || error) }));
  return true;
});

// Optional background notifications. Disabled by default; the remote PC keeps
// downloading independently even when the browser and this worker are closed.
const AURORA_DL_MONITOR_ALARM = 'aurora-downloads-status-monitor';
const AURORA_DL_NOTIFY_SETTING = 'aurora_dl_notify';
const AURORA_DL_MONITOR_STATES = 'aurora_dl_known_states_v1';
async function auroraDlMonitorStatuses() {
  const enabled = (await chrome.storage.local.get(AURORA_DL_NOTIFY_SETTING))[AURORA_DL_NOTIFY_SETTING];
  if (!enabled) return;
  const response = await fetch(AURORA_DL_BRIDGE + '/jobs', {
    headers: { 'X-Aurora-Download-Bridge': 'extension-privileged' },
    signal: AbortSignal.timeout(18000),
  });
  if (!response.ok) return;
  const current = (await response.json()).jobs || [];
  const old = (await chrome.storage.local.get(AURORA_DL_MONITOR_STATES))[AURORA_DL_MONITOR_STATES];
  const next = {};
  for (const job of current) {
    if (!job.id) continue;
    next[job.id] = job.status;
    if (!old || !Object.hasOwn(old, job.id)) continue;
    if (old[job.id] === job.status) continue;
    if (!['completed', 'failed'].includes(job.status)) continue;
    await chrome.notifications.create('aurora-download-' + job.id, {
      type: 'basic',
      title: job.status === 'completed' ? 'PC SSH · Descarga completada' : 'PC SSH · Descarga fallida',
      message: (job.name || 'Archivo').slice(0, 200) + '\n' +
        (job.status === 'completed' ? 'Guardado directamente en la PC Linux.' : String(job.error || 'Consulta el gestor.').slice(0, 200)),
      iconUrl: chrome.runtime.getURL('download-alert.png'),
      priority: job.status === 'failed' ? 1 : 0,
    }).catch(() => {});
  }
  await chrome.storage.local.set({ [AURORA_DL_MONITOR_STATES]: next });
}
async function auroraDlSyncMonitor() {
  const enabled = (await chrome.storage.local.get(AURORA_DL_NOTIFY_SETTING))[AURORA_DL_NOTIFY_SETTING];
  if (enabled) {
    chrome.alarms.create(AURORA_DL_MONITOR_ALARM, { periodInMinutes: 1 });
    await auroraDlMonitorStatuses().catch(() => {});
  } else {
    await chrome.alarms.clear(AURORA_DL_MONITOR_ALARM);
  }
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[AURORA_DL_NOTIFY_SETTING]) {
    if (changes[AURORA_DL_NOTIFY_SETTING].newValue) {
      // Seed the list without notifying about historical downloads.
      chrome.storage.local.remove(AURORA_DL_MONITOR_STATES).then(() => auroraDlSyncMonitor()).catch(() => {});
    } else auroraDlSyncMonitor().catch(() => {});
  }
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === AURORA_DL_MONITOR_ALARM) auroraDlMonitorStatuses().catch(() => {});
});
chrome.notifications.onClicked.addListener(id => {
  if (id.startsWith('aurora-download-')) {
    chrome.tabs.create({url:chrome.runtime.getURL('downloads.html'),active:true}).catch(() => {});
  }
});
void auroraDlSyncMonitor().catch(() => {});
