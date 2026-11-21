import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const guardSource = fs.readFileSync('extensions/aihub/background/vigilia-cdp-guard.js', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const cdp = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');

const context = vm.createContext({ globalThis: null, Date, String, Number, Boolean, Object, Array, Map, Set, WeakMap, WeakSet });
context.globalThis = context;
vm.runInContext(guardSource, context, { filename: 'vigilia-cdp-guard.js' });
const guard = context.AuroraVigiliaCdpGuard;

// Race real: el submit ocurrió con un turno anterior, pero cuando background
// consigue adjuntar CDP la respuesta corta ya terminó y la tool está visible.
const baseline = { captured: true, turnId: 'assistant-old', turnIds: ['assistant-old'], contentFingerprint: '' };
const current = guard.identity({
  turnId: 'assistant-tool',
  text: '```json\n{"tool":"aurora_help","args":{}}\n```',
  hallazgo: { ok: true, bruto: '{"tool":"aurora_help","args":{}}' },
});
assert.equal(guard.advanced(current, baseline), true,
  'a tool already visible at first CDP probe must still be newer than the pre-submit baseline');

const emptyBaseline = { captured: true, turnId: '', turnIds: [], contentFingerprint: '' };
assert.equal(guard.advanced(current, emptyBaseline), true,
  'the first assistant turn in a conversation must advance an explicitly empty pre-submit baseline');

assert.match(background, /watch\.baseline\?\.captured === true[\s\S]*!baselineTurnIds\.includes\(currentIdentity\.turnId\)/,
  'a short generation missed between polls may be authorized only by a new turn after an explicit pre-submit baseline');
assert.match(background, /FINALIZE_MIN_MS = 650/);
assert.match(background, /FINALIZE_MAX_MS = 4500/);
assert.match(background, /providerComplete = snapshot\.complete === true/,
  'normal final responses must wait for provider completion or the finalization grace timeout');
assert.match(cdp, /complete,\n\s*maximoInline:/,
  'tool_snapshot must publish the provider completion state');
console.log('VIGILIA_CDP_SHORT_TOOL_RACE_OK');
