(() => {
  'use strict';
  const BASE_MAIN = [
    'content-scripts/vigilia/circuito.js',
    'content-scripts/relay/relay-contract.js',
    'content-scripts/relay/relay-utils.js',
    'content-scripts/relay/relay-core.js',
  ];
  const CONTEXT_MAIN = ['content-scripts/relay/relay-context.js'];
  const PROVIDER_LIFECYCLE_MAIN = 'content-scripts/relay/provider-lifecycle.js';
  const PROVIDER_LIFECYCLE_HOSTS = new Set(['chat.qwen.ai', 'chat.deepseek.com']);
  const PROVIDER_CSS = Object.freeze({
    'chatgpt.com': ['content-scripts/relay/providers/relay-chatgpt-performance.css'],
    'chat.openai.com': ['content-scripts/relay/providers/relay-chatgpt-performance.css'],
  });
  const PROVIDERS = Object.freeze({
    'chatgpt.com': 'content-scripts/relay/providers/relay-chatgpt.js',
    'chat.openai.com': 'content-scripts/relay/providers/relay-chatgpt.js',
    'gemini.google.com': 'content-scripts/relay/providers/relay-gemini.js',
    'chat.qwen.ai': 'content-scripts/relay/providers/relay-qwen.js',
    'chat.deepseek.com': 'content-scripts/relay/providers/relay-deepseek.js',
    'claude.ai': 'content-scripts/relay/providers/relay-claude.js',
    'grok.com': 'content-scripts/relay/providers/relay-grok.js',
    'perplexity.ai': 'content-scripts/relay/providers/relay-perplexity.js',
    'www.perplexity.ai': 'content-scripts/relay/providers/relay-perplexity.js',
    'copilot.microsoft.com': 'content-scripts/relay/providers/relay-generic.js',
    'kimi.moonshot.cn': 'content-scripts/relay/providers/relay-kimi.js',
    'kimi.com': 'content-scripts/relay/providers/relay-kimi.js',
    'www.kimi.com': 'content-scripts/relay/providers/relay-kimi.js',
    'kimi.ai': 'content-scripts/relay/providers/relay-kimi.js',
    'www.kimi.ai': 'content-scripts/relay/providers/relay-kimi.js',
    'meta.ai': 'content-scripts/relay/providers/relay-meta.js',
    'www.meta.ai': 'content-scripts/relay/providers/relay-meta.js',
    'poe.com': 'content-scripts/relay/providers/relay-poe.js',
    'you.com': 'content-scripts/relay/providers/relay-generic.js',
  });
  // Un service-worker reload no destruye el mundo MAIN de las tabs abiertas.
  // `ready:true` por sí solo puede significar que sobrevivió un adaptador
  // viejo; estas versiones permiten reemplazarlo en caliente, sin navegar ni
  // enfocar la pestaña.
  const PROVIDER_VERSIONS = Object.freeze({
    'chatgpt.com': 16, 'chat.openai.com': 16,
    'gemini.google.com': 14,
    'chat.deepseek.com': 16,
    'chat.qwen.ai': 10,
    'claude.ai': 5,
    'grok.com': 5,
    'perplexity.ai': 3, 'www.perplexity.ai': 3,
    'kimi.moonshot.cn': 6, 'kimi.com': 6, 'www.kimi.com': 6, 'kimi.ai': 6, 'www.kimi.ai': 6,
    'meta.ai': 1, 'www.meta.ai': 1,
    'poe.com': 4,
    'copilot.microsoft.com': 4, 'you.com': 4,
  });

  const VIGILIA_HOSTS = new Set([
    'chatgpt.com', 'chat.openai.com', 'gemini.google.com',
    'chat.deepseek.com', 'chat.qwen.ai', 'grok.com', 'kimi.moonshot.cn', 'kimi.com', 'www.kimi.com', 'kimi.ai', 'www.kimi.ai',
    'meta.ai', 'www.meta.ai',
  ]);
  const VIGILIA_PARSER_VERSION = 14;
  const VIGILIA_BRIDGE_VERSION = 3;
  const VIGILIA_RUNTIME_VERSION = 5;
  const VIGILIA_PROGRESS_BUILD = '2026-09-13.2-stop-lease';
  const VIGILIA_PARSER_MAIN = 'content-scripts/vigilia/dom/lector/validar.js';
  const VIGILIA_PROVIDER_MAIN = Object.freeze({
    'chatgpt.com': 'content-scripts/vigilia/dom/proveedores/chatgpt.js',
    'chat.openai.com': 'content-scripts/vigilia/dom/proveedores/chatgpt.js',
    'gemini.google.com': 'content-scripts/vigilia/dom/proveedores/gemini.js',
    'claude.ai': 'content-scripts/vigilia/dom/proveedores/claude.js',
    'chat.deepseek.com': 'content-scripts/vigilia/dom/proveedores/deepseek.js',
    'chat.qwen.ai': 'content-scripts/vigilia/dom/proveedores/qwen.js',
    'grok.com': 'content-scripts/vigilia/dom/proveedores/grok.js',
    'kimi.moonshot.cn': 'content-scripts/vigilia/dom/proveedores/kimi.js',
    'kimi.com': 'content-scripts/vigilia/dom/proveedores/kimi.js',
    'www.kimi.com': 'content-scripts/vigilia/dom/proveedores/kimi.js',
    'kimi.ai': 'content-scripts/vigilia/dom/proveedores/kimi.js',
    'www.kimi.ai': 'content-scripts/vigilia/dom/proveedores/kimi.js',
    'meta.ai': 'content-scripts/vigilia/dom/proveedores/meta.js',
    'www.meta.ai': 'content-scripts/vigilia/dom/proveedores/meta.js',
  });
  const VIGILIA_FOUNDATION_MAIN = [
    'content-scripts/vigilia/circuito.js',
    'content-scripts/vigilia/limites.js',
    'content-scripts/vigilia/dom/proveedores/contrato.js',
    'content-scripts/vigilia/dom/sensor/sensor.js',
    'content-scripts/vigilia/dom/lector/lector.js',
    VIGILIA_PARSER_MAIN,
    'content-scripts/vigilia/dom/escritor/escritor.js',
    'content-scripts/vigilia/puente/puente.js',
    'content-scripts/vigilia/pi/cliente.js',
    'content-scripts/vigilia/pi/memoria.js',
    'content-scripts/vigilia/ciclo/bitacora.js',
    'content-scripts/vigilia/ciclo/ciclo.js',
    'content-scripts/vigilia/aligerador.js',
  ];
  // cliente.js va primero: arma la petición que ciclo.js manda al ejecutor y es
  // una fábrica pura, así que reemplazarla no crea listeners.
  const VIGILIA_RUNTIME_MAIN = [
    'content-scripts/vigilia/pi/cliente.js',
    'content-scripts/vigilia/ciclo/ciclo.js',
    'content-scripts/vigilia/arranque.js',
    'content-scripts/vigilia/arranque-main.js',
  ];
  const VIGILIA_ISOLATED = [
    'content-scripts/vigilia/circuito.js',
    'content-scripts/addons-isolated.js',
    'content-scripts/bold-hud.js',
    'content-scripts/relay/endpoint-heartbeat-isolated.js',
    'content-scripts/vigilia/puente/steering-isolated.js',

    'content-scripts/vigilia/puente/progreso-isolated.js',
    'content-scripts/vigilia/puente/puente-isolated.js',
    'content-scripts/vigilia/arranque-isolated.js',
  ];

  let scanPromise = null;
  let scheduledScan = null;

  function withTimeout(promise, timeoutMs, fallback = null) {
    return new Promise(resolve => {
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true; clearTimeout(timer); resolve(value);
      };
      const timer = setTimeout(() => finish(fallback), timeoutMs);
      Promise.resolve(promise).then(finish, () => finish(fallback));
    });
  }

  function hostname(url) {
    try { return new URL(url).hostname.toLowerCase(); } catch (_) { return ''; }
  }

  async function probeMain(tabId, frameId) {
    try {
      const result = await withTimeout(chrome.scripting.executeScript({
        target: { tabId, frameIds: [frameId] }, world: 'MAIN',
        func: () => {
          const adapter = globalThis.__auroraRelayV2?.findProvider?.(location);
          let context = null;
          try { context = globalThis.__auroraRelaySurfaceContext?.() || null; } catch (_) {}
          return {
            ready: !!(adapter && globalThis.__auroraRelayContextV1?.passive),
            adapter: adapter?.id || null,
            adapterVersion: Number(adapter?.version) || null,
            context,
            passive: globalThis.__auroraRelayContextV1?.passive === true,
          };
        },
      }), 2500, null);
      if (!result) return { ready: false, error: 'probe_timeout' };
      return result?.[0]?.result || { ready: false };
    } catch (error) {
      return { ready: false, error: error?.message || String(error) };
    }
  }

  async function injectFiles(tabId, frameId, files, world) {
    const timeout = Symbol('inject_timeout');
    const result = await withTimeout(chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] }, world, files,
    }), 4500, timeout);
    if (result === timeout) throw new Error(`inject_timeout:${world.toLowerCase()}`);
  }

  async function ensureProviderCss(tabId, frameId, host) {
    const files = PROVIDER_CSS[host];
    if (!files?.length) return false;
    const timeout = Symbol('css_timeout');
    const result = await withTimeout(chrome.scripting.insertCSS({
      target: { tabId, frameIds: [frameId] }, files,
    }), 4500, timeout);
    if (result === timeout) throw new Error('inject_timeout:css');
    return true;
  }

  async function probeVigiliaIsolated(tabId, frameId) {
    try {
      const result = await withTimeout(chrome.scripting.executeScript({
        target: { tabId, frameIds: [frameId] }, world: 'ISOLATED',
        func: () => ({
          ready: Boolean(chrome?.runtime?.id && globalThis.__vigiliaPuenteIsolated),
          runtimeId: chrome?.runtime?.id || null,
          installed: Boolean(globalThis.__vigiliaPuenteIsolated),
          version: Number(globalThis.__vigiliaPuenteIsolatedVersion || 0),
          progressEnabled: document.documentElement?.dataset?.auroraAddonProgreso !== '0',
          progressBuild: String(globalThis.__auroraVigiliaProgress?.build || ''),
        }),
      }), 2500, null);
      if (!result) return { ready: false, error: 'vigilia_isolated_probe_timeout' };
      return result?.[0]?.result || { ready: false };
    } catch (error) {
      return { ready: false, error: error?.message || String(error) };
    }
  }

  async function ensureVigiliaFoundationMain(tabId, frameId, host) {
    const providerFile = VIGILIA_PROVIDER_MAIN[host];
    if (!providerFile) return { ok: false, error: 'vigilia_provider_missing', host };
    const probe = async () => {
      try {
        const result = await withTimeout(chrome.scripting.executeScript({
          target: { tabId, frameIds: [frameId] }, world: 'MAIN',
          func: () => {
            const driver = globalThis.__vigiliaContrato?.driverDe?.(location);
            return {
              ready: Boolean(
                driver
                && globalThis.__vigiliaSensor
                && globalThis.__vigiliaLector
                && globalThis.__vigiliaValidar
                && globalThis.__vigiliaEscritor
                && globalThis.__vigiliaPuente
                && globalThis.__vigiliaCliente
                && globalThis.__vigiliaMemoria
                && globalThis.__vigiliaBitacora
                && globalThis.__vigiliaCiclo
              ),
              driver: driver?.id || null,
            };
          },
        }), 2500, null);
        return result?.[0]?.result || { ready: false };
      } catch (error) {
        return { ready: false, error: error?.message || String(error) };
      }
    };
    let state = await probe();
    let injected = false;
    if (!state.ready) {
      // El driver debe ejecutarse DESPUÉS de contrato.js; si se carga antes,
      // registrar() no existe y el driver queda global pero no seleccionable.
      const contractFile = 'content-scripts/vigilia/dom/proveedores/contrato.js';
      const contractIndex = VIGILIA_FOUNDATION_MAIN.indexOf(contractFile);
      const foundationFiles = contractIndex >= 0
        ? [
            ...VIGILIA_FOUNDATION_MAIN.slice(0, contractIndex + 1),
            providerFile,
            ...VIGILIA_FOUNDATION_MAIN.slice(contractIndex + 1),
          ]
        : [...VIGILIA_FOUNDATION_MAIN, providerFile];
      await injectFiles(tabId, frameId, foundationFiles, 'MAIN');
      injected = true;
      state = await probe();
    }
    return { ok: state.ready === true, injected, driver: state.driver || null, error: state.error || null };
  }

  async function ensureVigiliaParserMain(tabId, frameId) {
    const probe = async () => {
      try {
        const result = await withTimeout(chrome.scripting.executeScript({
          target: { tabId, frameIds: [frameId] }, world: 'MAIN',
          func: () => Number(globalThis.__vigiliaValidar?.version || 0),
        }), 2500, null);
        return Number(result?.[0]?.result || 0);
      } catch (_) { return 0; }
    };
    let version = await probe();
    let injected = false;
    if (version < VIGILIA_PARSER_VERSION) {
      // Los content scripts MAIN declarados en manifest no se actualizan en
      // tabs ya abiertas tras chrome.runtime.reload(). El parser es puro y
      // reemplazable: reinjectarlo no crea listeners ni roba foco.
      await injectFiles(tabId, frameId, [VIGILIA_PARSER_MAIN], 'MAIN');
      injected = true;
      version = await probe();
    }
    return { ok: version >= VIGILIA_PARSER_VERSION, version, injected };
  }

  async function ensureVigiliaRuntimeMain(tabId, frameId) {
    const probe = async () => {
      try {
        const result = await withTimeout(chrome.scripting.executeScript({
          target: { tabId, frameIds: [frameId] }, world: 'MAIN',
          func: () => Number(globalThis.__vigiliaArranque?.version || 0),
        }), 2500, null);
        return Number(result?.[0]?.result || 0);
      } catch (_) { return 0; }
    };
    let version = await probe();
    let injected = false;
    if (version < VIGILIA_RUNTIME_VERSION) {
      await injectFiles(tabId, frameId, VIGILIA_RUNTIME_MAIN, 'MAIN');
      injected = true;
      version = await probe();
    }
    return { ok: version >= VIGILIA_RUNTIME_VERSION, version, injected };
  }

  async function ensureVigiliaBridge(tab, frame, reason = 'scan') {
    const tabId = tab.id;
    const frameId = Number(frame.frameId || 0);
    const host = hostname(frame.url || tab.url);
    if (!VIGILIA_HOSTS.has(host) || frameId !== 0) {
      return { ok: true, state: 'vigilia_not_applicable', tabId, frameId, host };
    }
    if (tab.discarded || tab.frozen) {
      return { ok: true, state: 'vigilia_deferred', tabId, frameId, host };
    }

    const foundation = await ensureVigiliaFoundationMain(tabId, frameId, host);
    if (!foundation.ok) {
      return {
        ok: false, state: 'vigilia_foundation_unavailable', tabId, frameId, host,
        reason, error: foundation.error || null,
      };
    }
    const parser = await ensureVigiliaParserMain(tabId, frameId);
    if (!parser.ok) {
      return {
        ok: false, state: 'vigilia_parser_unavailable', tabId, frameId, host,
        reason, parserVersion: parser.version,
      };
    }
    let isolated = await probeVigiliaIsolated(tabId, frameId);
    let injected = false;
    const progressOutdated = state => state?.progressEnabled !== false
      && String(state?.progressBuild || '') !== VIGILIA_PROGRESS_BUILD;
    if (!isolated.ready || Number(isolated.version || 0) < VIGILIA_BRIDGE_VERSION || progressOutdated(isolated)) {
      await injectFiles(tabId, frameId, VIGILIA_ISOLATED, 'ISOLATED');
      injected = true;
      isolated = await probeVigiliaIsolated(tabId, frameId);
    }
    if (!isolated.ready || Number(isolated.version || 0) < VIGILIA_BRIDGE_VERSION || progressOutdated(isolated)) {
      return {
        ok: false, state: 'vigilia_bridge_unavailable', tabId, frameId, host,
        reason, error: isolated.error || null,
      };
    }
    // arranque-main comprueba el puente antes de registrar listeners. Debe
    // correr después de reemplazar el mundo ISOLATED obsoleto; de otro modo
    // un runtime viejo aparenta existir pero ya no puede responder al ping.
    const runtime = await ensureVigiliaRuntimeMain(tabId, frameId);
    if (!runtime.ok) {
      return {
        ok: false, state: 'vigilia_runtime_unavailable', tabId, frameId, host,
        reason, runtimeVersion: runtime.version,
      };
    }
    return {
      ok: true, state: injected || foundation.injected ? 'vigilia_reconnected' : 'vigilia_alive',
      tabId, frameId, host, reason, injected: injected || foundation.injected,
      foundationInjected: foundation.injected,
      driver: foundation.driver,
      parserVersion: parser.version,
      parserInjected: parser.injected,
      runtimeVersion: runtime.version,
      runtimeInjected: runtime.injected,
    };
  }

  async function ensureProviderMain(tab, frame, reason = 'provider_main') {
    const tabId = tab.id;
    const frameId = Number(frame.frameId || 0);
    const host = hostname(frame.url || tab.url);
    const providerFile = PROVIDERS[host];
    if (!providerFile) return { ok: true, state: 'unsupported', tabId, frameId, host };
    if (tab.discarded) return { ok: true, state: 'deferred_discarded', tabId, frameId, host };
    if (tab.frozen) return { ok: true, state: 'deferred_frozen', tabId, frameId, host };

    let main = await probeMain(tabId, frameId);
    let mainInjected = false;
    if (!main.ready) {
      await injectFiles(tabId, frameId, [...BASE_MAIN, providerFile, ...CONTEXT_MAIN], 'MAIN');
      mainInjected = true;
      main = await probeMain(tabId, frameId);
    } else if (Number(main.adapterVersion || 0) < Number(PROVIDER_VERSIONS[host] || 0)) {
      await injectFiles(tabId, frameId, [providerFile], 'MAIN');
      mainInjected = true;
      main = await probeMain(tabId, frameId);
    }
    if (!main.ready) {
      return { ok: false, state: 'main_unavailable', tabId, frameId, host, error: main.error || null };
    }
    // Qwen y DeepSeek declaran providerErrorRetry. El lifecycle es quien observa
    // esos errores y ejecuta retryLastTurn con los delays del propio adapter.
    // Se puede reinyectar sin peligro: provider-lifecycle se deduplica por BUILD.
    if (PROVIDER_LIFECYCLE_HOSTS.has(host)) {
      await injectFiles(tabId, frameId, [PROVIDER_LIFECYCLE_MAIN], 'MAIN');
    }
    const cssInjected = await ensureProviderCss(tabId, frameId, host);
    return { ok: true, state: 'main_ready', tabId, frameId, host, reason, mainInjected, cssInjected, main };
  }

  async function ensureFrame(tab, frame, reason = 'scan') {
    const frameId = Number(frame.frameId || 0);
    if (frameId !== 0 && PROVIDERS[hostname(tab.url)]) {
      return {
        ok: true, state: 'ignored_provider_subframe', tabId: tab.id, frameId,
        host: hostname(frame.url || tab.url), reason,
      };
    }
    const resultado = await ensureProviderMain(tab, frame, reason);
    if (resultado.state !== 'main_ready') return resultado;
    const vigilia = await ensureVigiliaBridge(tab, frame, reason);
    if (!vigilia.ok) return vigilia;
    const { main, ...resto } = resultado;
    return {
      ...resto,
      state: resultado.mainInjected || vigilia.injected ? 'reconnected' : 'alive',
      context: main?.context || null,
      passiveContext: main?.passive === true,
      vigilia: vigilia.state,
    };
  }

  async function scan(reason = 'manual') {
    if (scanPromise) return scanPromise;
    scanPromise = (async () => {
      const jobs = [];
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) {
        if (!Number.isInteger(tab.id)) continue;
        let frames = [];
        try { frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id }) || []; } catch (_) {}
        if (!frames.length && PROVIDERS[hostname(tab.url)]) frames = [{ frameId: 0, url: tab.url }];
        for (const frame of frames) {
          if (!PROVIDERS[hostname(frame.url || tab.url)]) continue;
          jobs.push((async () => {
            try {
              return await withTimeout(
                ensureFrame(tab, frame, reason), 9000,
                { ok: true, state: 'deferred_timeout', tabId: tab.id, frameId: Number(frame.frameId || 0) },
              );
            } catch (error) {
              return { ok: false, state: 'error', tabId: tab.id, frameId: Number(frame.frameId || 0), error: error?.message || String(error) };
            }
          })());
        }
      }
      const reports = await Promise.all(jobs);
      return { ok: reports.every(item => item.ok), reason, reports };
    })();
    try { return await scanPromise; } finally { scanPromise = null; }
  }

  function scheduleScan(reason) {
    clearTimeout(scheduledScan);
    scheduledScan = setTimeout(() => {
      scheduledScan = null;
      scan(reason).catch(() => {});
    }, 300);
  }

  chrome.tabs.onActivated?.addListener?.(() => scheduleScan('tab_activated'));
  chrome.tabs.onUpdated?.addListener?.((_tabId, changeInfo) => {
    if (changeInfo.frozen === false || changeInfo.discarded === false || changeInfo.status === 'complete') {
      scheduleScan('tab_resumed');
    }
  });

  globalThis.AuroraRelayReinjector = Object.freeze({ scan, ensureFrame, ensureProviderMain, ensureVigiliaBridge, probeMain, probeVigiliaIsolated, scheduleScan });
})();
