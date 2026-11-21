function ids(value) {
  return Array.isArray(value) ? [...new Set(value.map(String).filter(Boolean))] : [];
}

export function orderedModuleIds(modules = [], state = {}) {
  const known = modules.map(module => module.id);
  const knownSet = new Set(known);
  const saved = ids(state.moduleOrder).filter(id => knownSet.has(id));
  for (const id of known) if (!saved.includes(id)) saved.push(id);
  return saved;
}

const HOME_OMIT_MODULE_IDS = new Set(['ai-chat']);

export function resolveHomeModules(modules = [], state = {}, { includeHidden = false, pinnedFirst = true } = {}) {
  const byId = new Map(modules.filter(module => !HOME_OMIT_MODULE_IDS.has(module.id)).map(module => [module.id, module]));
  const hidden = new Set(ids(state.hiddenModules));
  const pinned = new Set(ids(state.pinnedModules));
  const ordered = orderedModuleIds(modules, state)
    .map(id => byId.get(id))
    .filter(Boolean)
    .filter(module => includeHidden || !hidden.has(module.id));

  if (!pinnedFirst) return ordered;
  const pinnedItems = ordered.filter(module => pinned.has(module.id));
  const rest = ordered.filter(module => !pinned.has(module.id));
  return [...pinnedItems, ...rest];
}

export function moveModuleOrder(modules = [], state = {}, sourceId, targetId) {
  const order = orderedModuleIds(modules, state);
  const from = order.indexOf(String(sourceId || ''));
  const to = order.indexOf(String(targetId || ''));
  if (from < 0 || to < 0 || from === to) return order;
  const [item] = order.splice(from, 1);
  order.splice(to, 0, item);
  return order;
}

export function nudgeModuleOrder(modules = [], state = {}, moduleId, delta = 0) {
  const order = orderedModuleIds(modules, state);
  const from = order.indexOf(String(moduleId || ''));
  if (from < 0 || !Number(delta)) return order;
  const to = Math.max(0, Math.min(order.length - 1, from + Math.sign(delta)));
  if (to === from) return order;
  const [item] = order.splice(from, 1);
  order.splice(to, 0, item);
  return order;
}
