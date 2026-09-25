// Controlador único de los límites de tools de Vigilia.
//
// Se carga como PRIMER content-script del set MAIN de vigilia (manifest.json) y
// vía importScripts() en background.js, así el validador (dom/lector/validar.js)
// y el ejecutor (_vigiliaBatchSpec en background.js) leen el MISMO número.
// Cambiar el valor acá cambia ambos a la vez.
//
// El contrato que ve el modelo vive en otro runtime: mantener en sync con
// VIGILIA_BATCH_MIN/MAX en src/vigilia/router.py y MULTI_TOOL_BATCH_MIN/MAX en
// ui/components/shared/cloud-tool-primer.js.
(() => {
  'use strict';
  globalThis.VIGILIA_LIMITES = Object.freeze({
    BATCH_MIN: 2,
    BATCH_MAX: 64,
  });
})();
