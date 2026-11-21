import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// Tabs stay mounted when hidden, so a timer or frame loop must stop there
// (`useActive`) or off screen (`IntersectionObserver`). These files were
// reviewed and are fine as they are (they run only while something is busy,
// or are global): a new file with a timer has to be guarded or added here on purpose.
const REVIEWED = new Set([
  'components/basics/code-editor/CodeEditor.tsx',
  'components/basics/resizable/Resizable.tsx',
  'components/basics/_shared/floatingPanel.tsx',
  // One pending frame per input/observer burst, never a self-scheduling loop.
  // Every component owner cancels it on unmount; frameTask.test.ts checks cancellation.
  'components/basics/_shared/frameTask.ts',
  'components/complex/backgrounds/starfield/Starfield.tsx',
  // Background job polling, active only while generating.
  'src/modules/comfyui/view/music/AiMusic.tsx',
  // One frame to scroll to a newly opened score, not a loop.
  'src/modules/comfyui/view/music/Composer.tsx',
  'src/modules/ai-chat/scripts/chat/film.ts',
  'src/modules/ai-chat/scripts/characters/film.ts',
  // The night queue: it is meant to run while the tab is hidden (every 2 minutes, a status call).
  'src/modules/ai-chat/scripts/characters/spriteQueue.ts',
  'src/modules/ai-chat/scripts/chat/useChat.ts',
  'src/modules/ai-chat/view/canvas/Timeline.tsx',
  'src/modules/ai-chat/view/chat/PiStatusIndicator.tsx',
  'src/modules/ai-chat/view/chat/ToolCallView.tsx',
  'src/modules/ai-chat/view/chat/ComposerExtras.tsx',
  'src/modules/footer/scripts/status.ts',
  'src/modules/focus/view/SprintDisc.tsx',
  'src/modules/music/view/Music.tsx',
  'src/modules/navbar/scripts/approvals.ts',
  // One-shot `requestAnimationFrame` (fit the view once the board is laid out), not a loop.
  'components/demo_uistudio/toolkits/toolkits.tsx',
]);

const root = join(import.meta.dirname, '..');
const sources = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  if (name === 'node_modules') return [];
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return sources(path);
  return /\.tsx?$/.test(name) && !/test|demo/.test(name) ? [path] : [];
});

const unguarded = [...sources(join(root, 'src')), ...sources(join(root, 'components'))]
  .filter(file => {
    const text = readFileSync(file, 'utf8');
    return /setInterval\(|requestAnimationFrame\(/.test(text) && !/useActive|IntersectionObserver|visibilitychange/.test(text);
  })
  .map(file => relative(root, file).replaceAll('\\', '/'))
  .filter(file => !REVIEWED.has(file));

assert.deepEqual(unguarded, [], 'a timer or frame loop must stop in hidden tabs: use useActive() or IntersectionObserver');
console.log('activity ok');
