'use strict';

(() => {
  const VERSION = '4';
  const BRIDGE_ID = 'aurora-suno-fix-main-stream';
  const STATE_KEY = '__auroraSunoFixMainBridge';
  const PRESETS = Object.freeze({
    balanced: { pre: -1.5, low: 2.2, lowHz: 105, body: 1.1, bodyHz: 300, bodyQ: 0.7, high: 2.4, highHz: 7200, threshold: -14, ratio: 2.8, drive: 2.0, ceiling: -0.8, output: 0 },
    punch: { pre: -2.2, low: 3.4, lowHz: 95, body: 1.8, bodyHz: 240, bodyQ: 0.85, high: 2.0, highHz: 7600, threshold: -16, ratio: 3.6, drive: 2.8, ceiling: -0.9, output: 0 },
    loud: { pre: -3.0, low: 1.8, lowHz: 100, body: 0.8, bodyHz: 310, bodyQ: 0.75, high: 2.6, highHz: 7800, threshold: -18, ratio: 4.5, drive: 4.0, ceiling: -0.7, output: 0.5 },
    warm: { pre: -2.0, low: 3.8, lowHz: 115, body: 2.0, bodyHz: 260, bodyQ: 0.72, high: 1.1, highHz: 6500, threshold: -13, ratio: 2.4, drive: 3.6, ceiling: -1.0, output: -0.2 }
  });

  function getBridgeElement() {
    let el = document.getElementById(BRIDGE_ID);
    if (!el) {
      el = document.createElement('audio');
      el.id = BRIDGE_ID;
      el.hidden = true;
      el.muted = true;
      el.playsInline = true;
      el.setAttribute('aria-hidden', 'true');
      el.dataset.takeover = '0';
      el.dataset.mastering = '0';
      el.dataset.masteringPreset = 'balanced';
      (document.documentElement || document.body).appendChild(el);
    }
    if (!el.dataset.mastering) el.dataset.mastering = '0';
    if (!el.dataset.masteringPreset) el.dataset.masteringPreset = 'balanced';
    el.dataset.bridgeVersion = VERSION;
    return el;
  }

  function activeAudio() {
    const audios = [...document.querySelectorAll('audio')].filter(audio => audio.id !== BRIDGE_ID);
    const playable = audios.filter(audio => audio.readyState >= 2 && Number.isFinite(audio.duration) && audio.duration > 1);
    return playable.find(audio => !audio.paused) || null;
  }

  function makeSaturationCurve(driveDb) {
    const amount = Math.max(0, Number(driveDb || 0));
    const k = 1 + amount * 2.2;
    const curve = new Float32Array(2048);
    const norm = Math.tanh(k);
    for (let i = 0; i < curve.length; i += 1) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(k * x) / norm;
    }
    return curve;
  }

  const existing = globalThis[STATE_KEY];
  if (existing?.version === VERSION && existing?.ensure && existing?.bridge) {
    existing.bridge.dataset.bridgeVersion = VERSION;
    existing.applyControls?.();
    void existing.ensure();
    return;
  }
  if (existing) {
    try { clearInterval(existing.timer); } catch (_) {}
    try { existing.observer?.disconnect(); } catch (_) {}
    try { existing.currentSource?.disconnect(); } catch (_) {}
    try { existing.ctx?.close(); } catch (_) {}
    try { delete globalThis[STATE_KEY]; } catch (_) {}
  }

  const AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext;
  const bridge = getBridgeElement();
  if (!AudioContextCtor) {
    bridge.dataset.ready = '0';
    bridge.dataset.error = 'AudioContext unavailable';
    return;
  }

  const ctx = new AudioContextCtor();
  const destination = ctx.createMediaStreamDestination();
  const direct = ctx.createGain();
  const raw = ctx.createGain();
  const wet = ctx.createGain();
  const pre = ctx.createGain();
  const low = ctx.createBiquadFilter();
  const body = ctx.createBiquadFilter();
  const high = ctx.createBiquadFilter();
  const compressor = ctx.createDynamicsCompressor();
  const saturator = ctx.createWaveShaper();
  const limiter = ctx.createDynamicsCompressor();
  const output = ctx.createGain();

  low.type = 'lowshelf';
  body.type = 'peaking';
  high.type = 'highshelf';
  saturator.oversample = '4x';
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.06;

  direct.connect(ctx.destination);
  raw.connect(destination);
  pre.connect(low).connect(body).connect(high).connect(compressor).connect(saturator).connect(limiter).connect(output).connect(wet).connect(destination);

  const sources = new WeakMap();
  const state = { version: VERSION, bridge, ctx, destination, direct, raw, wet, pre, low, body, high, compressor, saturator, limiter, output, sources, currentAudio: null, currentSource: null, ensure: null, timer: null, observer: null, applyControls: null };
  globalThis[STATE_KEY] = state;

  function applyControls() {
    const t = ctx.currentTime;
    const takeover = bridge.dataset.takeover === '1';
    const mastering = bridge.dataset.mastering === '1';
    const presetName = PRESETS[bridge.dataset.masteringPreset] ? bridge.dataset.masteringPreset : 'balanced';
    const p = PRESETS[presetName];
    direct.gain.setTargetAtTime(takeover ? 0 : 1, t, 0.01);
    raw.gain.setTargetAtTime(mastering ? 0 : 1, t, 0.015);
    wet.gain.setTargetAtTime(mastering ? 1 : 0, t, 0.015);
    pre.gain.setTargetAtTime(Math.pow(10, p.pre / 20), t, 0.01);
    low.frequency.setTargetAtTime(p.lowHz, t, 0.01);
    low.gain.setTargetAtTime(p.low, t, 0.01);
    body.frequency.setTargetAtTime(p.bodyHz, t, 0.01);
    body.Q.setTargetAtTime(p.bodyQ, t, 0.01);
    body.gain.setTargetAtTime(p.body, t, 0.01);
    high.frequency.setTargetAtTime(p.highHz, t, 0.01);
    high.gain.setTargetAtTime(p.high, t, 0.01);
    compressor.threshold.setTargetAtTime(p.threshold, t, 0.01);
    compressor.knee.setTargetAtTime(8, t, 0.01);
    compressor.ratio.setTargetAtTime(p.ratio, t, 0.01);
    compressor.attack.setTargetAtTime(0.012, t, 0.01);
    compressor.release.setTargetAtTime(0.18, t, 0.01);
    saturator.curve = makeSaturationCurve(p.drive);
    limiter.threshold.setTargetAtTime(p.ceiling, t, 0.01);
    output.gain.setTargetAtTime(Math.pow(10, p.output / 20), t, 0.01);
    bridge.dataset.masteringActive = mastering ? '1' : '0';
    bridge.dataset.masteringPreset = presetName;
  }
  state.applyControls = applyControls;

  const observer = new MutationObserver(records => {
    if (records.some(record => ['data-takeover', 'data-mastering', 'data-mastering-preset'].includes(record.attributeName))) applyControls();
  });
  state.observer = observer;
  observer.observe(bridge, { attributes: true, attributeFilter: ['data-takeover', 'data-mastering', 'data-mastering-preset'] });
  applyControls();

  function disconnectCurrent() {
    if (!state.currentSource) return;
    for (const node of [direct, raw, pre]) {
      try { state.currentSource.disconnect(node); } catch (_) {}
    }
  }

  async function attach(audio) {
    if (!audio) return false;
    const externalStream = bridge.dataset.external === '1' ? bridge.srcObject : null;
    const externalLive = Boolean(externalStream?.getAudioTracks?.().some(track => track.readyState === 'live'));
    if (externalLive) {
      disconnectCurrent();
      state.currentAudio = audio;
      state.currentSource = null;
      bridge.dataset.ready = '1';
      bridge.dataset.backend = bridge.dataset.backend || 'webaudio-recovered-tap';
      bridge.dataset.sourceSrc = String(audio.currentSrc || audio.src || '');
      bridge.dataset.error = '';
      return true;
    }
    if (ctx.state === 'suspended') {
      try { await ctx.resume(); } catch (_) {}
    }
    if (ctx.state !== 'running') {
      bridge.dataset.ready = '0';
      bridge.dataset.error = `AudioContext ${ctx.state}`;
      return false;
    }
    if (state.currentAudio === audio && state.currentSource) {
      bridge.srcObject = destination.stream;
      bridge.dataset.ready = '1';
      bridge.dataset.backend = 'webaudio-main-tap';
      bridge.dataset.sourceSrc = String(audio.currentSrc || audio.src || '');
      bridge.dataset.error = '';
      applyControls();
      return true;
    }
    let source = sources.get(audio);
    if (!source) {
      try {
        source = ctx.createMediaElementSource(audio);
        sources.set(audio, source);
      } catch (error) {
        bridge.dataset.ready = '0';
        bridge.dataset.error = error?.message || String(error);
        bridge.dataset.sourceSrc = String(audio.currentSrc || audio.src || '');
        return false;
      }
    }
    disconnectCurrent();
    source.connect(direct);
    source.connect(raw);
    source.connect(pre);
    state.currentAudio = audio;
    state.currentSource = source;
    bridge.srcObject = destination.stream;
    bridge.dataset.ready = '1';
    bridge.dataset.backend = 'webaudio-main-tap';
    bridge.dataset.sourceSrc = String(audio.currentSrc || audio.src || '');
    bridge.dataset.error = '';
    applyControls();
    return true;
  }

  async function ensure() {
    const externalStream = bridge.dataset.external === '1' ? bridge.srcObject : null;
    const externalLive = Boolean(externalStream?.getAudioTracks?.().some(track => track.readyState === 'live'));
    if (externalLive) {
      const audio = document.getElementById('active-audio-play') || state.currentAudio;
      if (audio) {
        state.currentAudio = audio;
        state.currentSource = null;
        bridge.dataset.ready = '1';
        bridge.dataset.backend = bridge.dataset.backend || 'webaudio-recovered-tap';
        bridge.dataset.sourceSrc = String(audio.currentSrc || audio.src || '');
        bridge.dataset.error = '';
        return true;
      }
    }
    const audio = activeAudio();
    if (!audio) {
      bridge.dataset.ready = '0';
      bridge.dataset.sourceSrc = '';
      return false;
    }
    return attach(audio);
  }
  state.ensure = ensure;

  const onMediaEvent = () => { void ensure(); };
  document.addEventListener('play', onMediaEvent, true);
  document.addEventListener('loadedmetadata', onMediaEvent, true);
  state.timer = setInterval(() => { void ensure(); }, 750);
  void ensure();
})();
