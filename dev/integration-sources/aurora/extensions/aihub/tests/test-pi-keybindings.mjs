import assert from 'node:assert/strict';
import { matchesPiKey, piActionForKey } from '../../../ui/modules/ai-chat/scripts/chat/pi-keybindings.js';
const event = (key, modifiers = {}) => ({ key, ...modifiers });
assert(matchesPiKey(event('Tab', { shiftKey: true }), 'shift+tab'));
assert(!matchesPiKey(event('Tab'), 'shift+tab'));
assert(matchesPiKey(event('ArrowUp', { altKey: true }), ['alt+up', 'ctrl+q']));
assert(!matchesPiKey(event('p', { ctrlKey: true, shiftKey: true }), 'ctrl+p'));
assert(!matchesPiKey(event('Escape', { isComposing: true }), 'escape'));
assert(!matchesPiKey(event('Escape', { repeat: true }), 'escape'));
assert.equal(piActionForKey(event('F2'), { 'app.session.tree': 'f2' }), 'app.session.tree');
assert.equal(piActionForKey(event('Escape'), { 'app.interrupt': [] }), undefined);
console.log('PI_KEYBINDINGS_OK');

const { piTreeNavigation } = await import('../../../ui/modules/ai-chat/scripts/chat/pi-keybindings.js');
const tree = [
  { id: 'root', ancestors: [], hasChildren: true },
  { id: 'child', ancestors: ['root', 'hidden-config'], hasChildren: false },
];
assert.deepEqual(piTreeNavigation(tree, 'root', 'up'), { fold: 'root' });
assert.equal(piTreeNavigation(tree, 'root', 'up', ['root']), null);
assert.deepEqual(piTreeNavigation(tree, 'child', 'up'), { focus: 'root' });
assert.deepEqual(piTreeNavigation(tree, 'root', 'down', ['root']), { unfold: 'root' });
assert.deepEqual(piTreeNavigation(tree, 'root', 'down'), { focus: 'child' });
