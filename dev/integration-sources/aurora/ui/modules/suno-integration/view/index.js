const { useEffect, useMemo, useRef, useState } = globalThis.preactHooks;
const html = globalThis.html;

import { Button } from '../../../components/basics/button/Button.js';
import { Badge } from '../../../components/basics/badge/Badge.js';
import { Progress } from '../../../components/basics/progress/Progress.js';
import { Slider } from '../../../components/basics/slider/Slider.js';
import { Card, CardHeader, CardTitle, CardAction, CardContent } from '../../../components/basics/card/Card.js';
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from '../../../components/basics/empty/Empty.js';

const EMPTY = Object.freeze({
  producer: 'suno-fix', connected: false, updatedAt: null, pageUrl: '', audioUrl: '', clipId: '', catalog: [],
  projectId: '', projectName: '', catalogPage: 1, catalogPageCount: 1, projectClipCount: 0,
  streamAvailable: false, transport: 'webrtc', captureBackend: '', title: '', artist: '', duration: null,
  currentTime: null, paused: true,
});

const DEFAULT_DSP = Object.freeze({
  pre: -1.5,
  highPassHz: 28,
  sub: 1.5,
  subHz: 70,
  bass: 2.0,
  bassHz: 145,
  bassQ: 0.8,
  mid: 0.5,
  midHz: 900,
  midQ: 0.9,
  presence: 1.2,
  presenceHz: 3200,
  presenceQ: 0.85,
  high: 2.5,
  highHz: 7600,
  lowPassHz: 20000,
  compThreshold: -18,
  compRatio: 2.5,
  compAttack: 0.012,
  compRelease: 0.18,
  limiter: -0.7,
  output: 0,
});

const formatTime = value => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${Math.floor(n / 60)}:${Math.floor(n % 60).toString().padStart(2, '0')}`;
};

const dbToGain = db => Math.pow(10, Number(db || 0) / 20);

const waitForIce = peer => peer.iceGatheringState === 'complete'
  ? Promise.resolve()
  : new Promise(resolve => {
      const done = () => {
        if (peer.iceGatheringState !== 'complete') return;
        peer.removeEventListener('icegatheringstatechange', done);
        resolve();
      };
      peer.addEventListener('icegatheringstatechange', done);
      setTimeout(() => {
        peer.removeEventListener('icegatheringstatechange', done);
        resolve();
      }, 2500);
    });

export default function SunoIntegration({ onRuntimeApi }) {
  const [source, setSource] = useState(EMPTY);
  const [error, setError] = useState('');
  const [rtcStatus, setRtcStatus] = useState('waiting');
  const [sessionId, setSessionId] = useState('');
  const [outputState, setOutputState] = useState('idle');
  const [dspEnabled, setDspEnabled] = useState(true);
  const [dsp, setDsp] = useState({ ...DEFAULT_DSP });
  const [signalDb, setSignalDb] = useState(-96);
  const [rtcStats, setRtcStats] = useState({ bytesReceived: 0, packetsReceived: 0, packetsLost: 0, jitter: 0 });
  const [takeover, setTakeover] = useState(false);
  const [extensionMastering, setExtensionMastering] = useState(false);
  const [extensionMasterPreset, setExtensionMasterPreset] = useState('balanced');
  const [visualizerMode, setVisualizerMode] = useState('spectrum');
  const [trackMuted, setTrackMuted] = useState(false);
  const [trackSolo, setTrackSolo] = useState(false);
  const [trackGainDb, setTrackGainDb] = useState(0);
  const [trackPan, setTrackPan] = useState(0);
  const [waveZoom, setWaveZoom] = useState(1);
  const [waveCaptureEnabled, setWaveCaptureEnabled] = useState(true);
  const [channelDb, setChannelDb] = useState({ left: -96, right: -96 });
  const [openMenu, setOpenMenu] = useState('');
  const [menuNotice, setMenuNotice] = useState('');
  const [arrangementTracks, setArrangementTracks] = useState([]);
  const [selectedTrackId, setSelectedTrackId] = useState('');
  const [trackAnalyses, setTrackAnalyses] = useState({});
  const [libraryOpen, setLibraryOpen] = useState(true);

  const audioRef = useRef(null);
  const peerRef = useRef(null);
  const handledSessionRef = useRef('');
  const receiverIdRef = useRef(globalThis.crypto?.randomUUID?.() || `receiver-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const graphRef = useRef(null);
  const meterRafRef = useRef(0);
  const visualizerCanvasRef = useRef(null);
  const trackWaveCanvasRef = useRef(null);
  const visualizerModeRef = useRef('spectrum');
  const waveZoomRef = useRef(1);
  const waveCaptureRef = useRef(true);
  const sourceRef = useRef(EMPTY);
  const waveformHistoryRef = useRef({ left: new Float32Array(1600), right: new Float32Array(1600), duration: 0, lastTime: 0 });
  const analysisContextRef = useRef(null);
  const trackAnalysesRef = useRef({});
  visualizerModeRef.current = visualizerMode;
  waveZoomRef.current = waveZoom;
  waveCaptureRef.current = waveCaptureEnabled;
  sourceRef.current = source;
  trackAnalysesRef.current = trackAnalyses;

  const closeGraph = async () => {
    const graph = graphRef.current;
    graphRef.current = null;
    if (!graph) return;
    cancelAnimationFrame(meterRafRef.current);
    meterRafRef.current = 0;
    for (const node of [graph.source, graph.pre, graph.highPass, graph.sub, graph.bass, graph.mid, graph.presence, graph.high, graph.lowPass, graph.compressor, graph.limiter, graph.output, graph.dry, graph.wet, graph.master, graph.trackGain, graph.panner, graph.analyser, graph.splitter, graph.leftAnalyser, graph.rightAnalyser]) {
      try { node?.disconnect(); } catch (_) {}
    }
    if (graph.ctx && graph.ctx.state !== 'closed') {
      try { await graph.ctx.close(); } catch (_) {}
    }
    setSignalDb(-96);
    setChannelDb({ left: -96, right: -96 });
    setOutputState('idle');
  };

  const applyMixer = (muted = trackMuted, gainDb = trackGainDb, panValue = trackPan) => {
    const graph = graphRef.current;
    if (!graph?.ctx) return;
    const t = graph.ctx.currentTime;
    graph.trackGain?.gain.setTargetAtTime(muted ? 0 : dbToGain(gainDb), t, 0.01);
    if (graph.panner?.pan) graph.panner.pan.setTargetAtTime(Number(panValue || 0), t, 0.01);
  };

  const applyDsp = (next = dsp, enabled = dspEnabled) => {
    const graph = graphRef.current;
    if (!graph?.ctx) return;
    const t = graph.ctx.currentTime;
    graph.pre.gain.setTargetAtTime(dbToGain(next.pre), t, 0.01);
    graph.highPass.frequency.setTargetAtTime(Number(next.highPassHz), t, 0.01);
    graph.sub.frequency.setTargetAtTime(Number(next.subHz), t, 0.01);
    graph.sub.gain.setTargetAtTime(Number(next.sub), t, 0.01);
    graph.bass.frequency.setTargetAtTime(Number(next.bassHz), t, 0.01);
    graph.bass.Q.setTargetAtTime(Number(next.bassQ), t, 0.01);
    graph.bass.gain.setTargetAtTime(Number(next.bass), t, 0.01);
    graph.mid.frequency.setTargetAtTime(Number(next.midHz), t, 0.01);
    graph.mid.Q.setTargetAtTime(Number(next.midQ), t, 0.01);
    graph.mid.gain.setTargetAtTime(Number(next.mid), t, 0.01);
    graph.presence.frequency.setTargetAtTime(Number(next.presenceHz), t, 0.01);
    graph.presence.Q.setTargetAtTime(Number(next.presenceQ), t, 0.01);
    graph.presence.gain.setTargetAtTime(Number(next.presence), t, 0.01);
    graph.high.frequency.setTargetAtTime(Number(next.highHz), t, 0.01);
    graph.high.gain.setTargetAtTime(Number(next.high), t, 0.01);
    graph.lowPass.frequency.setTargetAtTime(Number(next.lowPassHz), t, 0.01);
    graph.compressor.threshold.setTargetAtTime(Number(next.compThreshold), t, 0.01);
    graph.compressor.ratio.setTargetAtTime(Number(next.compRatio), t, 0.01);
    graph.compressor.attack.setTargetAtTime(Number(next.compAttack), t, 0.01);
    graph.compressor.release.setTargetAtTime(Number(next.compRelease), t, 0.01);
    graph.limiter.threshold.setTargetAtTime(Number(next.limiter), t, 0.01);
    graph.output.gain.setTargetAtTime(dbToGain(next.output), t, 0.01);
    graph.dry.gain.setTargetAtTime(enabled ? 0 : 1, t, 0.01);
    graph.wet.gain.setTargetAtTime(enabled ? 1 : 0, t, 0.01);
  };

  const attachAudioGraph = async stream => {
    await closeGraph();
    const AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioContextCtor) throw new Error('Web Audio API no está disponible en este navegador.');

    const ctx = new AudioContextCtor();
    const mediaSource = ctx.createMediaStreamSource(stream);
    const pre = ctx.createGain();
    const highPass = ctx.createBiquadFilter();
    const sub = ctx.createBiquadFilter();
    const bass = ctx.createBiquadFilter();
    const mid = ctx.createBiquadFilter();
    const presence = ctx.createBiquadFilter();
    const high = ctx.createBiquadFilter();
    const lowPass = ctx.createBiquadFilter();
    const compressor = ctx.createDynamicsCompressor();
    const limiter = ctx.createDynamicsCompressor();
    const output = ctx.createGain();
    const dry = ctx.createGain();
    const wet = ctx.createGain();
    const master = ctx.createGain();
    const trackGain = ctx.createGain();
    const panner = ctx.createStereoPanner();
    const analyser = ctx.createAnalyser();
    const splitter = ctx.createChannelSplitter(2);
    const leftAnalyser = ctx.createAnalyser();
    const rightAnalyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.72;
    analyser.minDecibels = -90;
    analyser.maxDecibels = -10;
    leftAnalyser.fftSize = 1024;
    rightAnalyser.fftSize = 1024;
    leftAnalyser.smoothingTimeConstant = 0.62;
    rightAnalyser.smoothingTimeConstant = 0.62;

    highPass.type = 'highpass';
    highPass.Q.value = 0.707;
    sub.type = 'lowshelf';
    bass.type = 'peaking';
    mid.type = 'peaking';
    presence.type = 'peaking';
    high.type = 'highshelf';
    lowPass.type = 'lowpass';
    lowPass.Q.value = 0.707;
    compressor.knee.value = 12;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.06;
    master.gain.value = 1;

    mediaSource.connect(dry).connect(master);
    mediaSource.connect(pre).connect(highPass).connect(sub).connect(bass).connect(mid).connect(presence).connect(high).connect(lowPass).connect(compressor).connect(limiter).connect(output).connect(wet).connect(master);
    master.connect(trackGain).connect(panner).connect(analyser).connect(ctx.destination);
    panner.connect(splitter);
    splitter.connect(leftAnalyser, 0);
    splitter.connect(rightAnalyser, 1);

    graphRef.current = { ctx, source: mediaSource, pre, highPass, sub, bass, mid, presence, high, lowPass, compressor, limiter, output, dry, wet, master, trackGain, panner, analyser, splitter, leftAnalyser, rightAnalyser, stream };
    applyDsp(dsp, dspEnabled);
    applyMixer(trackMuted, trackGainDb, trackPan);

    const samples = new Float32Array(analyser.fftSize);
    const leftSamples = new Float32Array(leftAnalyser.fftSize);
    const rightSamples = new Float32Array(rightAnalyser.fftSize);
    const waveform = new Uint8Array(analyser.fftSize);
    const spectrum = new Uint8Array(analyser.frequencyBinCount);
    let lastMeterAt = 0;
    const drawVisualizer = () => {
      const canvas = visualizerCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      const pixelWidth = Math.max(1, Math.round(rect.width * dpr));
      const pixelHeight = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      const draw = canvas.getContext('2d');
      draw.setTransform(dpr, 0, 0, dpr, 0, 0);
      const width = rect.width;
      const height = rect.height;
      draw.clearRect(0, 0, width, height);

      draw.strokeStyle = 'rgba(255,255,255,.08)';
      draw.lineWidth = 1;
      for (let i = 1; i < 4; i += 1) {
        const y = (height / 4) * i;
        draw.beginPath();
        draw.moveTo(0, y);
        draw.lineTo(width, y);
        draw.stroke();
      }

      if (visualizerModeRef.current === 'waveform') {
        analyser.getByteTimeDomainData(waveform);
        draw.strokeStyle = '#9d8cff';
        draw.lineWidth = 1.6;
        draw.beginPath();
        const step = width / Math.max(1, waveform.length - 1);
        for (let i = 0; i < waveform.length; i += 1) {
          const x = i * step;
          const y = (waveform[i] / 255) * height;
          if (i === 0) draw.moveTo(x, y);
          else draw.lineTo(x, y);
        }
        draw.stroke();
        return;
      }

      analyser.getByteFrequencyData(spectrum);
      const bars = Math.max(24, Math.min(72, Math.floor(width / 11)));
      const gap = 2;
      const barWidth = Math.max(2, (width - gap * (bars - 1)) / bars);
      const nyquist = ctx.sampleRate / 2;
      const minHz = 35;
      const maxHz = Math.min(18000, nyquist);
      for (let i = 0; i < bars; i += 1) {
        const t0 = i / bars;
        const t1 = (i + 1) / bars;
        const f0 = minHz * Math.pow(maxHz / minHz, t0);
        const f1 = minHz * Math.pow(maxHz / minHz, t1);
        const b0 = Math.max(0, Math.floor((f0 / nyquist) * spectrum.length));
        const b1 = Math.min(spectrum.length - 1, Math.max(b0, Math.ceil((f1 / nyquist) * spectrum.length)));
        let peak = 0;
        for (let b = b0; b <= b1; b += 1) peak = Math.max(peak, spectrum[b]);
        const normalized = peak / 255;
        const barHeight = Math.max(1, normalized * height);
        const x = i * (barWidth + gap);
        const y = height - barHeight;
        const gradient = draw.createLinearGradient(0, y, 0, height);
        gradient.addColorStop(0, '#64e39a');
        gradient.addColorStop(0.45, '#9d8cff');
        gradient.addColorStop(1, '#5844a7');
        draw.fillStyle = gradient;
        draw.fillRect(x, y, barWidth, barHeight);
      }
    };

    const drawTrackWaveform = (leftPeak, rightPeak) => {
      const canvas = trackWaveCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      const pixelWidth = Math.max(1, Math.round(rect.width * dpr));
      const pixelHeight = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      const draw = canvas.getContext('2d');
      draw.setTransform(dpr, 0, 0, dpr, 0, 0);
      const width = rect.width;
      const height = rect.height;
      const rulerHeight = 24;
      const channelHeight = (height - rulerHeight) / 2;
      const src = sourceRef.current || EMPTY;
      const fullAnalysis = src.clipId ? trackAnalysesRef.current?.[src.clipId] : null;
      const hasFullAnalysis = fullAnalysis?.status === 'ready' && fullAnalysis?.left?.length;
      const duration = Number(hasFullAnalysis ? fullAnalysis.duration : (src.duration || 0));
      const current = Number(src.currentTime || 0);
      const history = waveformHistoryRef.current;

      if (!hasFullAnalysis && duration > 0 && (Math.abs(history.duration - duration) > 1 || current < history.lastTime - 2)) {
        history.left.fill(0);
        history.right.fill(0);
        history.duration = duration;
      }
      history.lastTime = current;
      if (!hasFullAnalysis && waveCaptureRef.current && duration > 0) {
        const index = Math.max(0, Math.min(history.left.length - 1, Math.floor((current / duration) * (history.left.length - 1))));
        history.left[index] = Math.max(history.left[index], leftPeak);
        history.right[index] = Math.max(history.right[index], rightPeak);
      }

      draw.fillStyle = '#20252f';
      draw.fillRect(0, 0, width, height);
      draw.fillStyle = '#171b23';
      draw.fillRect(0, 0, width, rulerHeight);

      const zoom = Math.max(1, waveZoomRef.current || 1);
      const viewDuration = duration > 0 ? duration / zoom : 300;
      const maxStart = Math.max(0, duration - viewDuration);
      const start = duration > 0 ? Math.min(maxStart, Math.max(0, current - viewDuration * 0.58)) : 0;
      const end = start + viewDuration;
      const timeToX = time => ((time - start) / Math.max(0.001, viewDuration)) * width;

      draw.strokeStyle = 'rgba(255,255,255,.12)';
      draw.fillStyle = 'rgba(255,255,255,.72)';
      draw.font = '10px system-ui, sans-serif';
      draw.textBaseline = 'top';
      for (let i = 0; i <= 8; i += 1) {
        const x = (width / 8) * i;
        const t = start + (viewDuration / 8) * i;
        draw.beginPath();
        draw.moveTo(x, rulerHeight - 7);
        draw.lineTo(x, height);
        draw.stroke();
        const mins = Math.floor(t / 60);
        const secs = Math.floor(t % 60).toString().padStart(2, '0');
        draw.fillText(`${mins}:${secs}`, Math.min(width - 34, x + 3), 5);
      }

      const drawChannel = (data, top) => {
        const center = top + channelHeight / 2;
        const half = channelHeight * 0.43;
        draw.strokeStyle = 'rgba(255,255,255,.18)';
        draw.beginPath();
        draw.moveTo(0, center);
        draw.lineTo(width, center);
        draw.stroke();
        draw.fillStyle = 'rgba(126,118,232,.92)';
        draw.beginPath();
        for (let x = 0; x <= width; x += 2) {
          const t = start + (x / Math.max(1, width)) * viewDuration;
          const idx = duration > 0 ? Math.max(0, Math.min(data.length - 1, Math.floor((t / duration) * (data.length - 1)))) : 0;
          const amp = data[idx] || 0;
          if (x === 0) draw.moveTo(x, center - amp * half);
          else draw.lineTo(x, center - amp * half);
        }
        for (let x = width; x >= 0; x -= 2) {
          const t = start + (x / Math.max(1, width)) * viewDuration;
          const idx = duration > 0 ? Math.max(0, Math.min(data.length - 1, Math.floor((t / duration) * (data.length - 1)))) : 0;
          const amp = data[idx] || 0;
          draw.lineTo(x, center + amp * half);
        }
        draw.closePath();
        draw.fill();
      };

      drawChannel(hasFullAnalysis ? fullAnalysis.left : history.left, rulerHeight);
      drawChannel(hasFullAnalysis ? fullAnalysis.right : history.right, rulerHeight + channelHeight);
      draw.strokeStyle = 'rgba(255,255,255,.2)';
      draw.beginPath();
      draw.moveTo(0, rulerHeight + channelHeight);
      draw.lineTo(width, rulerHeight + channelHeight);
      draw.stroke();

      if (duration > 0 && current >= start && current <= end) {
        const x = timeToX(current);
        draw.strokeStyle = '#ff4b58';
        draw.lineWidth = 1.3;
        draw.beginPath();
        draw.moveTo(x, rulerHeight);
        draw.lineTo(x, height);
        draw.stroke();
      }
    };

    const meter = now => {
      if (graphRef.current?.ctx !== ctx) return;
      analyser.getFloatTimeDomainData(samples);
      leftAnalyser.getFloatTimeDomainData(leftSamples);
      rightAnalyser.getFloatTimeDomainData(rightSamples);
      let sum = 0;
      let leftSum = 0;
      let rightSum = 0;
      let leftPeak = 0;
      let rightPeak = 0;
      for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
      for (let i = 0; i < leftSamples.length; i += 1) {
        const v = leftSamples[i];
        leftSum += v * v;
        leftPeak = Math.max(leftPeak, Math.abs(v));
      }
      for (let i = 0; i < rightSamples.length; i += 1) {
        const v = rightSamples[i];
        rightSum += v * v;
        rightPeak = Math.max(rightPeak, Math.abs(v));
      }
      const rms = Math.sqrt(sum / samples.length);
      const leftRms = Math.sqrt(leftSum / leftSamples.length);
      const rightRms = Math.sqrt(rightSum / rightSamples.length);
      const db = rms > 0 ? Math.max(-96, 20 * Math.log10(rms)) : -96;
      const leftDb = leftRms > 0 ? Math.max(-96, 20 * Math.log10(leftRms)) : -96;
      const rightDb = rightRms > 0 ? Math.max(-96, 20 * Math.log10(rightRms)) : -96;
      if (now - lastMeterAt > 90) {
        lastMeterAt = now;
        setSignalDb(db);
        setChannelDb({ left: leftDb, right: rightDb });
      }
      drawVisualizer();
      drawTrackWaveform(leftPeak, rightPeak);
      meterRafRef.current = requestAnimationFrame(meter);
    };
    meterRafRef.current = requestAnimationFrame(meter);
    setOutputState(ctx.state);
    ctx.addEventListener('statechange', () => {
      if (graphRef.current?.ctx === ctx) setOutputState(ctx.state);
    });
  };

  const activateOutput = async () => {
    const ctx = graphRef.current?.ctx;
    if (!ctx) return { ok: false, error: 'Todavía no hay stream remoto.' };
    await ctx.resume();
    setOutputState(ctx.state);
    return { ok: ctx.state === 'running', state: ctx.state };
  };


  const publishTakeover = async next => {
    const value = Boolean(next);
    const response = await fetch('/labs/suno/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ takeover: value }),
      keepalive: true,
    });
    if (!response.ok) throw new Error(`Suno control → ${response.status}`);
    setTakeover(value);
    return { ok: true, takeover: value };
  };

  const publishExtensionMastering = async (enabled = extensionMastering, preset = extensionMasterPreset) => {
    const value = Boolean(enabled);
    const nextPreset = ['balanced', 'punch', 'loud', 'warm'].includes(String(preset)) ? String(preset) : 'balanced';
    const response = await fetch('/labs/suno/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mastering: value, masteringPreset: nextPreset }),
      keepalive: true,
    });
    if (!response.ok) throw new Error(`Suno mastering → ${response.status}`);
    setExtensionMastering(value);
    setExtensionMasterPreset(nextPreset);
    setMenuNotice(`Extension master ${value ? 'ON' : 'OFF'} · ${nextPreset.toUpperCase()}`);
    return { ok: true, mastering: value, preset: nextPreset };
  };

  const refresh = async () => {
    try {
      const [response, controlResponse] = await Promise.all([
        fetch('/labs/suno/status', { cache: 'no-store' }),
        fetch('/labs/suno/control', { cache: 'no-store' })
      ]);
      if (!response.ok) throw new Error(`Suno status → ${response.status}`);
      const payload = await response.json();
      const controlPayload = controlResponse.ok ? await controlResponse.json() : null;
      const control = controlPayload?.control || {};
      setSource({ ...EMPTY, ...(payload?.source || {}) });
      setTakeover(Boolean(control.takeover));
      setExtensionMastering(Boolean(control.mastering));
      setExtensionMasterPreset(control.masteringPreset || 'balanced');
      setError('');
      return { ok: true, source: payload?.source || EMPTY };
    } catch (err) {
      const message = err?.message || String(err);
      setError(message);
      return { ok: false, error: message };
    }
  };

  const acceptOffer = async payload => {
    const id = String(payload?.sessionId || '');
    const offer = payload?.offer;
    if (!id || !offer || handledSessionRef.current === id) return;

    handledSessionRef.current = id;
    setSessionId(id);
    setRtcStatus('answering');
    setError('');
    try { peerRef.current?.close(); } catch (_) {}

    const peer = new RTCPeerConnection({ iceServers: [] });
    peerRef.current = peer;
    const remote = new MediaStream();

    peer.addEventListener('track', event => {
      if (!remote.getTracks().some(track => track.id === event.track.id)) remote.addTrack(event.track);
      if (audioRef.current) {
        audioRef.current.srcObject = remote;
        audioRef.current.muted = true;
      }
      attachAudioGraph(remote).catch(err => setError(err?.message || String(err)));
    });

    peer.addEventListener('connectionstatechange', () => {
      setRtcStatus(peer.connectionState || 'connecting');
    });

    await peer.setRemoteDescription(offer);
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    await waitForIce(peer);

    const response = await fetch('/labs/suno/rtc/answer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: id, description: peer.localDescription.toJSON() }),
    });
    if (!response.ok) throw new Error(`WebRTC answer → ${response.status}`);
    setRtcStatus('connecting');
  };


  const sampleRtcStats = async () => {
    const peer = peerRef.current;
    if (!peer) return null;
    const report = await peer.getStats();
    let inbound = null;
    for (const stat of report.values()) {
      if (stat.type === 'inbound-rtp' && stat.kind === 'audio' && !stat.isRemote) {
        inbound = {
          bytesReceived: Number(stat.bytesReceived || 0),
          packetsReceived: Number(stat.packetsReceived || 0),
          packetsLost: Number(stat.packetsLost || 0),
          jitter: Number(stat.jitter || 0)
        };
      }
    }
    if (inbound) setRtcStats(inbound);
    return inbound;
  };

  const pollOffer = async () => {
    try {
      const response = await fetch('/labs/suno/rtc/offer', { cache: 'no-store' });
      if (!response.ok) return;
      await acceptOffer(await response.json());
    } catch (err) {
      setError(err?.message || String(err));
    }
  };

  useEffect(() => {
    refresh();
    pollOffer();
    const statusTimer = setInterval(refresh, 1000);
    const rtcTimer = setInterval(pollOffer, 700);
    const statsTimer = setInterval(() => { sampleRtcStats().catch(() => {}); }, 500);
    return () => {
      clearInterval(statusTimer);
      clearInterval(rtcTimer);
      clearInterval(statsTimer);
      try { peerRef.current?.close(); } catch (_) {}
      closeGraph();
    };
  }, []);


  useEffect(() => {
    const receiverId = receiverIdRef.current;
    const publishReceiver = active => fetch('/labs/suno/receiver', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ receiverId, active }),
      keepalive: true,
    }).catch(() => {});

    const receiverEligible = () => {
      try {
        if (globalThis.top === globalThis) return true;
        const frame = globalThis.frameElement;
        if (!frame) return false;
        const style = globalThis.parent?.getComputedStyle?.(frame);
        return frame.offsetParent !== null && style?.display !== 'none' && style?.visibility !== 'hidden';
      } catch (_) {
        return true;
      }
    };

    let published = false;
    const heartbeat = () => {
      const eligible = receiverEligible();
      if (eligible) {
        published = true;
        publishReceiver(true);
      } else if (published) {
        published = false;
        publishReceiver(false);
      }
    };

    heartbeat();
    const timer = setInterval(heartbeat, 2000);
    return () => {
      clearInterval(timer);
      if (published) publishReceiver(false);
    };
  }, []);

  useEffect(() => {
    if (!takeover) return undefined;
    const timer = setInterval(() => {
      fetch('/labs/suno/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ takeover: true }),
        keepalive: true,
      }).catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, [takeover]);

  useEffect(() => () => {
    fetch('/labs/suno/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ takeover: false }),
      keepalive: true,
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (takeover && rtcStatus !== 'connected') publishTakeover(false).catch(() => setTakeover(false));
  }, [takeover, rtcStatus]);

  useEffect(() => { applyDsp(dsp, dspEnabled); }, [dsp, dspEnabled]);
  useEffect(() => { applyMixer(trackMuted, trackGainDb, trackPan); }, [trackMuted, trackGainDb, trackPan]);

  const patchDsp = (key, value) => setDsp(current => ({ ...current, [key]: Number(value) }));
  const resetDsp = () => {
    setDsp({ ...DEFAULT_DSP });
    setDspEnabled(true);
  };

  const api = useMemo(() => ({
    state: () => ({ mounted: true, ready: true, connected: rtcStatus === 'connected', source, rtcStatus, sessionId, outputState, signalDb, rtcStats, dspEnabled, dsp }),
    status: () => ({ ok: true, source, rtcStatus, sessionId, outputState, signalDb, rtcStats, dspEnabled, dsp }),
    refresh,
    activateOutput,
    takeover: next => publishTakeover(next),
    setDsp: patch => { setDsp(current => ({ ...current, ...(patch || {}) })); return { ok: true }; },
    resetDsp: () => { resetDsp(); return { ok: true }; },
  }), [source, rtcStatus, sessionId, outputState, signalDb, rtcStats, dspEnabled, dsp]);

  useEffect(() => { onRuntimeApi?.(api); }, [api, onRuntimeApi]);

  const freshness = source.updatedAt
    ? `${Math.max(0, Math.round((Date.now() - Number(source.updatedAt)) / 1000))}s`
    : 'sin señal';
  const live = rtcStatus === 'connected';
  const outputRunning = outputState === 'running';
  const signalPercent = Math.max(0, Math.min(100, ((signalDb + 60) / 60) * 100));
  const signalLabel = signalDb <= -95 ? '−∞' : `${signalDb.toFixed(1)} dBFS`;
  const catalog = Array.isArray(source.catalog) ? source.catalog : [];
  const catalogSignature = catalog.map(item => item.clipId).join('|');
  const selectedTrack = arrangementTracks.find(item => item.clipId === selectedTrackId) || null;

  const channelPercent = db => Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
  const clearWaveform = () => {
    const history = waveformHistoryRef.current;
    history.left.fill(0);
    history.right.fill(0);
    history.duration = Number(sourceRef.current?.duration || 0);
    history.lastTime = Number(sourceRef.current?.currentTime || 0);
  };
  const pauseMonitor = async () => {
    const ctx = graphRef.current?.ctx;
    if (!ctx) return;
    await ctx.suspend();
    setOutputState(ctx.state);
  };
  const playMonitor = async () => activateOutput();

  const updateArrangementTrack = (clipId, patch) => {
    setArrangementTracks(current => current.map(track => track.clipId === clipId ? { ...track, ...patch } : track));
  };

  const analyzeTrack = async track => {
    if (!track?.clipId || !track?.audioUrl) return { ok: false, error: 'La pista no tiene URL de audio.' };
    const previous = trackAnalysesRef.current?.[track.clipId];
    if (previous?.status === 'loading' || previous?.status === 'ready') return { ok: previous?.status === 'ready', analysis: previous };
    setTrackAnalyses(current => ({ ...current, [track.clipId]: { status: 'loading', error: '' } }));
    try {
      const response = await fetch('/labs/suno/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clipId: track.clipId, audioUrl: track.audioUrl, points: 2400 })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) throw new Error(payload?.detail || payload?.error || `Análisis ${response.status}`);
      const analysis = {
        status: 'ready',
        left: Float32Array.from(payload.left || []),
        right: Float32Array.from(payload.right || payload.left || []),
        duration: Number(payload.duration || track.duration || 0),
        sampleRate: Number(payload.sampleRate || 4000),
        channels: Number(payload.channels || 2),
        bytes: Number(payload.sourceBytes || 0),
        error: ''
      };
      setTrackAnalyses(current => ({ ...current, [track.clipId]: analysis }));
      return { ok: true, analysis };
    } catch (err) {
      const message = err?.message || String(err);
      setTrackAnalyses(current => ({ ...current, [track.clipId]: { status: 'error', error: message } }));
      return { ok: false, error: message };
    }
  };

  useEffect(() => {
    if (!catalog.length) return;
    setArrangementTracks(current => {
      const old = new Map(current.map(track => [track.clipId, track]));
      return catalog.map((item, index) => ({
        ...item,
        gainDb: old.get(item.clipId)?.gainDb ?? 0,
        pan: old.get(item.clipId)?.pan ?? 0,
        muted: old.get(item.clipId)?.muted ?? false,
        solo: old.get(item.clipId)?.solo ?? false,
        order: index
      }));
    });
    setSelectedTrackId(current => catalog.some(item => item.clipId === current)
      ? current
      : (catalog.find(item => item.clipId === source.clipId)?.clipId || catalog[0]?.clipId || ''));
  }, [catalogSignature, source.clipId]);

  useEffect(() => {
    if (!source.clipId || !source.audioUrl) return;
    analyzeTrack({ clipId: source.clipId, audioUrl: source.audioUrl, duration: source.duration, title: source.title }).catch(() => {});
  }, [source.clipId, source.audioUrl]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      for (const canvas of document.querySelectorAll('.suno-arrangement-wave')) {
        const clipId = canvas.dataset.trackId || '';
        const analysis = trackAnalyses[clipId];
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
        const pw = Math.max(1, Math.round(rect.width * dpr));
        const ph = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
        const draw = canvas.getContext('2d');
        draw.setTransform(dpr, 0, 0, dpr, 0, 0);
        const w = rect.width;
        const h = rect.height;
        draw.clearRect(0, 0, w, h);
        draw.fillStyle = '#20252f';
        draw.fillRect(0, 0, w, h);
        draw.strokeStyle = 'rgba(255,255,255,.08)';
        draw.beginPath(); draw.moveTo(0, h / 2); draw.lineTo(w, h / 2); draw.stroke();
        if (analysis?.status === 'ready') {
          const data = analysis.left;
          const center = h / 2;
          const half = h * .42;
          draw.fillStyle = clipId === selectedTrackId ? 'rgba(161,142,255,.96)' : 'rgba(114,125,218,.86)';
          draw.beginPath();
          for (let x = 0; x <= w; x += 2) {
            const idx = Math.min(data.length - 1, Math.floor((x / Math.max(1, w)) * data.length));
            const amp = data[idx] || 0;
            if (x === 0) draw.moveTo(x, center - amp * half); else draw.lineTo(x, center - amp * half);
          }
          for (let x = w; x >= 0; x -= 2) {
            const idx = Math.min(data.length - 1, Math.floor((x / Math.max(1, w)) * data.length));
            draw.lineTo(x, center + (data[idx] || 0) * half);
          }
          draw.closePath();
          draw.fill();
        } else {
          draw.fillStyle = analysis?.status === 'loading' ? '#e5c65f' : '#697180';
          draw.font = '10px system-ui';
          draw.fillText(analysis?.status === 'loading' ? 'Analizando audio completo…' : analysis?.status === 'error' ? `Error: ${analysis.error || 'decode'}` : 'ANALYZE → forma de onda completa', 10, h / 2 + 4);
        }
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [arrangementTracks, trackAnalyses, selectedTrackId]);

  const setCatalogPage = async page => {
    const next = Math.max(1, Math.min(Number(source.catalogPageCount || 1), Number(page || 1)));
    await fetch('/labs/suno/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ takeover, catalogPage: next })
    });
    setMenuNotice(`Cargando página ${next}…`);
    setTimeout(() => refresh().catch(() => {}), 1200);
  };

  const runMenuAction = async action => {
    setOpenMenu('');
    if (action === 'refresh') { await refresh(); setMenuNotice('Biblioteca Suno actualizada'); return; }
    if (action === 'prevPage') { await setCatalogPage(Number(source.catalogPage || 1) - 1); return; }
    if (action === 'nextPage') { await setCatalogPage(Number(source.catalogPage || 1) + 1); return; }
    if (action === 'clearTracks') { setArrangementTracks([]); setSelectedTrackId(''); setMenuNotice('Pistas de la vista limpiadas'); return; }
    if (action === 'reloadPageTracks') { setArrangementTracks(catalog.map((item, index) => ({ ...item, gainDb: 0, pan: 0, muted: false, solo: false, order: index }))); setMenuNotice(`${catalog.length} pistas cargadas`); return; }
    if (action === 'removeSelected') { setArrangementTracks(current => current.filter(track => track.clipId !== selectedTrackId)); setSelectedTrackId(''); return; }
    if (action === 'selectNext' || action === 'selectPrev') {
      if (!arrangementTracks.length) return;
      const i = Math.max(0, arrangementTracks.findIndex(track => track.clipId === selectedTrackId));
      const d = action === 'selectNext' ? 1 : -1;
      const next = arrangementTracks[(i + d + arrangementTracks.length) % arrangementTracks.length];
      if (next) setSelectedTrackId(next.clipId);
      return;
    }
    if (action === 'zoomIn') { setWaveZoom(value => Math.min(8, value * 2)); return; }
    if (action === 'zoomOut') { setWaveZoom(value => Math.max(1, value / 2)); return; }
    if (action === 'zoomFit') { setWaveZoom(1); return; }
    if (action === 'toggleLibrary') { setLibraryOpen(value => !value); return; }
    if (action === 'play') { await playMonitor(); return; }
    if (action === 'pause') { await pauseMonitor(); return; }
    if (action === 'capture') { setWaveCaptureEnabled(value => !value); return; }
    if (action === 'mute') { setTrackMuted(value => !value); return; }
    if (action === 'resetMix') { setTrackMuted(false); setTrackSolo(false); setTrackGainDb(0); setTrackPan(0); return; }
    if (action === 'toggleDsp') { setDspEnabled(value => !value); return; }
    if (action === 'extMasterToggle') { await publishExtensionMastering(!extensionMastering, extensionMasterPreset); return; }
    if (action === 'extMasterBalanced') { await publishExtensionMastering(true, 'balanced'); return; }
    if (action === 'extMasterPunch') { await publishExtensionMastering(true, 'punch'); return; }
    if (action === 'extMasterLoud') { await publishExtensionMastering(true, 'loud'); return; }
    if (action === 'extMasterWarm') { await publishExtensionMastering(true, 'warm'); return; }
    if (action === 'resetDsp') { resetDsp(); return; }
    if (action === 'analyzeSelected') { if (selectedTrack) await analyzeTrack(selectedTrack); return; }
    if (action === 'analyzeAll') {
      for (const track of arrangementTracks) await analyzeTrack(track);
      setMenuNotice('Análisis completo de la página terminado');
      return;
    }
    if (action === 'clearAnalysis') { setTrackAnalyses({}); clearWaveform(); setMenuNotice('Análisis limpiado'); return; }
    if (action === 'help') { setMenuNotice('Multi-track Suno: páginas del proyecto, formas completas por archivo y monitor WebRTC en vivo'); return; }
  };

  const menuDefinitions = {
    File: [['Refresh Suno Project','refresh'],['Previous Project Page','prevPage'],['Next Project Page','nextPage'],['Clear Visible Tracks','clearTracks']],
    Edit: [['Remove Selected Track','removeSelected'],['Clear Analysis Cache','clearAnalysis']],
    Select: [['Previous Track','selectPrev'],['Next Track','selectNext']],
    View: [['Zoom In','zoomIn'],['Zoom Out','zoomOut'],['Fit Project','zoomFit'],['Toggle Library','toggleLibrary']],
    Transport: [['Play Monitor','play'],['Pause Monitor','pause'],['Toggle Live Capture','capture']],
    Tracks: [['Reload Current Page Tracks','reloadPageTracks'],['Mute Live Track','mute'],['Reset Live Mix','resetMix']],
    Generate: [['Build Selected Full Waveform','analyzeSelected'],['Build Page Full Waveforms','analyzeAll']],
    Effect: [['DSP On / Bypass','toggleDsp'],['Extension Master On / Off','extMasterToggle'],['Extension Master Balanced','extMasterBalanced'],['Extension Master Punch','extMasterPunch'],['Extension Master Loud','extMasterLoud'],['Extension Master Warm','extMasterWarm'],['Reset DSP','resetDsp']],
    Analyze: [['Analyze Selected Audio','analyzeSelected'],['Analyze All Visible Tracks','analyzeAll']],
    Tools: [['Refresh Source','refresh'],['Clear Analysis Cache','clearAnalysis']],
    Help: [['About Suno Multi-track Lab','help']]
  };

  const slider = (label, key, min, max, step, unit = 'dB') => {
    const digits = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
    return html`
      <label class="flex flex-col gap-1">
        <span class="flex items-center justify-between text-[11px]">
          <b style="color:var(--aurora-text);">${label}</b>
          <output style="color:var(--aurora-text-dim);">${Number(dsp[key]).toFixed(digits)} ${unit}</output>
        </span>
        <${Slider} value=${[dsp[key]]} min=${min} max=${max} step=${step} onValueChange=${vals => patchDsp(key, vals[0])} />
      </label>
    `;
  };

  return html`<main class="flex flex-col h-full min-h-0 overflow-y-auto" onPointerDownCapture=${() => { if (graphRef.current?.ctx?.state === 'suspended') activateOutput().catch(() => {}); }} onKeyDownCapture=${() => { if (graphRef.current?.ctx?.state === 'suspended') activateOutput().catch(() => {}); }}>
    <header class="flex items-center justify-between gap-4 px-4 py-3 flex-wrap" style="border-bottom:1px solid var(--aurora-border);">
      <div>
        <p class="text-[10px] uppercase tracking-wide" style="color:var(--aurora-text-dim);">Aurora Labs · experimental</p>
        <h1 class="text-lg font-semibold" style="color:var(--aurora-text);">Suno Integration</h1>
        <p class="text-xs" style="color:var(--aurora-text-dim);">Suno media stream → Suno Fix → WebRTC → Labs DSP → speakers</p>
      </div>
      <${Badge} variant=${live ? 'secondary' : 'outline'}>${live ? '● AUDIO LIVE' : 'WAITING FOR STREAM'}<//>
    </header>

    <section class="flex flex-col gap-3 p-3">
      <${Card}>
        <nav class="flex items-center gap-1 px-2 py-1.5 flex-wrap relative" style="border-bottom:1px solid var(--aurora-border);" aria-label="Audacity-style editor menus">
          ${Object.keys(menuDefinitions).map(item => html`
            <div class="relative" key=${item}>
              <${Button} variant="ghost" size="sm" active=${openMenu === item} onClick=${() => setOpenMenu(current => current === item ? '' : item)}>${item}<//>
              ${openMenu === item ? html`
                <div class="absolute left-0 top-full z-20 flex flex-col rounded-md overflow-hidden py-1" style="min-width:220px;border:1px solid var(--aurora-border);background:var(--aurora-surface-1);box-shadow:0 8px 24px rgba(0,0,0,.4);">
                  ${menuDefinitions[item].map(([label, action]) => html`
                    <${Button} key=${action} variant="ghost" size="sm" className="justify-start rounded-none" onClick=${() => runMenuAction(action)}>${label}<//>
                  `)}
                </div>
              ` : null}
            </div>`)}
          ${menuNotice ? html`<span class="text-[11px] ml-2" style="color:var(--aurora-accent);">${menuNotice}</span>` : null}
        </nav>

        <div class="flex items-center gap-4 px-2 py-1.5 flex-wrap" style="border-bottom:1px solid var(--aurora-border);">
          <div class="flex items-center gap-1" aria-label="Transport controls">
            <${Button} variant="ghost" size="sm" iconOnly icon="pause" title="Pause Labs monitor" onClick=${pauseMonitor} />
            <${Button} variant="ghost" size="sm" iconOnly icon="play" title="Play Labs monitor" onClick=${playMonitor} />
            <${Button} variant="ghost" size="sm" iconOnly icon="stop" title="Stop Labs monitor" onClick=${pauseMonitor} />
            <${Button} variant="ghost" size="sm" iconOnly icon="chevronLeft" disabled title="Skip to start is controlled in Suno" />
            <${Button} variant="ghost" size="sm" iconOnly icon="chevronRight" disabled title="Skip to end is controlled in Suno" />
            <${Button} variant="ghost" size="sm" iconOnly icon="circle" active=${waveCaptureEnabled} title="Capture waveform envelope" onClick=${() => setWaveCaptureEnabled(value => !value)} />
          </div>
          <div class="flex items-center gap-1" aria-label="Edit tools">
            <${Button} variant="ghost" size="sm" iconOnly title="Selection tool">I<//>
            <${Button} variant="ghost" size="sm" iconOnly title="Envelope tool">⌁<//>
            <${Button} variant="ghost" size="sm" iconOnly title="Draw tool">✎<//>
            <${Button} variant="ghost" size="sm" iconOnly title="Multi tool">✥<//>
            <${Button} variant="ghost" size="sm" iconOnly icon="refresh" title="Undo" onClick=${clearWaveform} />
          </div>
          <div class="flex items-center gap-1.5 text-xs" style="color:var(--aurora-text-dim);">
            <span>Zoom</span>
            <${Button} variant="ghost" size="sm" iconOnly icon="plus" onClick=${() => setWaveZoom(value => Math.min(8, value * 2))} />
            <${Button} variant="ghost" size="sm" iconOnly icon="minus" onClick=${() => setWaveZoom(value => Math.max(1, value / 2))} />
            <${Button} variant="ghost" size="sm" onClick=${() => setWaveZoom(1)}>FIT<//>
            <output>${waveZoom}×</output>
          </div>
          <div class="flex items-center gap-1.5 text-xs ml-auto" style="color:var(--aurora-text-dim);">🔊 <strong style="color:var(--aurora-text);">Audio Setup</strong><span>Labs DSP → speakers</span></div>
        </div>

        <div class="flex items-center gap-4 px-3 py-2 flex-wrap" style="border-bottom:1px solid var(--aurora-border);">
          <div class="flex items-center gap-2 text-xs" style="color:var(--aurora-text-dim);"><span>🎙</span><strong style="color:var(--aurora-text);">Recording Level</strong><small>WebRTC input</small></div>
          <div class="flex flex-col gap-1" style="min-width:180px;">
            <div class="flex items-center gap-2 text-[10px]" style="color:var(--aurora-text-dim);"><b style="width:12px;">L</b><${Progress} value=${channelPercent(channelDb.left)} className="flex-1" /><output style="width:36px;text-align:right;">${channelDb.left <= -95 ? '−∞' : channelDb.left.toFixed(0)}</output></div>
            <div class="flex items-center gap-2 text-[10px]" style="color:var(--aurora-text-dim);"><b style="width:12px;">R</b><${Progress} value=${channelPercent(channelDb.right)} className="flex-1" /><output style="width:36px;text-align:right;">${channelDb.right <= -95 ? '−∞' : channelDb.right.toFixed(0)}</output></div>
          </div>
          <div class="flex items-center gap-2 text-xs" style="color:var(--aurora-text-dim);"><span>🔊</span><strong style="color:var(--aurora-text);">Playback Level</strong><small>${signalLabel}</small></div>
        </div>

        <div class="flex gap-3 px-3 py-2" style="border-bottom:1px solid var(--aurora-border);">
          <aside class="flex flex-col gap-2 flex-shrink-0" style="width:190px;">
            <div class="text-xs truncate font-semibold" style="color:var(--aurora-text);" title=${source.title || 'Suno stream'}>${source.title || 'Suno stream'}</div>
            <div class="text-[10px]" style="color:var(--aurora-text-dim);">Stereo · ${graphRef.current?.ctx?.sampleRate ? `${Math.round(graphRef.current.ctx.sampleRate / 1000)} kHz` : '48 kHz'} · 32-bit float</div>
            <div class="flex gap-1">
              <${Button} size="sm" active=${trackMuted} onClick=${() => setTrackMuted(value => !value)}>Mute<//>
              <${Button} size="sm" active=${trackSolo} onClick=${() => setTrackSolo(value => !value)}>Solo<//>
            </div>
            <${Button} size="sm" active=${dspEnabled} onClick=${() => setDspEnabled(value => !value)}>Effects<//>
            <label class="flex items-center gap-1 text-[10px]" style="color:var(--aurora-text-dim);"><span>−</span><input aria-label="Track gain" type="range" min="-18" max="6" step="0.5" value=${trackGainDb} onInput=${event => setTrackGainDb(Number(event.currentTarget.value))} class="flex-1"/><span>＋</span></label>
            <output class="text-[10px]" style="color:var(--aurora-text-dim);">Gain ${trackGainDb.toFixed(1)} dB</output>
            <label class="flex items-center gap-1 text-[10px]" style="color:var(--aurora-text-dim);"><span>L</span><input aria-label="Track pan" type="range" min="-1" max="1" step="0.01" value=${trackPan} onInput=${event => setTrackPan(Number(event.currentTarget.value))} class="flex-1"/><span>R</span></label>
            <output class="text-[10px]" style="color:var(--aurora-text-dim);">Pan ${trackPan === 0 ? 'Center' : trackPan < 0 ? `${Math.round(Math.abs(trackPan) * 100)}% L` : `${Math.round(trackPan * 100)}% R`}</output>
          </aside>
          <div class="flex-1 min-w-0 flex flex-col gap-1">
            <div class="flex justify-between text-[9px]" style="color:var(--aurora-text-dim);"><span>+1.0</span><span>0.0</span><span>−1.0</span><span>+1.0</span><span>0.0</span><span>−1.0</span></div>
            <canvas ref=${trackWaveCanvasRef} class="w-full rounded" style="height:140px;background:#171b23;" aria-label="Stereo waveform timeline"></canvas>
          </div>
        </div>

        <section class="flex flex-col gap-2 px-3 py-2">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <div>
              <strong style="color:var(--aurora-text);">${source.projectName || 'Suno Multi-track Project'}</strong>
              <div class="text-[10px]" style="color:var(--aurora-text-dim);">${Number(source.projectClipCount || arrangementTracks.length)} pistas · página ${Number(source.catalogPage || 1)} / ${Number(source.catalogPageCount || 1)} · ${arrangementTracks.length} visibles</div>
            </div>
            <div class="flex items-center gap-1">
              <${Button} size="sm" variant="ghost" disabled=${Number(source.catalogPage || 1) <= 1} onClick=${() => runMenuAction('prevPage')}>◀ PAGE<//>
              <${Button} size="sm" variant="ghost" disabled=${Number(source.catalogPage || 1) >= Number(source.catalogPageCount || 1)} onClick=${() => runMenuAction('nextPage')}>PAGE ▶<//>
              <${Button} size="sm" variant="outline" onClick=${() => setLibraryOpen(value => !value)}>${libraryOpen ? 'HIDE LIBRARY' : 'SHOW LIBRARY'}<//>
              <${Button} size="sm" variant="outline" disabled=${!selectedTrack} onClick=${() => selectedTrack && analyzeTrack(selectedTrack)}>ANALYZE SELECTED<//>
            </div>
          </div>
          <div class="flex gap-3">
            ${libraryOpen ? html`<aside class="flex flex-col gap-1 flex-shrink-0 overflow-y-auto" style="width:210px;max-height:340px;">
              ${arrangementTracks.map(track => html`<button type="button" key=${track.clipId} class="flex items-center gap-2 rounded-md px-2 py-1.5 text-left" style=${track.clipId === selectedTrackId ? 'background:var(--aurora-surface-2);border:1px solid var(--aurora-accent);' : 'border:1px solid transparent;'} onClick=${() => setSelectedTrackId(track.clipId)}>
                ${track.imageUrl ? html`<img src=${track.imageUrl} alt="" class="rounded flex-shrink-0" style="width:28px;height:28px;object-fit:cover;" />` : html`<span class="rounded flex items-center justify-center flex-shrink-0 text-[10px]" style="width:28px;height:28px;background:var(--aurora-surface-2);color:var(--aurora-text-dim);">S</span>`}
                <span class="min-w-0 flex flex-col"><strong class="text-xs truncate" style="color:var(--aurora-text);">${track.title}</strong><small class="text-[10px] truncate" style="color:var(--aurora-text-dim);">${formatTime(track.duration)} · ${trackAnalyses[track.clipId]?.status === 'ready' ? 'FULL WAVEFORM' : trackAnalyses[track.clipId]?.status === 'loading' ? 'ANALYZING…' : 'READY TO ANALYZE'}</small></span>
              </button>`)}
            </aside>` : null}
            <div class="flex-1 min-w-0 flex flex-col gap-2">
              ${arrangementTracks.length ? arrangementTracks.map((track, index) => html`<article key=${track.clipId} class="rounded-md p-2 cursor-pointer" style=${track.clipId === selectedTrackId ? 'border:1px solid var(--aurora-accent);background:var(--aurora-surface-1);' : 'border:1px solid var(--aurora-border);'} onClick=${() => setSelectedTrackId(track.clipId)}>
                <div class="flex items-center gap-2 text-xs mb-1.5">
                  <span style="color:var(--aurora-text-dim);">${String(index + 1).padStart(2, '0')}</span>
                  <strong class="flex-1 truncate" style="color:var(--aurora-text);" title=${track.title}>${track.title}</strong>
                  <div class="flex gap-1">
                    <${Button} size="sm" variant="ghost" active=${track.muted} onClick=${event => { event.stopPropagation(); updateArrangementTrack(track.clipId, { muted: !track.muted }); if (track.clipId === source.clipId) setTrackMuted(!track.muted); }}>M<//>
                    <${Button} size="sm" variant="ghost" active=${track.solo} onClick=${event => { event.stopPropagation(); updateArrangementTrack(track.clipId, { solo: !track.solo }); }}>S<//>
                    <${Button} size="sm" variant="ghost" onClick=${event => { event.stopPropagation(); analyzeTrack(track); }}>ANALYZE<//>
                  </div>
                  <small style="color:var(--aurora-text-dim);">${formatTime(track.duration)} · ${track.model || track.clipId.slice(0, 8)}</small>
                </div>
                <div class="relative">
                  <canvas class="suno-arrangement-wave w-full rounded" style="height:60px;" data-track-id=${track.clipId} aria-label=${`Forma de onda completa ${track.title}`}></canvas>
                  <div class="absolute top-1 right-1 flex gap-1">
                    ${track.clipId === source.clipId ? html`<${Badge} variant="secondary">LIVE<//>` : null}
                    ${trackAnalyses[track.clipId]?.status === 'ready' ? html`<${Badge} variant="outline">FULL FILE<//>` : null}
                  </div>
                </div>
              </article>`) : html`<${Empty}><${EmptyHeader}><${EmptyTitle}>No hay pistas visibles<//><${EmptyDescription}>Usa Tracks → Reload Current Page Tracks o cambia de página.<//><//><//>`}
            </div>
          </div>
        </section>

        <div class="flex items-center gap-4 px-3 py-1.5 flex-wrap text-[10px]" style="border-top:1px solid var(--aurora-border);color:var(--aurora-text-dim);">
          <span>Audio Position <strong style="color:var(--aurora-text);">${formatTime(source.currentTime)}</strong></span>
          <span>Selection Start <strong style="color:var(--aurora-text);">${formatTime(source.currentTime)}</strong></span>
          <span>End / Length <strong style="color:var(--aurora-text);">${formatTime(source.duration)}</strong></span>
          <span>Project Rate <strong style="color:var(--aurora-text);">${graphRef.current?.ctx?.sampleRate || 48000} Hz</strong></span>
          <span>Snap <strong style="color:var(--aurora-text);">Off</strong></span>
        </div>
      <//>

      <div class="grid gap-3" style="grid-template-columns:repeat(auto-fit,minmax(280px,1fr));">
        <${Card}>
          <${CardHeader}><${CardTitle}>01 · Suno Source<//><${CardAction}><span class="text-[10px]" style="color:var(--aurora-text-dim);">${freshness}</span><//><//>
          <${CardContent} className="flex flex-col gap-3">
            <div class="flex items-center gap-2">
              <div class="rounded-full flex items-center justify-center flex-shrink-0" style="width:32px;height:32px;background:var(--aurora-surface-2);color:var(--aurora-text-dim);">S</div>
              <div class="min-w-0"><strong class="text-sm truncate block" style="color:var(--aurora-text);">${source.title || 'Esperando una canción de Suno'}</strong><span class="text-xs" style="color:var(--aurora-text-dim);">${source.streamAvailable ? 'MediaStream disponible' : 'Reproducí una canción en Suno'}</span></div>
            </div>
            <dl class="flex flex-col gap-1 text-xs">
              <div class="flex justify-between"><dt style="color:var(--aurora-text-dim);">Collector</dt><dd style="color:var(--aurora-text);">Suno Fix</dd></div>
              <div class="flex justify-between"><dt style="color:var(--aurora-text-dim);">Capture</dt><dd style="color:var(--aurora-text);">${source.streamAvailable ? (source.captureBackend === 'webaudio-recovered-tap' ? 'WebAudio recovered tap' : source.captureBackend === 'webaudio-main-tap' ? 'WebAudio MAIN tap' : source.captureBackend === 'webaudio-tap' ? 'WebAudio MediaElement tap' : source.captureBackend === 'captureStream' ? 'HTMLMediaElement.captureStream()' : source.captureBackend || 'MediaStream') : '—'}</dd></div>
              <div class="flex justify-between"><dt style="color:var(--aurora-text-dim);">Position</dt><dd style="color:var(--aurora-text);">${formatTime(source.currentTime)} / ${formatTime(source.duration)}</dd></div>
              <div class="flex justify-between"><dt style="color:var(--aurora-text-dim);">Suno state</dt><dd style="color:var(--aurora-text);">${source.paused ? 'paused' : 'playing'}</dd></div>
            <//>
          <//>
        <//>

        <${Card}>
          <${CardHeader}><${CardTitle}>02 · Labs Audio Engine<//><${CardAction}><${Badge} variant="outline">${outputState}<//><//><//>
          <${CardContent} className="flex flex-col gap-3">
            <audio ref=${audioRef} muted playsInline hidden></audio>
            <div>
              <strong class="text-sm" style="color:var(--aurora-text);">${live ? 'WebRTC conectado' : 'Esperando WebRTC'}</strong>
              <p class="text-xs mt-0.5" style="color:var(--aurora-text-dim);">${outputRunning ? 'Web Audio está enviando el stream a los speakers.' : live ? 'El stream llegó. Un clic dentro de Labs activa la salida.' : 'Suno Fix publicará el stream al comenzar la reproducción.'}</p>
            </div>
            <div class="flex items-center gap-2" aria-label=${`Nivel ${signalLabel}`}>
              <${Progress} value=${signalPercent} className="flex-1" />
              <output class="text-xs" style="color:var(--aurora-text-dim);">${signalLabel}</output>
            </div>
            <div class="flex gap-2">
              <${Button} size="sm" active=${outputRunning} disabled=${!live} onClick=${activateOutput}>${outputRunning ? '● SALIDA ACTIVA' : '▶ ACTIVAR SALIDA'}<//>
              <${Button} size="sm" active=${takeover} disabled=${!outputRunning && !takeover} onClick=${() => publishTakeover(!takeover).catch(err => setError(err?.message || String(err)))}>${takeover ? '● SUNO SILENCIADO' : 'TAKE OVER SUNO'}<//>
            </div>
            <div>
              <div class="flex items-center justify-between">
                <div><strong class="text-xs" style="color:var(--aurora-text);">Audio visualizer</strong><p class="text-[10px]" style="color:var(--aurora-text-dim);">Vista en tiempo real del stream procesado por Labs</p></div>
                <div class="flex gap-1">
                  <${Button} size="sm" variant="ghost" active=${visualizerMode === 'spectrum'} onClick=${() => setVisualizerMode('spectrum')}>ESPECTRO<//>
                  <${Button} size="sm" variant="ghost" active=${visualizerMode === 'waveform'} onClick=${() => setVisualizerMode('waveform')}>ONDA<//>
                </div>
              </div>
              <canvas ref=${visualizerCanvasRef} class="w-full rounded mt-2" style="height:110px;background:#171b23;" aria-label=${visualizerMode === 'spectrum' ? 'Espectro de frecuencias en tiempo real' : 'Forma de onda en tiempo real'}></canvas>
              <div class="flex justify-between text-[9px] mt-1" style="color:var(--aurora-text-dim);"><span>35 Hz</span><span>${visualizerMode === 'spectrum' ? '1 kHz' : '0'}</span><span>${visualizerMode === 'spectrum' ? '18 kHz' : 'tiempo →'}</span></div>
            </div>
            <div class="flex items-center gap-1.5 text-[10px] flex-wrap" style="color:var(--aurora-text-dim);"><span>SUNO</span><b>→</b><span>SUNO FIX</span><b>→</b><span>WEBRTC</span><b>→</b><span style="color:var(--aurora-accent);">LABS DSP</span><b>→</b><span>SPEAKERS</span></div>
          <//>
        <//>

        <${Card}>
          <${CardHeader}><${CardTitle}>03 · DSP<//><${CardAction}><div class="flex gap-1">
            <${Button} size="sm" active=${dspEnabled} onClick=${() => setDspEnabled(value => !value)}>${dspEnabled ? 'DSP ON' : 'BYPASS'}<//>
            <${Button} size="sm" active=${extensionMastering} onClick=${() => publishExtensionMastering(!extensionMastering, extensionMasterPreset).catch(err => setError(err?.message || String(err)))}>${extensionMastering ? 'EXT MASTER ON' : 'EXT MASTER OFF'}<//>
            <${Button} size="sm" variant="ghost" onClick=${resetDsp}>Reset<//>
          </div><//><//>
          <${CardContent} className="flex flex-col gap-3">
            <div class="grid gap-x-4 gap-y-3" style="grid-template-columns:repeat(auto-fill,minmax(190px,1fr));">
              ${slider('Preamp', 'pre', -18, 9, 0.1)}
              ${slider('High-pass', 'highPassHz', 20, 180, 1, 'Hz')}
              ${slider('Sub', 'sub', -12, 12, 0.1)}
              ${slider('Sub freq', 'subHz', 35, 120, 1, 'Hz')}
              ${slider('Bass', 'bass', -12, 12, 0.1)}
              ${slider('Bass freq', 'bassHz', 70, 320, 1, 'Hz')}
              ${slider('Bass Q', 'bassQ', 0.3, 3, 0.05, 'Q')}
              ${slider('Mid', 'mid', -12, 12, 0.1)}
              ${slider('Mid freq', 'midHz', 250, 2500, 10, 'Hz')}
              ${slider('Mid Q', 'midQ', 0.3, 4, 0.05, 'Q')}
              ${slider('Presence', 'presence', -12, 12, 0.1)}
              ${slider('Presence freq', 'presenceHz', 1800, 6500, 10, 'Hz')}
              ${slider('Presence Q', 'presenceQ', 0.3, 4, 0.05, 'Q')}
              ${slider('Treble', 'high', -12, 12, 0.1)}
              ${slider('Treble freq', 'highHz', 4500, 14000, 10, 'Hz')}
              ${slider('Low-pass', 'lowPassHz', 8000, 22000, 50, 'Hz')}
              ${slider('Comp threshold', 'compThreshold', -48, 0, 0.5)}
              ${slider('Comp ratio', 'compRatio', 1, 12, 0.1, ':1')}
              ${slider('Attack', 'compAttack', 0.001, 0.12, 0.001, 's')}
              ${slider('Release', 'compRelease', 0.04, 0.8, 0.01, 's')}
              ${slider('Limiter ceiling', 'limiter', -6, -0.1, 0.1)}
              ${slider('Output', 'output', -12, 6, 0.1)}
            <//>
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-[10px]" style="color:var(--aurora-text-dim);">EXT MASTER</span>
              ${['balanced','punch','loud','warm'].map(name => html`<${Button} key=${name} size="sm" variant="ghost" active=${extensionMastering && extensionMasterPreset === name} onClick=${() => publishExtensionMastering(true, name).catch(err => setError(err?.message || String(err)))}>${name.toUpperCase()}<//>`)}
            </div>
            <div class="flex flex-col gap-1 text-[10px]" style="color:var(--aurora-text-dim);">
              <span>Sub <b style="color:var(--aurora-text);">${dsp.sub.toFixed(1)} dB @ ${dsp.subHz} Hz</b></span>
              <span>Bass <b style="color:var(--aurora-text);">${dsp.bass.toFixed(1)} dB @ ${dsp.bassHz} Hz</b></span>
              <span>Mid <b style="color:var(--aurora-text);">${dsp.mid.toFixed(1)} dB @ ${dsp.midHz} Hz</b></span>
              <span>Presence <b style="color:var(--aurora-text);">${dsp.presence.toFixed(1)} dB @ ${dsp.presenceHz} Hz</b></span>
              <span>Treble <b style="color:var(--aurora-text);">${dsp.high.toFixed(1)} dB @ ${dsp.highHz} Hz</b></span>
              <span>Compressor <b style="color:var(--aurora-text);">${dsp.compThreshold.toFixed(1)} dB · ${dsp.compRatio.toFixed(1)}:1</b></span>
              <span>Limiter <b style="color:var(--aurora-text);">${dsp.limiter.toFixed(1)} dB</b></span>
            </div>
          <//>
        <//>

        <${Card}>
          <${CardHeader}><${CardTitle}>04 · Transport<//><${CardAction}><${Button} size="sm" variant="ghost" onClick=${() => { refresh(); pollOffer(); }}>Refresh<//><//><//>
          <${CardContent} className="flex flex-col gap-1.5 text-xs">
            <div class="flex justify-between"><span style="color:var(--aurora-text-dim);">Collector</span><strong style="color:var(--aurora-text);">SUNO FIX</strong></div>
            <div class="flex justify-between"><span style="color:var(--aurora-text-dim);">WebRTC</span><strong style="color:var(--aurora-text);">${rtcStatus.toUpperCase()}</strong></div>
            <div class="flex justify-between"><span style="color:var(--aurora-text-dim);">Session</span><strong style="color:var(--aurora-text);">${sessionId ? sessionId.slice(0, 12) : '—'}</strong></div>
            <div class="flex justify-between"><span style="color:var(--aurora-text-dim);">Labs output</span><strong style="color:var(--aurora-text);">${outputState.toUpperCase()}</strong></div>
            <div class="flex justify-between"><span style="color:var(--aurora-text-dim);">Suno original</span><strong style="color:var(--aurora-text);">${takeover ? 'MUTED BY SUNO FIX' : 'NORMAL'}</strong></div>
            <div class="flex justify-between"><span style="color:var(--aurora-text-dim);">Signal</span><strong style="color:var(--aurora-text);">${signalLabel}</strong></div>
            <div class="flex justify-between"><span style="color:var(--aurora-text-dim);">RTP received</span><strong style="color:var(--aurora-text);">${rtcStats.packetsReceived} pkts · ${rtcStats.bytesReceived} B</strong></div>
            <div class="flex justify-between"><span style="color:var(--aurora-text-dim);">RTP loss</span><strong style="color:var(--aurora-text);">${rtcStats.packetsLost} · jitter ${rtcStats.jitter.toFixed(4)}</strong></div>
            ${error ? html`<p style="color:var(--aurora-error);">${error}</p>` : html`<p style="color:var(--aurora-text-dim);">Suno Fix sólo captura y transporta. El audio y el DSP viven en Aurora Labs.</p>`}
          <//>
        <//>
      </div>
    </section>
  </main>`;
}
