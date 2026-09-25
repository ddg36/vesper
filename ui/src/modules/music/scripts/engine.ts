// The audio rack (Aurora's audio engine): the player's <audio> through
// compressor → makeup gain → limiter (+ a hard ceiling curve) → meter →
// master, each stage with a bypass. Built on the first play (a browser only
// allows an AudioContext after a gesture); the <audio> element stays the
// source, so seeking and streaming are unchanged.

export interface Rack {
  compressor: { enabled: boolean; threshold: number; ratio: number; attack: number; release: number; knee: number };
  makeupDb: number;
  limiter: { enabled: boolean; threshold: number; release: number };
}

export const PRESETS: Record<string, Rack> = {
  clean: { compressor: { enabled: false, threshold: -24, ratio: 1, attack: 0.003, release: 0.25, knee: 30 }, makeupDb: 0, limiter: { enabled: false, threshold: -1, release: 0.08 } },
  gentle: { compressor: { enabled: true, threshold: -18, ratio: 2, attack: 0.012, release: 0.28, knee: 24 }, makeupDb: 1.5, limiter: { enabled: true, threshold: -1, release: 0.08 } },
  balanced: { compressor: { enabled: true, threshold: -24, ratio: 4, attack: 0.003, release: 0.25, knee: 30 }, makeupDb: 0, limiter: { enabled: true, threshold: -1, release: 0.08 } },
  night: { compressor: { enabled: true, threshold: -32, ratio: 6, attack: 0.008, release: 0.35, knee: 30 }, makeupDb: 5, limiter: { enabled: true, threshold: -1.5, release: 0.12 } },
  loud: { compressor: { enabled: true, threshold: -30, ratio: 8, attack: 0.002, release: 0.18, knee: 18 }, makeupDb: 6, limiter: { enabled: true, threshold: -1, release: 0.06 } },
};

export const dbToGain = (db: number) => Math.pow(10, db / 20);
export const ampToDb = (amp: number) => 20 * Math.log10(Math.max(1e-6, Math.abs(amp)));

/** A hard ceiling at `db`: 1:1 below it, clipped above (the limiter's safety net). */
export function ceilingCurve(db: number, size = 4097): Float32Array {
  const ceiling = dbToGain(db);
  const curve = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    curve[i] = Math.max(-ceiling, Math.min(ceiling, x));
  }
  return curve;
}

export interface Meter { compressorDb: number; limiterDb: number; outputDb: number }

export function createEngine(audio: HTMLAudioElement) {
  let ctx: AudioContext | null = null;
  let nodes: any = null;
  let rack: Rack = PRESETS.balanced;
  const smooth = (param: AudioParam, value: number) => (ctx ? param.setTargetAtTime(value, ctx.currentTime, 0.008) : (param.value = value));

  function apply() {
    if (!nodes) return;
    const { compressor, compWet, compDry, makeup, limiter, ceiling, limWet, limDry } = nodes;
    const c = rack.compressor;
    smooth(compressor.threshold, c.threshold); smooth(compressor.ratio, c.ratio); smooth(compressor.attack, c.attack);
    smooth(compressor.release, c.release); smooth(compressor.knee, c.knee);
    smooth(compWet.gain, c.enabled ? 1 : 0); smooth(compDry.gain, c.enabled ? 0 : 1);
    smooth(makeup.gain, dbToGain(rack.makeupDb));
    smooth(limiter.threshold, rack.limiter.threshold); smooth(limiter.release, rack.limiter.release);
    ceiling.curve = ceilingCurve(rack.limiter.threshold);
    smooth(limWet.gain, rack.limiter.enabled ? 1 : 0); smooth(limDry.gain, rack.limiter.enabled ? 0 : 1);
  }

  /** Builds the chain once (on the first play) and resumes it. */
  async function activate() {
    if (!ctx) {
      ctx = new AudioContext();
      const n: any = {
        compressor: ctx.createDynamicsCompressor(), compWet: ctx.createGain(), compDry: ctx.createGain(), makeup: ctx.createGain(),
        limiter: ctx.createDynamicsCompressor(), ceiling: ctx.createWaveShaper(), limWet: ctx.createGain(), limDry: ctx.createGain(),
        analyser: ctx.createAnalyser(), master: ctx.createGain(),
      };
      n.limiter.ratio.value = 20;
      n.limiter.attack.value = 0.001;
      n.limiter.knee.value = 0;
      n.ceiling.oversample = '4x';
      n.analyser.fftSize = 2048;
      const source = ctx.createMediaElementSource(audio);
      source.connect(n.compressor); source.connect(n.compDry);
      n.compressor.connect(n.compWet); n.compWet.connect(n.makeup); n.compDry.connect(n.makeup);
      n.makeup.connect(n.limiter); n.makeup.connect(n.limDry);
      n.limiter.connect(n.ceiling); n.ceiling.connect(n.limWet);
      n.limWet.connect(n.analyser); n.limDry.connect(n.analyser);
      n.analyser.connect(n.master); n.master.connect(ctx.destination);
      nodes = n;
      apply();
    }
    if (ctx.state === 'suspended') await ctx.resume();
  }

  const buffer = new Float32Array(2048);
  return {
    activate,
    setRack(next: Rack) { rack = next; apply(); },
    /** Gain reduction of each stage and the output peak, in dB (for the meters). */
    meter(): Meter | null {
      if (!nodes) return null;
      nodes.analyser.getFloatTimeDomainData(buffer);
      let peak = 0;
      for (const v of buffer) peak = Math.max(peak, Math.abs(v));
      return { compressorDb: rack.compressor.enabled ? nodes.compressor.reduction : 0, limiterDb: rack.limiter.enabled ? nodes.limiter.reduction : 0, outputDb: ampToDb(peak) };
    },
    analyser: () => nodes?.analyser as AnalyserNode | undefined,
  };
}

export type Engine = ReturnType<typeof createEngine>;
