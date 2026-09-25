(() => {
  'use strict';

  const PARA_SENSOR = [
    'nodoGeneracion',
    'estaGenerando',
  ];

  const PARA_LECTOR = [
    'turnosDelModelo',
    'idTurno',
    'zonaVisible',
    'zonaEditor',
    'desplegar',
  ];

  const PARA_ESCRITOR = [
    'composer',
    'botonEnviar',
    'insertar',
  ];

  const OPCIONALES = [
    'raizEstable',
    'atributosVigilados',
    'saltoDeLinea',
    'maximoInline',
    'leerTurno',
    'enviarConfirmado',
    'leerComposer',
    'limpiarComposer',
    'tieneAdjuntos',
  ];

  const registrados = new Map();

  function registrar(driver) {
    if (!driver?.id) throw new Error('el driver necesita un id');

    const faltan = [...PARA_SENSOR, ...PARA_LECTOR, ...PARA_ESCRITOR]
      .filter(m => typeof driver[m] !== 'function');
    if (faltan.length) {
      throw new Error(`driver "${driver.id}" incompleto: falta ${faltan.join(', ')}`);
    }
    if (typeof driver.aplica !== 'function') {
      throw new Error(`driver "${driver.id}" no declara aplica(location)`);
    }
    registrados.set(driver.id, Object.freeze(driver));
    return driver.id;
  }

  function driverDe(loc = location) {
    for (const driver of registrados.values()) {
      try { if (driver.aplica(loc)) return driver; } catch (_) {}
    }
    return null;
  }

  globalThis.__vigiliaContrato = {
    registrar, driverDe,
    lista: () => [...registrados.keys()],
    requeridos: { PARA_SENSOR, PARA_LECTOR, PARA_ESCRITOR, OPCIONALES },
  };
})();

