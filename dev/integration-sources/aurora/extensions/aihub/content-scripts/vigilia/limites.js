// Controlador único de los límites de tools de Vigilia.
//
// Se carga como PRIMER content-script del set MAIN de vigilia (manifest.json) y
// vía importScripts() en background.js, así el validador (dom/lector/validar.js)
// y el ejecutor (_vigiliaToolsSpec en background.js) leen el MISMO número.
// Cambiar el valor acá cambia ambos a la vez.
//
// El contrato que ve el modelo vive en otro runtime: mantener en sync con
// VIGILIA_MAX_TOOLS en src/vigilia/router.py y MAX_TOOLS en
// ui/components/shared/cloud-tool-primer.js.
(() => {
  'use strict';
  globalThis.VIGILIA_LIMITES = Object.freeze({
    MAX_TOOLS: 64,
  });
})();
