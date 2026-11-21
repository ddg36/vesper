import assert from 'node:assert/strict';
import fs from 'node:fs';

const view = fs.readFileSync('ui/modules/aurora/view/aurora.js', 'utf8');
const doc = fs.readFileSync('deml/docs/lyria-missions-tutorial.md', 'utf8');

assert.match(view, /const \[tutorialOpen, setTutorialOpen\] = useState\(false\)/);
assert.match(view, /Cerrar tutorial/);
assert.match(view, /tutorialOpen \? 'Cerrar tutorial' : 'Tutorial'/);
assert.match(view, /Cómo ejecutar una misión con Lyria/);
assert.match(view, /DRIVER = chat que trabaja/);
assert.match(view, /Ejecutar siguiente step/);
assert.match(view, /bloques? de tools|ciclos? de tools|ciclos de tools/i);
assert.match(doc, /# Lyria Missions — tutorial rápido/);
assert.match(doc, /DeepSeek REVIEWER → ChatGPT M4M-p4 DRIVER/);
assert.match(doc, /LYRIA_AUTO_CYCLE_E2E_OK/);

console.log('CONTROL_CENTER_LYRIA_TUTORIAL_UI_OK');
