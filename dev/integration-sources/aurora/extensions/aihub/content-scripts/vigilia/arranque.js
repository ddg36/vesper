(() => {
  'use strict';

  async function arrancar({ almacen = null, tope = Infinity } = {}) {
    const partes = ['__vigiliaContrato', '__vigiliaSensor', '__vigiliaLector',
                    '__vigiliaValidar', '__vigiliaEscritor', '__vigiliaPuente',
                    '__vigiliaCliente', '__vigiliaMemoria', '__vigiliaBitacora',
                    '__vigiliaCiclo'];
    const faltan = partes.filter(p => !globalThis[p]);
    if (faltan.length) {
      return { ok: false, error: `faltan piezas: ${faltan.join(', ')}` };
    }

    if (globalThis.__vigilia?.dispose) {
      try { globalThis.__vigilia.dispose(); } catch (_) {}
    }

    const driver = globalThis.__vigiliaContrato.driverDe(location);
    if (!driver) {
      return { ok: false, error: `no hay driver para ${location.hostname}` };
    }

    const bitacora = globalThis.__vigiliaBitacora.crear({ almacen });
    const log = bitacora.para('arranque');

    const puente = globalThis.__vigiliaPuente.crearMain();
    const lector = globalThis.__vigiliaLector.crear(driver);
    let contextoRelay = {};
    try { contextoRelay = globalThis.__auroraRelaySurfaceContext?.() || {}; } catch (_) {}
    const cliente = globalThis.__vigiliaCliente.crear(puente, {
      origen: {
        sitio: location.hostname, driver: driver.id,
        surface: contextoRelay.surface || null,
        surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
        paneId: contextoRelay.paneId || null,
        channelId: contextoRelay.channelId || null,
        mode: contextoRelay.mode || null,
        // Sólo algunos drivers declaran maximoInline (Gemini 30k, ChatGPT 800k).
        // DeepSeek y otros relays NO lo definen: se propaga 0 y background
        // hace entrega normal sin multipart, porque no hay un umbral confiable.
        maximoInline: Number(driver.maximoInline) || 0,
      },
    });
    const memoria = globalThis.__vigiliaMemoria.crear({ almacen });
    const pausa = { activa: false };
    let ciclo = null;
    const escritor = await globalThis.__vigiliaEscritor.crear(driver, {
      channelId: contextoRelay.channelId || null,
      puente,
      autoridad: 'cdp_authoritative',
      alEnviar: (texto, info) => {
        const entregaFinal = info?.__deliveryFinal !== false;
        bitacora.anotar('escritor', 'enviado', {
          chars: texto.length, esperaMs: info?.esperaMs,
          signal: info?.signal || 'dispatch', entregaFinal,
        });
        if (info?.id) {
          cliente.progreso(info.id,
            entregaFinal ? (info.borrador ? 'submitted' : 'delivered') : 'multipart_part_delivered', {
              tool: info.tool, chars: texto.length, esperaMs: info.esperaMs,
              steeringAttached: info.steeringAttached === true,
              steeringChars: Number(info.steeringChars || 0),
            }).catch(() => {});
          if (entregaFinal) {
            memoria.marcar(info.id, 'entregado', { tool: info.tool });
            cliente.confirmarEntrega(info.id).catch(() => {});
          }
        }
      },
      alFallar: (motivo, info = {}) => {
        bitacora.anotar('escritor', 'fallo', { motivo, id: info.id || null, tool: info.tool || null });
        if (info.id) cliente.progreso(info.id, 'error', {
          tool: info.tool, update: motivo, deliveryFailed: true,
        }).catch(() => {});
      },
      alRestaurar: (phase, info) => {
        if (!info?.id) return;
        cliente.progreso(info.id, phase === 'restored' ? 'delivered' : 'restoring', {
          tool: info.tool,
        }).catch(() => {});
      },
    });

    const reprocesarUltimaTool = async () => {
      try {
        // Reproceso por CDP puro: el background busca la última tool real
        // (omitiendo waiting/multipart), cancela estancados y la ejecuta.
        const result = await puente.pedir({
          type: 'VIGILIA_REPROCESAR_CDP',
          userInitiated: true,
          origen: {
            sitio: location.hostname,
            driver: driver.id,
            href: location.href,
            surface: contextoRelay.surface || null,
            surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
            paneId: contextoRelay.paneId || null,
            channelId: contextoRelay.channelId || null,
            mode: contextoRelay.mode || null,
            conversacion: location.pathname,
          },
        }, 180000);
        return result || { ok: false, error: 'Sin respuesta del background' };
      } catch (e) {
        return { ok: false, error: String(e?.message || e) };
      }
    };

    // En modo CDP autoritativo (chatgpt y demás) el sensor DOM que arma el
    // watch (alEmpezar → cliente.vigilar) está deshabilitado a propósito: el
    // background es la única autoridad. Pero ese watch normalmente sólo
    // arranca cuando Aurora ES QUIEN manda el mensaje -- si el usuario (o una
    // prueba) escribe directo en el proveedor, nadie lo pide nunca y el turno
    // que responda (worked colapsado, pensamiento falso) se queda sin nadie
    // mirándolo hasta un Reprocesar manual. El botón Stop es una señal
    // universal y siempre presente mientras genera: alcanza como trigger
    // para pedirle a background que empiece a vigilar, sin sensor ni ciclo.
    // Idempotente: si ya hay un watch para este owner, background lo
    // reutiliza (_vigiliaWatchParaOwner) en vez de duplicar.
    const asegurarWatchAutomatico = ({ baselineTurnIds = [], baselineTurnId = '' } = {}) => {
      puente.pedir({
        type: 'VIGILIA_CDP_WATCH',
        activation: 'generation_start',
        persistent: false,
        ciclo: `auto-stop-${Date.now().toString(36)}`,
        iniciadoEn: Date.now(),
        // Sin esto background trata cualquier tool que encuentre como
        // "ya estaba ahí al conectar" y nunca la autoejecuta -- una
        // respuesta corta puede terminar antes del primer poll del watch,
        // sin baseline no hay forma de distinguirla de historial viejo.
        baselineCaptured: baselineTurnIds.length > 0 || Boolean(baselineTurnId),
        baselineTurnId,
        baselineTurnIds,
        baselineFingerprint: '',
        origen: {
          sitio: location.hostname,
          driver: driver.id,
          href: location.href,
          surface: contextoRelay.surface || null,
          surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
          paneId: contextoRelay.paneId || null,
          channelId: contextoRelay.channelId || null,
          mode: contextoRelay.mode || null,
          conversacion: location.pathname,
        },
      }, 20000).catch(() => {});
    };

    const controlarAutoContinue = async (action, options = {}) => {
      try {
        return await puente.pedir({
          type: 'VIGILIA_AUTO_CONTINUE_CDP',
          action: String(action || 'status'),
          enabled: options.enabled === true,
          prompt: String(options.prompt || ''),
          origen: {
            sitio: location.hostname,
            driver: driver.id,
            href: location.href,
            surface: contextoRelay.surface || null,
            surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
            paneId: contextoRelay.paneId || null,
            channelId: contextoRelay.channelId || null,
            mode: contextoRelay.mode || null,
            conversacion: location.pathname,
          },
        }, 20000);
      } catch (error) {
        return { ok: false, error: error?.message || String(error) };
      }
    };

    ciclo = globalThis.__vigiliaCiclo.crear({
      driver,
      sensor: globalThis.__vigiliaSensor,
      lector,
      validar: globalThis.__vigiliaValidar.validar,
      escritor,
      cliente,
      memoria,
      bitacora,
      conversacion: () => location.pathname,
      tope,
      pausa,
      // FULL-CDP: el ciclo MAIN conserva APIs manuales/transicionales, pero no
      // instala sensor ni rescate DOM. La detección/ejecución automática vive
      // exclusivamente en el supervisor de background.
      autoridad: 'cdp_authoritative',
    });

    // Trigger-only: Aurora permanece dormida hasta un submit real. El evento
    // de usuario sólo despierta el ciclo; la confirmación de generación y toda
    // la lectura/entrega posterior se hacen por CDP en background. Capturamos
    // los ids PRE-submit para que una respuesta muy corta no pueda convertirse
    // accidentalmente en el baseline del watcher.
    let cdpTriggerEnCurso = false;
    let generacionSeq = 0;
    let ultimoSubmitEn = 0;

    const baselineAntesDeSubmit = () => {
      const turnos = Array.from(driver.turnosDelModelo?.() || []);
      const ids = turnos.map(turno => String(driver.idTurno?.(turno) || '')).filter(Boolean);
      return {
        captured: true,
        turnId: ids.at(-1) || '',
        turnIds: ids.slice(-200),
      };
    };

    const activarCicloTrasSubmit = async (motivo, baseline) => {
      if (cdpTriggerEnCurso || pausa.activa) return;
      cdpTriggerEnCurso = true;
      try {
        const generationId = `provider-generation-${Date.now()}-${++generacionSeq}`;
        const watch = await cliente.vigilar({
          id: generationId,
          iniciadoEn: Date.now(),
          conversacion: location.pathname,
          baselineCaptured: baseline?.captured === true,
          baselineTurnId: String(baseline?.turnId || ''),
          baselineTurnIds: Array.isArray(baseline?.turnIds) ? baseline.turnIds : [],
          baselineFingerprint: '',
        });
        log('cdp_watch_trigger', {
          generationId, motivo, owned: watch?.owned === true, reused: watch?.reused === true,
          offline: watch?.offline === true, error: watch?.error || null,
        });
      } catch (error) {
        log('cdp_watch_trigger_failed', { motivo, error: error?.message || String(error) });
      } finally {
        cdpTriggerEnCurso = false;
      }
    };

    const contiene = (raiz, target) => Boolean(raiz && target && (raiz === target || raiz.contains?.(target)));
    const esEditable = nodo => Boolean(nodo?.isContentEditable || /^(textarea|input)$/i.test(nodo?.tagName || ''));
    const ultimoIgnorado = new Map();
    const ignorar = (razon, evento) => {
      const ahora = Date.now();
      if (ahora - (ultimoIgnorado.get(razon) || 0) < 2000) return;
      ultimoIgnorado.set(razon, ahora);
      bitacora.anotar('arranque', 'envio_ignorado', {
        razon,
        tipo: evento?.type || '',
        tecla: evento?.key || '',
        confiable: evento?.isTrusted === true,
        objetivo: String(evento?.target?.tagName || '').toLowerCase(),
      });
    };
    const motivoDeEnvio = evento => {
      if (evento?.type === 'keydown') {
        return evento.key === 'Enter' && !evento.shiftKey && !evento.isComposing ? 'composer_enter' : '';
      }
      return { click: 'send_click', submit: 'form_submit' }[evento?.type] || '';
    };
    const alIntentoEnvio = evento => {
      const motivo = motivoDeEnvio(evento);
      if (!motivo) return;
      const composer = driver.composer?.();
      const editor = driver.editorVisible?.();
      const enviar = driver.botonEnviar?.();
      const objetivo = evento.target;
      const apuntaAlEnvio = contiene(composer, objetivo) || contiene(editor, objetivo) || contiene(enviar, objetivo);
      if (evento.isTrusted !== true) {
        if (apuntaAlEnvio) ignorar('no_confiable', evento);
        return;
      }
      if (pausa.activa) {
        if (apuntaAlEnvio) ignorar('pausa_activa', evento);
        return;
      }
      if (!composer) {
        if (motivo === 'composer_enter' && esEditable(objetivo)) ignorar('sin_composer', evento);
        return;
      }
      if (motivo === 'composer_enter') {
        if (!contiene(composer, objetivo) && !contiene(editor, objetivo)) {
          if (esEditable(objetivo)) ignorar('enter_fuera_del_composer', evento);
          return;
        }
      } else if (motivo === 'send_click') {
        if (!contiene(enviar, objetivo)) return;
      } else {
        const form = composer.closest?.('form');
        if (form && objetivo !== form && !objetivo?.contains?.(composer)) return;
      }

      const ahora = Date.now();
      // Un click/Enter puede producir también submit. Es el mismo ciclo, no dos.
      if (ahora - ultimoSubmitEn < 1200) return;
      ultimoSubmitEn = ahora;
      const baseline = baselineAntesDeSubmit();
      void activarCicloTrasSubmit(motivo, baseline);
    };

    log('listo', {
      driver: driver.id, sitio: location.hostname, autoridad: 'cdp_authoritative', triggerOnly: true,
    });

    const alSalir = () => bitacora.guardar();
    const alStopTurnRequest = async evento => {
      const data = evento?.data;
      if (data?.type !== 'AURORA_VIGILIA_STOP_TURN_REQUEST') return;
      // Sólo invalida el turno actual de ESTA página/frame. No marca la sesión
      // como detenida: el siguiente submit puede volver a activar Aurora.
      const result = await puente.pedir({
        type: 'AURORA_TURN_STOP_CDP',
        reason: 'user_stop_turn',
        requestId: String(data.requestId || ''),
        origen: {
          sitio: location.hostname,
          driver: driver.id,
          href: location.href,
          surface: contextoRelay.surface || null,
          surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
          paneId: contextoRelay.paneId || null,
          channelId: contextoRelay.channelId || null,
          mode: contextoRelay.mode || null,
          conversacion: location.pathname,
        },
      }, 20000).catch(error => ({ ok: false, error: error?.message || String(error) }));
      const ok = result?.ok === true;
      bitacora.anotar('ciclo', ok ? 'turno_aurora_detenido' : 'stop_turn_cdp_fallo', {
        error: result?.error || '', epoch: result?.epoch || null,
      });
      window.postMessage({
        type: 'AURORA_VIGILIA_STOP_TURN_ACK', nonce: data.nonce, ok,
        turnScoped: true, error: result?.error || '',
      }, '*');
    };
    const alStopRequest = async evento => {
      const data = evento?.data;
      if (data?.type !== 'AURORA_VIGILIA_STOP_REQUEST') return;
      // Kill-switch real por sesión. Background incrementa el epoch antes de
      // abortar, cancela Ask/tools/multipart/watchers, detiene generación y
      // suelta el lease CDP. Ningún callback viejo puede volver a entregar.
      const result = await puente.pedir({
        type: 'AURORA_SESSION_STOP_CDP',
        reason: 'user_stop',
        origen: {
          sitio: location.hostname,
          driver: driver.id,
          href: location.href,
          surface: contextoRelay.surface || null,
          surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
          paneId: contextoRelay.paneId || null,
          channelId: contextoRelay.channelId || null,
          mode: contextoRelay.mode || null,
          conversacion: location.pathname,
        },
      }, 20000).catch(error => ({ ok: false, error: error?.message || String(error) }));
      const ok = result?.ok === true;
      if (ok) {
        pausa.activa = true;
        try { document.documentElement.dataset.auroraVigiliaActive = '0'; } catch (_) {}
      }
      bitacora.anotar('ciclo', ok ? 'aurora_detenida' : 'stop_cdp_fallo', {
        error: result?.error || '', epoch: result?.epoch || null,
      });
      window.postMessage({
        type: 'AURORA_VIGILIA_STOP_ACK', nonce: data.nonce, ok, error: result?.error || '',
      }, '*');
    };
    const alSteering = async evento => {
      const data = evento?.data;
      if (data?.type !== 'AURORA_VIGILIA_STEERING') return;
      if (data.action === 'cancel_steering') {
        const result = await puente.pedir({
          type: 'VIGILIA_STEERING_CANCEL_CDP',
          origen: {
            sitio: location.hostname,
            driver: driver.id,
            href: location.href,
            surface: contextoRelay.surface || null,
            surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
            paneId: contextoRelay.paneId || null,
            channelId: contextoRelay.channelId || null,
            mode: contextoRelay.mode || null,
            conversacion: location.pathname,
          },
        }, 20000);
        const ok = result?.ok === true;
        bitacora.anotar('escritor', ok ? 'steering_cancelled' : 'steering_cancel_failed');
        window.postMessage({
          type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce, ok,
          mode: result?.mode || 'preserve', chars: 0, queuedChars: 0,
          error: result?.error || '',
        }, '*');
        return;
      }
      if (typeof data.action === 'string' && data.action.startsWith('steering_prompts_')) {
        let result;
        try {
          result = await puente.pedir({
            type: 'VIGILIA_STEERING_PROMPTS_CDP',
            action: data.action.slice('steering_prompts_'.length),
            id: data.id || null,
            nombre: data.nombre || null,
            contenido: data.contenido || null,
            categoria: data.categoria || null,
            prompts: data.prompts || null,
          }, 20000);
        } catch (error) {
          result = { ok: false, error: error?.message || String(error) };
        }
        window.postMessage({
          type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce,
          ...(result && typeof result === 'object' ? result : {}),
          ok: result?.ok === true, error: result?.error || '',
        }, '*');
        return;
      }
      if (data.action === 'message_timing_get' || data.action === 'message_timing_set') {
        let result;
        try {
          result = await puente.pedir({
            type: 'VIGILIA_MSG_TIMING_CDP',
            action: data.action === 'message_timing_set' ? 'set' : 'get',
            config: data.config || null,
            origen: {
              sitio: location.hostname,
              driver: driver.id,
              href: location.href,
              surface: contextoRelay.surface || null,
              surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
              paneId: contextoRelay.paneId || null,
              channelId: contextoRelay.channelId || null,
              mode: contextoRelay.mode || null,
              conversacion: location.pathname,
            },
          }, 15000);
        } catch (error) {
          result = { ok: false, error: error?.message || String(error) };
        }
        window.postMessage({
          type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce,
          ok: result?.ok === true, global: result?.global || null,
          tab: result?.tab || null, error: result?.error || '',
        }, '*');
        return;
      }
      if (data.action === 'ensure_watch') {
        asegurarWatchAutomatico({
          baselineTurnIds: Array.isArray(data.baselineTurnIds) ? data.baselineTurnIds : [],
          baselineTurnId: String(data.baselineTurnId || ''),
        });
        return;
      }
      if (data.action === 'reprocess_last_tool') {
        // Si el ciclo está en modo manual esperando aprobación, desbloquearlo
        // antes de reprocesar. Esto permite que Reprocesar funcione tanto como
        // aprobación manual (modo Manual) como reproceso normal.
        try {
          await puente.pedir({ type: 'VIGILIA_MANUAL_APPROVE_CDP' });
        } catch (_) { /* no hay aprobación pendiente, continuar normalmente */ }
        const result = await reprocesarUltimaTool();
        bitacora.anotar('escritor', result.ok ? 'steering_replay_queued' : 'steering_replay_failed', {
          error: result.error || '',
        });
        window.postMessage({
          type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce, ok: result.ok,
          repairFeedbackDelivered: result.repairFeedbackDelivered === true,
          replayErrorDelivered: result.replayErrorDelivered === true,
          tool: result.tool || null,
          error: result.error || '',
        }, '*');
        return;
      }
      if (data.action === 'auto_continue_toggle'
          || data.action === 'auto_continue_configure'
          || data.action === 'auto_continue_status') {
        const action = data.action === 'auto_continue_toggle' ? 'toggle'
          : data.action === 'auto_continue_configure' ? 'configure' : 'status';
        const result = await controlarAutoContinue(action, {
          enabled: data.enabled === true,
          prompt: data.prompt,
        });
        bitacora.anotar('ciclo', result?.ok ? 'auto_continue_updated' : 'auto_continue_failed', {
          active: result?.active === true, error: result?.error || '',
        });
        window.postMessage({
          type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce,
          ok: result?.ok === true, active: result?.active === true,
          prompt: result?.prompt || '', error: result?.error || '',
        }, '*');
        return;
      }
      if (data.action === 'pause_next_tool') {
        const result = await puente.pedir({
          type: 'VIGILIA_PAUSE_CDP',
          origen: {
            sitio: location.hostname,
            driver: driver.id,
            href: location.href,
            surface: contextoRelay.surface || null,
            surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
            paneId: contextoRelay.paneId || null,
            channelId: contextoRelay.channelId || null,
            mode: contextoRelay.mode || null,
            conversacion: location.pathname,
          },
        }, 20000);
        pausa.activa = result?.ok === true;
        bitacora.anotar('ciclo', result?.ok ? 'steering_pause_on' : 'steering_pause_failed');
        window.postMessage({
          type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce, ok: result?.ok === true,
          mode: 'paused', chars: 0, queuedChars: 0,
          error: result?.error || '',
        }, '*');
        return;
      }
      if (data.action === 'resume_tool') {
        const result = await puente.pedir({
          type: 'VIGILIA_RESUME_CDP',
          origen: {
            sitio: location.hostname,
            driver: driver.id,
            href: location.href,
            surface: contextoRelay.surface || null,
            surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
            paneId: contextoRelay.paneId || null,
            channelId: contextoRelay.channelId || null,
            mode: contextoRelay.mode || null,
            conversacion: location.pathname,
          },
        }, 20000);
        pausa.activa = !(result?.ok === true);
        bitacora.anotar('ciclo', result?.ok ? 'steering_pause_off' : 'steering_resume_failed');
        window.postMessage({
          type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce, ok: result?.ok === true,
          mode: 'resume', chars: 0, queuedChars: 0,
          error: result?.error || '',
        }, '*');
        return;
      }
      if (data.action === 'stop_generation') {
        const result = await puente.pedir({
          type: 'VIGILIA_STOP_GENERATION_CDP',
          origen: {
            sitio: location.hostname,
            driver: driver.id,
            href: location.href,
            surface: contextoRelay.surface || null,
            surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
            paneId: contextoRelay.paneId || null,
            channelId: contextoRelay.channelId || null,
            mode: contextoRelay.mode || null,
            conversacion: location.pathname,
          },
        }, 20000);
        const ok = result?.ok === true;
        bitacora.anotar('ciclo', ok ? 'steering_stop_gen' : 'steering_stop_sin_boton');
        window.postMessage({
          type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce, ok,
          error: result?.error || '',
        }, '*');
        return;
      }
      if (data.action === 'get_steering') {
        const result = await puente.pedir({
          type: 'VIGILIA_STEERING_GET_CDP',
          origen: {
            sitio: location.hostname,
            driver: driver.id,
            href: location.href,
            surface: contextoRelay.surface || null,
            surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
            paneId: contextoRelay.paneId || null,
            channelId: contextoRelay.channelId || null,
            mode: contextoRelay.mode || null,
            conversacion: location.pathname,
          },
        }, 20000);
        window.postMessage({
          type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce, ok: result?.ok !== false,
          queuedText: result?.queuedText || '',
          queuedChars: result?.queuedChars || 0,
          mode: result?.mode || 'preserve',
          error: result?.error || '',
        }, '*');
        return;
      }
      if (data.action === 'replace_steering') {
        const textoDirecto = String(data.text || '').trim();
        if (!textoDirecto) {
          window.postMessage({ type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce, ok: false, error: 'Escribe una indicación primero' }, '*');
          return;
        }
        const result = await puente.pedir({
          type: 'VIGILIA_STEERING_SET_CDP',
          action: 'replace',
          text: textoDirecto,
          origen: {
            sitio: location.hostname,
            driver: driver.id,
            href: location.href,
            surface: contextoRelay.surface || null,
            surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
            paneId: contextoRelay.paneId || null,
            channelId: contextoRelay.channelId || null,
            mode: contextoRelay.mode || null,
            conversacion: location.pathname,
          },
        }, 20000);
        const ok = result?.ok === true;
        bitacora.anotar('escritor', ok ? 'steering_replaced' : 'steering_replace_failed', {
          chars: textoDirecto.length, error: result?.error || '',
        });
        window.postMessage({
          type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce, ok,
          mode: result?.mode || 'next_tool', chars: result?.chars || textoDirecto.length,
          queuedChars: result?.queuedChars || textoDirecto.length, error: result?.error || '',
        }, '*');
        return;
      }
      if (data.action === 'send_quick_prompt') {
        const texto = String(data.text || '').trim();
        if (!texto) {
          window.postMessage({ type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce, ok: false, error: 'Prompt vacío' }, '*');
          return;
        }
        const result = await puente.pedir({
          type: 'VIGILIA_QUICK_PROMPT_CDP',
          id: `quick-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          text: texto,
          origen: {
            sitio: location.hostname,
            driver: driver.id,
            href: location.href,
            surface: contextoRelay.surface || null,
            surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
            paneId: contextoRelay.paneId || null,
            channelId: contextoRelay.channelId || null,
            mode: contextoRelay.mode || null,
            conversacion: location.pathname,
          },
        }, 120000);
        const ok = result?.ok === true;
        bitacora.anotar('escritor', ok ? 'quick_prompt_sent' : 'quick_prompt_failed', {
          chars: texto.length, error: result?.error || '',
        });
        window.postMessage({
          type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce, ok,
          error: result?.error || '',
        }, '*');
        return;
      }
      if (data.action === 'attach_next_tool') {
        const textoDirecto = String(data.text || '').trim();
        if (!textoDirecto) {
          window.postMessage({
            type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce,
            ok: false, error: 'Escribe una indicación primero',
          }, '*');
          return;
        }
        const result = await puente.pedir({
          type: 'VIGILIA_STEERING_SET_CDP',
          action: 'attach',
          text: textoDirecto,
          origen: {
            sitio: location.hostname,
            driver: driver.id,
            href: location.href,
            surface: contextoRelay.surface || null,
            surfaceInstanceId: contextoRelay.surfaceInstanceId || null,
            paneId: contextoRelay.paneId || null,
            channelId: contextoRelay.channelId || null,
            mode: contextoRelay.mode || null,
            conversacion: location.pathname,
          },
        }, 20000);
        const ok = result?.ok === true;
        bitacora.anotar('escritor', ok ? 'steering_queued' : 'steering_queue_failed', {
          chars: textoDirecto.length, error: result?.error || '',
        });
        window.postMessage({
          type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce, ok,
          mode: result?.mode || 'next_tool', chars: result?.chars || textoDirecto.length,
          queuedChars: result?.queuedChars || textoDirecto.length, error: result?.error || '',
        }, '*');
        return;
      }
      const ok = escritor.configurarModo?.(data.mode) === true;
      bitacora.anotar('escritor', ok ? 'steering_mode' : 'steering_invalid', { mode: data.mode });
      window.postMessage({ type: 'AURORA_VIGILIA_STEERING_ACK', nonce: data.nonce, ok, mode: data.mode }, '*');
    };
    window.addEventListener('pagehide', alSalir, { once: true });
    document.addEventListener('click', alIntentoEnvio, true);
    document.addEventListener('keydown', alIntentoEnvio, true);
    document.addEventListener('submit', alIntentoEnvio, true);
    window.addEventListener('message', alSteering);
    window.addEventListener('message', alStopTurnRequest);
    window.addEventListener('message', alStopRequest);

    globalThis.__vigilia = {
      driver: driver.id,
      bitacora,
      entregas: () => ciclo.entregas(),
      rescatar: () => ciclo.rescatar(),
      multipartePendiente: () => escritor.multipartePendiente?.() || null,
      steeringMode: () => escritor.modoBorrador?.() || 'preserve',
      setSteeringMode: mode => escritor.configurarModo?.(mode) === true,
      log: () => console.log(bitacora.resumen()),
      dispose() {
        ciclo.dispose();
        window.removeEventListener('pagehide', alSalir);
        document.removeEventListener('click', alIntentoEnvio, true);
        document.removeEventListener('keydown', alIntentoEnvio, true);
        document.removeEventListener('submit', alIntentoEnvio, true);
        window.removeEventListener('message', alSteering);
        window.removeEventListener('message', alStopTurnRequest);
        window.removeEventListener('message', alStopRequest);
        bitacora.guardar();
        globalThis.__vigilia = null;
      },
    };

    return { ok: true, driver: driver.id };
  }

  globalThis.__vigiliaArranque = { version: 5, arrancar };
})();
