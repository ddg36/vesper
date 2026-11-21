(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const id = new URL(location.href).searchParams.get('id');
  const isBatch = new URL(location.href).searchParams.get('batch') === '1';
  let batchIds = [];
  let remote = false;
  let intercepted = false;
  let root = '';
  let current = '';
  let currentWritable = true;
  let folderRequestSeq = 0;
  let filenameEdited = false;
  $('filename').addEventListener('input', () => { filenameEdited = true; });
  const send = async (type, extra = {}) => {
    const result = await chrome.runtime.sendMessage({ type: `AURORA_DL_${type}`, id, ...extra });
    if (!result?.ok) throw Error(result?.error || 'El servicio no respondió');
    return result.data;
  };
  const show = (msg, success = false) => {
    $('status').textContent = msg;
    $('status').className = success ? 'success' : 'error';
  };
  const select = mode => {
    if (isBatch && mode !== 'remote') { show('Los lotes utilizan una carpeta común de la PC. Para la laptop, descarga los archivos individualmente.'); return; }
    remote = mode === 'remote';
    $('local').classList.toggle('active', !remote);
    $('remote').classList.toggle('active', remote);
    $('browser').hidden = !remote;
    $('submit').textContent = isBatch ? 'Añadir lote a la cola de la PC' : remote ? 'Descargar en la PC' : 'Elegir en Windows…';
    $('submit').disabled = remote && !currentWritable;
    if (remote) void connect();
  };
  const refresh = async path => {
    // SSH puede devolver respuestas fuera de orden: manda el último clic.
    const requestSeq = ++folderRequestSeq;
    $('folders').textContent = 'Leyendo carpetas…';
    try {
      const data = await send('FOLDERS', { path });
      if (requestSeq !== folderRequestSeq) return;
      current = data.path;
      currentWritable = data.writable !== false;
      $('path').value = current;
      $('path').setAttribute('aria-invalid', String(!currentWritable));
      $('submit').disabled = remote && !currentWritable;
      if (!currentWritable) show('Carpeta de solo lectura: navega a otra carpeta de la PC con permiso de escritura.');
      else if ($('status').textContent.startsWith('Carpeta de solo lectura:')) show('', true);
      $('folders').textContent = '';
      if (current !== root) {
        const back = document.createElement('button');
        back.textContent = '↩ Subir un nivel';
        back.addEventListener('click', () => refresh(data.parent));
        $('folders').appendChild(back);
      }
      for (const child of data.folders) {
        const button = document.createElement('button');
        button.textContent = `📁 ${child}`;
        button.addEventListener('click', () => refresh(current.replace(/\/$/, '') + '/' + child));
        $('folders').appendChild(button);
      }
      if (!data.folders.length) $('folders').textContent = 'Esta carpeta no tiene subcarpetas.';
    } catch (error) {
      if (requestSeq !== folderRequestSeq) return;
      currentWritable = false;
      if (remote) $('submit').disabled = true;
      show(error.message);
      $('folders').textContent = 'No se pudo explorar esta carpeta.';
    }
  };
  const connect = async () => {
    if (root) return;
    try {
      const data = await send('STATUS');
      root = data.root;
      $('connection').textContent = `${data.user}@${data.host} · explorar carpetas de la PC desde ${root}`;
      $('quick-paths').hidden = root !== '/home/deml';
      await refresh(root);
    } catch {
      $('connection').textContent = 'El puente SSH no está iniciado en esta laptop. Ejecuta el instalador del puente de Aurora.';
      show('Necesitas iniciar Aurora Download Bridge en Windows para descargar remotamente.');
    }
  };
  $('manager').addEventListener('click', async () => {
    await chrome.tabs.create({ url: chrome.runtime.getURL('downloads.html'), active: true });
  });
  $('local').addEventListener('click', () => select('local'));
  $('remote').addEventListener('click', () => select('remote'));
  $('cancel').addEventListener('click', async () => {
    if (intercepted) {
      // Don't leave a paused browser download abandoned.
      try { await send('CANCEL'); }
      catch (error) { show(error.message); return; }
    }
    window.close();
  });
  $('path').addEventListener('change', e => { void refresh(e.target.value); });
  for (const button of $('quick-paths').querySelectorAll('button[data-folder]')) {
    button.addEventListener('click', () => {
      if (!root) return;
      const suffix = button.dataset.folder;
      void refresh(suffix ? root.replace(/\/$/, '') + '/' + suffix : root);
    });
  }
  async function startBatch() {
    if (!batchIds.length) throw Error('No hay archivos en el lote.');
    if (!root) throw Error('No se pudo acceder a la PC por SSH');
    if (!currentWritable) throw Error('La carpeta seleccionada es de solo lectura.');
    const remaining = [];
    let started = 0;
    const failures = [];
    const used = new Set();
    for (let i = 0; i < batchIds.length; i++) {
      const jobId = batchIds[i];
      $('status').textContent = 'Añadiendo a la cola de la PC: ' + (i + 1) + '/' + batchIds.length;
      try {
        let filename = '';
        if (jobId === id) filename = $('filename').value.trim();
        else {
          const result = await send('FILENAME', { id: jobId });
          filename = result.filename || '';
          if (!filename) {
            const { url } = await send('RESOLVE', { id: jobId });
            const last = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
            if (/\.[a-z0-9]{2,12}$/i.test(last)) filename = last;
          }
        }
        filename = filename.replace(/[\\/<>:"|?*\x00-\x1f]/g, '_').slice(0, 220);
        if (!filename || !/\.[a-z0-9]{2,12}$/i.test(filename))
          throw Error('No se obtuvo el nombre real. Agrega este enlace individualmente para editarlo.');
        const suffix = /^(.*?)(\.[^.]+)$/.exec(filename);
        const base = suffix ? suffix[1] : filename;
        const ext = suffix ? suffix[2] : '';
        let candidate = filename;
        let attempt = 1;
        while (used.has(candidate.toLowerCase())) candidate = base + '-' + (++attempt) + ext;
        used.add(candidate.toLowerCase());
        await send('REMOTE', { id: jobId, path: $('path').value, filename: candidate });
        started++;
      } catch (error) {
        remaining.push(jobId);
        failures.push('Archivo ' + (i + 1) + ': ' + error.message);
      }
    }
    batchIds = remaining;
    if (!remaining.length) {
      await chrome.storage.session.remove('aurora_dl_batch_' + id);
      show(started + ' archivos añadidos a la cola de la PC.', true);
      await chrome.tabs.create({ url: chrome.runtime.getURL('downloads.html'), active: true });
      window.close();
    } else {
      const notice = started + ' añadidos · ' + remaining.length + ' pendientes. ' + failures.slice(0, 3).join(' · ');
      show(notice);
      $('submit').textContent = 'Reintentar pendientes (' + remaining.length + ')';
    }
  }

  $('submit').addEventListener('click', async () => {
    $('submit').disabled = true;
    show(remote ? 'Preparando la cola de la PC…' : 'Abriendo selector de Windows…', true);
    try {
      if (isBatch) {
        await startBatch();
      } else if (!remote) {
        await send('LOCAL');
        show(intercepted
          ? 'Descarga reanudada en esta laptop. El navegador gestiona el archivo.'
          : 'Descarga enviada al selector de archivos de Windows.', true);
      } else {
        if (!root) throw Error('El puente SSH no está disponible');
        if (!currentWritable) throw Error('La carpeta seleccionada no permite escribir archivos.');
        const result = await send('REMOTE', { path: $('path').value, filename: $('filename').value });
        show(`Descarga añadida al gestor: ${result.path}. No pasa por la laptop.`, true);
        await chrome.tabs.create({ url: chrome.runtime.getURL('downloads.html'), active: true });
        window.close();
      }
    } catch (error) { show(error.message); }
    finally { $('submit').disabled = remote && !currentWritable; }
  });
  (async () => {
    try {
      const { url, intercepted: fromBrowser, filename } = await send('RESOLVE');
      intercepted = !!fromBrowser;
      $('source').textContent = url;
      const last = filename || decodeURIComponent(new URL(url).pathname.split('/').pop() || 'archivo');
      $('filename').value = last.replace(/[\\/<>:"|?*\x00-\x1f]/g, '_').slice(0, 220) || 'descarga.bin';
      if (!filename) {
        // Fetch just metadata / HTTP headers, never the whole model file.
        $('status').textContent = 'Detectando nombre real del archivo…';
        try {
          const detected = await send('FILENAME');
          if (detected.filename && !filenameEdited) $('filename').value = detected.filename;
          $('status').textContent = detected.filename
            ? 'Nombre detectado automáticamente. Puedes cambiarlo.'
            : 'No se obtuvo el nombre del servidor. Revisa el nombre antes de descargar.';
          $('status').className = detected.filename ? 'success' : 'muted';
        } catch {
          $('status').textContent = 'No se pudo detectar el nombre. Puedes escribirlo manualmente.';
        }
      }
      if (isBatch) {
        const data = await chrome.storage.session.get('aurora_dl_batch_' + id);
        batchIds = data['aurora_dl_batch_' + id] || [];
        if (!batchIds.length) throw Error('Lote caducado. Vuelve al gestor y pega los enlaces.');
        $('source').textContent = batchIds.length + ' enlaces HTTPS · descarga directa a una sola carpeta en la PC';
        $('local').disabled = true;
        $('remote').textContent = 'PC · SSH · lote de ' + batchIds.length;
      }
      // The setting in Aurora Hub chooses the initial destination; the
      // download is never started without pressing the final confirm button.
      const config = await chrome.storage.local.get('aurora_download_destination');
      const targetKey = 'aurora_dl_target_' + id;
      const savedTarget = (await chrome.storage.session.get(targetKey))[targetKey];
      await chrome.storage.session.remove(targetKey);
      const preferred = savedTarget && savedTarget !== 'ask'
        ? savedTarget : config.aurora_download_destination;
      if (isBatch || preferred === 'remote') select('remote');
      else select('local');
    } catch (error) { show(error.message); $('submit').disabled = true; }
  })();
})();
