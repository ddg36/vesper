// Lossless-for-speech local microphone capture. Never discard low-volume
// syllables because a hard VAD gate classified them as silence. The meter
// still reports speech activity; only nearly empty recordings are rejected.
const OUTPUT_RATE = 16_000;
export const MAX_VOICE_RECORDING_MS = 120_000;

export type VoiceLevel = (amplitude: number, speaking: boolean) => void;

function pcm16(input: Float32Array, sampleRate: number): Int16Array {
  // Energy-aware short blocks from the browser's AudioContext sample rate.
  // Simple averaging is a low-pass before downsampling to Whisper's 16 kHz.
  const ratio = sampleRate / OUTPUT_RATE;
  const length = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.min(input.length, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j] ?? 0;
    const sample = Math.max(-1, Math.min(1, sum / (end - start)));
    out[i] = Math.round(sample * (sample < 0 ? 32768 : 32767));
  }
  return out;
}

/** Pure gate so noise/silence trimming can be tested without a microphone. */
export class VoiceGate {
  private noise = 0.00025;
  private frames: Int16Array[] = [];
  private totalSamples = 0;
  private spokenMs = 0;

  private readonly rate: number;
  constructor(rate: number) { this.rate = rate; }

  add(input: Float32Array): { level: number; speaking: boolean } {
    if (!input.length) return { level: 0, speaking: false };
    let energy = 0;
    for (let i = 0; i < input.length; i++) energy += input[i] * input[i];
    const rms = Math.sqrt(energy / input.length);
    const ms = input.length / this.rate * 1000;
    // Lower floor than the previous 0.009 RMS gate, which discarded soft
    // speech and entire quiet words. Keep all PCM regardless of this meter.
    const threshold = Math.max(0.0006, this.noise * 1.8);
    const speaking = rms > threshold;
    if (!speaking) this.noise = this.noise * 0.98 + Math.min(0.01, rms) * 0.02;
    if (speaking) this.spokenMs += ms;
    const pcm = pcm16(input, this.rate);
    this.frames.push(pcm);
    this.totalSamples += pcm.length;

    return { level: Math.min(1, rms * 18), speaking };
  }

  finish(): Blob | null {
    if (this.spokenMs < 135 || this.totalSamples === 0) return null;
    // RIFF mono PCM, ~32 KB per recorded second. A two-minute recording is
    // under 4 MB, so preserving its quiet edges is inexpensive.
    const size = 44 + this.totalSamples * 2;
    const bytes = new ArrayBuffer(size);
    const view = new DataView(bytes);
    const write = (position: number, chars: string) => {
      for (let i = 0; i < chars.length; i++) view.setUint8(position + i, chars.charCodeAt(i));
    };
    write(0, 'RIFF');
    view.setUint32(4, size - 8, true);
    write(8, 'WAVE');
    write(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, OUTPUT_RATE, true);
    view.setUint32(28, OUTPUT_RATE * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    write(36, 'data');
    view.setUint32(40, this.totalSamples * 2, true);
    let offset = 44;
    for (const frame of this.frames) {
      for (let i = 0; i < frame.length; i++, offset += 2)
        view.setInt16(offset, frame[i], true);
    }
    return new Blob([bytes], { type: 'audio/wav' });
  }
}

export type VoiceCapture = { stop: () => Blob | null; cancel: () => void };
export async function startVoiceCapture(onLevel: VoiceLevel, onEnded?: () => void): Promise<VoiceCapture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: false,
  });
  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    const gate = new VoiceGate(ctx.sampleRate);
    const source = ctx.createMediaStreamSource(stream);
    // ScriptProcessor has the broadest support in the Helium browser; the
    // processing graph is never audible because its output gain is zero.
    const processor = ctx.createScriptProcessor(2048, 1, 1);
    const muted = ctx.createGain();
    muted.gain.value = 0;
    source.connect(processor);
    processor.connect(muted);
    muted.connect(ctx.destination);
    let stopped = false;
    let lastFrame = 0;
    processor.onaudioprocess = event => {
      if (stopped) return;
      const sample = gate.add(event.inputBuffer.getChannelData(0));
      const now = performance.now();
      if (now - lastFrame >= 55) {
        lastFrame = now;
        onLevel(sample.level, sample.speaking);
      }
    };
    const end = () => { if (!stopped) onEnded?.(); };
    stream.getAudioTracks().forEach(track => track.addEventListener('ended', end));
    await ctx.resume();
    const cleanup = () => {
      if (stopped) return;
      stopped = true;
      processor.onaudioprocess = null;
      source.disconnect();
      processor.disconnect();
      muted.disconnect();
      stream.getTracks().forEach(track => {
        track.removeEventListener('ended', end);
        track.stop();
      });
      void ctx?.close().catch(() => {});
    };
    return {
      stop: () => {
        cleanup();
        return gate.finish();
      },
      cancel: cleanup,
    };
  } catch (err) {
    stream.getTracks().forEach(track => track.stop());
    if (ctx) void ctx.close().catch(() => {});
    throw err;
  }
}
