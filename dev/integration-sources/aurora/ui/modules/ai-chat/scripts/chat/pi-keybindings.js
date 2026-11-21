// Application actions supported by Aurora; editing keys remain browser-native.
export const PI_ACTIONS = {
  'app.interrupt': 'Cancelar / doble Escape',
  'app.thinking.cycle': 'Cambiar razonamiento',
  'app.model.cycleForward': 'Siguiente modelo',
  'app.model.cycleBackward': 'Modelo anterior',
  'app.model.select': 'Seleccionar modelo',
  'app.tools.expand': 'Expandir o plegar herramientas',
  'app.thinking.toggle': 'Mostrar u ocultar thinking',
  'app.message.copy': 'Copiar respuesta',
  'app.editor.external': 'Editar borrador en el editor ampliado de Aurora',
  'app.clear': 'Vaciar editor',
  'app.exit': 'Cerrar Pi con el editor vacío',
  'app.suspend': 'Enviar Aurora Chat al fondo',
  'app.clipboard.pasteImage': 'Pegar imagen desde el portapapeles',
  'app.message.followUp': 'Enviar al terminar',
  'app.message.dequeue': 'Recuperar cola',
  'app.session.new': 'Nueva sesión',
  'app.session.tree': 'Árbol de sesión',
  'app.session.fork': 'Ramificar sesión',
  'app.session.resume': 'Recuperar sesión',
};
export const PI_SELECTOR_ACTIONS = {
  'app.session.toggleNamedFilter': 'Selector de sesiones',
  'app.session.toggleSort': 'Selector de sesiones',
  'app.session.togglePath': 'Selector de sesiones',
  'app.session.rename': 'Renombrar desde el selector de sesiones',
  'app.session.delete': 'Eliminar desde el selector de sesiones',
  'app.session.deleteNoninvasive': 'Eliminar desde el selector de sesiones',
  'app.models.save': 'Selector de modelos',
  'app.models.enableAll': 'Selección de modelos de Pi',
  'app.models.clearAll': 'Selección de modelos de Pi',
  'app.models.toggleProvider': 'Selección de modelos de Pi',
  'app.models.reorderUp': 'Selección de modelos de Pi',
  'app.models.reorderDown': 'Selección de modelos de Pi',
  'app.tree.editLabel': 'Árbol',
  'app.tree.toggleLabelTimestamp': 'Árbol',
  'app.tree.foldOrUp': 'Árbol: plegar o subir al padre',
  'app.tree.unfoldOrDown': 'Árbol: desplegar o bajar al hijo',
  ...Object.fromEntries(['default', 'noTools', 'userOnly', 'labeledOnly', 'all', 'cycleForward', 'cycleBackward']
    .map(filter => ['app.tree.filter.' + filter, 'Árbol'])),
};
const aliases = { arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right', esc: 'escape', ' ': 'space' };
export function matchesPiKey(event, binding) {
  if (event.isComposing || event.repeat) return false;
  const keys = Array.isArray(binding) ? binding : [binding];
  return keys.some(key => {
    if (typeof key !== 'string' || !key) return false;
    const parts = key.toLowerCase().split('+');
    const base = parts.pop();
    return (aliases[event.key.toLowerCase()] || event.key.toLowerCase()) === base
      && !!event.ctrlKey === parts.includes('ctrl') && !!event.altKey === parts.includes('alt')
      && !!event.shiftKey === parts.includes('shift') && !!event.metaKey === parts.includes('meta');
  });
}
export function piActionForKey(event, bindings = {}) {
  return Object.keys(PI_ACTIONS).find(action => matchesPiKey(event, bindings[action]));
}

export function piTreeNavigation(nodes, id, direction, folded = []) {
  const node = nodes.find(node => node.id === id);
  if (!node) return null;
  if (direction === 'up') {
    if (node.hasChildren && !folded.includes(id)) return { fold: id };
    const parent = [...(node.ancestors || [])].reverse().find(parent => nodes.some(node => node.id === parent));
    return parent ? { focus: parent } : null;
  }
  if (folded.includes(id)) return { unfold: id };
  const child = nodes.find(node => node.ancestors?.includes(id));
  return child ? { focus: child.id } : null;
}
