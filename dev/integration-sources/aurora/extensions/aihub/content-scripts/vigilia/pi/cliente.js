(() => {
  'use strict';

  const EJECUTAR_MS = 16 * 60 * 1000;
  const ENTREGAR_MS = 45 * 1000;
  let secuenciaInstancia = 0;

  function nuevaInstancia() {
    try {
      if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
    } catch (_) {}
    secuenciaInstancia++;
    return `${Date.now().toString(36)}-${secuenciaInstancia.toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  function huella(texto) {
    let h = 5381;
    const s = String(texto || '');
    for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return h.toString(36) + '-' + s.length.toString(36);
  }

  function crearCliente(puente, { origen = {} } = {}) {
    if (!puente?.pedir) throw new Error('el cliente necesita un puente');
    const instancia = String(origen.instancia || nuevaInstancia());
    const origenActual = extra => {
      let relay = {};
      try { relay = globalThis.__auroraRelaySurfaceContext?.() || {}; } catch (_) {}
      return {
        ...origen,
        href: (() => { try { return location.href; } catch (_) { return origen.href || null; } })(),
        topLevel: (() => { try { return globalThis.top === globalThis; } catch (_) { return false; } })(),
        surface: relay.surface || origen.surface || null,
        surfaceInstanceId: relay.surfaceInstanceId || origen.surfaceInstanceId || null,
        paneId: relay.paneId || origen.paneId || null,
        channelId: relay.channelId || origen.channelId || null,
        mode: relay.mode || origen.mode || null,
        instancia,
        ...(extra || {}),
      };
    };

    function idPara(hallazgo, { conversacion = '', ciclo = '', turno = '' } = {}) {
      const ancla = String(turno || ciclo || '').trim();
      if (!ancla) throw new Error('falta una identidad estable para la tool');
      // El mismo JSON puede aparecer en dos pestañas/superficies a la vez.
      // `instancia` es estable durante la vida de este cliente, de modo que un
      // reintento conserva su id pero nunca colisiona con otro frame.
      return 'vigilia-' + huella(`${instancia}\n${conversacion}\n${ancla}\n${hallazgo.bruto || ''}`);
    }

    async function ejecutar(hallazgo, { conversacion = '', ciclo = '', id = null } = {}) {
      const requestId = id || idPara(hallazgo, { conversacion, ciclo });
      try {
        const r = await puente.pedir({
          type: 'VIGILIA_EJECUTAR',
          id: requestId,
          ...(hallazgo.tools
            ? { tools: hallazgo.tools, rejected: hallazgo.rejected || [] }
            : { tool: hallazgo.tool, args: hallazgo.args || {} }),
          toolFormat: hallazgo.toolFormat || null,
          bruto: hallazgo.bruto,
          origen: origenActual({ conversacion, ciclo }),
        }, EJECUTAR_MS);

        if (!r) return { ok: false, kind: 'sin_respuesta', id: requestId, error: 'el ejecutor no contestó' };
        return { ...r, id: requestId };
      } catch (error) {
        return {
          ok: false, kind: 'transporte', id: requestId,
          error: error?.message || String(error),
        };
      }
    }

    async function confirmarEntrega(id) {
      try {
        return await puente.pedir({ type: 'VIGILIA_ENTREGADO', id }, ENTREGAR_MS);
      } catch (_) {
        return { ok: false };
      }
    }

    async function vigilar(ciclo = {}) {
      try {
        return await puente.pedir({
          type: 'VIGILIA_CDP_WATCH',
          activation: 'generation_start',
          persistent: false,
          ciclo: String(ciclo.id || ''),
          iniciadoEn: Number(ciclo.iniciadoEn) || Date.now(),
          baselineCaptured: ciclo.baselineCaptured === true,
          baselineTurnId: String(ciclo.baselineTurnId || ''),
          baselineTurnIds: Array.isArray(ciclo.baselineTurnIds)
            ? ciclo.baselineTurnIds.map(value => String(value || '')).filter(Boolean).slice(-200)
            : [],
          baselineFingerprint: String(ciclo.baselineFingerprint || ''),
          origen: origenActual({ conversacion: String(ciclo.conversacion || '') }),
        }, ENTREGAR_MS);
      } catch (error) {
        return { ok: false, owned: false, error: error?.message || String(error) };
      }
    }

    async function progreso(id, phase, detail = {}) {
      try {
        return await puente.pedir({
          type: 'VIGILIA_PROGRESS',
          id, phase, detail,
          origen: origenActual(),
        }, ENTREGAR_MS);
      } catch (_) {
        return { ok: false };
      }
    }

    // Sin await ni reintento: es una anotación, no parte del ciclo. Si falla,
    // el ciclo no se entera y sigue igual.
    function incidencia(datos = {}) {
      try {
        puente.pedir({ type: 'VIGILIA_INCIDENCIA', datos, origen: origenActual() }, 5000)
          ?.catch?.(() => {});
      } catch (_) {}
    }

    return { ejecutar, confirmarEntrega, progreso, incidencia, vigilar, idPara, instancia, huella };
  }

  globalThis.__vigiliaCliente = { crear: crearCliente, huella, EJECUTAR_MS, ENTREGAR_MS };
})();
