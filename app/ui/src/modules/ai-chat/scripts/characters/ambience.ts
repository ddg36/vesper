// The visual novel's sound, made in the browser (no files): a character's
// voice blips while its reply is written (a pitch of its own), and a soft
// pad for the scene's music (calm, happy, sad, tense, romantic, mystery,
// epic) that crossfades when the mood changes.

let ctx: AudioContext | null = null;
const audio = () => (ctx ??= new AudioContext());

/** One blip: a short tone (a typewriter's voice). */
export function blip(pitch: number, volume = 0.035) {
  const a = audio();
  if (a.state === 'suspended') a.resume().catch(() => {});
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = 'triangle';
  osc.frequency.value = pitch * (0.94 + Math.random() * 0.12);
  gain.gain.setValueAtTime(volume, a.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.06);
  osc.connect(gain).connect(a.destination);
  osc.start();
  osc.stop(a.currentTime + 0.07);
}

// Semitones over a root (A2 = 110 Hz), and how the pad breathes.
const CHORDS: Record<string, { notes: number[]; wave: OscillatorType; wobble: number }> = {
  calm: { notes: [0, 7, 16, 23], wave: 'sine', wobble: 0.08 },
  happy: { notes: [3, 10, 19, 22], wave: 'triangle', wobble: 0.15 },
  sad: { notes: [0, 7, 12, 15], wave: 'sine', wobble: 0.06 },
  tense: { notes: [0, 1, 6, 13], wave: 'sawtooth', wobble: 0.4 },
  romantic: { notes: [-4, 3, 12, 16], wave: 'sine', wobble: 0.1 },
  mystery: { notes: [0, 6, 10, 14], wave: 'triangle', wobble: 0.2 },
  epic: { notes: [-12, 0, 7, 12], wave: 'sawtooth', wobble: 0.12 },
};

let playing: { mood: string; stop: () => void } | null = null;

/** The pad for a mood (null: silence), faded over two seconds. */
export function ambience(mood: string | null, volume = 0.025) {
  if (playing?.mood === mood) return;
  playing?.stop();
  playing = null;
  const a = audio();
  if (a.state === 'suspended') a.resume().catch(() => {});
  const stop = mood ? padInto(a, a.destination, mood, volume) : null;
  if (stop) playing = { mood: mood!, stop };
}

/** A mood's pad played into `into` (the speakers, or a film being recorded): how to fade it out. */
export function padInto(a: AudioContext, into: AudioNode, mood: string, volume = 0.025): (() => void) | null {
  const chord = CHORDS[mood];
  if (!chord) return null;
  const out = a.createGain();
  const filter = a.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = chord.wave === 'sawtooth' ? 900 : 1600;
  out.gain.setValueAtTime(0, a.currentTime);
  out.gain.linearRampToValueAtTime(volume, a.currentTime + 2);
  filter.connect(out).connect(into);
  const lfo = a.createOscillator();
  const depth = a.createGain();
  lfo.frequency.value = chord.wobble;
  depth.gain.value = volume * 0.4;
  lfo.connect(depth).connect(out.gain);
  lfo.start();
  const voices = chord.notes.map(n => {
    const osc = a.createOscillator();
    osc.type = chord.wave;
    osc.frequency.value = 110 * 2 ** (n / 12);
    osc.detune.value = (Math.random() - 0.5) * 8;
    osc.connect(filter);
    osc.start();
    return osc;
  });
  return () => {
    const end = a.currentTime + 1.5;
    out.gain.cancelScheduledValues(a.currentTime);
    out.gain.setValueAtTime(out.gain.value, a.currentTime);
    out.gain.linearRampToValueAtTime(0, end);
    [...voices, lfo].forEach(o => o.stop(end + 0.1));
  };
}
