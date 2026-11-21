
import { onEvento } from './eventos-ws.js';
import { postJSON } from './api.js';
import { setTab } from '../../store.js';

let iniciado = false;
let forgeDuoActivo = false;

function forgeJob(detail) {
  globalThis.__auroraForgeJob = detail;
  window.dispatchEvent(new CustomEvent('aurora:forge-job', { detail }));
}

function iframeCloud() {
  const sels = ['iframe[data-pane="cloud"]', 'iframe[data-pane="1"]', 'iframe[data-pane]'];
  for (const s of sels) {
    const f = document.querySelector(s);
    if (f?.contentWindow) return f;
  }
  return null;
}

export function initCloudBridge() {
  if (iniciado) return;
  iniciado = true;
  onEvento('aurora_session', async payload => {
    const { reqId } = payload || {};
    if (!reqId) return;
    // Este evento llega a TODAS las superficies de Aurora abiertas (sidepanel,
    // newtab...), y cada una monta su PROPIO iframe de la misma sesión Cloud.
    // Si contesta una que está oculta, lee un frame desfasado: medido en vivo,
    // el visible tenía 5 turnos con la respuesta y el oculto 4 — Aurora
    // reportaba "no emitió una respuesta válida" con el texto ya en pantalla.
    // La visible contesta enseguida; la oculta espera y sólo sirve de respaldo
    // por si no hay ninguna visible. El backend descarta la tardía ("reqId ya
    // resuelto"), así que la carrera es inofensiva.
    if (document.hidden) {
      await new Promise(resolve => setTimeout(resolve, 2500));
    }
    setTab('aiChat');
    const deadline = Date.now() + 6000;
    while (typeof globalThis.__auroraSessionDeckHandler !== 'function' && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    let result;
    try {
      const handler = globalThis.__auroraSessionDeckHandler;
      result = typeof handler === 'function'
        ? await handler(payload)
        : { ok: false, reason: 'deck_unavailable', error: 'AI Chat no montó el Session Deck.' };
    } catch (error) {
      result = { ok: false, reason: 'session_error', error: error?.message || String(error) };
    }
    postJSON('/tools/aurora-session/answer', { reqId, result }).catch(() => {});
  });

  onEvento('forge_build', async ({ reqId, spec }) => {
    if (!reqId) return;
    if (forgeDuoActivo) {
      postJSON('/tools/forge/build/answer', { reqId, result: {
        ok: false, error: 'Ya hay otra construcción Tool Forge activa.', reason: 'busy',
      }}).catch(() => {});
      return;
    }
    forgeDuoActivo = true;
    setTab('llmcloud');
    let submission = null;
    const errors = [];
    const states = [];
    forgeJob({ reqId, state: 'starting', spec });
    try {
      const { crearDuoCloud } = await import('../../modules/llmcloud/scripts/cloud-duo.js');
      const duo = crearDuoCloud();
      const prompt = `TOOL FORGE BUILD solicitado por AIChat. Objetivo:\n${spec?.objective || ''}\n\n` +
        `Nombre sugerido: ${spec?.name_hint || 'elige forge.nombre_descriptivo'}\n` +
        `Requisitos: ${JSON.stringify(spec?.requirements || [])}\n` +
        `Pruebas de aceptación: ${JSON.stringify(spec?.acceptance_tests || [])}\n\n` +
        'Colabora con el otro panel mediante panel_send: uno diseña/implementa y el otro revisa contrato, permisos, casos límite y tests. ' +
        'El entregable DEBE ser una llamada forge_submit con manifest completo (semver, input_schema, permisos mínimos, tests y docs) y code de handler.py. ' +
        'No uses write para instalar nada. forge_submit sólo dejará un paquete tested; el humano decidirá aprobación y activación.';
      await duo.iniciar({
        panelInicial: 1, maxRondas: 8, delayMs: 300, nuevaConversacion: true, seedPrompt: prompt,
      }, {
        onEstado: state => {
          states.push(state);
          forgeJob({ reqId, state, spec });
        },
        onError: error => errors.push(error),
        onTool: ev => {
          if (ev.call?.tool === 'forge_submit' && ev.status === 'success') submission = ev.result;
          forgeJob({ reqId, state: 'tool', event: ev, spec });
        },
      });
      const result = submission?.ok
        ? { ok: true, text: submission.output, package: submission.data?.package, report: submission.data?.report, states }
        : { ok: false, error: errors.at(-1) || 'El Duo terminó sin entregar forge_submit probado.', reason: 'no_tested_package', states };
      await postJSON('/tools/forge/build/answer', { reqId, result });
      forgeJob({ reqId, state: result.ok ? 'tested' : 'error', result, spec });
    } catch (error) {
      const result = { ok: false, error: error?.message || String(error), reason: 'browser_orchestrator_error', states };
      await postJSON('/tools/forge/build/answer', { reqId, result }).catch(() => {});
      forgeJob({ reqId, state: 'error', result, spec });
    } finally {
      forgeDuoActivo = false;
      window.dispatchEvent(new CustomEvent('aurora:forge-changed'));
      globalThis.__auroraOpenForge = true;
      setTab('toolkit');
    }
  });
}
