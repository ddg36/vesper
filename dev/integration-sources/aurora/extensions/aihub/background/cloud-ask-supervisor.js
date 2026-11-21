(() => {
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const CHALLENGE = [/captcha/i,/security\s+challenge/i,/verify\s+(?:that\s+)?you(?:'re| are)\s+human/i,/one\s+more\s+step\s+before\s+you\s+proceed/i,/checking\s+(?:if\s+)?your\s+browser/i,/verifying\s+you\s+are\s+human/i];
  const CROMO = [/^how would you rate this/i,/^gemini$/i,/^flash$/i,/es una ia y puede cometer errores/i,/can make mistakes/i,/^ai-generated, for reference only$/i,/^(copiar|copy|regenerar|regenerate|share|compartir)$/i];
  const cleanRaw = value => String(value || '').split('\n').filter(line => {
    const s = line.trim(); return s && !CROMO.some(rx => rx.test(s));
  }).join('\n').trim();
  const addedRaw = (before, after) => {
    const a = cleanRaw(before), b = cleanRaw(after);
    if (!b || b === a) return '';
    if (!a) return b;
    let i = 0, max = Math.min(a.length, b.length);
    while (i < max && a[i] === b[i]) i++;
    if (i < Math.min(40, Math.floor(a.length * .3))) return '';
    return b.slice(i).trim();
  };
  const fingerprint = value => {
    const s = String(value || ''); let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return `${s.length}:${h}`;
  };

  async function run(opts = {}) {
    const cdp = globalThis.AuroraCdpDeliver;
    if (!cdp?.deliver) return { ok: false, text: '', reason: 'cdp_no_disponible' };
    const target = {
      urlFragment: String(opts.urlFragment || ''), targetUrl: String(opts.targetUrl || ''),
      paneId: String(opts.paneId || ''), tabId: Number.isInteger(opts.tabId) ? opts.tabId : null,
    };
    const requestId = String(opts.requestId || `cloud-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const timeoutMs = Math.max(5000, Number(opts.timeoutMs) || 180000);
    const arranqueMs = Math.max(3000, Number(opts.arranqueMs) || 45000);
    const signal = opts.signal;
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
    const onCheckpoint = typeof opts.onCheckpoint === 'function' ? opts.onCheckpoint : () => {};
    const resumeState = opts.resumeState && typeof opts.resumeState === 'object' ? opts.resumeState : null;
    const abortado = () => signal?.aborted;
    const op = (name, payload) => cdp.deliver({ ...target, op: name, payload });
    const progress = (phase, detail = {}) => { try { onProgress({ requestId, phase, ...detail, ts: Date.now() }); } catch (_) {} };
    const checkpoint = async (phase, state = {}) => {
      try {
        await Promise.resolve(onCheckpoint({ requestId, phase, target: { ...target }, ...state, ts: Date.now() }));
      } catch (_) {}
    };
    const stop = async () => { try { await op('stop'); } catch (_) {} };

    progress('starting');
    await op('despertar');
    const raw0 = String((await op('read_raw'))?.texto || '');
    if (CHALLENGE.some(rx => rx.test(raw0.slice(0, 5000)))) {
      return { ok: false, text: '', reason: 'cdp_challenge', error: 'El proveedor está mostrando una verificación de seguridad.' };
    }

    let baseline = String(resumeState?.baseline || '');
    let turnosBase = Number(resumeState?.turnosBase || 0);
    let usuariosBase = Number(resumeState?.usuariosBase || 0);
    let rawBase = String(resumeState?.rawBase || raw0);
    const firmasBase = new Set(Array.isArray(resumeState?.firmasBase) ? resumeState.firmasBase : []);
    if (resumeState?.submitted === true) {
      progress('resuming');
    } else if (!opts.soloLeer) {
      const estado = await op('estado');
      if (!estado?.ok || !estado.composer) return { ok: false, text: '', reason: 'cdp_sin_composer' };
      const base = await op('read');
      baseline = String(base?.texto || '');
      turnosBase = Number(base?.turnos || 0);
      usuariosBase = Number(base?.usuarios || 0);
      for (const f of Array.isArray(base?.firmas) ? base.firmas : []) firmasBase.add(f);
      if (abortado()) return { ok: false, text: '', reason: 'abortado' };

      const attachments = opts.attachments || {};
      if ((attachments.images?.length || 0) + (attachments.files?.length || 0) > 0) {
        progress('attaching');
        const attached = await op('attach', attachments);
        if (!attached?.ok) return { ok: false, text: '', reason: 'cdp_attach_fallo', error: attached?.error || 'No se pudieron adjuntar archivos.' };
      }

      progress('writing');
      if (opts.internal === true) {
        const registered = await op('register_internal', String(opts.prompt || ''));
        if (!registered?.ok || registered.registered !== true) return { ok: false, text: '', reason: 'cdp_internal_register_fallo', error: registered?.error || 'No se pudo registrar el mensaje interno.' };
      }
      const written = await op('text', String(opts.prompt || ''));
      if (!written?.ok) return { ok: false, text: '', reason: 'cdp_text_fallo', error: written?.error || 'No se pudo escribir el prompt.' };
      // Antes: pause(350) fijo. Ahora se sondea rápido y se sigue apenas el
      // composer confirma el texto — el 350 fijo era la mitad del "temporizador"
      // que se sentía como congelamiento en cada envío.
      let composer = null;
      for (let i = 0; i < 6; i++) {
        composer = await op('composer');
        if (composer?.ok && Number(composer.largo || 0) > 0) break;
        await pause(90);
      }
      if (!composer?.ok || Number(composer.largo || 0) === 0) {
        return { ok: false, text: '', reason: 'cdp_text_no_persistio' };
      }

      let sent = false;
      for (let attempt = 1; attempt <= 4 && !sent; attempt++) {
        if (abortado()) return { ok: false, text: '', reason: 'abortado' };
        progress('submitting', { attempt });
        const submit = await op('submit');
        // Sondeo corto en vez de pause(450 + attempt*120): apenas el composer
        // queda vacío, el turno salió y no hay por qué seguir esperando.
        for (let i = 0; i < 5 + attempt * 2; i++) {
          const current = await op('composer');
          if (current?.ok && Number(current.largo || 0) === 0) { sent = true; break; }
          await pause(90);
        }
        if (!sent && submit?.ok && attempt >= 3) sent = true;
      }
      if (!sent) return { ok: false, text: '', reason: 'cdp_submit_no_salio' };
      await checkpoint('submitted', {
        submitted: true,
        baseline,
        turnosBase,
        usuariosBase,
        firmasBase: [...firmasBase],
        rawBase,
        timeoutMs,
        arranqueMs,
        deadlineAt: Date.now() + timeoutMs,
      });
    } else {
      const current = await op('read');
      const text = String(current?.texto || '');
      if (text) return { ok: true, text, reason: 'cdp_cosechado' };
      turnosBase = Math.max(0, Number(current?.turnos || 0) - 1);
      for (const f of Array.isArray(current?.firmas) ? current.firmas.slice(0, -1) : []) firmasBase.add(f);
    }

    const isNew = r => {
      const text = String(r?.texto || '');
      if (!text) return false;
      const firmas = Array.isArray(r?.firmas) ? r.firmas : [];
      if (firmas.length && firmasBase.size) {
        const last = firmas.at(-1);
        if (last != null) return !firmasBase.has(last);
      }
      return Number(r?.turnos || 0) > turnosBase || text !== baseline;
    };
    const deadline = Date.now() + timeoutMs;
    const startDeadline = Math.min(deadline, Date.now() + arranqueMs);
    let lastText = '';
    let lastFingerprint = '';
    let stable = 0;
    let blindReads = 0;
    let sawAssistant = false;
    let pollMs = 300;

    const candidateIsTool = async read => {
      if (!read?.texto) return false;
      const snap = await op('tool_snapshot').catch(() => null);
      if (!snap?.ok) return false;
      if (!(snap.hallazgo?.ok === true || Boolean(snap.hallazgo?.error))) return false;
      // snap y read son dos lecturas CDP en instantes distintos: exigir igualdad
      // exacta fallaba mientras el proveedor asentaba el turno y el supervisor
      // devolvía el JSON de la tool como "respuesta final", cortando el ciclo
      // antes de que el ejecutor la corriera. Basta con que pertenezcan al
      // mismo turno: uno contiene al otro tras normalizar espacios.
      const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
      const a = norm(snap.text);
      const b = norm(read.texto);
      if (!a || !b) return true;
      return a === b || a.includes(b) || b.includes(a);
    };

    progress('awaiting_start');
    while (Date.now() < startDeadline) {
      if (abortado()) return { ok: false, text: lastText, reason: 'abortado' };
      await pause(pollMs);
      const r = await op('read');
      if (!r?.ok) { pollMs = Math.min(800, pollMs + 150); continue; }
      if (Number(r.turnos || 0) > turnosBase) sawAssistant = true;
      const text = String(r.texto || '');
      if (r.generando) {
        progress('generating', { text });
        lastText = text || lastText;
        pollMs = 300;
        break;
      }
      if (isNew(r)) {
        if (await candidateIsTool(r)) {
          for (const f of Array.isArray(r.firmas) ? r.firmas : []) firmasBase.add(f);
          turnosBase = Math.max(turnosBase, Number(r.turnos || 0));
          baseline = text;
          await checkpoint('tool_pending', {
            submitted: true, baseline, turnosBase, usuariosBase,
            firmasBase: [...firmasBase], rawBase,
            timeoutMs, arranqueMs, deadlineAt: Date.now() + timeoutMs,
          });
          progress('tool_pending', { text });
          pollMs = 400;
          continue;
        }
        // NO devolver acá aunque el read diga que ya no genera: en respuestas
        // cortas ("OK") el proveedor pinta el primer token y baja el indicador
        // de streaming antes de terminar de renderizar. Devolver el primer read
        // se comía el último carácter. Pasamos al loop de estabilidad SIN
        // sembrar el fingerprint: así la primera lectura de ese loop cuenta
        // como cambio y hace falta OTRA igual para cerrar (stable>=1).
        lastText = text;
        lastFingerprint = '';
        stable = 0;
        progress(r.generando ? 'generating' : 'chunk', { text });
        break;
      }
      if (sawAssistant) break;
      const adapterBlind = Number(r.turnos || 0) === 0 && !text;
      blindReads = adapterBlind ? blindReads + 1 : 0;
      if (blindReads >= 6) {
        const raw = String((await op('read_raw'))?.texto || '');
        const added = addedRaw(rawBase, raw);
        if (added) { lastText = added; break; }
      }
      pollMs = Math.min(800, pollMs + 100);
    }
    progress('generating', { text: lastText });
    pollMs = 300;
    while (Date.now() < deadline) {
      if (abortado()) return { ok: false, text: lastText, reason: 'abortado' };
      await pause(pollMs);
      const r = await op('read');
      if (!r?.ok) { pollMs = Math.min(800, pollMs + 150); continue; }
      let text = String(r.texto || '');
      let fresh = isNew(r);
      if (!fresh && Number(r.turnos || 0) === 0 && !text) {
        const raw = String((await op('read_raw'))?.texto || '');
        const added = addedRaw(rawBase, raw);
        if (added) { text = added; fresh = true; }
      }
      if (!fresh || !text) {
        stable = 0;
        pollMs = r.generando ? 300 : Math.min(800, pollMs + 100);
        continue;
      }

      const fp = fingerprint(text);
      if (fp !== lastFingerprint) {
        lastFingerprint = fp;
        lastText = text;
        stable = 0;
        pollMs = 300;
        progress('chunk', { text });
      } else {
        stable += 1;
        pollMs = stable === 1 ? 400 : stable === 2 ? 600 : 800;
      }

      // Antes: `!r.generando` cerraba al toque. En respuestas cortas ("ok") el
      // proveedor baja el indicador de streaming ANTES de terminar de pintar el
      // último carácter -> devolvía "o". Ahora exige al menos una lectura que
      // confirme que el texto no creció (stable>=1) salvo el tope duro >=3.
      if ((!r.generando && stable >= 1) || stable >= 3) {
        if (await candidateIsTool(r)) {
          for (const f of Array.isArray(r.firmas) ? r.firmas : []) firmasBase.add(f);
          turnosBase = Math.max(turnosBase, Number(r.turnos || 0));
          baseline = text;
          rawBase = String((await op('read_raw'))?.texto || rawBase);
          await checkpoint('tool_pending', {
            submitted: true, baseline, turnosBase, usuariosBase,
            firmasBase: [...firmasBase], rawBase,
            timeoutMs, arranqueMs, deadlineAt: Date.now() + timeoutMs,
          });
          lastText = '';
          lastFingerprint = '';
          stable = 0;
          progress('tool_pending', { text });
          pollMs = 400;
          continue;
        }
        progress('completed', { text });
        return { ok: true, text, reason: stable >= 3 ? 'cdp_estable' : 'cdp_completo', turnId: r.turnId || '', userTurnId: r.userTurnId || '' };
      }
    }

    if (lastText) return { ok: true, text: lastText, reason: 'cdp_timeout_con_texto', turnId: '', userTurnId: '' };
    await stop();
    return { ok: false, text: '', reason: 'cdp_timeout' };
  }

  globalThis.AuroraCloudAskSupervisor = Object.freeze({ run });
})();
