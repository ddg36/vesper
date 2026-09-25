// Pure DSP of the Studio (Aurora's studio-view math): a track's peaks for
// the waveform, the rack's static transfer curve, and a preview of what the
// rack does to the waveform — no audio playing, testable in Node.
import type { Rack } from './engine';

export interface Peaks { channels: { mins: Float32Array; maxs: Float32Array }[]; bins: number }

const ampToDb = (a: number) => 20 * Math.log10(Math.max(1e-5, Math.abs(a)));
const dbToAmp = (db: number) => Math.pow(10, db / 20);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A compressor's static curve in dB (soft knee). */
export function compressDb(x: number, c: { enabled: boolean; threshold: number; ratio: number; knee: number }) {
  if (!c.enabled) return x;
  const r = Math.max(1, c.ratio);
  const k = Math.max(0, c.knee);
  if (k <= 0) return x <= c.threshold ? x : c.threshold + (x - c.threshold) / r;
  const low = c.threshold - k / 2;
  const high = c.threshold + k / 2;
  if (x <= low) return x;
  if (x >= high) return c.threshold + (x - c.threshold) / r;
  const d = x - low;
  return x + (1 / r - 1) * (d * d) / (2 * k);
}

/** Input dB → output dB through the whole rack. */
export function transferDb(x: number, rack: Rack) {
  let out = compressDb(x, rack.compressor) + rack.makeupDb;
  if (rack.limiter.enabled) out = Math.min(compressDb(out, { enabled: true, threshold: rack.limiter.threshold, ratio: 20, knee: 0 }), rack.limiter.threshold);
  return out;
}

function follow(prev: number, target: number, dt: number, attack: number, release: number) {
  const tau = target < prev ? Math.max(0, attack) : Math.max(0, release);
  return tau <= 0 ? target : target + (prev - target) * Math.exp(-dt / tau);
}

/** The waveform as the rack would shape it (attack / release followed bin by bin). */
export function preview(peaks: Peaks, seconds: number, rack: Rack): Peaks {
  const dt = Math.max(1e-5, seconds / Math.max(1, peaks.bins));
  const channels = peaks.channels.map(ch => {
    const mins = new Float32Array(peaks.bins);
    const maxs = new Float32Array(peaks.bins);
    let comp = 0;
    let lim = 0;
    for (let i = 0; i < peaks.bins; i++) {
      const input = ampToDb(Math.max(Math.abs(ch.mins[i]), Math.abs(ch.maxs[i])));
      comp = follow(comp, rack.compressor.enabled ? compressDb(input, rack.compressor) - input : 0, dt, rack.compressor.attack, rack.compressor.release);
      const after = input + comp + rack.makeupDb;
      const limited = rack.limiter.enabled ? compressDb(after, { enabled: true, threshold: rack.limiter.threshold, ratio: 20, knee: 0 }) : after;
      lim = follow(lim, limited - after, dt, 0.003, rack.limiter.release);
      const gain = dbToAmp(comp + rack.makeupDb + lim);
      const ceiling = rack.limiter.enabled ? dbToAmp(rack.limiter.threshold) : 1;
      mins[i] = clamp(ch.mins[i] * gain, -ceiling, ceiling);
      maxs[i] = clamp(ch.maxs[i] * gain, -ceiling, ceiling);
    }
    return { mins, maxs };
  });
  return { channels, bins: peaks.bins };
}

/** Min / max per bin of up to two channels (about 64 samples looked at per bin). */
export function peaksOf(data: Float32Array[], maxBins = 32768): Peaks {
  const length = data[0]?.length ?? 0;
  const bins = Math.min(maxBins, Math.max(1024, Math.ceil(length / 128)));
  const channels = data.slice(0, 2).map(samples => {
    const mins = new Float32Array(bins);
    const maxs = new Float32Array(bins);
    const per = samples.length / bins;
    for (let b = 0; b < bins; b++) {
      const start = Math.floor(b * per);
      const end = Math.max(start + 1, Math.min(samples.length, Math.floor((b + 1) * per)));
      const step = Math.max(1, Math.floor((end - start) / 64));
      let lo = 1;
      let hi = -1;
      for (let i = start; i < end; i += step) { lo = Math.min(lo, samples[i]); hi = Math.max(hi, samples[i]); }
      const last = samples[Math.max(start, end - 1)] ?? 0;
      mins[b] = Math.min(lo, last);
      maxs[b] = Math.max(hi, last);
    }
    return { mins, maxs };
  });
  return { channels, bins };
}
