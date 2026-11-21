const html = (...args) => globalThis.html(...args);
const { useEffect, useLayoutEffect, useState, useErrorBoundary } = globalThis.preactHooks;

import { Alert, AlertTitle, AlertDescription } from '../../../components/basics/alert/Alert.js';
import { Button } from '../../../components/basics/button/Button.js';
import { Spinner } from '../../../components/basics/spinner/Spinner.js';

const COMPONENT_CACHE = new Map();
const LOAD_CACHE = new Map();

function pickComponent(module) {
  if (typeof module === 'function') return module;
  if (typeof module?.default === 'function') return module.default;
  return Object.values(module || {}).find(value => typeof value === 'function') || null;
}

function loadHomeModule(definition) {
  if (COMPONENT_CACHE.has(definition.id)) return Promise.resolve(COMPONENT_CACHE.get(definition.id));
  if (LOAD_CACHE.has(definition.id)) return LOAD_CACHE.get(definition.id);
  const promise = Promise.resolve(definition.load())
    .then(module => {
      const component = pickComponent(module);
      if (!component) throw new Error(`${definition.title} no exporta un componente`);
      COMPONENT_CACHE.set(definition.id, component);
      LOAD_CACHE.delete(definition.id);
      return component;
    })
    .catch(error => {
      LOAD_CACHE.delete(definition.id);
      throw error;
    });
  LOAD_CACHE.set(definition.id, promise);
  return promise;
}

function keepAliveFor(definition, instance, services) {
  if (definition?.keepAlive) return true;
  if (typeof definition?.keepAliveWhen !== 'function') return false;
  try { return definition.keepAliveWhen(instance, services) === true; }
  catch (error) { console.warn('[Aurora Home] keepAliveWhen failed', definition?.id, error); return false; }
}

function ModuleMount({ definition, instance, active, services, stateStore }) {
  const [Component, setComponent] = useState(() => COMPONENT_CACHE.get(definition.id) || null);
  const [error, setError] = useState(null);
  const [crash, resetCrash] = useErrorBoundary(error => console.error('[Aurora Home] module crashed', definition.id, error));

  useLayoutEffect(() => {
    if (Component || error) return;
    let alive = true;
    loadHomeModule(definition)
      .then(next => { if (alive) setComponent(() => next); })
      .catch(reason => { if (alive) setError(reason); });
    return () => { alive = false; };
  }, [definition.id, Component, error]);

  if (crash) return html`
    <div class="p-6">
      <${Alert} tone="err" icon="warning">
        <${AlertTitle}>${definition.title} se detuvo<//>
        <${AlertDescription}>
          ${crash?.message || String(crash)}
          <div class="mt-2"><${Button} variant="outline" size="sm" onClick=${resetCrash}>Reintentar<//><//>
        <//>
      <//>
    </div>
  `;
  if (error) return html`
    <div class="p-6">
      <${Alert} tone="err" icon="warning">
        <${AlertTitle}>No se pudo abrir ${definition.title}<//>
        <${AlertDescription}>
          ${error?.message || String(error)}
          <div class="mt-2"><${Button} variant="outline" size="sm" onClick=${() => { setError(null); setComponent(null); }}>Reintentar<//><//>
        <//>
      <//>
    </div>
  `;
  if (!Component) return html`<div class="flex items-center gap-2 p-6" style="color:var(--aurora-text-dim);" role="status"><${Spinner} size=${15} /><span>Abriendo ${definition.title}…</span></div>`;
  return html`<${Component} module=${definition} instance=${instance} active=${active} services=${services} stateStore=${stateStore}/>`;
}

export function ModuleHost({ registry, activeId, activeInstance, services, stateStore, instanceManager, interactive = true }) {
  const activeDefinition = interactive ? registry.get(activeId) : null;
  const [visited, setVisited] = useState(() => new Set(
    activeInstance?.id && activeDefinition?.mountPolicy !== 'shared' ? [activeInstance.id] : [],
  ));
  const [visitedShared, setVisitedShared] = useState(() => new Set(
    activeDefinition?.mountPolicy === 'shared' ? [activeDefinition.id] : [],
  ));

  useEffect(() => {
    if (!activeInstance?.id || !activeDefinition) return;
    if (activeDefinition.mountPolicy === 'shared') {
      setVisitedShared(current => {
        if (current.has(activeDefinition.id)) return current;
        const next = new Set(current);
        next.add(activeDefinition.id);
        return next;
      });
      return;
    }
    setVisited(current => {
      if (current.has(activeInstance.id)) return current;
      const next = new Set(current);
      next.add(activeInstance.id);
      return next;
    });
  }, [activeInstance?.id, activeDefinition?.id]);

  const mounts = [];
  for (const instanceId of visited) {
    const instance = instanceManager?.get(instanceId);
    if (!instance) continue;
    const definition = registry.get(instance.moduleId);
    if (!definition || definition.mountPolicy === 'shared') continue;
    const active = instance.id === activeInstance?.id;
    if (!active && !keepAliveFor(definition, instance, services)) continue;
    mounts.push({ definition, instance, active, key: instance.id, shared: false });
  }

  for (const moduleId of visitedShared) {
    const definition = registry.get(moduleId);
    if (!definition || definition.mountPolicy !== 'shared') continue;
    const active = activeDefinition?.id === moduleId;
    const instance = active
      ? activeInstance
      : instanceManager?.mostRecent?.(moduleId);
    if (!instance) continue;
    if (!active && !keepAliveFor(definition, instance, services)) continue;
    mounts.push({ definition, instance, active, key: `shared:${moduleId}`, shared: true });
  }

  if (interactive && activeInstance?.id && !mounts.some(item => item.active)) {
    const definition = registry.get(activeId);
    if (definition) mounts.push({
      definition,
      instance: activeInstance,
      active: true,
      key: definition.mountPolicy === 'shared' ? `shared:${definition.id}` : activeInstance.id,
      shared: definition.mountPolicy === 'shared',
    });
  }

  const renderMount = ({ definition, instance, active, key, shared }) => shared ? html`
    <section
      key=${key}
      class=${`${active ? 'is-active' : 'is-cached'}`}
      data-home-module=${definition.id}
      data-home-instance=${instance.id}
      data-home-mount-policy="shared"
      aria-hidden=${active ? 'false' : 'true'}
      style=${active ? '' : 'display:none'}
    >
      <${ModuleMount} definition=${definition} instance=${instance} active=${active} services=${services} stateStore=${stateStore}/>
    </section>
  ` : html`
    <section
      key=${instance.id}
      class=${`${active ? 'is-active' : 'is-cached'}`}
      data-home-module=${definition.id}
      data-home-instance=${instance.id}
      data-home-mount-policy="instance"
      aria-hidden=${active ? 'false' : 'true'}
      style=${active ? '' : 'display:none'}
    >
      <${ModuleMount} definition=${definition} instance=${instance} active=${active} services=${services} stateStore=${stateStore}/>
    </section>
  `;

  return html`<div class="">${mounts.map(renderMount)}</div>`;
}

export default ModuleHost;
