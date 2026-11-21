import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const capture = fs.readFileSync('extensions/aihub/content-scripts/relay/providers/relay-chatgpt-capture.js', 'utf8');
const cdp = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');
const relay = fs.readFileSync('extensions/aihub/content-scripts/relay/providers/relay-chatgpt.js', 'utf8');

class Element {
  constructor() {
    this.id = '';
    this.isConnected = true;
    this.classList = { contains: name => name === 'ProseMirror' };
  }
  closest() { return null; }
}
class NativeMutationObserver {
  observe() {}
}
const target = new Element();
const win = { MutationObserver: NativeMutationObserver };
vm.runInNewContext(capture, { window: win, Element, setTimeout, setInterval });
assert.equal(win.__auroraPmProbeInstalled, true);
const callback = () => {};
const observer = new win.MutationObserver(callback);
for (let n = 0; n < 1000; n++) observer.observe(target, {subtree:true});
assert.equal(win.__auroraPmCaptured.length, 1,
  'Repeated observations must not pin identical ProseMirror callbacks');
assert.equal(win.__auroraPmCaptured[0].target, target);
win.__pmView = { dispatch() {} };
await new Promise(resolve => setTimeout(resolve, 8));
assert.equal(win.MutationObserver, NativeMutationObserver,
  'Native MutationObserver must be restored when the editor view is available');
assert.equal(win.__auroraPmCaptured.length, 0);
assert.match(cdp, /captured\.findIndex\(function\(item\)/,
  'The CDP fallback must use the same deduplicated capture behavior');
assert.ok(cdp.includes('document.querySelector(\'[contenteditable="true"].ProseMirror\')'),
  'Modern ChatGPT editor without #prompt-textarea must be supported');

const start = relay.indexOf('    const barrerWorked = () => {');
const endMarker = '    }, 5000); } catch (_) {}';
const end = relay.indexOf(endMarker, start) + endMarker.length;
assert.ok(start >= 0 && end > start);
let interval;
let scans = 0;
const context = vm.createContext({
  document: { hidden: false, querySelectorAll: () => {scans++; return Array.from({length:8}, (_, i) => i); } },
  expandirTrabajoNativo() {},
  globalThis: { setInterval: fn => { interval = fn; } },
});
vm.runInContext('let cambiosDom = 0; let ultimoBarridoDom = -1;\n' + relay.slice(start,end), context);
assert.equal(scans, 1, 'Initial scan is required for collapsed existing work');
for (let n = 0; n < 50; n++) interval();
assert.equal(scans, 1, 'Idle Chromium tab must not rescan the full conversation repeatedly');
vm.runInContext('cambiosDom++', context);
interval();
assert.equal(scans, 2, 'New DOM changes must re-enable the sweep');
interval();
assert.equal(scans, 2, 'Only one sweep per DOM epoch');
console.log('CHATGPT_PROSEMIRROR_CAPTURE_DEDUP_AND_IDLE_SCAN_OK');
