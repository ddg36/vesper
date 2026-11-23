(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const api = async (type, args = {}) => {
    const r = await chrome.runtime.sendMessage({ type: 'AURORA_DL_' + type, ...args });
    if (!r?.ok) throw Error(r?.error || 'Aurora no respondió');
    return r.data;
  };
  let device = 'remote', filter = 'all', jobs = { remote: [], local: [] };
  let loading = false, remoteLoading = true, remoteError = '', remoteDisk = null, remoteSettings = null, remoteCachedAt = 0, lastRefresh = 0;
  const running = new Set(['queued', 'downloading', 'paused', 'retrying', 'verifying']);
  const statusLabels = {queued:'En cola',downloading:'Descargando',paused:'Pausada',retrying:'Reintentando automáticamente',verifying:'Verificando SHA-256',completed:'Completada',failed:'Error',canceled:'Cancelada'};
  const human = n => { let v = Number(n)||0, k=0; const u=['B','KB','MB','GB','TB']; while(v>=1024&&k<u.length-1){v/=1024;k++}return v.toFixed(k?1:0)+' '+u[k] };
  const el = (tag, cls, text) => { const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e; };
  const show = (s, isError=false) => { $('notice').textContent=s; $('notice').style.color=isError?'#ffaaa9':'#c6dfff'; };
  function enabledActions() {
    for(const id of ['pause-all','resume-all','clear-finished']) $(id).disabled = remoteError && device === 'remote';
    $('retry-failed').disabled = device !== 'remote' || !!remoteError || remoteLoading;
    $('max-concurrent').disabled = !!remoteError || remoteLoading;
    $('speed-limit').disabled = !!remoteError || remoteLoading;
  }
  function switchDevice(next) {
    device = next;
    for(const b of document.querySelectorAll('.destination-tab')) b.setAttribute('aria-selected',String(b.dataset.device===device));
    $('board-title').textContent = device==='remote'?'PC · Descargas remotas por SSH':'Laptop · Descargas de Windows / Helium';
    $('remote-settings').hidden = device !== 'remote';
    $('new-target').value = device;
    $('search').value = '';
    render();
  }
  const action = async (job, cmd) => {
    if (cmd === 'copy') { await navigator.clipboard.writeText(job.path || job.name || ''); show('Ruta copiada.'); return; }
    if (cmd === 'copy-url') { if(job.url) await navigator.clipboard.writeText(job.url);show('URL copiada.');return; }
    if (cmd === 'copy-sha256') { if(job.sha256) await navigator.clipboard.writeText(job.sha256);show('SHA-256 copiado.');return; }
    if (cmd === 'open') {
      await chrome.downloads.show(job.id);
      return;
    }
    if (cmd === 'retry' && job.source === 'local') {
      if (!job.url) throw Error('No se conoce el enlace original');
      const item = await api('CREATE',{url:job.url});
      await chrome.tabs.create({url:chrome.runtime.getURL('download-picker.html?id='+encodeURIComponent(item.id)),active:true});
      return;
    }
    await api(job.source==='remote'?'CONTROL':'LOCAL_CONTROL',{jobId:job.id,action:cmd});
    await refresh();
  };
  const makeButton=(label,cmd,job)=>{
    const b=el('button','',label);b.type='button';
    globalThis.__vesperBrowserTools?.decorateDownloadAction?.(b,cmd,label);
    if (job.source==='remote' && remoteError && !['copy','copy-url','copy-sha256'].includes(cmd)) {
      b.disabled=true;b.title='La PC está desconectada. Vuelve a intentarlo cuando SSH responda.';
    }
    b.addEventListener('click',async()=>{
      if(cmd==='cancel' && !confirm('¿Cancelar '+job.name+'?'))return;
      if(cmd==='delete' && !confirm('¿Eliminar este registro del historial? El archivo terminado no se borra.'))return;
      b.disabled=true;
      try{await action(job,cmd)}catch(e){show('Error: '+e.message,true)}finally{b.disabled=false}
    });return b;
  };
  function render() {
    enabledActions();
    $('remote-count').textContent = jobs.remote.length;
    $('local-count').textContent = jobs.local.length;
    $('remote-connection').textContent = remoteLoading ? 'Consultando conexión SSH…' : remoteError ? (remoteCachedAt ? 'Sin conexión · último registro '+new Date(remoteCachedAt).toLocaleTimeString() : 'Sin conexión SSH') : remoteDisk ? 'Conectada · '+human(remoteDisk.free)+' libres de '+human(remoteDisk.total) : 'Conectada · SSH';
    $('remote-connection').style.color = remoteError?'#ffb3a9':'#a8dbb6';
    $('remote-warning').textContent = device==='remote'&&!remoteLoading&&remoteError ? 'PC SSH no disponible: '+remoteError+(remoteCachedAt?' · Mostrando historial guardado, no progreso en vivo.':' · Enciende la PC y comprueba SSH (192.168.100.7).') : '';
    if (remoteSettings) {
      if (document.activeElement !== $('max-concurrent')) $('max-concurrent').value = String(remoteSettings.max_concurrent || 2);
      if (document.activeElement !== $('speed-limit')) $('speed-limit').value = String(remoteSettings.speed_limit_kib || 0);
    }
    const collection=jobs[device];
    const active=collection.filter(j=>running.has(j.status)).length;
    const done=collection.filter(j=>j.status==='completed').length;
    const failures=collection.filter(j=>j.status==='failed').length;
    const transferred=collection.reduce((n,j)=>n+(Number(j.downloaded)||0),0);
    $('board-summary').textContent = `${collection.length} archivos · ${active} activos · ${done} completados · ${failures} errores · ${human(transferred)} registrados`;
    const search=$('search').value.toLowerCase().trim();
    let visible=collection.filter(j=>(!search||String(j.name+' '+j.path).toLowerCase().includes(search))&&(
      filter==='all'||(filter==='active'&&running.has(j.status))||(filter==='failed'&&['failed','canceled'].includes(j.status))||j.status===filter));
    const sort=$('sort').value;
    if(sort==='name')visible.sort((a,b)=>(a.name||'').localeCompare(b.name||''));
    else if(sort==='size')visible.sort((a,b)=>(b.total||0)-(a.total||0));
    else if(sort==='progress')visible.sort((a,b)=>((b.downloaded||0)/(b.total||1))-((a.downloaded||0)/(a.total||1)));
    else visible.sort((a,b)=>sort==='oldest' ? (Number(a.created)||0)-(Number(b.created)||0) : (Number(b.created)||0)-(Number(a.created)||0));
    const root=$('jobs');
    const previousScroll=root.scrollTop;
    const expanded=new Set([...root.querySelectorAll('.job')].filter(card=>card.querySelector('details[open]')).map(card=>card.dataset.id));
    root.replaceChildren();
    if(!visible.length){root.append(el('div','empty',remoteError&&device==='remote'?'La PC no está accesible. Comprueba SSH y el puente en Windows.':'No hay archivos en esta categoría.'));return;}
    for(const job of visible){
      const card=el('article','job');card.dataset.id=String(job.id);
      const top=el('div','jobtop');const title=el('div','filename');title.append(el('span','tag',device==='remote'?'PC SSH':'LAPTOP'),document.createTextNode(job.name||'Sin nombre'));
      const shownStatus=(statusLabels[job.status]||job.status)+(remoteError&&device==='remote'?' · último estado':'');
      top.append(title,el('span','status '+job.status,shownStatus));card.append(top);
      card.append(el('div','path',job.path||'Ruta pendiente'));
      const pct=Number(job.total)>0?Math.min(100,Math.max(0,100*Number(job.downloaded||0)/Number(job.total))):job.status==='completed'?100:0;
      const progress=el('div','progress'+(!job.total&&job.status==='downloading'?' indeterminate':''));progress.setAttribute('role','progressbar');progress.setAttribute('aria-valuenow',String(Math.round(pct)));progress.setAttribute('aria-valuemin','0');progress.setAttribute('aria-valuemax','100');progress.setAttribute('aria-label','Avance de '+job.name);
      const fill=el('div');fill.style.width=pct.toFixed(1)+'%';progress.append(fill);card.append(progress);
      const eta=Number(job.total)>0&&Number(job.speed)>0&&job.status==='downloading'?' · '+Math.ceil((job.total-job.downloaded)/job.speed/60)+' min restantes':'';
      const speed=job.status==='downloading'&&Number(job.speed)>0?' · '+human(job.speed)+'/s':'';
      const info=`${human(job.downloaded)} / ${job.total?human(job.total):'total desconocido'}${job.total?' · '+pct.toFixed(1)+'%':''}${speed}${eta}`;
      const bottom=el('div','jobbottom');bottom.append(el('div','details',info));
      const controls=el('div','buttons');
      if(['queued','downloading','retrying'].includes(job.status))controls.append(makeButton('Pausar','pause',job));
      if(job.status==='paused')controls.append(makeButton('Reanudar','resume',job));
      if(running.has(job.status))controls.append(makeButton('Cancelar','cancel',job));
      if(job.source==='remote'&&['failed','canceled'].includes(job.status))controls.append(makeButton('Reintentar','retry',job));
      if(job.source==='local'&&['failed','canceled'].includes(job.status)&&job.url)controls.append(makeButton('Nueva descarga','retry',job));
      if(job.source==='remote'&&job.status==='queued')controls.append(makeButton('Prioridad ↑','priority',job));
      if(!running.has(job.status))controls.append(makeButton('Quitar del historial','delete',job));
      if(job.source==='local'&&job.status==='completed')controls.append(makeButton('Mostrar archivo','open',job));
      controls.append(makeButton('Copiar ruta','copy',job));
      if(job.url)controls.append(makeButton('Copiar enlace','copy-url',job));
      if(job.sha256)controls.append(makeButton('Copiar SHA-256','copy-sha256',job));
      bottom.append(controls);card.append(bottom);
      const infoBox=el('details','');if(expanded.has(String(job.id)))infoBox.open=true;const infoHead=el('summary','muted','Detalles del archivo');infoHead.style.cursor='pointer';infoBox.append(infoHead);
      const metadata=[['Equipo',job.source==='remote'?'PC Linux por SSH':'Laptop Windows'],['Inicio',job.created?new Date(job.created*1000).toLocaleString():'Desconocido'],['Intentos',job.attempt||'—'],['Prioridad',job.priority||0],['ID',String(job.id)],['SHA-256',job.sha256||'Pendiente']];
      for(const pair of metadata)infoBox.append(el('div','path',pair[0]+': '+pair[1]));
      card.append(infoBox);
      if(job.error)card.append(el('div','error',String(job.error)));
      root.append(card);
    }
    root.scrollTop=previousScroll;
  }
  async function refresh(){
    if(loading)return;
    loading=true;
    // Query Windows history immediately, without blocking on remote SSH timeout.
    const localRequest=api('LOCAL_JOBS').then(data=>{
      jobs.local=(data.local||[]).map(j=>({...j,source:'local'}));
      render();
    }).catch(error=>{show('Error de historial Windows: '+error.message,true)});
    const remoteRequest=api('REMOTE_JOBS').then(data=>{
      remoteLoading=false;
      remoteError=data.remoteError||'';
      remoteDisk=data.remoteDisk||null;
      remoteSettings=data.remoteSettings||null;
      remoteCachedAt=data.remoteCachedAt||0;
      jobs.remote=(data.remote||[]).map(j=>({...j,source:'remote'}));
      render();
    }).catch(error=>{
      remoteLoading=false;
      remoteError=error.message||String(error);
      render();
    });
    await Promise.allSettled([localRequest,remoteRequest]);
    lastRefresh=Date.now();
    $('last-update').textContent='Última consulta '+new Date(lastRefresh).toLocaleTimeString()+' · cada 2 segundos';
    loading=false;
  }
  for(const tab of document.querySelectorAll('.destination-tab'))tab.addEventListener('click',()=>switchDevice(tab.dataset.device));
  for(const b of document.querySelectorAll('.filter'))b.addEventListener('click',()=>{filter=b.dataset.filter;for(const x of document.querySelectorAll('.filter'))x.classList.toggle('active',x===b);render();});
  for(const id of ['search','sort'])$(id).addEventListener(id==='search'?'input':'change',render);
  $('refresh').addEventListener('click',refresh);
  async function saveRemoteSettings() {
    $('max-concurrent').disabled=true;$('speed-limit').disabled=true;
    try {
      const result=await api('SETTINGS',{maxConcurrent:Number($('max-concurrent').value),speedLimitKiB:Number($('speed-limit').value)});
      remoteSettings=result;
      show('PC SSH: configurada para '+result.max_concurrent+' descargas simultáneas y '+(result.speed_limit_kib?result.speed_limit_kib+' KB/s por archivo':'velocidad ilimitada')+'.');
    } catch(error){show('No se pudieron guardar los ajustes: '+error.message,true)}
    finally{$('max-concurrent').disabled=false;$('speed-limit').disabled=false;await refresh()}
  }
  $('max-concurrent').addEventListener('change',saveRemoteSettings);
  $('speed-limit').addEventListener('change',saveRemoteSettings);
  chrome.storage.local.get(['aurora_dl_notify','aurora_download_destinations_enabled']).then(d=>{$('notify').checked=!!d.aurora_dl_notify;$('intercept').checked=!!d.aurora_download_destinations_enabled;});
  $('intercept').addEventListener('change',async()=>{await chrome.storage.local.set({aurora_download_destinations_enabled:$('intercept').checked});show($('intercept').checked?'Aurora interceptará descargas normales del navegador.':'La descarga manual por URL sigue disponible; intercepción automática desactivada.');});
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.aurora_download_destinations_enabled){$('intercept').checked=!!changes.aurora_download_destinations_enabled.newValue;}});
  $('notify').addEventListener('change',async()=>{await chrome.storage.local.set({aurora_dl_notify:$('notify').checked});show($('notify').checked?'Avisos de descargas remotas habilitados.':'Avisos desactivados.');});
  $('add').addEventListener('click',async()=>{
    const url=$('url').value.trim();if(!/^https?:\/\//i.test(url)){show('Pega un enlace HTTP o HTTPS válido.',true);return;}
    $('add').disabled=true;
    try{
      const data=await api('CREATE',{url});
      // Each picker has a destination choice visible before any bytes transfer.
      await chrome.storage.session.set({['aurora_dl_target_'+data.id]:$('new-target').value});
      await chrome.tabs.create({url:chrome.runtime.getURL('download-picker.html?id='+encodeURIComponent(data.id)),active:true});
      $('url').value='';show('Abierto el selector de destino y carpeta. No se ha iniciado ninguna descarga.');
    }catch(e){show('Error: '+e.message,true)}finally{$('add').disabled=false}
  });
  $('url').addEventListener('keydown',e=>{if(e.key==='Enter')$('add').click()});
  $('batch-urls').addEventListener('input', () => {
    const urls=$('batch-urls').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    $('batch-count').textContent=urls.length+' enlaces · máximo 100';
  });
  $('batch-add').addEventListener('click', async () => {
    const urls=[...new Set($('batch-urls').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean))];
    if (!urls.length || urls.length>100 || urls.some(url=>!/^https:\/\//i.test(url))) {
      show('El lote necesita entre 1 y 100 enlaces HTTPS directos, uno por línea.',true);return;
    }
    $('batch-add').disabled=true;
    const ids=[];
    try {
      for (let i=0;i<urls.length;i++) {
        const data=await api('CREATE',{url:urls[i]});
        ids.push(data.id);
        $('batch-count').textContent='Preparando enlaces '+(i+1)+'/'+urls.length;
      }
      await chrome.storage.session.set({['aurora_dl_batch_'+ids[0]]:ids});
      await chrome.tabs.create({url:chrome.runtime.getURL('download-picker.html?id='+encodeURIComponent(ids[0])+'&batch=1'),active:true});
      $('batch-urls').value='';
      $('batch-count').textContent='Una URL HTTPS por línea · máximo 100';
      show('Lote preparado: '+ids.length+' archivos. Selecciona una carpeta de la PC y confirma el lote.');
    } catch(error){show('Error preparando lote: '+error.message,true);}
    finally{$('batch-add').disabled=false}
  });
  $('new-target').addEventListener('change',e=>{if(e.target.value!=='ask')switchDevice(e.target.value)});
  const bulk=async(cmd)=>{
    if(cmd==='clear'&&!confirm('¿Limpiar del historial las descargas terminadas de '+(device==='remote'?'la PC':'la laptop')+'? No se borrarán los archivos.'))return;
    const targets=cmd==='pause'?jobs[device].filter(j=>['downloading','queued','retrying'].includes(j.status)):
      cmd==='resume'?jobs[device].filter(j=>j.status==='paused'):
      cmd==='retry'?jobs[device].filter(j=>['failed','canceled'].includes(j.status)):jobs[device].filter(j=>!running.has(j.status));
    if(!targets.length){show('No hay descargas aplicables.');return;}
    let ok=0,failed=0;
    for(const job of targets){try{await api(device==='remote'?'CONTROL':'LOCAL_CONTROL',{jobId:job.id,action:cmd==='clear'?'delete':cmd});ok++}catch{failed++}}
    show(`${ok} operaciones realizadas${failed?' · '+failed+' errores':''}`);await refresh();
  };
  $('pause-all').addEventListener('click',()=>bulk('pause'));
  $('resume-all').addEventListener('click',()=>bulk('resume'));
  $('retry-failed').addEventListener('click',()=>{if(device==='remote')void bulk('retry')});
  $('clear-finished').addEventListener('click',()=>bulk('clear'));
  $('copy-summary').addEventListener('click',async()=>{const rows=jobs[device].map(j=>[j.name,j.status,human(j.downloaded),jobPath(j)].join('\t'));await navigator.clipboard.writeText(['Nombre\tEstado\tRecibido\tDestino',...rows].join('\n'));show('Resumen copiado.');});
  $('export-csv').addEventListener('click',async()=>{
    const fields=['Equipo','Nombre','Estado','Recibido_bytes','Total_bytes','Ruta','SHA256','Fecha','Error'];
    const safe=value=>{let v=String(value??'');if(/^[=+@-]/.test(v))v=String.fromCharCode(39)+v;return String.fromCharCode(34)+v.replaceAll(String.fromCharCode(34),String.fromCharCode(34,34))+String.fromCharCode(34)};
    const rows=[fields,...jobs[device].map(j=>[device==='remote'?'PC SSH':'Laptop Windows',j.name,j.status,j.downloaded||0,j.total||0,j.path||'',j.sha256||'',j.created?new Date(j.created*1000).toISOString():'',j.error||''])];
    const csv=String.fromCharCode(0xfeff)+rows.map(r=>r.map(safe).join(',')).join('\r\n');
    const filename='aurora-'+(device==='remote'?'pc-ssh':'laptop')+'-'+new Date().toISOString().slice(0,10)+'.csv';
    try{await chrome.downloads.download({url:'data:text/csv;charset=utf-8,'+encodeURIComponent(csv),filename,saveAs:true});show('Exportación preparada para guardar en la laptop.')}catch(e){show('Error al exportar: '+e.message,true)}
  });
  function jobPath(j){return j.path||''}
  void refresh();setInterval(()=>{if(!document.hidden)void refresh()},2000);
})();
