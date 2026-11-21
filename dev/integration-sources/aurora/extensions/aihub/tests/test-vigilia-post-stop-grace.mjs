import fs from 'node:fs';
import assert from 'node:assert/strict';
const bg = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');
assert.match(bg, /let generationEndedAt = 0/);
assert.match(bg, /const FINALIZE_MIN_MS = 650/);
assert.match(bg, /const FINALIZE_MAX_MS = 4500/);
assert.match(bg, /if \(watch\.cycleScoped && generationEndedAt[\s\S]*Date\.now\(\) - generationEndedAt >= FINALIZE_MAX_MS\) break/);
assert.match(bg, /Una respuesta final sin tool sólo cierra el watcher[\s\S]*providerComplete[\s\S]*FINALIZE_MIN_MS/);
assert.match(bg, /waitingAfterDelivery && !generationSeen && !providerComplete[\s\S]*Date\.now\(\) - waitStartedAt <= 90_000[\s\S]*continue/,
  'a continuation placeholder must not close the watcher before its tool appears');
console.log('VIGILIA_POST_STOP_GRACE_OK');
