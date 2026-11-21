import assert from 'node:assert/strict';
import { voiceModelName, selectedVoiceModelName } from './voiceModelName.ts';
assert.equal(voiceModelName('moonshine-v2-tiny-streaming-es'), 'Moonshine Tiny (ES)');
assert.equal(voiceModelName('moonshine-v2-small-streaming-es'), 'Moonshine Small (ES)');
assert.equal(voiceModelName('moonshine-v2-medium-streaming-en'), 'Moonshine Medium (EN)');
assert.equal(voiceModelName(null), 'Moonshine');
assert.equal(voiceModelName('unknown-model'), 'unknown-model');
console.log('Voice model names: ok');

assert.equal(selectedVoiceModelName('es-ES', 'fast'), 'Moonshine Tiny (ES)');
assert.equal(selectedVoiceModelName('es-ES', 'accurate'), 'Moonshine Small (ES)');
assert.equal(selectedVoiceModelName('en-US', 'fast'), 'Moonshine Tiny (EN)');
assert.equal(selectedVoiceModelName('en-US', 'accurate'), 'Moonshine Medium (EN)');
