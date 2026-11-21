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

export type StretchEngine = 'soundtouch' | 'signalsmith';
export interface Meter { compressorDb: number; limiterDb: number; outputDb: number }

const SIGNALSMITH_MAX_SECONDS = 8 * 60;
const SIGNALSMITH_MAX_PCM_BYTES = 160 * 1024 * 1024;
const SIGNALSMITH_TOO_LONG = 'music.stretch_signalsmith_too_long';
const SIGNALSMITH_FAILED = 'music.stretch_signalsmith_failed';
const SIGNALSMITH_TOO_LARGE = 'music.stretch_signalsmith_too_large';

export function createEngine(audio: HTMLAudioElement, initialStretchEngine: StretchEngine = 'soundtouch') {
  let ctx: AudioContext | null = null;
  let nodes: any = null;
  let rack: Rack = PRESETS.balanced;
  let speed = audio.playbackRate || 1;
  let initPromise: Promise<string | null> | null = null;
  let speedRevision = 0;
  let soundTouchConstructor: typeof import('@soundtouchjs/audio-worklet').SoundTouchNode | null = null;
  let preferredEngine: StretchEngine = initialStretchEngine;
  let activeEngine: StretchEngine = 'soundtouch';
  let signalsmithModule: Promise<any> | null = null;
  let loadedSignalsmithSrc: string | null = null;
  let signalLoadRevision = 0;
  const originalSpeed = (value: number) => Math.abs(value - 1) < 0.0001;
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

  function buildGraph(context: AudioContext) {
    const n: any = {
      compressor: context.createDynamicsCompressor(), compWet: context.createGain(), compDry: context.createGain(), makeup: context.createGain(),
      limiter: context.createDynamicsCompressor(), ceiling: context.createWaveShaper(), limWet: context.createGain(), limDry: context.createGain(),
      analyser: context.createAnalyser(), master: context.createGain(),
      speedDry: context.createGain(), speedWet: context.createGain(), signalsmithWet: context.createGain(),
      soundTouch: null, signalsmith: null, speedConnected: false,
    };
    n.limiter.ratio.value = 20;
    n.limiter.attack.value = 0.001;
    n.limiter.knee.value = 0;
    n.ceiling.oversample = '4x';
    n.analyser.fftSize = 2048;

    const source = context.createMediaElementSource(audio);
    source.connect(n.speedDry);
    n.speedDry.connect(n.compressor); n.speedDry.connect(n.compDry);
    n.speedWet.connect(n.compressor); n.speedWet.connect(n.compDry);
    n.signalsmithWet.connect(n.compressor); n.signalsmithWet.connect(n.compDry);

    if (soundTouchConstructor) {
      try {
        const soundTouch = new soundTouchConstructor({ context });
        // Search every candidate overlap to prioritize quality over CPU.
        soundTouch.setStretchParameters({ quickSeek: false });
        soundTouch.playbackRate.value = speed;
        soundTouch.pitch.value = 1;
        source.connect(soundTouch);
        n.soundTouch = soundTouch;
      } catch (error) {
        console.warn('[Vesper music] SoundTouch unavailable; using browser pitch preservation.', error);
      }
    }

    n.compressor.connect(n.compWet); n.compWet.connect(n.makeup); n.compDry.connect(n.makeup);
    n.makeup.connect(n.limiter); n.makeup.connect(n.limDry);
    n.limiter.connect(n.ceiling); n.ceiling.connect(n.limWet);
    n.limWet.connect(n.analyser); n.limDry.connect(n.analyser);
    n.analyser.connect(n.master); n.master.connect(context.destination);
    nodes = n;
    apply();
    routeSoundTouch(false);
  }

  function scheduleSignalsmith(active: boolean, inputTime = audio.currentTime) {
    const stretch = nodes?.signalsmith;
    if (!stretch || !ctx) return;
    void stretch.schedule({ active, input: Math.max(0, inputTime), output: ctx.currentTime, rate: speed })
      .catch((error: unknown) => console.warn('[Vesper music] Signalsmith schedule failed.', error));
  }

  function discardSignalsmith() {
    const stretch = nodes?.signalsmith;
    if (!stretch) return;
    scheduleSignalsmith(false);
    try { stretch.disconnect(); } catch { /* already disconnected */ }
    nodes.signalsmith = null;
    loadedSignalsmithSrc = null;
  }

  /** Return to the original SoundTouch/native path. Used as a safe fallback too. */
  function routeSoundTouch(changePreference: boolean) {
    if (changePreference) preferredEngine = 'soundtouch';
    activeEngine = 'soundtouch';
    if (!nodes) {
      audio.playbackRate = speed;
      audio.preservesPitch = true;
      return;
    }

    discardSignalsmith();
    const { soundTouch, speedDry, speedWet, signalsmithWet } = nodes;
    smooth(signalsmithWet.gain, 0);
    audio.playbackRate = speed;

    if (!soundTouch) {
      // Native fallback if SoundTouch cannot be constructed or registered.
      audio.preservesPitch = true;
      smooth(speedDry.gain, 1);
      smooth(speedWet.gain, 0);
      return;
    }

    const bypass = originalSpeed(speed);
    audio.preservesPitch = bypass;
    soundTouch.playbackRate.value = speed;
    soundTouch.pitch.value = 1;
    const revision = ++speedRevision;
    if (!bypass) {
      if (!nodes.speedConnected) {
        soundTouch.connect(speedWet);
        nodes.speedConnected = true;
      }
      smooth(speedDry.gain, 0);
      smooth(speedWet.gain, 1);
    } else {
      smooth(speedDry.gain, 1);
      smooth(speedWet.gain, 0);
      setTimeout(() => {
        if (revision !== speedRevision || !originalSpeed(speed) || nodes?.soundTouch !== soundTouch || !nodes.speedConnected) return;
        try { soundTouch.disconnect(speedWet); } catch { /* already disconnected */ }
        nodes.speedConnected = false;
      }, 100);
    }
  }

  function routeSignalsmith() {
    const stretch = nodes?.signalsmith;
    if (!stretch || !ctx) return;
    activeEngine = 'signalsmith';
    // The media element is the transport clock, but its audio is muted in this graph branch.
    audio.playbackRate = speed;
    audio.preservesPitch = true;
    if (nodes.soundTouch && nodes.speedConnected) {
      try { nodes.soundTouch.disconnect(nodes.speedWet); } catch { /* already disconnected */ }
      nodes.speedConnected = false;
    }
    smooth(nodes.speedDry.gain, 0);
    smooth(nodes.speedWet.gain, 0);
    smooth(nodes.signalsmithWet.gain, 1);
    scheduleSignalsmith(!audio.paused, audio.currentTime);
  }

  function failSignalsmith(issue: string) {
    preferredEngine = 'soundtouch';
    routeSoundTouch(false);
    preferredEngine = 'soundtouch';
    return issue;
  }

  async function loadSignalsmithTrack(): Promise<string | null> {
    if (!ctx || !nodes) return null;
    const src = audio.currentSrc || audio.src;
    if (!src) return failSignalsmith(SIGNALSMITH_FAILED);
    if (nodes.signalsmith && loadedSignalsmithSrc === src) {
      routeSignalsmith();
      return null;
    }
    if (!Number.isFinite(audio.duration) || audio.duration <= 0) return failSignalsmith(SIGNALSMITH_FAILED);
    if (audio.duration > SIGNALSMITH_MAX_SECONDS) return failSignalsmith(SIGNALSMITH_TOO_LONG);
    // Reject likely oversized PCM before decodeAudioData allocates the full track.
    const estimatedPcmBytes = audio.duration * ctx.sampleRate * 2 * Float32Array.BYTES_PER_ELEMENT;
    if (estimatedPcmBytes > SIGNALSMITH_MAX_PCM_BYTES) return failSignalsmith(SIGNALSMITH_TOO_LARGE);

    const revision = ++signalLoadRevision;
    // Keep the existing engine audible while the selected track is decoded.
    routeSoundTouch(false);
    try {
      signalsmithModule ??= import('signalsmith-stretch');
      const mod = await signalsmithModule;
      if (revision !== signalLoadRevision || (audio.currentSrc || audio.src) !== src) return null;

      const response = await fetch(src);
      if (!response.ok) throw new Error(`Could not fetch track (${response.status})`);
      const encoded = await response.arrayBuffer();
      if (revision !== signalLoadRevision || (audio.currentSrc || audio.src) !== src) return null;
      const decoded = await ctx.decodeAudioData(encoded);
      if (revision !== signalLoadRevision || (audio.currentSrc || audio.src) !== src) return null;

      const channelCount = Math.min(2, decoded.numberOfChannels);
      if (channelCount < 1) throw new Error('Track has no audio channels');
      const pcmBytes = decoded.length * channelCount * Float32Array.BYTES_PER_ELEMENT;
      if (pcmBytes > SIGNALSMITH_MAX_PCM_BYTES) return failSignalsmith(SIGNALSMITH_TOO_LARGE);
      const channels = Array.from({ length: channelCount }, (_, index) => decoded.getChannelData(index));
      const SignalsmithStretch = (mod as any).default ?? mod;
      const stretch = await SignalsmithStretch(ctx, {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [channelCount],
      });
      if (revision !== signalLoadRevision || (audio.currentSrc || audio.src) !== src) {
        try { stretch.disconnect(); } catch { /* not connected */ }
        return null;
      }
      await stretch.configure({ blockMs: 120, splitComputation: true });
      // Transfer PCM buffers to the worklet to avoid keeping a second full-size copy in RAM.
      await stretch.addBuffers(channels, channels.map((channel: Float32Array) => channel.buffer));
      if (revision !== signalLoadRevision || (audio.currentSrc || audio.src) !== src) {
        try { stretch.disconnect(); } catch { /* not connected */ }
        return null;
      }

      discardSignalsmith();
      nodes.signalsmith = stretch;
      stretch.connect(nodes.signalsmithWet);
      loadedSignalsmithSrc = src;
      if (preferredEngine === 'signalsmith') routeSignalsmith();
      return null;
    } catch (error) {
      console.warn('[Vesper music] Signalsmith could not process this track; returning to SoundTouch.', error);
      return failSignalsmith(SIGNALSMITH_FAILED);
    }
  }

  /** Activate the graph after a user gesture. Signalsmith loads PCM only when selected. */
  async function activate(): Promise<string | null> {
    if (!initPromise) {
      const context = new AudioContext();
      ctx = context;
      initPromise = (async () => {
        try {
          const { SoundTouchNode } = await import('@soundtouchjs/audio-worklet');
          await SoundTouchNode.register(context, '/soundtouch-processor.js');
          soundTouchConstructor = SoundTouchNode;
        } catch (error) {
          console.warn('[Vesper music] Could not register SoundTouch worklet; native fallback remains available.', error);
        }
        buildGraph(context);
        if (preferredEngine === 'signalsmith') return await loadSignalsmithTrack();
        return null;
      })();
    }
    const issue = await initPromise;
    if (ctx?.state === 'suspended') await ctx.resume();
    // Consume a one-time fallback message; subsequent plays use the working engine.
    if (issue) initPromise = Promise.resolve(null);
    return issue;
  }

  async function setStretchEngine(engine: StretchEngine): Promise<string | null> {
    if (engine === 'soundtouch') {
      routeSoundTouch(true);
      return null;
    }
    preferredEngine = 'signalsmith';
    if (!nodes || !ctx) return null;
    return await loadSignalsmithTrack();
  }

  async function loadTrack(): Promise<string | null> {
    if (preferredEngine !== 'signalsmith' || !nodes || !ctx) return null;
    return await loadSignalsmithTrack();
  }

  function setPlaying(playing: boolean) {
    if (activeEngine === 'signalsmith') scheduleSignalsmith(playing, audio.currentTime);
  }

  function seek(time: number) {
    if (activeEngine === 'signalsmith') scheduleSignalsmith(!audio.paused, time);
  }

  function setSpeed(value: number) {
    if (!Number.isFinite(value)) return;
    speed = Math.round(Math.max(0.5, Math.min(2, value)) * 100) / 100;
    audio.playbackRate = speed;
    if (!nodes) { audio.preservesPitch = true; return; }

    if (activeEngine === 'signalsmith' && nodes.signalsmith) {
      audio.preservesPitch = true;
      scheduleSignalsmith(!audio.paused, audio.currentTime);
      return;
    }

    const { soundTouch, speedDry, speedWet } = nodes;
    if (!soundTouch || !speedDry || !speedWet) {
      audio.preservesPitch = true;
      smooth(speedDry?.gain, 1);
      smooth(speedWet?.gain, 0);
      return;
    }
    const bypass = originalSpeed(speed);
    audio.preservesPitch = bypass;
    soundTouch.playbackRate.value = speed;
    soundTouch.pitch.value = 1;
    const revision = ++speedRevision;
    if (!bypass) {
      if (!nodes.speedConnected) {
        soundTouch.connect(speedWet);
        nodes.speedConnected = true;
      }
      smooth(speedDry.gain, 0);
      smooth(speedWet.gain, 1);
    } else {
      smooth(speedDry.gain, 1);
      smooth(speedWet.gain, 0);
      setTimeout(() => {
        if (revision !== speedRevision || !originalSpeed(speed) || nodes?.soundTouch !== soundTouch || !nodes.speedConnected) return;
        try { soundTouch.disconnect(speedWet); } catch { /* already disconnected */ }
        nodes.speedConnected = false;
      }, 100);
    }
  }
  const buffer = new Float32Array(2048);
  return {
    activate,
    setSpeed,
    setStretchEngine,
    loadTrack,
    setPlaying,
    seek,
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
