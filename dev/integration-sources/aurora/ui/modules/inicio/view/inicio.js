const html = (...args) => globalThis.html(...args);
const { useEffect, useState } = globalThis.preactHooks;

import { extContext, auroraOnline, setTab, surfaceKind } from '../../../store.js';
import { registerAIView } from '../../../components/shared/ai-view-actions.js';
import { ConfirmDialog } from '../../../components/shared/confirm-dialog.js';
import { pingAurora } from '../scripts/dashboard.js';
import { browserHomeRequest, createSessionProfile, deleteSessionProfile, loadHomeCapabilities, loadPersonalHome } from '../scripts/home-data.js?v=v2-favorites';
import { homeModuleRegistry } from '../control-center/module-registry.js';
import { createHomeStateStore } from '../control-center/home-state-store.js';
import { createInstanceManager } from '../control-center/instance-manager.js';
import { createHomeSurfaceCoordinator } from '../control-center/surface-coordinator.js';
import { createActivityRegistry } from '../control-center/activity-registry.js';
import { createResumeRegistry } from '../control-center/resume-registry.js';
import { homeCapabilityRegistry } from '../control-center/capability-registry.js';
import { runHomeAction } from '../control-center/home-action-runner.js?v=v3-confirm-dialog';
import { moveModuleOrder, nudgeModuleOrder, resolveHomeModules } from '../control-center/home-layout.js';
import { homeCommandRegistry } from '../control-center/command-registry.js';
import { homeCommandBus, HOME_COMMAND_TYPES } from '../control-center/command-bus.js';
import { HomeShell } from '../control-center/home-shell.js?v=v3-workspace-flat';
import { ensureHomeCore } from '../control-center/home-core-bootstrap.js';
import { bindHomeCommandContext } from '../control-center/home-command-runtime.js';
import { ModuleHost } from '../control-center/module-host.js';

const EMPTY_HOME = Object.freeze({ shortcuts: [], favorites: [], reminders: [], launchers: [], profiles: [], paths: {} });
const EMPTY_BROWSER = Object.freeze({ tabs: [], bookmarks: [], topSites: [], recentlyClosed: [], capabilities: {}, errors: {}, windowId: null, browserInstanceId: null });
const HOME_ALIASES = Object.freeze({ chat: 'ai-chat', aiChat: 'ai-chat' });

ensureHomeCore();

const homeStateStore = createHomeStateStore();
const homeInstanceManager = createInstanceManager({ registry: homeModuleRegistry });
const homeSurfaceCoordinator = createHomeSurfaceCoordinator({ instanceManager: homeInstanceManager });
const homeActivityRegistry = createActivityRegistry({ registry: homeModuleRegistry, instanceManager: homeInstanceManager, stateStore: homeStateStore });
const homeResumeRegistry = createResumeRegistry({ registry: homeModuleRegistry, instanceManager: homeInstanceManager, stateStore: homeStateStore });

function homeParams() {
  try { return new URLSearchParams(globalThis.location?.search || ''); }
  catch (_) { return new URLSearchParams(); }
}

function requestedModule() {
  const raw = homeParams().get('homeMode');
  const id = HOME_ALIASES[raw] || raw;
  return homeModuleRegistry.has(id) ? id : '';
}

function requestedInstance() {
  return String(homeParams().get('homeInstance') || '').trim();
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 6) return 'Buenas noches';
  if (hour < 12) return 'Buenos días';
  if (hour < 19) return 'Buenas tardes';
  return 'Buenas noches';
}

function updateHomeUrl(moduleId, instanceId = '') {
  try {
    const url = new URL(globalThis.location.href);
    url.searchParams.set('homeMode', moduleId);
    if (instanceId) url.searchParams.set('homeInstance', instanceId);
    else url.searchParams.delete('homeInstance');
    globalThis.history?.replaceState?.(null, '', url);
  } catch (_) {}
}

function initialInstance() {
  const moduleId = requestedModule() || homeStateStore.snapshot().activeModule || 'search';
  if (homeModuleRegistry.has(moduleId) && homeStateStore.snapshot().activeModule !== moduleId) homeStateStore.setActiveModule(moduleId);
  const instanceId = requestedInstance();
  try { return homeInstanceManager.ensure(moduleId, { instanceId, focus: true }); }
  catch (_) { return homeInstanceManager.ensure(moduleId, { focus: true }); }
}

function browserCapabilities(extension, browser = EMPTY_BROWSER) {
  const connected = Boolean(extension);
  const supports = name => connected && browser.capabilities?.[name] !== false;
  const detail = (name, available, ready) => {
    if (!connected) return 'Requiere la extensión';
    if (!available) return browser.errors?.[name] || `API ${name} no disponible en este navegador`;
    return ready;
  };
  const refreshAction = id => [{ id: 'refresh', type: 'home.refresh-browser', label: `Actualizar ${id}`, risk: 'read', primary: true }];
  return [
    { id: 'browser.extension', title: 'Aurora Extension', kind: 'service', status: connected ? 'available' : 'unavailable', origin: 'browser', risk: 'read', detail: connected ? 'Control del navegador conectado' : 'Extensión no disponible', actions: refreshAction('navegador') },
    { id: 'browser.tabs', title: 'Tabs del navegador', kind: 'browser', status: supports('tabs') ? 'available' : 'unavailable', origin: 'browser', risk: 'read', detail: detail('tabs', supports('tabs'), `${(browser.tabs || []).length} tabs visibles para Aurora`), metadata: { count: (browser.tabs || []).length }, actions: refreshAction('tabs') },
    { id: 'browser.bookmarks', title: 'Bookmarks', kind: 'browser', status: supports('bookmarks') ? 'available' : 'unavailable', origin: 'browser', risk: 'read', detail: detail('bookmarks', supports('bookmarks'), `${(browser.bookmarks || []).length} elementos en la barra del navegador`), metadata: { count: (browser.bookmarks || []).length }, actions: refreshAction('bookmarks') },
  ];
}

function moduleIndicators(modules, instanceManager, personal) {
  const result = {};
  for (const module of modules) {
    if (module.id === 'agent') {
      const agents = instanceManager.list('agent');
      const attention = agents.filter(item => item.state?.requiresAttention === true || item.state?.runtimeState === 'attention').length;
      const running = agents.filter(item => item.state?.runtimeActive === true).length;
      const errors = agents.filter(item => item.state?.runtimeState === 'error').length;
      const completed = agents.filter(item => item.state?.runtimeState === 'result').length;
      if (attention) result.agent = { tone: 'attention', text: '!', label: `${attention} Agent requiere atención` };
      else if (running) result.agent = { tone: 'working', text: running > 1 ? String(running) : '●', label: `${running} Agent trabajando` };
      else if (errors) result.agent = { tone: 'error', text: '!', label: `${errors} Agent con error` };
      else if (completed) result.agent = { tone: 'done', text: '✓', label: 'Último Agent terminado' };
    }
    if (module.id === 'reminders') {
      const pending = (personal?.reminders || []).filter(item => !item?.done && !item?.completed).length;
      if (pending) result.reminders = { tone: 'count', text: String(Math.min(99, pending)), label: `${pending} recordatorios pendientes` };
    }
  }
  return result;
}

export function Inicio() {
  const [homeState, setHomeState] = useState(() => homeStateStore.snapshot());
  const [activeInstanceId, setActiveInstanceId] = useState(() => initialInstance()?.id || '');
  const [, setInstanceRevision] = useState(0);
  const [, setContinuityRevision] = useState(0);
  const [capabilityRevision, setCapabilityRevision] = useState(0);
  const [editMode, setEditMode] = useState(false);
  const [online, setOnline] = useState(auroraOnline.value);
  const [extension, setExtension] = useState(extContext.value);
  const [version, setVersion] = useState('');
  const [personal, setPersonal] = useState(EMPTY_HOME);
  const [browser, setBrowser] = useState(EMPTY_BROWSER);
  const [browserRefreshing, setBrowserRefreshing] = useState(false);
  const [notice, setNotice] = useState('');
  const [contextToolbar, setContextToolbar] = useState(null);

  const refreshPersonal = async () => {
    try { setPersonal(await loadPersonalHome()); }
    catch (error) { if (error?.message !== 'Not Found') setNotice(error?.message || 'No se pudo cargar Home'); }
  };

  const refreshCapabilities = async () => {
    try {
      const result = await loadHomeCapabilities();
      homeCapabilityRegistry.replaceSource('server', Array.isArray(result?.capabilities) ? result.capabilities : []);
      return result;
    } catch (error) {
      homeCapabilityRegistry.clearSource('server');
      console.warn('[Aurora Home] capability discovery:', error?.message || error);
      return null;
    }
  };

  const REFRESH_BROWSER_MAX_RETRIES = 4;

  const refreshBrowser = async (attempt = 0) => {
    if (!extension) {
      setBrowser(EMPTY_BROWSER);
      homeCapabilityRegistry.replaceSource('browser', browserCapabilities(null, EMPTY_BROWSER));
      return;
    }
    if (attempt === 0) setBrowserRefreshing(true);
    try {
      const result = await browserHomeRequest({ type: 'HOME_BROWSER_SNAPSHOT' }).catch(error => ({ success: false, error: error?.message }));
      if (result?.success) {
        const next = { ...EMPTY_BROWSER, ...result };
        setBrowser(next);
        homeCapabilityRegistry.replaceSource('browser', browserCapabilities(extension, next));
        if (Object.keys(next.errors || {}).length) console.warn('[Aurora Home] APIs parciales del navegador:', next.errors);
        return;
      }
      if (result?.error) console.warn('[Aurora Home] browser snapshot:', result.error);
      homeCapabilityRegistry.replaceSource('browser', browserCapabilities(extension, browser));
      // reload/reinicio: el service worker de la extensión puede tardar en despertar
      // y perder el primer intento. Reintenta con backoff en vez de quedar vacío.
      if (attempt < REFRESH_BROWSER_MAX_RETRIES) {
        setTimeout(() => refreshBrowser(attempt + 1), 1000 * (attempt + 1));
      }
    } finally {
      if (attempt === 0) setBrowserRefreshing(false);
    }
  };

  useEffect(() => {
    const offHome = homeStateStore.subscribe(setHomeState);
    const offInstances = homeInstanceManager.subscribe(() => setInstanceRevision(value => value + 1));
    const offActivity = homeActivityRegistry.subscribe(() => setContinuityRevision(value => value + 1));
    const offResume = homeResumeRegistry.subscribe(() => setContinuityRevision(value => value + 1));
    const offCapabilities = homeCapabilityRegistry.subscribe(() => setCapabilityRevision(value => value + 1));
    const offOnline = auroraOnline.subscribe(setOnline);
    const offExtension = extContext.subscribe(setExtension);
    pingAurora().then(data => setVersion(data?.version || '')).catch(() => {});
    refreshPersonal();
    refreshCapabilities();
    homeCapabilityRegistry.replaceSource('browser', browserCapabilities(extContext.value, EMPTY_BROWSER));
    return () => { offHome(); offInstances(); offActivity(); offResume(); offCapabilities(); offOnline(); offExtension(); };
  }, []);

  // El background emite este evento cuando cambia una tab (incluido entrar o
  // salir de Split View). Refresca sólo Home, con debounce corto para agrupar
  // los dos eventos que Brave suele emitir durante una misma operación.
  useEffect(() => {
    let timer = null;
    const onTabsChanged = () => {
      clearTimeout(timer);
      timer = setTimeout(() => refreshBrowser(), 120);
    };
    globalThis.addEventListener?.('aurora:browser-tabs-changed', onTabsChanged);
    return () => { clearTimeout(timer); globalThis.removeEventListener?.('aurora:browser-tabs-changed', onTabsChanged); };
  }, [extension?.surfaceInstanceId]);

  useEffect(() => {
    const context = { personal, browser, online, extension, surfaceKind, capabilities: homeCapabilityRegistry.list() };
    homeActivityRegistry.setContext(context);
    homeResumeRegistry.setContext(context);
  }, [personal, browser, online, extension, capabilityRevision]);

  useEffect(() => { refreshBrowser(); }, [extension?.surfaceInstanceId]);
  useEffect(() => { if (online) refreshCapabilities(); }, [online]);

  useEffect(() => {
    const instance = homeInstanceManager.get(activeInstanceId);
    if (instance) homeSurfaceCoordinator.mount(instance);
  }, [activeInstanceId]);

  useEffect(() => {
    const openSettings = () => setTab('ajustes');
    globalThis.addEventListener?.('AURORA_HOME_OPEN_SETTINGS', openSettings);
    return () => globalThis.removeEventListener?.('AURORA_HOME_OPEN_SETTINGS', openSettings);
  }, []);

  const activateModule = (id, options = {}) => {
    if (!homeModuleRegistry.has(id)) return null;
    if (options.keepEdit !== true) setEditMode(false);
    setNotice('');
    setContextToolbar(null);
    const previous = homeInstanceManager.get(activeInstanceId);
    let instance = null;
    try {
      if (options.newInstance) instance = homeInstanceManager.create(id, { focus: true, state: options.state || {} });
      else if (options.instanceId) instance = homeInstanceManager.ensure(id, { instanceId: options.instanceId, focus: true });
      else if (previous?.moduleId === id) instance = homeInstanceManager.focus(previous.id);
      else instance = homeInstanceManager.mostRecent(id) || homeInstanceManager.ensure(id, { focus: true });
    } catch (error) {
      setNotice(error?.message || String(error));
      return null;
    }
    if (previous?.id && previous.id !== instance?.id) homeInstanceManager.background(previous.id);
    if (instance?.id) homeInstanceManager.focus(instance.id);
    homeStateStore.setActiveModule(id);
    setActiveInstanceId(instance?.id || '');
    updateHomeUrl(id, instance?.id || '');
    return instance;
  };

  const newInstance = id => activateModule(id, { newInstance: true });

  const duplicateInstance = id => {
    const source = (homeInstanceManager.get(activeInstanceId)?.moduleId === id)
      ? homeInstanceManager.get(activeInstanceId)
      : homeInstanceManager.mostRecent(id);
    if (!source) return newInstance(id);
    try {
      const copy = homeInstanceManager.duplicate(source.id, { focus: true });
      return copy ? activateModule(id, { instanceId: copy.id }) : null;
    } catch (error) {
      setNotice(error?.message || String(error));
      return null;
    }
  };

  const focusInstance = id => {
    const target = homeInstanceManager.get(id);
    if (!target) return null;
    return activateModule(target.moduleId, { instanceId: target.id });
  };

  const closeInstance = id => {
    const closing = homeInstanceManager.get(id);
    if (!closing) return false;
    if (closing.moduleId === 'agent' && closing.state?.runtimeActive === true) {
      setNotice('Agent está ejecutándose. Detén la ejecución antes de cerrar esta instancia.');
      return false;
    }
    const wasActive = closing.id === activeInstanceId;
    if (!homeInstanceManager.close(closing.id)) return false;
    if (!wasActive) return true;
    const fallback = homeInstanceManager.mostRecent(closing.moduleId)
      || homeInstanceManager.ensure(closing.moduleId, { focus: true });
    setActiveInstanceId(fallback.id);
    homeStateStore.setActiveModule(closing.moduleId);
    updateHomeUrl(closing.moduleId, fallback.id);
    return true;
  };

  const openModuleInTab = async (id, options = {}) => {
    if (!homeModuleRegistry.has(id)) return null;
    try {
      const current = homeInstanceManager.get(activeInstanceId);
      const explicit = options.instanceId ? homeInstanceManager.get(options.instanceId) : null;
      const instance = options.newInstance
        ? homeInstanceManager.create(id, { focus: false })
        : (explicit?.moduleId === id ? explicit : current?.moduleId === id ? current : homeInstanceManager.mostRecent(id) || homeInstanceManager.ensure(id, { focus: false }));
      if (extension) {
        const result = await browserHomeRequest({
          type: 'HOME_OPEN_MODULE_TAB',
          moduleId: id,
          instanceId: instance?.id || '',
          active: options.background !== true,
        });
        if (!result?.success) throw new Error(result?.error || 'No se pudo abrir el módulo');
      } else {
        const target = new URL(globalThis.location.href);
        target.searchParams.set('tab', 'inicio');
        target.searchParams.set('homeMode', id);
        if (instance?.id) target.searchParams.set('homeInstance', instance.id);
        const opened = globalThis.open?.(target.href, '_blank', 'noopener');
        if (opened && options.background === false) opened.focus?.();
      }
      return instance;
    } catch (error) {
      setNotice(error?.message || 'No se pudo abrir el módulo');
      return null;
    }
  };

  const openModulePrimary = id => {
    const strategy = homeStateStore.getModuleOpenStrategy(id);
    if (strategy === 'new-tab') return openModuleInTab(id, { background: false, newInstance: false });
    if (strategy === 'background') return openModuleInTab(id, { background: true, newInstance: false });
    return activateModule(id);
  };

  const reorderModule = (sourceId, targetId) => {
    const all = homeModuleRegistry.list();
    homeStateStore.setModuleOrder(moveModuleOrder(all, homeStateStore.snapshot(), sourceId, targetId));
  };

  const nudgeModule = (moduleId, delta) => {
    const all = homeModuleRegistry.list();
    homeStateStore.setModuleOrder(nudgeModuleOrder(all, homeStateStore.snapshot(), moduleId, delta));
  };

  const togglePinnedModule = (moduleId, shouldPin) => {
    const snapshot = homeStateStore.snapshot();
    const pinned = new Set(snapshot.pinnedModules || []);
    const hidden = new Set(snapshot.hiddenModules || []);
    if (shouldPin) {
      pinned.add(moduleId);
      hidden.delete(moduleId);
    } else {
      pinned.delete(moduleId);
    }
    homeStateStore.setHiddenModules([...hidden]);
    homeStateStore.setPinnedModules([...pinned]);
  };

  const setModuleVisible = (moduleId, visible) => {
    if (!homeModuleRegistry.has(moduleId)) return;
    const snapshot = homeStateStore.snapshot();
    const hidden = new Set(snapshot.hiddenModules || []);
    const pinned = new Set(snapshot.pinnedModules || []);
    if (visible) {
      hidden.delete(moduleId);
    } else {
      const visibleCount = homeModuleRegistry.list().filter(module => !hidden.has(module.id)).length;
      if (visibleCount <= 1) {
        setNotice('Home necesita al menos un módulo visible.');
        return;
      }
      hidden.add(moduleId);
      pinned.delete(moduleId);
    }
    homeStateStore.setPinnedModules([...pinned]);
    const next = homeStateStore.setHiddenModules([...hidden]);
    if (!visible && snapshot.activeModule === moduleId) {
      const fallback = resolveHomeModules(homeModuleRegistry.list(), next, { includeHidden: false, pinnedFirst: true })[0];
      if (fallback) activateModule(fallback.id, { keepEdit: true });
    }
  };

  const setModuleOpenStrategy = (moduleId, strategy) => {
    try { homeStateStore.setModuleOpenStrategy(moduleId, strategy); }
    catch (error) { setNotice(error?.message || String(error)); }
  };

  const resetHomeLayout = async () => {
    if (!(await ConfirmDialog.show({ title: 'Restaurar Home', message: '¿Restaurar orden, visibilidad, fijados y estrategia de apertura de Home?', confirmLabel: 'Restaurar' }))) return;
    homeStateStore.resetLayout();
  };

  const setHomeEditMode = value => {
    setContextToolbar(null);
    setNotice('');
    setEditMode(Boolean(value));
  };

  const createProfile = async (name, options = {}) => {
    const tabs = (browser.tabs || []).map(tab => ({
      url: tab.url, title: tab.title, favIconUrl: tab.favIconUrl, splitViewId: tab.splitViewId,
    })).filter(tab => /^https?:/i.test(String(tab.url || '')));
    const active = (browser.tabs || []).find(tab => tab.active && /^https?:/i.test(String(tab.url || '')));
    const groups = {};
    for (const tab of tabs) {
      if (Number.isInteger(tab.splitViewId) && tab.splitViewId >= 0) {
        groups[tab.splitViewId] = [...(groups[tab.splitViewId] || []), tab.url];
      }
    }
    try {
      await createSessionProfile({
        name,
        icon: options.icon || 'grid',
        color: options.color || '',
        browserInstanceId: extension?.browserInstanceId || browser.browserInstanceId || null,
        windowId: extension?.windowId ?? browser.windowId ?? null,
        tabs,
        activeUrl: active?.url || tabs[0]?.url || null,
        splitGroups: Object.entries(groups).map(([splitViewId, urls]) => ({ splitViewId: Number(splitViewId), urls })),
      });
      await refreshPersonal();
      setNotice(`Perfil “${name}” guardado con ${tabs.length} pestañas.`);
    } catch (error) { setNotice(error?.message || String(error)); }
  };

  const activateProfile = async profile => {
    if (!extension) { setNotice('Conecta la extensión para activar un perfil.'); return; }
    const result = await browserHomeRequest({ type: 'HOME_PROFILE_ACTIVATE', profile });
    if (!result?.success) { setNotice(result?.error || 'No se pudo activar el perfil'); return result; }
    const created = Number(result.created?.length || 0);
    const scope = result.targetMismatch ? ' (guardado en otro navegador; aplicado aquí)' : '';
    const split = result.splitViewPending ? ' Split View queda registrado para restauración manual.' : '';
    const state = result.workspace?.reused ? 'abierto' : 'creado';
    setNotice(`Workspace “${profile.name}” ${state}${scope}: ${created} pestaña${created === 1 ? '' : 's'} nueva${created === 1 ? '' : 's'}.${split}`);
    await refreshBrowser();
    return result;
  };

  const removeProfile = async profile => {
    if (!profile?.id) return;
    if (!(await ConfirmDialog.show({ title: 'Eliminar perfil', message: `¿Eliminar el perfil "${profile.name}"?`, confirmLabel: 'Eliminar', danger: true }))) return;
    try { await deleteSessionProfile(profile.id); await refreshPersonal(); }
    catch (error) { setNotice(error?.message || String(error)); }
  };

  useEffect(() => {
    const offOpen = homeCommandBus.on(HOME_COMMAND_TYPES.MODULE_OPEN, payload => activateModule(payload?.moduleId, { instanceId: payload?.instanceId || '' }));
    const offNew = homeCommandBus.on(HOME_COMMAND_TYPES.MODULE_NEW_INSTANCE, payload => newInstance(payload?.moduleId));
    const offOpenTab = homeCommandBus.on(HOME_COMMAND_TYPES.MODULE_OPEN_TAB, payload => openModuleInTab(payload?.moduleId, payload?.options || {}));
    const offDuplicate = homeCommandBus.on(HOME_COMMAND_TYPES.MODULE_DUPLICATE_INSTANCE, payload => duplicateInstance(payload?.moduleId));
    const offChatCreate = homeCommandBus.on(HOME_COMMAND_TYPES.CHAT_CREATE, payload => {
      const instance = newInstance('ai-chat');
      if (instance?.id && payload?.draft) homeInstanceManager.patchState(instance.id, { draft: String(payload.draft) });
      return instance;
    });
    const offAgentStart = homeCommandBus.on(HOME_COMMAND_TYPES.AGENT_START, payload => {
      const instance = newInstance('agent');
      if (instance?.id) homeInstanceManager.patchState(instance.id, {
        objective: String(payload?.objective || payload?.draft || '').trim(),
        agentKind: String(payload?.kind || 'general'),
        runtimeActive: false,
      });
      return instance;
    });
    const offClose = homeCommandBus.on(HOME_COMMAND_TYPES.MODULE_CLOSE_INSTANCE, payload => closeInstance(String(payload?.instanceId || '')));
    return () => { offOpen(); offNew(); offOpenTab(); offDuplicate(); offChatCreate(); offAgentStart(); offClose(); };
  }, [activeInstanceId]);

  useEffect(() => registerAIView({
    id: 'inicio',
    description: 'Aurora Home Control Center: módulos, instancias, comandos y estado persistente.',
    actions: {
      status: { description: 'Estado actual de Home.', readOnly: true, run: () => ({
        online, version, activeModule: homeState.activeModule, activeInstanceId,
        modules: homeModuleRegistry.list().map(module => module.id),
        layout: { pinned: homeState.pinnedModules, hidden: homeState.hiddenModules, openStrategies: homeState.moduleOpenStrategies },
        capabilities: homeCapabilityRegistry.summary(),
        instances: homeInstanceManager.list().map(instance => ({ id: instance.id, moduleId: instance.moduleId, status: instance.status })),
      }) },
      open_module: { description: 'Abre un módulo de Home.', input: { id: { type: 'string', required: true } }, run: ({ id }) => {
        if (!homeModuleRegistry.has(id)) throw new Error(`Módulo desconocido: ${id}`);
        return activateModule(id);
      } },
    },
  }), [online, version, homeState.activeModule, activeInstanceId]);

  const openUrl = async (url, newTab = false) => {
    if (extension) {
      const result = await browserHomeRequest({ type: 'HOME_OPEN_URL', url, disposition: newTab || surfaceKind !== 'newtab' ? 'new' : 'current' });
      if (!result?.success) setNotice(result?.error || 'No se pudo abrir');
      return;
    }
    globalThis.open?.(url, newTab ? '_blank' : '_self', 'noopener');
  };

  const commandContext = { commandBus: homeCommandBus, stateStore: homeStateStore, instanceManager: homeInstanceManager, capabilityRegistry: homeCapabilityRegistry };
  useEffect(() => bindHomeCommandContext(commandContext), []);

  const activityItems = homeActivityRegistry.list({ limit: 5 });
  const resumeItems = homeResumeRegistry.list({ limit: 6 });
  const openContinuityItem = item => {
    if (!item?.moduleId) return null;
    return activateModule(item.moduleId, { instanceId: item.instanceId || '' });
  };
  const openContinuityItemInTab = (item, background = false) => {
    if (!item?.moduleId) return null;
    return openModuleInTab(item.moduleId, { instanceId: item.instanceId || '', background });
  };

  const cleanupInstances = (moduleId = '') => {
    if (!moduleId) return { ok: false, reason: 'missing_module' };
    const definition = homeModuleRegistry.get(moduleId);
    if (!definition) return { ok: false, reason: 'unknown_module' };
    if (definition.capabilities?.multipleInstances !== true) {
      setNotice(`${definition.title} no admite instancias múltiples.`);
      return { ok: false, reason: 'single_instance' };
    }
    const all = homeInstanceManager.list(moduleId)
      .sort((a, b) => a.lastFocusedAt - b.lastFocusedAt);
    const active = activeInstanceId;
    const removable = all.filter(record =>
      record.id !== active
      && (record.status === 'suspended' || record.status === 'background'),
    );
    if (!removable.length) {
      setNotice(`${definition.title}: no hay instancias suspendidas/en segundo plano para limpiar.`);
      return { ok: true, removed: 0, message: 'nothing_to_clean' };
    }
    for (const record of removable) homeInstanceManager.close(record.id);
    setNotice(`${definition.title}: se cerraron ${removable.length} instancias en segundo plano/suspendidas.`);
    return { ok: true, removed: removable.length };
  };

  let services = null;
  const executeHomeAction = (action, options = {}) => runHomeAction(action, services || {}, options);

  services = {
    personal, browser, extension, surfaceKind,
    activityItems, resumeItems,
    modules: homeModuleRegistry.list(),
    capabilities: homeCapabilityRegistry.list(),
    capabilitySummary: homeCapabilityRegistry.summary(),
    greeting: greeting(),
    setNotice,
    setContextToolbar: descriptor => setContextToolbar(descriptor && typeof descriptor === 'object' ? descriptor : null),
    refreshPersonal,
    refreshBrowser,
    browserRefreshing,
    refreshCapabilities,
    openUrl,
    openModuleInTab,
    activateModule,
    newInstance,
    duplicateInstance,
    closeInstance,
    focusInstance,
    cleanupInstances,
    instanceManager: homeInstanceManager,
    capabilityRegistry: homeCapabilityRegistry,
    patchInstanceState: (id, patch = {}) => homeInstanceManager.patchState(id, patch),
    commandRegistry: homeCommandRegistry,
    commandBus: homeCommandBus,
    executeCommand: (id, input = {}) => homeCommandRegistry.execute(id, input, commandContext),
    executeCommandText: raw => homeCommandRegistry.executeText(raw, commandContext),
    setTopLevelTab: setTab,
    focusBrowserTab: id => browserHomeRequest({ type: 'HOME_FOCUS_TAB', tabId: id }),
    newBrowserTab: () => browserHomeRequest({ type: 'HOME_NEW_TAB' }),
    unsplitBrowserTab: async id => {
      const result = await browserHomeRequest({ type: 'HOME_UNSPLIT_VIEW', tabId: id });
      if (!result?.success) setNotice(result?.error || 'No se pudo separar Split View');
      else if (result.message) setNotice(result.message);
      await refreshBrowser();
      return result;
    },
    splitBrowserTab: async (sourceId, mode, targetId) => {
      const result = await browserHomeRequest({ type: 'HOME_SPLIT_VIEW', sourceId, mode, targetId });
      if (!result?.success) setNotice(result?.error || 'Brave no permitió crear Split View desde Aurora');
      else if (result.message) setNotice(result.message);
      await refreshBrowser();
      return result;
    },
    duplicateBrowserTab: async id => { const r = await browserHomeRequest({ type: 'HOME_DUPLICATE_TAB', tabId: id }); await refreshBrowser(); return r; },
    closeBrowserTab: async id => { const r = await browserHomeRequest({ type: 'HOME_CLOSE_TAB', tabId: id }); await refreshBrowser(); return r; },
    addBookmark: async (url, title) => { const r = await browserHomeRequest({ type: 'HOME_ADD_BOOKMARK', url, title }); await refreshBrowser(); return r; },
    removeBookmark: async id => { const r = await browserHomeRequest({ type: 'HOME_REMOVE_BOOKMARK', id }); await refreshBrowser(); return r; },
    browserRequest: browserHomeRequest,
    executeHomeAction,
    openContinuityItem,
    openContinuityItemInTab,
  };

  const allModules = homeModuleRegistry.list();
  const editorModules = resolveHomeModules(allModules, homeState, { includeHidden: true, pinnedFirst: false });
  const modules = resolveHomeModules(allModules, homeState, { includeHidden: false, pinnedFirst: true });
  const activeId = modules.some(module => module.id === homeState.activeModule) ? homeState.activeModule : modules[0]?.id || 'search';
  let activeInstance = homeInstanceManager.get(activeInstanceId);
  if (!activeInstance || activeInstance.moduleId !== activeId) {
    activeInstance = homeInstanceManager.mostRecent(activeId) || homeInstanceManager.ensure(activeId, { focus: false });
  }
  const activeInstances = homeInstanceManager.list(activeId);
  const indicators = moduleIndicators(modules, homeInstanceManager, personal);

  return html`
    <${HomeShell}
      modules=${modules}
      editorModules=${editorModules}
      homeState=${homeState}
      editMode=${editMode}
      activeId=${activeId}
      activeInstance=${activeInstance}
      activeInstances=${activeInstances}
      moduleIndicators=${indicators}
      activityItems=${activityItems}
      contextToolbar=${contextToolbar?.moduleId === activeId ? contextToolbar : null}
      online=${online}
      version=${version}
      notice=${notice}
      onPrimaryOpen=${openModulePrimary}
      onActivate=${activateModule}
      onOpenTab=${openModuleInTab}
      onNewInstance=${newInstance}
      onDuplicateInstance=${duplicateInstance}
      onCloseInstance=${closeInstance}
      onFocusInstance=${focusInstance}
      onCleanupInstances=${cleanupInstances}
      onOpenActivity=${openContinuityItem}
      onOpenActivityTab=${openContinuityItemInTab}
      onToggleEdit=${setHomeEditMode}
      onReorderModule=${reorderModule}
      onNudgeModule=${nudgeModule}
      onTogglePinned=${togglePinnedModule}
      onToggleVisible=${setModuleVisible}
      onOpenStrategy=${setModuleOpenStrategy}
      onResetLayout=${resetHomeLayout}
      onDismissNotice=${() => setNotice('')}
      profiles=${personal.profiles || []}
      browserTabs=${browser.tabs || []}
      extension=${extension}
      onCreateProfile=${createProfile}
      onActivateProfile=${activateProfile}
      onDeleteProfile=${removeProfile}
    >
      <${ModuleHost}
        registry=${homeModuleRegistry}
        activeId=${activeId}
        activeInstance=${activeInstance}
        services=${services}
        stateStore=${homeStateStore}
        instanceManager=${homeInstanceManager}
        interactive=${!editMode}
      />
    <//>
  `;
}

export default Inicio;
