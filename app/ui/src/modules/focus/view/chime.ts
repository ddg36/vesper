// A tiny sound for a finished task or sprint, made on the spot (Web Audio, no
// files); this device can turn it off.
export const SOUND_KEY = 'vesper.focus.sound';
const NOTES = { done: [659.25, 987.77], end: [523.25, 659.25, 783.99] };

export const soundOn = () => { try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; } };
export const setSound = (on: boolean) => { try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch { /* this visit only */ } };

export function chime(kind: keyof typeof NOTES) {
  if (!soundOn()) return;
  try {
    const ac = new AudioContext();
    NOTES[kind].forEach((freq, i) => {
      const osc = ac.createOscillator(), gain = ac.createGain();
      const at = ac.currentTime + i * 0.09;
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.08, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.35);
      osc.connect(gain).connect(ac.destination);
      osc.start(at);
      osc.stop(at + 0.4);
    });
    setTimeout(() => ac.close(), 1500);
  } catch { /* no audio here */ }
}

/** Focus noise: brown noise made on the spot, in with a fade when a sprint starts, out with one when it ends (off by default). */
export const NOISE_KEY = 'vesper.focus.noise';
export const noiseOn = () => { try { return localStorage.getItem(NOISE_KEY) === 'on'; } catch { return false; } };
export const setNoise = (on: boolean) => { try { localStorage.setItem(NOISE_KEY, on ? 'on' : 'off'); } catch { /* this visit only */ } };
let playing: { ac: AudioContext; gain: GainNode } | null = null;

// ponytail: an 8 s looped buffer (a faint seam every loop); an AudioWorklet if anyone hears it.
export function startNoise() {
  if (playing) return;
  try {
    const ac = new AudioContext();
    const buffer = ac.createBuffer(1, ac.sampleRate * 8, ac.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; data[i] = last * 3.5; }
    const source = ac.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = ac.createGain();
    gain.gain.setValueAtTime(0.0001, ac.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + 3);
    source.connect(gain).connect(ac.destination);
    source.start();
    playing = { ac, gain };
  } catch { /* no audio here */ }
}

export function stopNoise() {
  if (!playing) return;
  const { ac, gain } = playing;
  playing = null;
  gain.gain.setTargetAtTime(0.0001, ac.currentTime, 0.8);
  setTimeout(() => ac.close(), 4000);
}
