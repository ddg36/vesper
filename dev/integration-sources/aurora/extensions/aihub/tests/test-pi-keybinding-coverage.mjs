import assert from 'node:assert/strict';
import { PI_ACTIONS, PI_SELECTOR_ACTIONS } from '../../../ui/modules/ai-chat/scripts/chat/pi-keybindings.js';

const nativeActions = [
  'app.interrupt', 'app.clear', 'app.exit', 'app.suspend',
  'app.thinking.cycle', 'app.model.cycleForward', 'app.model.cycleBackward',
  'app.model.select', 'app.tools.expand', 'app.thinking.toggle',
  'app.session.toggleNamedFilter', 'app.editor.external', 'app.message.copy',
  'app.message.followUp', 'app.message.dequeue', 'app.clipboard.pasteImage',
  'app.session.new', 'app.session.tree', 'app.session.fork', 'app.session.resume',
  'app.tree.foldOrUp', 'app.tree.unfoldOrDown', 'app.tree.editLabel',
  'app.tree.toggleLabelTimestamp', 'app.session.togglePath',
  'app.session.toggleSort', 'app.session.rename', 'app.session.delete',
  'app.session.deleteNoninvasive', 'app.models.save', 'app.models.enableAll',
  'app.models.clearAll', 'app.models.toggleProvider', 'app.models.reorderUp',
  'app.models.reorderDown', 'app.tree.filter.default', 'app.tree.filter.noTools',
  'app.tree.filter.userOnly', 'app.tree.filter.labeledOnly',
  'app.tree.filter.all', 'app.tree.filter.cycleForward',
  'app.tree.filter.cycleBackward',
];
for (const action of nativeActions) {
  assert(PI_ACTIONS[action] || PI_SELECTOR_ACTIONS[action], 'Pi action not represented: ' + action);
}
console.log('PI_KEYBINDING_COVERAGE_OK');
