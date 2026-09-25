(() => {
  'use strict';

  // Diagnóstico temporal (Bug 1/2): ver arriba en ciclo.js.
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
  async function crearEscritor(driver, { alEnviar, alFallar, alRestaurar, channelId = null, puente = null, autoridad = 'legacy_dom' } = {}) {
    if (!driver?.composer) throw new Error('el driver debe declarar composer()');
    const cdpAuthoritative = autoridad === 'cdp_authoritative';

    let pendiente = null;
    let envioLanzado = false;
    let observadorEntrega = null;
    let enviando = false;
    let dispuesto = false;
    let prestamo = null;
    let restaurando = false;
    let inputRestauracion = null;
    let ultimoError = '';
    let multiparte = null;
    let modoBorrador = 'preserve';
    let steeringPendiente = '';
    let api = null;

    // El checkpoint de "tool en varias partes pendiente" vivía en sessionStorage,
    // pero eso se comparte entre TODOS los iframes del mismo origen dentro de la
    // misma pestaña — con dos paneles del mismo proveedor embebidos (ej. dos
    // Gemini) se pisaban entre sí. Ahora vive en el backend real de Vesper,
    // identificado por channelId (único por pane). Ver deml/docs/ideas o el plan
    // — confirmado en vivo: un pane quedó atascado 598s por esta colisión.
    const MULTIPART_VERSION = 1;
    const MULTIPART_IO_MS = 8000;
    const conversationKey = (() => {
      try { return `${location.hostname}${location.pathname}`; } catch (_) { return 'unknown'; }
    })();
    const persistenciaDisponible = () => Boolean(puente?.pedir && channelId);
    const guardarMultipart = () => {
      if (!persistenciaDisponible()) return false;
      const mensaje = !multiparte
        ? { type: 'VIGILIA_MULTIPART_LIMPIAR', channelId }
        : { type: 'VIGILIA_MULTIPART_GUARDAR', channelId, estado: {
            version: MULTIPART_VERSION, conversationKey,
            partes: multiparte.partes, indice: multiparte.indice,
            recordatorios: multiparte.recordatorios || 0,
            ultimoAckTurno: multiparte.ultimoAckTurno || null,
            meta: multiparte.meta || {},
          } };
      // Fire-and-forget: no bloquea el flujo de escritura de la tool.
      try { puente.pedir(mensaje, MULTIPART_IO_MS).catch(() => {}); } catch (_) {}
      return true;
    };
    const cargarMultipart = async () => {
      if (!persistenciaDisponible()) return null;
      try {
        const r = await puente.pedir({ type: 'VIGILIA_MULTIPART_CARGAR', channelId }, MULTIPART_IO_MS);
        const value = r?.estado;
        if (!value || value.version !== MULTIPART_VERSION
            || value.conversationKey !== conversationKey
            || !Array.isArray(value.partes) || value.partes.length < 2
            || !Number.isInteger(value.indice) || value.indice < 0
            || value.indice >= value.partes.length) return null;
        return {
          partes: value.partes.map(String), indice: value.indice,
          recordatorios: Number(value.recordatorios) || 0,
          ultimoAckTurno: value.ultimoAckTurno || null,
          meta: value.meta && typeof value.meta === 'object' ? value.meta : {},
        };
      } catch (_) { return null; }
    };
    multiparte = cdpAuthoritative ? null : await cargarMultipart();

    const fallar = (motivo, meta = pendiente?.meta || {}) => {
      ultimoError = String(motivo || 'fallo');
      alFallar?.(ultimoError, meta);
      return false;
    };

    const desnudo = value => String(value || '').replace(/\s+/g, '');
    const leerComposer = composer => {
      const candidatos = [composer?.innerText, composer?.textContent, composer?.value]
        .filter(value => value != null)
        .map(value => String(value));
      const visible = candidatos.sort((a, b) => desnudo(b).length - desnudo(a).length)[0] || '';
      let semantico = '';
      try {
        if (typeof driver.leerComposer === 'function') {
          semantico = String(driver.leerComposer(composer) ?? '');
        }
      } catch (_) {}
      return desnudo(visible).length > desnudo(semantico).length ? visible : (semantico || visible);
    };
    const contieneTexto = (composer, esperado) => {
      const firma = desnudo(esperado);
      return !firma || desnudo(leerComposer(composer)).includes(firma);
    };

    const normalizarSaltos = value => String(value || '').replace(/\r\n?/g, '\n');
    const textoFueraDeFeedback = (actual, feedback) => {
      const cuerpo = normalizarSaltos(actual);
      const bloque = normalizarSaltos(feedback);
      const indice = bloque ? cuerpo.indexOf(bloque) : -1;
      if (indice < 0) return cuerpo.trim();
      return `${cuerpo.slice(0, indice)}${cuerpo.slice(indice + bloque.length)}`.trim();
    };
    const unirBorradores = (base, extra) => {
      const a = String(base || '').trim();
      const b = String(extra || '').trim();
      if (!b || normalizarSaltos(a).includes(normalizarSaltos(b))) return a;
      if (!a) return b;
      return `${a}${driver.saltoDeLinea || '\n'}${b}`;
    };

    const detenerObservador = () => {
      envioLanzado = false;
      try { observadorEntrega?.disconnect?.(); } catch (_) {}
      observadorEntrega = null;
    };

    const armarTriggerEntrega = composer => {
      detenerObservador();
      const root = driver.raizEstable?.()
        || composer?.closest?.('form') || composer?.parentElement || document.body;
      if (!root || typeof MutationObserver !== 'function') return;
      observadorEntrega = new MutationObserver(mutations => {
        vtrace('triggerEntrega_mutacion', {
          id: pendiente?.meta?.id || null,
          mutaciones: mutations?.length || 0,
          enviando, hayPendiente: Boolean(pendiente),
        });
        if (pendiente && !enviando) lanzarIntentoEnvio();
      });
      observadorEntrega.observe(root, {
        childList: true, subtree: true, characterData: true,
        attributes: true, attributeFilter: ['data-testid', 'disabled'],
      });
      vtrace('triggerEntrega_armado', {
        id: pendiente?.meta?.id || null,
        root: root?.tagName || null,
        composerConectado: composer?.isConnected !== false,
      });
    };

    const detenerRestauracion = () => {
      if (inputRestauracion) {
        try { inputRestauracion.removeEventListener?.('input', alCambiarComposer); } catch (_) {}
      }
      inputRestauracion = null;
    };

    const alCambiarComposer = () => {
      if (!restaurando) void restaurarBorrador();
    };

    const arrancarRestauracion = composer => {
      if (!composer || inputRestauracion === composer) return;
      detenerRestauracion();
      inputRestauracion = composer;
      try { composer.addEventListener?.('input', alCambiarComposer); } catch (_) {}
    };

    async function restaurarBorrador({ descartarActual = false } = {}) {
      if (dispuesto || restaurando || !prestamo) return false;
      const composer = driver.composer();
      if (!composer) return false;

      const actual = leerComposer(composer);
      const contieneFeedback = Boolean(actual && prestamo.feedback
        && desnudo(actual).includes(desnudo(prestamo.feedback)));

      if (contieneFeedback && !descartarActual) {
        arrancarRestauracion(composer);
        return false;
      }

      let destino = prestamo.borrador;
      if (!descartarActual && actual && !contieneFeedback
          && desnudo(actual) !== desnudo(destino)) {
        destino += (driver.saltoDeLinea || '\n') + actual;
      }

      restaurando = true;
      let ok = false;
      try {
        ok = Boolean(await driver.insertar(composer, destino));
      } catch (_) {
        ok = false;
      } finally {
        restaurando = false;
      }

      const restaurado = leerComposer(composer);
      if (!contieneTexto(composer, prestamo.borrador)) {
        arrancarRestauracion(composer);
        return false;
      }

      const restauradoMeta = prestamo.meta || {};
      const fueConfirmado = prestamo.confirmada === true;
      prestamo = null;
      detenerRestauracion();
      if (fueConfirmado) alRestaurar?.('restored', restauradoMeta);
      return true;
    }

    const intentarEnviar = async () => {
      if (dispuesto || enviando || !pendiente) return;
      // Guardia común para todos los proveedores: aunque un adapter exponga
      // Send por una carrera del DOM, Vesper no lo activa hasta que Stop haya
      // desaparecido y el lifecycle declare el stream terminado.
      try {
        if (driver.estaGenerando?.()) {
          vtrace('intentarEnviar_aplazado', {
            id: pendiente?.meta?.id || null, motivo: 'Stop sigue activo',
          });
          return;
        }
      } catch (_) { return; }
      const boton = driver.botonEnviar();
      if (!boton) {
        vtrace('intentarEnviar_sin_boton', {
          id: pendiente?.meta?.id || null,
          composerChars: leerComposer(driver.composer()).length,
        });
        return;
      }

      const composer = driver.composer();
      const puesto = leerComposer(composer);
      const firmaPuesta = desnudo(puesto);
      const firmaPendiente = desnudo(pendiente.texto);
      vtrace('intentarEnviar', {
        id: pendiente.meta?.id || null,
        composerChars: puesto.length, pendienteChars: pendiente.texto.length,
        exactoIgual: firmaPuesta === firmaPendiente,
        contieneAlPendiente: firmaPuesta.includes(firmaPendiente),
      });
      if (!firmaPuesta.includes(firmaPendiente)) return;
      if (firmaPuesta !== firmaPendiente) {
        const transaccionAlterada = pendiente;
        const textoHumano = textoFueraDeFeedback(puesto, pendiente.texto);
        vtrace('intentarEnviar_desajuste', {
          id: transaccionAlterada.meta?.id || null,
          textoHumano: String(textoHumano || '').slice(0, 200),
          textoHumanoChars: String(textoHumano || '').length,
        });
        pendiente = null;
        detenerObservador();
        fallar('el usuario modificó el composer antes del envío; no se envió nada');
        if (!prestamo && textoHumano) {
          prestamo = {
            borrador: textoHumano, feedback: pendiente?.texto || transaccionAlterada.texto,
            meta: transaccionAlterada.meta || {}, confirmada: false,
          };
        } else if (prestamo && textoHumano) {
          prestamo.borrador = unirBorradores(prestamo.borrador, textoHumano);
        }
        if (prestamo) void restaurarBorrador({ descartarActual: true });
        return transaccionAlterada;
      }

      const transaccion = pendiente;
      const espera = Date.now() - transaccion.desde;
      enviando = true;
      detenerObservador();
      let resultado = { ok: false, reason: 'envío no confirmado' };
      try {
        if (typeof driver.enviarConfirmado === 'function') {
          const valor = await driver.enviarConfirmado(composer, boton, {
            texto: transaccion.texto, meta: transaccion.meta || {},
          });
          resultado = typeof valor === 'object'
            ? valor
            : { ok: valor === true, reason: 'envío no confirmado' };
        } else {
          boton.click();
          resultado = { ok: true, signal: 'dispatch' };
        }
      } catch (error) {
        resultado = { ok: false, reason: error?.message || 'falló el envío' };
      } finally {
        enviando = false;
      }

      vtrace('enviarConfirmado_resuelto', {
        id: transaccion.meta?.id || null, ok: resultado?.ok, reason: resultado?.reason || null,
        signal: resultado?.signal || null, pendienteCambio: pendiente !== transaccion,
      });
      if (dispuesto || pendiente !== transaccion) return;
      if (!resultado?.ok) {
        pendiente = null;
        fallar(resultado?.reason || 'el proveedor rechazó el envío', transaccion.meta || {});
        return;
      }
      pendiente = null;
      const steeringConfirmado = transaccion.meta?.__steeringText;
      if (steeringConfirmado) {
        const eraCola = Boolean(steeringPendiente);
        const colaNormalizada = normalizarSaltos(steeringPendiente);
        const confirmadoNormalizado = normalizarSaltos(steeringConfirmado);
        const coincide = colaNormalizada === confirmadoNormalizado;
        const separador = normalizarSaltos(driver.saltoDeLinea || '\n');
        const prefijo = `${confirmadoNormalizado}${separador}`;
        const conservaPosterior = eraCola && colaNormalizada.startsWith(prefijo);
        if (coincide) steeringPendiente = '';
        else if (conservaPosterior) steeringPendiente = colaNormalizada.slice(prefijo.length).trim();
        if (!eraCola || coincide || !steeringPendiente) {
          modoBorrador = 'preserve';
        }
      }
      vtrace('alEnviar_disparado', {
        id: transaccion.meta?.id || null, signal: resultado.signal || 'confirmed',
        esperaMs: espera, hayPrestamo: Boolean(prestamo),
      });
      alEnviar?.(transaccion.texto, {
        ...(transaccion.meta || {}), esperaMs: espera,
        borrador: Boolean(prestamo), signal: resultado.signal || 'confirmed',
      });
      if (prestamo) api.confirmarEntrega();
    };

    const lanzarIntentoEnvio = () => {
      if (dispuesto || enviando || !pendiente || envioLanzado) return;
      envioLanzado = true;
      queueMicrotask(() => {
        envioLanzado = false;
        if (!dispuesto && pendiente) void intentarEnviar();
      });
    };

    const alInput = event => {
      const composer = driver.composer();
      const target = event?.target;
      if (!composer || (target !== composer && !composer.contains?.(target))) return;
      if (pendiente) lanzarIntentoEnvio();
      if (prestamo && !restaurando) void restaurarBorrador();
    };
    if (!cdpAuthoritative) globalThis.addEventListener?.('input', alInput, true);

    api = {
      async escribir(texto, meta = {}) {
        if (cdpAuthoritative) return fallar('escritor DOM desactivado: CDP autoritativo', meta);
        vtrace('escritor_escribir', {
          id: meta?.id || null, tool: meta?.tool || null, chars: String(texto || '').length,
          pendienteYa: Boolean(pendiente), pendienteId: pendiente?.meta?.id || null,
        });
        ultimoError = '';
        if (dispuesto) return fallar('escritor desmontado');
        const composer = driver.composer();
        if (!composer) return fallar('no hay composer');

        let adjuntos = false;
        try { adjuntos = Boolean(driver.tieneAdjuntos?.()); } catch (_) {}
        let bruto = String(texto ?? '');
        let borrador = leerComposer(composer);
        if (!meta.__multipartPart && adjuntos && borrador
            && modoBorrador !== 'next_tool') {
          bruto += `\n\n[User steering message]\nuser: ${borrador}`;
          const limpio = typeof driver.limpiarComposer === 'function'
            ? await driver.limpiarComposer(composer)
            : await driver.insertar(composer, '');
          if (!limpio || leerComposer(composer).trim()) {
            return fallar('no se pudo preparar el texto que acompaña al adjunto');
          }
          meta = { ...meta, steeringAttached: true, steeringChars: borrador.length, attachmentsForwarded: true };
          borrador = '';
        } else if (!meta.__multipartPart && adjuntos) {
          meta = { ...meta, attachmentsForwarded: true };
        }
        if (!meta.__multipartPart && modoBorrador === 'next_tool'
            && (steeringPendiente || borrador)) {
          const steering = steeringPendiente || borrador;
          bruto += `\n\n[User steering message]\nuser: ${steering}`;
          if (!steeringPendiente) {
            const limpio = typeof driver.limpiarComposer === 'function'
              ? await driver.limpiarComposer(composer)
              : await driver.insertar(composer, '');
            if (!limpio || leerComposer(composer)) return fallar('no se pudo consumir el borrador');
            borrador = '';
          }
          meta = {
            ...meta, steeringAttached: true, steeringChars: steering.length,
            __steeringText: steering,
          };
        }

        // Bloque multipart DOM desactivado: la entrega por CDP en background
        // divide y envía el feedback completo. Mantener el envío DOM directo
        // para casos cortos o cuando CDP no esté disponible.

        // Un resultado de tool con imagen (ej. read sobre un .png) se adjunta
        // al cargador de archivos real del proveedor ANTES de insertar el
        // texto — igual que un adjunto normal. attachFiles ya espera a que
        // decodifique/termine de cargar antes de devolver true, así que acá
        // solo hace falta no seguir si falla: perder la imagen en silencio es
        // peor que frenar el turno. Solo en la llamada de tope (no en cada
        // parte de un multiparte) para no reintentar el adjunto por parte.
        vtrace('escritor_check_imagenes', {
          multipart: Boolean(meta.__multipartPart),
          esArray: Array.isArray(meta.imagenes),
          cuantas: Array.isArray(meta.imagenes) ? meta.imagenes.length : null,
        });
        if (!meta.__multipartPart && Array.isArray(meta.imagenes) && meta.imagenes.length) {
          vtrace('escritor_adjuntando', { tieneFn: typeof driver.adjuntarArchivos === 'function' });
          if (typeof driver.adjuntarArchivos !== 'function') {
            return fallar('este proveedor todavía no soporta adjuntar archivos');
          }
          let adjuntoOk = false;
          try { adjuntoOk = Boolean(await driver.adjuntarArchivos({ images: meta.imagenes })); }
          catch (err) { adjuntoOk = false; vtrace('escritor_adjuntar_excepcion', { error: err?.message || String(err) }); }
          // Segunda opinión antes de dar el adjunto por perdido: el adapter
          // puede devolver false por una espera corta mientras la imagen
          // termina de subir. Lo que manda es si el proveedor la muestra.
          if (!adjuntoOk && typeof driver.tieneAdjuntos === 'function') {
            for (let intento = 0; intento < 6 && !adjuntoOk; intento++) {
              await new Promise(r => setTimeout(r, 1500));
              try { adjuntoOk = Boolean(driver.tieneAdjuntos()); } catch (_) {}
            }
            vtrace('escritor_adjuntar_reverificado', { adjuntoOk });
          }
          vtrace('escritor_adjuntar_resultado', { adjuntoOk });
          if (!adjuntoOk) {
            return fallar('no se pudo adjuntar la imagen del resultado de la tool '
              + '(el proveedor no la muestra en el composer; puede no aceptar imágenes '
              + 'en este modo, o ser demasiado pesada)');
          }
        }

        // Serializar a UNA sola linea fisica usando escapes literales.
        // Esto evita que ChatGPT cree un <p> por salto de linea (que congela
        // el composer con textos grandes). El modelo recibe todo en una linea
        // y decodifica los escapes. Orden: primero \ -> \\, luego saltos -> \n.
        // Variantes de separador: '\n' (JSON-style, claro para el modelo) o
        // '\r' (backslash+r, idea original). Ambas viajan como 2 chars visibles.
        // SEP es la CADENA de 2 chars "backslash + n" (no el control char 0x0A),
        // sino ChatGPT crearia <p> por salto. En JS: '\\n'.
        const SEP = driver.separadorEscape || '\\n';
        const serializarLinea = valor => {
          const s = String(valor ?? '').replace(/\\/g, '\\\\');
          return SEP === '\\n'
            ? s.replace(/\r\n?|\n/g, '\\n')
            : s.replace(/\r\n?|\n/g, '\\r');
        };
        // No usar split('\n'): con CRLF deja un CR huérfano antes de cada
        // separador literal. ProseMirror interpreta ese CR como salto real y
        // acaba creando cientos de párrafos (`CR` + "\\n" visible).
        const paraComposer = serializarLinea(bruto);

        // Informa al relay que este turno visible pertenece al canal interno
        // de Vesper Tools. El proveedor lo representa como un user turn porque
        // viaja por su composer, pero Vesper Chat no debe importarlo como si lo
        // hubiese escrito la persona.
        try { globalThis.__vesperRelayInternalDelivery?.register?.(paraComposer, meta); } catch (_) {}

        if (meta.__multipartPart) borrador = leerComposer(composer);
        prestamo = borrador
          ? { borrador, feedback: paraComposer, meta, confirmada: false }
          : null;
        vtrace('escritor_antes_de_insertar', {
          id: meta?.id || null,
          composerAntes: String(borrador || '').slice(0, 200),
          composerAntesChars: String(borrador || '').length,
          tratadoComoPrestamo: Boolean(prestamo),
        });

        let ok = false;
        try { ok = Boolean(await driver.insertar(composer, paraComposer)); }
        catch (_) { ok = false; }

        const puesto = leerComposer(composer);
        vtrace('escritor_despues_de_insertar', {
          id: meta?.id || null, ok,
          composerDespuesChars: puesto.length,
          contieneSoloElNuevo: desnudo(puesto) === desnudo(paraComposer),
          composerDespues: String(puesto || '').slice(0, 200),
        });
        if (!contieneTexto(composer, paraComposer)) {
          if (prestamo) await restaurarBorrador({ descartarActual: true });
          return fallar('la inserción no quedó');
        }

        pendiente = { texto: paraComposer, desde: Date.now(), meta };
        armarTriggerEntrega(composer);
        lanzarIntentoEnvio();
        return true;
      },

      esperando: () => Boolean(pendiente),
      ultimoFallo: () => ultimoError,
      borradorGuardado: () => prestamo?.borrador || null,
      multipartePendiente: () => multiparte
        ? { parte: multiparte.indice + 1, total: multiparte.partes.length }
        : null,

      async continuarMultipart() {
        // Multipart DOM desactivado: la entrega por CDP en background
        // (background.js: _vigiliaEntregarParteMultipart) reemplaza este
        // protocolo por completo; multiparte queda siempre null bajo
        // autoridad CDP, así que no hay estado propio que continuar.
        return { handled: false };
      },

      cancelarMultipart() {
        const anterior = multiparte;
        multiparte = null;
        guardarMultipart();
        return anterior ? { parte: anterior.indice + 1, total: anterior.partes.length } : null;
      },

      async encolarBorrador() {
        ultimoError = '';
        if (cdpAuthoritative) return { ok: false, error: 'composer DOM desactivado: CDP autoritativo' };
        if (dispuesto) return { ok: false, error: 'escritor desmontado' };
        if (pendiente || prestamo || enviando) {
          return { ok: false, error: 'Vesper está usando el composer; espera a que termine la entrega' };
        }
        const composer = driver.composer();
        if (!composer) return { ok: false, error: 'no hay composer' };
        const texto = leerComposer(composer).trim();
        if (!texto) return { ok: false, error: 'escribe una indicación primero' };
        const limpio = typeof driver.limpiarComposer === 'function'
          ? await driver.limpiarComposer(composer)
          : await driver.insertar(composer, '');
        if (!limpio || leerComposer(composer).trim()) {
          return { ok: false, error: 'no se pudo capturar el borrador sin riesgo' };
        }
        steeringPendiente = unirBorradores(steeringPendiente, texto);
        modoBorrador = 'next_tool';
        return { ok: true, mode: modoBorrador, chars: texto.length, queuedChars: steeringPendiente.length };
      },

      encolarSteering(texto) {
        ultimoError = '';
        if (dispuesto) return { ok: false, error: 'escritor desmontado' };
        const limpio = String(texto || '').trim();
        if (!limpio) return { ok: false, error: 'escribe una indicación primero' };
        if (limpio.length > 12_000) {
          return { ok: false, error: 'la indicación supera 12.000 caracteres' };
        }
        steeringPendiente = unirBorradores(steeringPendiente, limpio);
        modoBorrador = 'next_tool';
        return {
          ok: true,
          mode: modoBorrador,
          chars: limpio.length,
          queuedChars: steeringPendiente.length,
        };
      },

      configurarModo(modo) {
        if (!['preserve', 'next_tool', 'after_chain'].includes(modo)) return false;
        modoBorrador = modo;
        if (modo === 'preserve') steeringPendiente = '';
        return true;
      },
      modoBorrador: () => modoBorrador,
      steeringEncolado: () => steeringPendiente,

      async enviarAlTerminar() {
        if (cdpAuthoritative) return { handled: false, reason: 'cdp_authoritative' };
        if (modoBorrador !== 'after_chain') return { handled: false };
        if (pendiente || multiparte) return { handled: true, sent: false, reason: 'busy' };
        if (prestamo) await restaurarBorrador();
        const composer = driver.composer();
        if (!composer) return { handled: true, sent: false, reason: 'no composer' };
        let adjuntos = false;
        try { adjuntos = Boolean(driver.tieneAdjuntos?.()); } catch (_) {}
        if (adjuntos) return { handled: true, sent: false, reason: 'attachments' };
        const texto = leerComposer(composer);
        if (!texto.trim()) return { handled: true, sent: false, reason: 'empty' };
        const boton = driver.botonEnviar();
        if (!boton) return { handled: true, sent: false, reason: 'send unavailable' };
        let resultado = { ok: true, signal: 'dispatch' };
        if (typeof driver.enviarConfirmado === 'function') {
          const valor = await driver.enviarConfirmado(composer, boton, { texto, meta: { steering: true } });
          resultado = typeof valor === 'object' ? valor : { ok: valor === true };
        } else {
          boton.click();
        }
        if (!resultado?.ok) {
          return { handled: true, sent: false, reason: resultado?.reason || 'unconfirmed' };
        }
        modoBorrador = 'preserve';
        return { handled: true, sent: true, chars: texto.length, signal: resultado.signal };
      },

      confirmarEntrega() {
        if (cdpAuthoritative) return false;
        if (!prestamo) return false;
        const composer = driver.composer();
        if (!composer) return false;
        prestamo.confirmada = true;
        alRestaurar?.('restoring', prestamo.meta || {});
        arrancarRestauracion(composer);
        void restaurarBorrador();
        return true;
      },

      descartar(motivo) {
        if (!pendiente) return null;
        const texto = pendiente.texto;
        pendiente = null;
        detenerObservador();
        if (prestamo) void restaurarBorrador({ descartarActual: true });
        return { texto, motivo: motivo || 'descartado' };
      },

      dispose() {
        dispuesto = true;
        pendiente = null;
        // El estado local muere, pero el checkpoint durable se conserva para
        // que una reinyección/recarga continúe tras el último ACK confirmado.
        multiparte = null;
        modoBorrador = 'preserve';
        steeringPendiente = '';
        detenerObservador();
        detenerRestauracion();
        try { globalThis.removeEventListener?.('input', alInput, true); } catch (_) {}
      },
    };
    return api;
  }

  globalThis.__vigiliaEscritor = { crear: crearEscritor };
})();
