(() => {
  'use strict';

  // Diagnóstico temporal (Bug 1/2): trazar requestId/turno/frame en cada
  // etapa para encontrar dónde 1 turno se convierte en contenido duplicado.
  // No cambia ninguna lógica de dedupe.
  const vtrace = (paso, datos = {}) => {
    try {
      console.log('[VTRACE]', paso, {
        ...datos,
        top: typeof window !== 'undefined' ? window.top === window : null,
        href: typeof location !== 'undefined' ? location.href : null,
        ts: Date.now(),
      });
    } catch (_) {}
  };

  const CONTINUACION = '[Vesper: continue the original task. Fix the JSON and '
    + 'emit the tool again as the last ```json block of the VISIBLE message.]';

  // Flag en el DOM compartido (no un global de MAIN) para que el indicador
  // visual, que corre en ISOLATED world, pueda saber si Vigilia está
  // trabajando ahora mismo sin poder leer __vigiliaCiclo directamente.
  function marcarActividad(activo) {
    try {
      if (typeof document !== 'undefined' && document.documentElement) {
        document.documentElement.dataset.vesperVigiliaActive = activo ? '1' : '0';
      }
    } catch (_) {}
  }

  function crearCiclo({
    driver, sensor, lector, validar, escritor, cliente, memoria, bitacora,
    conversacion = () => location.pathname,
    tope = Infinity,
    pausa = null,
    autoridad = 'legacy_dom',
  }) {
    const log = bitacora?.para('ciclo') || (() => {});
    const cdpAuthoritative = autoridad === 'cdp_authoritative';
    let ultimoTurnoProcesado = null;
    let ultimaSolicitudProcesada = null;
    let entregas = 0;
    let ocupado = false;
    let cicloActual = null;
    let cancelarEsperaTurno = null;
    let deuda = null;

    function actualizarActividadPorIdle() {
      const pendiente = Boolean(deuda) || Boolean(escritor.multipartePendiente?.());
      marcarActividad(pendiente);
    }

    function alEmpezar(ciclo = {}) {
      marcarActividad(false);
      cerrarRescate();
      cancelarEsperaTurno?.('empezó otro ciclo');
      cancelarEsperaTurno = null;
      const marcaLector = lector.iniciarCiclo?.(ciclo) || null;
      let baselineFingerprint = '';
      try {
        const baselineText = marcaLector?.ultimoNodo
          ? lector.extraerTexto(marcaLector.ultimoNodo)?.texto || ''
          : '';
        // Debe usar exactamente el mismo material que tool_snapshot en el
        // background: para una tool válida, el JSON bruto; para una respuesta
        // normal, el texto completo. Si se hasheara siempre el texto visible,
        // el mismo turno parecería distinto sólo porque CDP prioriza `bruto`.
        const baselineHallazgo = validar(baselineText);
        const baselineMaterial = baselineHallazgo?.ok
          ? baselineHallazgo.bruto
          : baselineText;
        baselineFingerprint = cliente.huella?.(baselineMaterial) || '';
      } catch (_) {}
      const cdpWatch = {
        settled: false, result: null,
        promise: Promise.resolve(cliente.vigilar?.({
          ...ciclo,
          conversacion: conversacion(),
          baselineTurnId: marcaLector?.ultimoId || '',
          baselineTurnIds: marcaLector?.ids ? [...marcaLector.ids] : [],
          baselineFingerprint,
        }) || { ok: false, owned: false }),
      };
      cdpWatch.promise.then(result => {
        cdpWatch.settled = true;
        cdpWatch.result = result;
        if (result?.offline === true) marcarActividad(false);
        else marcarActividad(true);
        log('cdp_watch', {
          ciclo: ciclo.id || null, owned: result?.owned === true,
          offline: result?.offline === true,
          error: result?.error || null,
        });
      }).catch(error => {
        cdpWatch.settled = true;
        cdpWatch.result = { ok: false, owned: false, error: error?.message || String(error) };
        marcarActividad(true);
      });
      cicloActual = {
        ...ciclo,
        marcaLector,
        cdpWatch,
      };
      log('empezo', {
        ciclo: cicloActual.id || null,
        entregaPendiente: Boolean(escritor.esperando?.()),
      });
    }

    function alCancelar(_driver, ciclo = {}, info = {}) {
      marcarActividad(false);
      cancelarEsperaTurno?.('turno cancelado por el usuario');
      cancelarEsperaTurno = null;
      const descartado = escritor.descartar('turno cancelado por el usuario');
      const multiparte = escritor.cancelarMultipart?.();
      cicloActual = null;
      log('cancelado', {
        estado: info.estado || 'USER_CANCELLED',
        ciclo: ciclo.id || null,
        motivo: info.motivo || 'stop manual del usuario',
        descartado: descartado ? descartado.texto.length : null,
        multiparte: multiparte ? `${multiparte.parte}/${multiparte.total}` : null,
      });
      bitacora?.guardar();
    }

    async function alTerminar(_driver, ciclo = {}) {
      vtrace('alTerminar_llamado', { cicloId: ciclo?.id || null, ocupado, entregas });
      if (ocupado) { log('ignorado', { motivo: 'ya hay una corrida en curso' }); return; }
      if (entregas >= tope) { log('ignorado', { motivo: 'tope alcanzado', tope }); return; }

      const actual = cicloActual?.id === ciclo.id
        ? cicloActual
        : { ...ciclo, marcaLector: lector.iniciarCiclo?.(ciclo) || null };
      cicloActual = null;
      ocupado = true;
      marcarActividad(true);
      try {
        let cdp = actual.cdpWatch?.result || null;
        if (!cdp && actual.cdpWatch?.promise) {
          cdp = await Promise.race([
            actual.cdpWatch.promise,
            new Promise(resolve => globalThis.setTimeout?.(() => resolve(null), 1600)),
          ]);
        }
        if (cdp?.owned === true) {
          log('delegado_cdp', { ciclo: actual.id || null, provider: cdp.provider || driver.id });
          return;
        }
        if (cdp?.offline === true) {
          log('vesper_offline', { ciclo: actual.id || null });
          return;
        }
        if (cdpAuthoritative) {
          log('dom_fallback_omitido', { ciclo: actual.id || null, motivo: 'cdp_authoritative' });
          return;
        }
        await unaVuelta(actual);
      } finally { ocupado = false; actualizarActividadPorIdle(); bitacora?.guardar(); }
    }

    async function unaVuelta(ciclo) {
      vtrace('unaVuelta_llamada', { cicloId: ciclo?.id || null, ocupado, hayDeuda: Boolean(deuda) });
      if (deuda && ciclo?.replay !== true) {
        const cobrada = await escritor.escribir(deuda.texto,
          { id: deuda.id, tool: deuda.tool });
        log('deuda', {
          id: deuda.id, tool: deuda.tool, entregada: Boolean(cobrada),
          motivoOriginal: deuda.motivo,
        });
        if (!cobrada) return;
        deuda = null;
        return;
      }

      let leido = ciclo?.turnoRescate
        ? { turno: ciclo.turnoRescate, motivo: 'rescate dirigido', ...lector.extraerTexto(ciclo.turnoRescate) }
        : lector.leer(ultimoTurnoProcesado, ciclo?.marcaLector);
      if (!leido.turno && ciclo?.marcaLector && lector.esperarTurno) {
        log('esperando_turno', { ciclo: ciclo?.id || null, motivo: leido.motivo });
        const espera = lector.esperarTurno(ciclo.marcaLector);
        cancelarEsperaTurno = espera.cancelar;
        const elegido = await espera.promesa;
        cancelarEsperaTurno = null;
        if (elegido.turno) {
          leido = { ...elegido, ...lector.extraerTexto(elegido.turno) };
        } else {
          leido = { ...elegido, texto: '', zona: null };
        }
      }
      if (!leido.turno) {
        log('sin_turno', { motivo: leido.motivo });
        return;
      }
      log('leido', { ciclo: ciclo?.id || null, zona: leido.zona, chars: leido.texto.length, desplegados: leido.desplegados });

      const avance = ciclo?.replay === true ? null : await escritor.continuarMultipart?.(leido.texto, {
        turnoId: driver.idTurno(leido.turno) || null,
      });
      if (avance?.handled) {
        log('multiparte', avance);
        if (avance.id && !avance.complete) {
          cliente.progreso?.(avance.id, 'multipart_waiting', {
            tool: avance.tool, parte: avance.parte, total: avance.total,
          }).catch?.(() => {});
        }
        marcarTurno(leido.turno);
        return;
      }

      let hallazgo = ciclo?.hallazgo || validar(leido.texto);
      const MAX_REINTENTOS_VACIO = 4;
      for (let intento = 0; intento < MAX_REINTENTOS_VACIO && !hallazgo.ok
          && !leido.texto.trim() && typeof globalThis.setTimeout === 'function'; intento++) {
        vtrace('lectura_incompleta', {
          turno: driver.idTurno(leido.turno) || null, zona: leido.zona, motivo: 'texto_vacio', intento,
        });
        await new Promise(resolve => globalThis.setTimeout(resolve, 150));
        const releido = lector.extraerTexto(leido.turno);
        leido = { ...leido, ...releido };
        hallazgo = validar(leido.texto);
        vtrace('lectura_reintentada', {
          turno: driver.idTurno(leido.turno) || null, zona: leido.zona, chars: leido.texto.length,
          resultado: hallazgo.ok ? 'tool_valida' : (hallazgo.error ? 'json_invalido' : 'sin_tool'), intento,
        });
      }
      // React/Angular pueden cerrar el stream antes de montar el último tramo
      // del code block, especialmente en tabs ocultas. Una sola espera de
      // 150 ms convertía esa carrera en un error permanente. Esta ventana es
      // acotada, existe sólo durante el OFF y no instala ningún watcher idle.
      const MAX_REINTENTOS_JSON = 6;
      for (let intento = 0; intento < MAX_REINTENTOS_JSON && !hallazgo.ok
          && hallazgo.error && typeof globalThis.setTimeout === 'function'; intento++) {
        vtrace('lectura_incompleta', {
          turno: driver.idTurno(leido.turno) || null, zona: leido.zona,
          chars: leido.texto.length, motivo: 'json_invalido', intento,
        });
        await new Promise(resolve => globalThis.setTimeout(resolve, 150));
        const releido = lector.extraerTexto(leido.turno);
        const reintento = validar(releido.texto);
        leido = { ...leido, ...releido };
        hallazgo = reintento;
        vtrace('lectura_reintentada', {
          turno: driver.idTurno(leido.turno) || null, zona: releido.zona,
          chars: releido.texto.length,
          resultado: reintento.ok ? 'tool_valida' : (reintento.error ? 'json_invalido' : 'sin_tool'),
          intento,
        });
        if (reintento.ok || !reintento.error) {
          log('tool_invalida_reintento', {
            motivo: reintento.ok ? 'se estabilizó en un tool válido' : 'ya no parece una tool',
            intento,
          });
          break;
        }
      }
      if (!hallazgo.ok) {
        if (hallazgo.error) {
          log('tool_invalida', { error: hallazgo.error });
          // A disco: la bitácora local muere en localStorage y por pestaña, así
          // que sin esto un patrón de fallos sólo se ve si alguien lo pega en
          // el chat. Se anota el bruto y la respuesta juntos — el par es lo que
          // explica por qué el modelo reintenta mal.
          cliente.incidencia?.({
            clase: 'json_invalido',
            respuesta: hallazgo.error,
            bruto: hallazgo.bruto || leido.texto,
            conversacion: conversacion(),
            turno: driver.idTurno(leido.turno) || '',
          });
          marcarTurno(leido.turno);
          await escritor.escribir(`[tool-request ERROR]
${hallazgo.error}

${CONTINUACION}`);
          return;
        }
        const steering = await escritor.enviarAlTerminar?.();
        log('sin_tool', { chars: leido.texto.length, steering: steering || null });
        marcarTurno(leido.turno);
        return;
      }
      log('tool', { tool: hallazgo.tool, zona: leido.zona, reparado: hallazgo.reparado || null });
      vtrace('lector_validado', {
        turno: driver.idTurno(leido.turno) || null, zona: leido.zona,
        chars: leido.texto.length, tool: hallazgo.tool,
        // Si se auto-cerró, queda registrado con qué: una tool de lectura
        // ejecutada nunca debe ser invisible en la bitácora.
        reparado: hallazgo.reparado || null,
        bruto: hallazgo.bruto,
      });

      // Auto-cerrar y callarse deja al modelo repitiendo el mismo error toda la
      // sesión: le llega el resultado, cree que su JSON estaba bien y vuelve a
      // olvidar el cierre. El aviso viaja pegado al resultado — no cuesta un
      // turno extra y le dice exactamente qué le faltó.
      // La reparación también se anota: es un fallo que no se ve en el chat
      // porque la tool igual corrió. Sin registrarlo, un modelo que cierra mal
      // siempre parecería estar sano.
      if (hallazgo.reparado) {
        cliente.incidencia?.({
          clase: 'reparado', tool: hallazgo.tool, reparado: hallazgo.reparado,
          respuesta: hallazgo.repairKind === 'bare_json'
            ? 'tool rescatada desde JSON sin bloque cercado'
            : hallazgo.repairKind === 'unlabeled_fence'
              ? 'tool rescatada desde un bloque sin etiqueta json'
            : hallazgo.repairKind === 'standalone_merge+structural_closers'
            ? `standalone tools fusionadas y cierres reparados: ${hallazgo.reparado}`
            : hallazgo.repairKind === 'standalone_merge'
              ? `standalone tools fusionadas en ${hallazgo.reparado}`
              : hallazgo.repairKind === 'batch_kept_amongst_loose'
                ? `batch válido ejecutado, ${hallazgo.reparado}`
                : `auto-cerrado con "${hallazgo.reparado}"`,
          bruto: hallazgo.bruto,
          conversacion: conversacion(),
          turno: driver.idTurno(leido.turno) || '',
        });
      }
      if (hallazgo.fakeThinkingRescued) {
        cliente.incidencia?.({
          clase: 'fake_thinking_rescued', tool: hallazgo.tool,
          respuesta: 'respuesta/tool rescatada de thinking transitorio de ChatGPT',
          bruto: hallazgo.bruto,
          conversacion: conversacion(),
          turno: driver.idTurno(leido.turno) || '',
        });
      }
      const avisoPensamientoFalso = hallazgo.fakeThinkingRescued
        ? '[🟠 Vesper extension message: WARNING] ChatGPT placed the actual response or tool request inside transient thinking instead of the visible assistant message. '
          + 'Vesper rescued, validated, and processed it so the work was not lost. '
          + 'Next time, write the tool request in the VISIBLE assistant message and put the complete request inside a fenced ```json block.\n\n'
        : '';
      const avisoReparo = avisoPensamientoFalso + (hallazgo.repairKind === 'bare_json'
        ? '[🟠 Vesper extension message: WARNING] Your tool request was bare JSON, not inside a fenced ```json block. '
          + 'Vesper rescued and ran it only after strict JSON and tool-contract validation. '
          + 'Next time, emit the complete request inside a fenced ```json block.\n\n'
        : hallazgo.repairKind === 'unlabeled_fence'
        ? '[🟠 Vesper extension message: WARNING] Your tool request was inside an unlabeled code block, '
          + 'not a ```json block. Vesper rescued and ran it only after strict JSON and tool-contract validation. '
          + 'Next time, emit the complete request inside a fenced ```json block.\n\n'
        : hallazgo.repairKind === 'standalone_merge+structural_closers'
        ? `[tool-request FIXED] Multiple standalone tool requests were detected. Vesper repaired missing `
          + `closing delimiter(s) in ${hallazgo.tools?.length || ''} of them, merged them into a single `
          + `multi_tool batch (${hallazgo.mode || 'sequence'}), and ran all of them. `
          + `Emit complete JSON inside multi_tool directly next time.\n\n`
        : hallazgo.repairKind === 'standalone_merge'
          ? `[tool-request FIXED] Multiple standalone tool requests were detected. Vesper merged them into a single `
            + `multi_tool batch (${hallazgo.mode || 'sequence'}) and ran all ${hallazgo.tools?.length || ''} of them. `
            + `Emit multi_tool directly next time.\n\n`
          : hallazgo.repairKind === 'batch_kept_amongst_loose'
          ? `[tool-request FIXED] Your message had one valid multi_tool batch plus loose tool blocks around it. `
            + `Vesper ran the batch (${hallazgo.mode || 'parallel'} · ${hallazgo.tools?.length || ''} tools) and ignored `
            + `the loose blocks. Emit ONLY the multi_tool object next time.\n\n`
          : hallazgo.repairKind === 'literal_control_chars'
          ? `[tool-request FIXED] Your JSON had raw control characters (line breaks, tabs) inside a string value. `
            + `JSON does not allow unescaped control characters inside strings. Write the escape instead — `
            + `\\n for a line break, \\t for a tab — inside fenced \`\`\`json blocks. `
            + `The tool ran with the original payload unchanged.\n\n`
          : hallazgo.repairKind === 'trailing_commas'
          ? `[tool-request FIXED] Your JSON had trailing comma(s) before a closing \`}\` or \`]\`. `
            + `JSON does not allow a comma before the closer. Remove the last comma and re-emit. `
            + `The tool ran with the original payload unchanged.\n\n`
          : hallazgo.repairKind === 'literal_control_chars+trailing_commas'
          ? `[tool-request FIXED] Your JSON had raw control characters (line breaks, tabs) inside a string `
            + `AND trailing comma(s) before a closer. Escape the control characters (\\n, \\t) and remove `
            + `the last comma. The tool ran with the original payload unchanged.\n\n`
          : hallazgo.reparado
            ? `[tool-request FIXED] Your JSON was missing closing delimiter(s) "${hallazgo.reparado}". `
              + `Vesper inserted only the missing delimiter(s) after confirming every string/value was complete `
              + `and the repaired request passed strict JSON and tool-contract validation. The tool ran with the `
              + `original payload unchanged. Emit complete JSON next time.\n\n`
            : '');

      const conv = conversacion();
      const turnoId = driver.idTurno(leido.turno) || '';
      const anclaTurno = ciclo?.replayNonce
        ? (turnoId || 'sin-turno') + '::replay::' + ciclo.replayNonce
        : turnoId;
      const id = cliente.idPara(hallazgo, {
        conversacion: conv, ciclo: ciclo?.id,
        turno: anclaTurno,
      });
      vtrace('id_calculado', { id, conv, cicloId: ciclo?.id || null });
      if (!memoria.sePuedeEjecutar(id)) {
        log('ya_ejecutada', { id, estado: memoria.estado(id) });
        vtrace('ya_ejecutada', { id, estado: memoria.estado(id) });
        marcarTurno(leido.turno, hallazgo.bruto);
        return;
      }

      memoria.marcar(id, 'ejecutando', { tool: hallazgo.tool });
      if (ciclo?.replay !== true) marcarTurno(leido.turno, hallazgo.bruto);

      if (pausa?.activa) {
        memoria.marcar(id, 'pausado', { tool: hallazgo.tool });
        log('pausado', { id, tool: hallazgo.tool, nota: 'pausa activa: no se ejecuta' });
        await escritor.escribir(`[Vesper: pausado por usuario]\n${CONTINUACION}`);
        return;
      }
      const r = await cliente.ejecutar(hallazgo, { conversacion: conv, ciclo: ciclo?.id, id });
      // Doble llave con el corte de background.js: un resultado con imagen no
      // puede darse por entregado acá, porque más abajo está el único código
      // que sabe adjuntarla. Si alguna vez vuelve a llegar marcado como
      // entregado por CDP, se ignora la marca en vez de perder la captura.
      if (r.deliveredByCdp === true && !(r.isImage && r.image)) {
        entregas++;
        memoria.marcar(id, r.ok === false ? 'fallido' : 'entregado', {
          tool: hallazgo.tool, via: 'cdp', error: r.error || null,
        });
        cliente.confirmarEntrega?.(id).catch?.(() => {});
        log('entregado_cdp', {
          id, tool: hallazgo.tool, ok: r.ok !== false,
          via: r.cdpDelivery?.via || 'cdp',
        });
        return;
      }
      if (!r.ok) {
        const cancelado = r.kind === 'cancelled';
        const incierto = ['transporte', 'timeout', 'red'].includes(r.kind);
        const estado = cancelado ? 'cancelado' : (incierto ? 'ejecutando' : 'fallido');
        memoria.marcar(id, estado, { error: r.error });
        log('ejecucion_fallo', { kind: r.kind, error: r.error, estado });

        const detalle = r.error
          || (incierto
            ? 'the tool may have run; its output did not come back'
            : 'the request did not reach execution');
        await escritor.escribir(avisoReparo + (r.feedback
          || `[tool:${hallazgo.tool} ERROR · ${r.kind || 'unknown'}]
${detalle}

${CONTINUACION}`));
        return;
      }
      memoria.marcar(id, 'listo', { tool: hallazgo.tool });
      log('ejecutada', { kind: r.kind, chars: (r.feedback || '').length });

      const texto = avisoReparo + (r.feedback
        || `[tool:${hallazgo.tool} OK]
(no output)

${CONTINUACION}`);
      if (!r.feedback) log('resultado_vacio', { id, nota: 'se responde igual' });

      entregas++;
      cliente.progreso?.(id, 'delivering', { tool: hallazgo.tool }).catch?.(() => {});
      const imagenes = r.isImage && r.image ? [r.image] : undefined;
      vtrace('r_imagen_check', { isImage: r.isImage, tieneImage: Boolean(r.image) });
      const puesto = await escritor.escribir(texto, { id, tool: hallazgo.tool, imagenes });
      const multiparte = escritor.multipartePendiente?.();
      if (puesto && multiparte) {
        cliente.progreso?.(id, 'multipart_waiting', {
          tool: hallazgo.tool, parte: multiparte.parte, total: multiparte.total,
        }).catch?.(() => {});
      }
      if (!puesto) {
        const motivo = escritor.ultimoFallo?.() || 'no se pudo escribir';
        const phase = /adjuntos/i.test(motivo) ? 'blocked' : 'error';
        cliente.progreso?.(id, phase, { tool: hallazgo.tool, update: motivo }).catch?.(() => {});

        deuda = { id, tool: hallazgo.tool, texto, motivo };
        memoria.marcar(id, 'listo', { tool: hallazgo.tool, nota: 'pendiente de entrega' });
        log('no_se_pudo_escribir', { id, motivo, nota: 'queda en deuda, se reintenta' });
        return;
      }
    }

    function marcarTurno(turno, solicitud = null) {
      ultimoTurnoProcesado = driver.idTurno(turno) || ultimoTurnoProcesado;
      ultimaSolicitudProcesada = solicitud || null;
    }

    const inciertos = memoria.inciertos();
    if (inciertos.length) {
      log('inciertos_al_arrancar', {
        cuantos: inciertos.length,
        nota: 'quedaron ejecutando: no se relanzan',
      });
    }

    let ultimaRevisionQuieto = 0;
    const QUIETO_MIN_INTERVALO_MS = 800;
    // En modo CDP autoritativo el content script NO observa el DOM para decidir
    // cuándo nace/termina una generación. El supervisor de background es la
    // única autoridad automática de Vigilia. El sensor queda cargado sólo como
    // compatibilidad de código, pero no se instancia ni registra observers.
    const suscripcion = cdpAuthoritative
      ? { generando: () => false, armado: () => false, desarmar: () => 'cdp_authoritative', dispose() {} }
      : sensor.crear(driver, {
          alEmpezar, alTerminar, alCancelar,
          alIgnorar: info => log('ignorado', info),
          alQuieto: () => {
            const ahora = Date.now();
            if (ahora - ultimaRevisionQuieto < QUIETO_MIN_INTERVALO_MS) return;
            ultimaRevisionQuieto = ahora;
            if (!ocupado) rescatarPendiente();
          },
        });

    function rescatarPendiente() {
      // El rescate DOM también es autoridad automática: queda completamente
      // deshabilitado mientras background/CDP sea autoritativo.
      if (cdpAuthoritative) return false;
      if (ocupado) return false;
      // El rescate sólo cubre tools materializadas tarde o presentes antes de
      // arrancar Vigilia. Nunca debe leer/ejecutar durante streaming, aunque
      // el JSON ya parezca completo en el DOM.
      try {
        if (driver.estaGenerando?.()) {
          log('rescate_aplazado', { motivo: 'Stop sigue activo' });
          return false;
        }
      } catch (_) { return false; }

      let leido;
      try { leido = lector.leer(null); } catch (_) { return false; }
      if (!leido?.turno) return false;

      const hallazgo = validar(leido.texto);
      if (!hallazgo.ok) return false;

      const turno = driver.idTurno(leido.turno) || '';
      // Un rescate no es un escaneo del historial. Proveedores con listas
      // virtuales (DeepSeek, entre otros) desmontan y vuelven a montar turnos
      // antiguos al hacer scroll. Esos nodos parecen "nuevos" para un
      // MutationObserver, pero no pertenecen a la generación recién cerrada.
      //
      // Sólo se permite completar el MISMO turno que el ciclo real acaba de
      // leer. Así conservamos el caso legítimo: el botón Stop desapareció y el
      // JSON terminó de materializarse unos instantes después sobre ese turno.
      // Sin una identidad estable, o antes de observar un ciclo, es más seguro
      // no ejecutar nada automáticamente.
      const mismoTurno = Boolean(turno && ultimoTurnoProcesado
        && turno === ultimoTurnoProcesado);
      if (!mismoTurno) {
        log('rescate_ignorado_historial', {
          turno: turno || null,
          ultimoTurnoProcesado: ultimoTurnoProcesado || null,
        });
        return false;
      }
      // ChatGPT puede anunciar OFF cuando el placeholder del turno apenas
      // contiene ".." y montar el bloque JSON después sobre el MISMO nodo e
      // ID. No se debe descartar ese crecimiento; sólo se ignora la misma
      // solicitud exacta que ya fue procesada.
      if (hallazgo.bruto === ultimaSolicitudProcesada) return false;

      const conv = conversacion();
      const id = cliente.idPara(hallazgo, { conversacion: conv, ciclo: 'rescate', turno });
      if (!memoria.sePuedeEjecutar(id)) {
        log('rescate_ya_atendido', { id, estado: memoria.estado(id) });
        return true;
      }

      log('rescate', {
        tool: hallazgo.tool, zona: leido.zona,
        nota: 'tool emitida antes de que Vigilia estuviera escuchando',
      });
      ocupado = true;
      marcarActividad(true);
      unaVuelta({ id: 'rescate', marcaLector: null, turnoRescate: leido.turno })
        .catch(e => log('rescate_fallo', { error: String(e) }))
        .finally(() => { ocupado = false; actualizarActividadPorIdle(); bitacora?.guardar(); });
      return true;
    }

    let observadorRescate = null;
    const cerrarRescate = () => {
      try { observadorRescate?.disconnect?.(); } catch (_) {}
      observadorRescate = null;
    };
    const esRestauracionFria = typeof location !== 'undefined'
      && String(location.hash || '').includes('__vigilia_cold');
    const conversacionAlAbrirRescate = conversacion();
    const reanudarMultipartQuieto = async () => {
      if (ocupado || !escritor.multipartePendiente?.()) return false;
      try { if (driver.estaGenerando?.()) return false; } catch (_) { return false; }
      let leido;
      try { leido = lector.leer(null); } catch (_) { return false; }
      if (!leido?.turno) return false;
      ocupado = true;
      marcarActividad(true);
      try {
        const avance = await escritor.continuarMultipart?.(leido.texto, {
          turnoId: driver.idTurno(leido.turno) || null,
        });
        if (!avance?.handled) return false;
        log('multiparte_reanudada', avance);
        marcarTurno(leido.turno);
        return true;
      } finally {
        ocupado = false;
        actualizarActividadPorIdle();
        bitacora?.guardar();
      }
    };
    if (cdpAuthoritative) {
      log('dom_pasivo', { motivo: 'cdp_authoritative: sensor y rescate DOM desactivados' });
    } else if (escritor.multipartePendiente?.()) {
      queueMicrotask(() => { void reanudarMultipartQuieto(); });
    } else if (esRestauracionFria) {
      log('rescate_omitido', {
        motivo: 'restauración fría: esta conversación no es la que Vigilia acompañaba',
      });
    } else if (!rescatarPendiente() && typeof MutationObserver === 'function') {
      observadorRescate = new MutationObserver(() => {
        if (conversacion() !== conversacionAlAbrirRescate) { cerrarRescate(); return; }
        if (rescatarPendiente()) cerrarRescate();
      });
      try {
        observadorRescate.observe(driver.raizTurnos?.() || document.body,
          { childList: true, subtree: true });
      } catch (_) { cerrarRescate(); }
      if (typeof globalThis.setTimeout === 'function') {
        globalThis.setTimeout(cerrarRescate, 15000);
      }
    }

    async function reprocesarUltimo() {
      if (ocupado) return { ok: false, error: 'Ciclo ocupado' };
      if (deuda) return { ok: false, error: 'Hay un resultado de tool pendiente de entrega' };
      if (escritor.multipartePendiente?.()) return { ok: false, error: 'Hay una entrega multipart pendiente' };
      if (pausa?.activa) return { ok: false, error: 'El ciclo está pausado' };
      let leido;
      try { leido = lector.leerUltimaSolicitud(validar); }
      catch (_) { return { ok: false, error: 'No se pudo localizar la última tool escrita' }; }
      if (!leido?.turno) return { ok: false, error: 'No hay una tool escrita por el modelo' };
      const hallazgo = leido.hallazgo || validar(leido.texto);
      if (!hallazgo.ok) return { ok: false, error: hallazgo.error || 'La última tool escrita no es válida' };
      ocupado = true;
      marcarActividad(true);
      const replayNonce = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
      try {
        await unaVuelta({ id: 'replay', replay: true, replayNonce, hallazgo, marcaLector: null, turnoRescate: leido.turno });
        return { ok: true, tool: hallazgo.tool, turno: driver.idTurno(leido.turno) || null };
      } catch (e) {
        return { ok: false, error: String(e?.message || e) };
      } finally {
        ocupado = false;
        actualizarActividadPorIdle();
        bitacora?.guardar();
      }
    }

    return {
      entregas: () => entregas,
      ultimoTurno: () => ultimoTurnoProcesado,
      marcarTurno: (turno, solicitud = null) => marcarTurno(turno, solicitud),
      reprocesarUltimo,
      rescatar: rescatarPendiente,
      dispose() {
        cancelarEsperaTurno?.('ciclo desmontado');
        cancelarEsperaTurno = null;
        cerrarRescate();
        suscripcion.dispose();
        escritor.dispose?.();
        marcarActividad(false);
        bitacora?.guardar();
      },
    };
  }

  globalThis.__vigiliaCiclo = { crear: crearCiclo };
})();
