(() => {
  'use strict';


  function extraerTexto(turno, driver) {
    if (!turno) return { texto: '', zona: null };

    if (typeof driver.leerTurno === 'function') {
      const texto = String(driver.leerTurno(turno) || '').trim();
      if (texto) return { texto, zona: 'adapter' };
    }

    const visibles = driver.zonaVisible(turno)
      .map(nodo => (nodo.textContent || '').trim())
      .filter(Boolean);
    if (visibles.length) return { texto: visibles.join('\n\n'), zona: 'visible' };

    const editores = driver.zonaEditor(turno)
      .map(nodo => (nodo.textContent || '').trim())
      .filter(Boolean);
    if (editores.length) return { texto: editores.join('\n\n'), zona: 'editor' };

    return { texto: (turno.textContent || '').trim(), zona: 'plano' };
  }

  function elegirTurno(driver, ultimoProcesado) {
    const turnos = driver.turnosDelModelo();
    if (!turnos.length) return { turno: null, motivo: 'sin turnos' };

    const ultimo = turnos[turnos.length - 1];
    if (!ultimoProcesado) return { turno: ultimo, motivo: 'primero' };

    const idUltimo = driver.idTurno(ultimo);
    if (idUltimo && idUltimo === ultimoProcesado) {
      return { turno: null, motivo: 'el último es el ya procesado (¿poda?)' };
    }
    return { turno: ultimo, motivo: 'nuevo' };
  }



  function crearCenso(driver) {
    const vistoEn = new WeakMap();
    const idsVistos = new Set();
    let secuencia = 0;

    function censar(turnos = driver.turnosDelModelo()) {
      const ahora = Date.now();
      for (const turno of turnos) {
        if (!vistoEn.has(turno)) vistoEn.set(turno, { t: ahora, n: secuencia++ });
        const id = driver.idTurno(turno);
        if (id) idsVistos.add(id);
      }
      return turnos;
    }

    const firmaLigera = turno => {
      if (!turno) return { chars: 0, hijos: 0 };
      return {
        chars: String(turno.textContent || '').length,
        hijos: Number(turno.childElementCount || turno.children?.length || 0),
      };
    };

    function iniciarCiclo(ciclo = {}) {
      const turnos = censar();
      const nodos = new WeakSet(turnos);
      // Incluye los turnos que una lista virtual ya desmontó. Un remonte por
      // scroll/retry nunca debe convertirse en una solicitud nueva.
      const ids = new Set(idsVistos);
      const ultimoNodo = turnos.at(-1) || null;
      return {
        ciclo: ciclo.id || null,
        iniciadoEn: Number(ciclo.iniciadoEn) || Date.now(),
        nodos,
        ids,
        ultimoNodo,
        ultimaFirma: firmaLigera(ultimoNodo),
        ultimoId: ultimoNodo ? (driver.idTurno(ultimoNodo) || null) : null,
      };
    }

    function elegirActual(marca) {
      const turnos = censar();
      if (!turnos.length) return { turno: null, motivo: 'sin turnos' };
      if (!marca?.nodos) return elegirTurno(driver, null);

      const nodosNuevos = turnos.filter(turno => !marca.nodos.has(turno));
      const candidatos = nodosNuevos.filter(turno => {
        const id = driver.idTurno(turno);
        return !id || !marca.ids.has(id);
      });
      if (!candidatos.length) {
        const reutilizado = marca.ultimoNodo;
        const ahora = firmaLigera(reutilizado);
        const antes = marca.ultimaFirma || { chars: 0, hijos: 0 };
        if (reutilizado?.isConnected !== false
            && (ahora.chars > antes.chars || ahora.hijos > antes.hijos)
            && ahora.chars > 0) {
          return { turno: reutilizado, motivo: 'placeholder completado en el ciclo' };
        }
        return { turno: null, motivo: 'el turno de este ciclo todavía no apareció' };
      }

      candidatos.sort((a, b) => {
        const ma = vistoEn.get(a) || { t: 0, n: 0 };
        const mb = vistoEn.get(b) || { t: 0, n: 0 };
        return (mb.t - ma.t) || (mb.n - ma.n);
      });
      return {
        turno: candidatos[0],
        motivo: driver.idTurno(candidatos[0]) ? 'id nuevo del ciclo' : 'variante del ciclo',
      };
    }

    function esperarActual(marca) {
      let terminado = false;
      let observador = null;
      let resolver = null;
      const promesa = new Promise(resolve => { resolver = resolve; });
      const finalizar = valor => {
        if (terminado) return;
        terminado = true;
        try { observador?.disconnect(); } catch (_) {}
        resolver(valor);
      };
      const evaluar = () => {
        const elegido = elegirActual(marca);
        if (elegido.turno) finalizar(elegido);
      };
      observador = new MutationObserver(evaluar);
      const raiz = driver.raizTurnos?.() || document.body;
      observador.observe(raiz, { childList: true, subtree: true });
      evaluar();
      return {
        promesa,
        cancelar: motivo => finalizar({ turno: null, motivo: motivo || 'espera cancelada' }),
      };
    }

    censar();
    return { censar, iniciarCiclo, elegirActual, esperarActual };
  }

  function crearLector(driver) {
    if (!driver?.turnosDelModelo) {
      throw new Error('el driver debe declarar turnosDelModelo()');
    }
    const censo = crearCenso(driver);
    return {
      iniciarCiclo: ciclo => censo.iniciarCiclo(ciclo),
      esperarTurno: marca => censo.esperarActual(marca),
      elegirTurno: (ultimoProcesado, marca = null) =>
        marca ? censo.elegirActual(marca) : elegirTurno(driver, ultimoProcesado),
      extraerTexto: turno => extraerTexto(turno, driver),
      leerUltimaSolicitud(validar) {
        if (typeof validar !== 'function') throw new Error('falta el validador de tools');
        const turnos = censo.censar();
        for (let i = turnos.length - 1; i >= 0; i -= 1) {
          const turno = turnos[i];
          const extraido = extraerTexto(turno, driver);
          const hallazgo = validar(extraido.texto);
          if (hallazgo?.ok || hallazgo?.error) {
            return { turno, ...extraido, hallazgo, motivo: 'ultima tool escrita por el modelo' };
          }
        }
        return { turno: null, texto: '', zona: null, hallazgo: null, motivo: 'sin tool escrita' };
      },
      leer(ultimoProcesado, marca = null) {
        const elegido = marca ? censo.elegirActual(marca) : elegirTurno(driver, ultimoProcesado);
        if (!elegido.turno) return { ...elegido, texto: '', zona: null };
        return { ...elegido, ...extraerTexto(elegido.turno, driver) };
      },
    };
  }

  globalThis.__vigiliaLector = { crear: crearLector, crearCenso, extraerTexto, elegirTurno };
})();
