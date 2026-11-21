import assert from 'node:assert/strict';
import test from 'node:test';
import { VoiceGate } from './voiceCapture.ts';

const rate = 48_000;
const frameSize = 2048;
const silence = () => new Float32Array(frameSize);
const tone = (amplitude = 0.15) => Float32Array.from(
  { length: frameSize }, (_, i) => amplitude * Math.sin(i * 2 * Math.PI * 250 / rate)
);

test('silence never creates an audio upload', () => {
  const gate = new VoiceGate(rate);
  for (let i = 0; i < 120; i++) {
    const level = gate.add(silence());
    assert.equal(level.speaking, false);
    assert.equal(level.level, 0);
  }
  assert.equal(gate.finish(), null);
});

test('actual speech moves the meter and retains words across long pauses', async () => {
  const gate = new VoiceGate(rate);
  for (let i = 0; i < 36; i++) gate.add(silence());
  const speaking = gate.add(tone());
  assert.equal(speaking.speaking, true);
  assert.ok(speaking.level > 0.1);
  for (let i = 0; i < 19; i++) gate.add(tone());
  for (let i = 0; i < 110; i++) gate.add(silence());
  for (let i = 0; i < 15; i++) gate.add(tone());
  for (let i = 0; i < 75; i++) gate.add(silence());
  const wav = gate.finish();
  assert.ok(wav);
  assert.equal(wav.type, 'audio/wav');
  const view = new DataView(await wav.arrayBuffer());
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(40, true), wav.size - 44);
  // The WAV keeps the entire recording; no silent-word boundary is clipped.
  const fullLengthBytes = (36 + 1 + 19 + 110 + 15 + 75) * frameSize / rate * 16000 * 2;
  assert.ok(Math.abs((wav.size - 44) - fullLengthBytes) < 800, `WAV lost quiet audio: ${wav.size} bytes`);
});

test('brief clicks are not mistaken for meaningful voice', () => {
  const gate = new VoiceGate(rate);
  gate.add(tone(0.3));
  for (let i = 0; i < 50; i++) gate.add(silence());
  assert.equal(gate.finish(), null);
});


test('quiet microphone speech is retained even at amplitudes too low for the old gate', async () => {
  const gate = new VoiceGate(rate);
  for (let i = 0; i < 18; i++) gate.add(silence());
  for (let i = 0; i < 42; i++) gate.add(tone(0.002));
  for (let i = 0; i < 18; i++) gate.add(silence());
  const wav = gate.finish();
  assert.ok(wav, '0.002-amplitude voice must not be rejected');
  assert.equal(new DataView(await wav.arrayBuffer()).getUint32(40, true), wav.size - 44);
});
