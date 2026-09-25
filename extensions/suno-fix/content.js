(() => {
  'use strict';

  const VERSION = '18';
  if (globalThis.__sunoFixBridgeVersion === VERSION) return;
  try { globalThis.__sunoFixBridgeCleanup?.(); } catch (_) {}
  globalThis.__sunoFixBridgeVersion = VERSION;

  let peer = null;
  let audioSender = null;
  let capturedStream = null;
  let capturedAudio = null;
  let capturedSrc = '';
  let captureBackend = '';
  let sessionId = '';
  let answerTimer = null;
  let monitorTimer = null;
  let telemetryTimer = null;
  let disconnectTimer = null;
  let controlTimer = null;
  let receiverTimer = null;
  let receiverId = '';
  let receiverRestarting = false;
  let receiverRestarts = 0;
  let watchdogTimer = null;
  let watchdogBusy = false;
  let lastPacketsSent = null;
  let lastWatchdogMediaTime = null;
  let stalledTicks = 0;
  let recoveries = 0;
  let takeoverDesired = false;
  let masteringDesired = false;
  let masteringPreset = 'balanced';
  let originalMuted = null;
  let disposed = false;
  const instanceId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const INSTANCE_ATTR = 'data-aurora-suno-fix-instance';
  document.documentElement?.setAttribute(INSTANCE_ATTR, instanceId);
  const ownsBridge = () => document.documentElement?.getAttribute(INSTANCE_ATTR) === instanceId;
  let runtimeMessageHandler = null;

  const signalLabs = payload => new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: 'SUNO_FIX_RTC_SIGNAL', ...payload }, response => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve(response || { ok: false, error: 'Respuesta vacía de Suno Fix background.' });
    });
  });

  function activeAudio() {
    const audios = [...document.querySelectorAll('audio')];
    const playable = audios.filter(audio =>
      audio.readyState >= 2 && Number.isFinite(audio.duration) && audio.duration > 1
    );
    return playable.find(audio => !audio.paused) || null;
  }

  function projectCatalogSnapshot() {
    const node = document.getElementById('aurora-suno-fix-catalog');
    if (!node?.textContent) return null;
    try {
      const value = JSON.parse(node.textContent);
      return value && Array.isArray(value.tracks) ? value : null;
    } catch (_) {
      return null;
    }
  }

  function visibleSunoCatalog() {
    const rows = [...document.querySelectorAll('a[href*="/song/"]')];
    const seen = new Set();
    const catalog = [];
    for (const anchor of rows) {
      const match = String(anchor.href || '').match(/\/song\/([0-9a-f-]{36})/i);
      const clipId = match?.[1] || '';
      if (!clipId || seen.has(clipId)) continue;
      seen.add(clipId);
      const root = anchor.closest('article,[role="row"],li,div[class*="group"],div[class*="row"]') || anchor.parentElement;
      const rawText = String(root?.innerText || anchor.innerText || '').trim();
      const lines = rawText.split(/\n+/).map(value => value.trim()).filter(Boolean);
      const durationText = lines.find(value => /^\d{1,2}:\d{2}$/.test(value)) || '';
      const title = lines.find(value => value !== durationText && !/^(V\d+|MASHUP|Publish|Remix)$/i.test(value)) || `Suno ${clipId.slice(0, 8)}`;
      let duration = null;
      if (durationText) {
        const [minutes, seconds] = durationText.split(':').map(Number);
        duration = minutes * 60 + seconds;
      }
      catalog.push({
        clipId,
        title,
        duration,
        href: `https://suno.com/song/${clipId}`,
        imageUrl: root?.querySelector('img')?.src || '',
        audioUrl: `https://d2lwuy8qc234o3.cloudfront.net/1/clip/${clipId}.m4a`
      });
      if (catalog.length >= 80) break;
    }
    return catalog;
  }

  function inferredActiveClip() {
    const entries = performance.getEntriesByType('resource');
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const url = String(entries[i]?.name || '');
      const match = url.match(/\/clip\/([0-9a-f-]{36})\.m4a(?:$|\?)/i);
      if (match) return { clipId: match[1], audioUrl: url.split('?')[0] };
    }
    return { clipId: '', audioUrl: '' };
  }

  function sourceSnapshot(audio = capturedAudio) {
    const bridge = document.getElementById('aurora-suno-fix-main-stream');
    const project = projectCatalogSnapshot();
    const catalog = project?.tracks?.length ? project.tracks : visibleSunoCatalog();
    const visibleCatalog = project ? visibleSunoCatalog() : catalog;
    const active = inferredActiveClip();
    const activeEntry = catalog.find(item => item.clipId === active.clipId) || visibleCatalog.find(item => item.clipId === active.clipId);
    return {
      connected: Boolean(peer && audio),
      pageUrl: location.href,
      audioUrl: active.audioUrl || activeEntry?.audioUrl || '',
      clipId: active.clipId || '',
      projectId: project?.projectId || '',
      projectName: project?.projectName || '',
      catalogPage: Number(project?.page || 1),
      catalogPageCount: Number(project?.pageCount || 1),
      projectClipCount: Number(project?.clipCount || catalog.length),
      streamAvailable: Boolean(capturedStream?.getAudioTracks?.().some(track => track.readyState === 'live')),
      transport: 'webrtc',
      captureBackend: captureBackend || '',
      bridgeVersion: bridge?.dataset?.bridgeVersion || '',
      mastering: masteringDesired,
      masteringPreset,
      masteringActive: bridge?.dataset?.masteringActive === '1',
      title: activeEntry?.title || document.title || 'Suno',
      artist: '',
      duration: Number.isFinite(audio?.duration) ? audio.duration : activeEntry?.duration ?? null,
      currentTime: Number.isFinite(audio?.currentTime) ? audio.currentTime : null,
      paused: audio?.paused ?? true,
      catalog
    };
  }


  function applyTakeover(enabled) {
    takeoverDesired = Boolean(enabled);
    const bridge = document.getElementById('aurora-suno-fix-main-stream');
    if (captureBackend.startsWith('webaudio-') && bridge) {
      bridge.dataset.takeover = takeoverDesired ? '1' : '0';
      if (capturedAudio && originalMuted !== null) {
        capturedAudio.muted = originalMuted;
        originalMuted = null;
      }
      return;
    }
    if (!capturedAudio) return;
    if (takeoverDesired) {
      if (originalMuted === null) originalMuted = Boolean(capturedAudio.muted);
      capturedAudio.muted = true;
      return;
    }
    if (originalMuted !== null) {
      capturedAudio.muted = originalMuted;
      originalMuted = null;
    }
  }

  function applyMastering(enabled, preset = masteringPreset) {
    masteringDesired = Boolean(enabled);
    masteringPreset = ['balanced', 'punch', 'loud', 'warm'].includes(String(preset)) ? String(preset) : 'balanced';
    const bridge = document.getElementById('aurora-suno-fix-main-stream');
    if (!bridge) return;
    bridge.dataset.mastering = masteringDesired ? '1' : '0';
    bridge.dataset.masteringPreset = masteringPreset;
  }

  async function pollControl() {
    const response = await signalLabs({ action: 'get_control' });
    const control = response?.control || {};
    const catalogNode = document.getElementById('aurora-suno-fix-catalog');
    if (catalogNode && Number(control.catalogPage || 0) > 0) catalogNode.dataset.page = String(Math.max(1, Number(control.catalogPage)));
    const updatedAt = Number(control.updatedAt || 0);
    const fresh = updatedAt > 0 && Math.abs(Date.now() - updatedAt) < 5000;
    applyTakeover(Boolean(control.takeover && fresh));
    applyMastering(Boolean(control.mastering), control.masteringPreset || 'balanced');
  }


  async function pollReceiver() {
    const response = await signalLabs({ action: 'get_receiver' });
    const receiver = response?.receiver || {};
    const nextId = String(receiver.receiverId || '');
    const updatedAt = Number(receiver.updatedAt || 0);
    const leaseMs = Math.max(2500, Number(response?.leaseMs || 180000));
    const fresh = Boolean(nextId && updatedAt > 0 && Math.abs(Date.now() - updatedAt) < leaseMs);
    if (!fresh) return;
    if (!receiverId) {
      receiverId = nextId;
      return;
    }
    if (nextId === receiverId) return;

    receiverId = nextId;
    const audio = capturedAudio || activeAudio();
    if (!audio || audio.paused || receiverRestarting) return;

    receiverRestarting = true;
    receiverRestarts += 1;
    try {
      await startBridge(audio);
    } finally {
      receiverRestarting = false;
    }
  }

  const MAIN_BRIDGE_ID = 'aurora-suno-fix-main-stream';

  async function mainBridgeStream(audio) {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const bridge = document.getElementById(MAIN_BRIDGE_ID);
      const sourceSrc = String(audio?.currentSrc || audio?.src || '');
      const bridgeSrc = String(bridge?.dataset?.sourceSrc || '');
      const stream = bridge?.srcObject;
      const live = stream?.getAudioTracks?.().some(track => track.readyState === 'live');
      if (bridge?.dataset?.ready === '1' && live && (!bridgeSrc || bridgeSrc === sourceSrc)) {
        return { stream, backend: bridge.dataset.backend || 'webaudio-main-tap' };
      }
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    return null;
  }

  async function captureAudioStream(audio) {
    const mainCapture = await mainBridgeStream(audio);
    if (mainCapture?.stream) {
      return { stream: mainCapture.stream, backend: mainCapture.backend, tap: null };
    }

    const capture = audio?.captureStream || audio?.mozCaptureStream;
    if (typeof capture !== 'function') {
      throw new Error('No hay backend de captura de audio disponible en esta pestaña de Suno.');
    }
    return { stream: capture.call(audio), backend: 'captureStream', tap: null };
  }

  function waitForIce(candidatePeer) {
    if (candidatePeer.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise(resolve => {
      const done = () => {
        if (candidatePeer.iceGatheringState !== 'complete') return;
        candidatePeer.removeEventListener('icegatheringstatechange', done);
        resolve();
      };
      candidatePeer.addEventListener('icegatheringstatechange', done);
      setTimeout(() => {
        candidatePeer.removeEventListener('icegatheringstatechange', done);
        resolve();
      }, 2500);
    });
  }

  function stopBridge({ publish = true } = {}) {
    const previousAudio = capturedAudio;
    const hadBridge = Boolean(peer || capturedStream || capturedAudio);
    if (previousAudio && originalMuted !== null) {
      previousAudio.muted = originalMuted;
      originalMuted = null;
    }
    clearInterval(answerTimer);
    answerTimer = null;
    clearTimeout(disconnectTimer);
    disconnectTimer = null;
    try { peer?.close(); } catch (_) {}
    if (!captureBackend.startsWith('webaudio-')) {
      try { capturedStream?.getTracks?.().forEach(track => track.stop()); } catch (_) {}
    }
    peer = null;
    audioSender = null;
    capturedStream = null;
    capturedAudio = null;
    lastPacketsSent = null;
    lastWatchdogMediaTime = null;
    stalledTicks = 0;
    capturedSrc = '';
    captureBackend = '';
    sessionId = '';
    if (publish && hadBridge) {
      void signalLabs({
        action: 'source',
        source: {
          connected: false,
          pageUrl: location.href,
          audioUrl: '',
          streamAvailable: false,
          transport: 'webrtc',
          captureBackend: '',
          title: document.title || 'Suno',
          artist: '',
          duration: Number.isFinite(previousAudio?.duration) ? previousAudio.duration : null,
          currentTime: Number.isFinite(previousAudio?.currentTime) ? previousAudio.currentTime : null,
          paused: previousAudio?.paused ?? true
        }
      }).catch(() => {});
    }
  }

  async function pollAnswer() {
    if (!peer || !sessionId || peer.currentRemoteDescription) return;
    const response = await signalLabs({ action: 'get_answer', sessionId });
    const answer = response?.answer;
    if (!answer || !peer || peer.currentRemoteDescription) return;
    await peer.setRemoteDescription(answer);
    clearInterval(answerTimer);
    answerTimer = null;
  }

  async function startBridge(audio) {
    stopBridge({ publish: false });

    const captured = await captureAudioStream(audio);
    const stream = captured.stream;
    const tracks = stream.getAudioTracks();
    if (!tracks.length) {
      stream.getTracks().forEach(track => track.stop());
      throw new Error('Suno no entregó un track de audio capturable.');
    }

    const nextPeer = new RTCPeerConnection({ iceServers: [] });
    const nextSender = nextPeer.addTrack(tracks[0], stream);

    peer = nextPeer;
    audioSender = nextSender;
    capturedStream = stream;
    capturedAudio = audio;
    capturedSrc = String(audio.currentSrc || audio.src || '');
    captureBackend = captured.backend;
    sessionId = crypto.randomUUID();
    applyTakeover(takeoverDesired);

    tracks.forEach(track => track.addEventListener('ended', () => {
      const stillCurrent = capturedStream?.getAudioTracks?.().includes(track);
      if (nextPeer === peer && stillCurrent) stopBridge();
    }, { once: true }));

    nextPeer.addEventListener('connectionstatechange', () => {
      if (nextPeer !== peer) return;
      clearTimeout(disconnectTimer);
      disconnectTimer = null;
      if (['failed', 'closed'].includes(nextPeer.connectionState)) {
        stopBridge();
        return;
      }
      if (nextPeer.connectionState === 'disconnected') {
        disconnectTimer = setTimeout(() => {
          if (nextPeer === peer && nextPeer.connectionState === 'disconnected') stopBridge();
        }, 1500);
      }
    });

    const offer = await nextPeer.createOffer();
    await nextPeer.setLocalDescription(offer);
    await waitForIce(nextPeer);

    const sent = await signalLabs({
      action: 'offer',
      sessionId,
      description: nextPeer.localDescription.toJSON()
    });
    if (!sent?.ok || nextPeer !== peer) {
      throw new Error(sent?.error || 'Aurora Labs rechazó la oferta WebRTC.');
    }

    await signalLabs({ action: 'source', source: sourceSnapshot(audio) }).catch(() => {});
    answerTimer = setInterval(() => { pollAnswer().catch(() => {}); }, 700);
    void pollAnswer().catch(() => {});
  }


  async function replaceCapturedTrack() {
    if (captureBackend.startsWith('webaudio-')) {
      const audio = capturedAudio;
      if (!audio) return false;
      recoveries += 1;
      await startBridge(audio);
      return true;
    }

    const audio = capturedAudio;
    const candidatePeer = peer;
    const sender = audioSender;
    if (!audio || !candidatePeer || !sender || candidatePeer.connectionState !== 'connected') return false;

    const capture = audio.captureStream || audio.mozCaptureStream;
    if (typeof capture !== 'function') return false;
    const nextStream = capture.call(audio);
    const nextTrack = nextStream.getAudioTracks()[0];
    if (!nextTrack) {
      nextStream.getTracks().forEach(track => track.stop());
      return false;
    }

    await sender.replaceTrack(nextTrack);
    if (peer !== candidatePeer || audioSender !== sender) {
      nextStream.getTracks().forEach(track => track.stop());
      return false;
    }

    const previousStream = capturedStream;
    capturedStream = nextStream;
    capturedSrc = String(audio.currentSrc || audio.src || '');
    nextTrack.addEventListener('ended', () => {
      const stillCurrent = capturedStream?.getAudioTracks?.().includes(nextTrack);
      if (candidatePeer === peer && stillCurrent) stopBridge();
    }, { once: true });
    try { previousStream?.getTracks?.().forEach(track => track.stop()); } catch (_) {}
    recoveries += 1;
    await signalLabs({ action: 'source', source: sourceSnapshot(audio) }).catch(() => {});
    return true;
  }

  async function watchCapture() {
    if (disposed || watchdogBusy || !peer || !capturedAudio || capturedAudio.paused || peer.connectionState !== 'connected') {
      lastPacketsSent = null;
      lastWatchdogMediaTime = null;
      stalledTicks = 0;
      return;
    }

    const stats = await bridgeStats();
    const packets = Number(stats?.outbound?.packetsSent);
    const mediaTime = Number(capturedAudio.currentTime);
    if (!Number.isFinite(packets) || !Number.isFinite(mediaTime)) return;

    if (lastPacketsSent === null || lastWatchdogMediaTime === null) {
      lastPacketsSent = packets;
      lastWatchdogMediaTime = mediaTime;
      stalledTicks = 0;
      return;
    }

    const mediaAdvanced = mediaTime > lastWatchdogMediaTime + 0.2;
    if (packets > lastPacketsSent) stalledTicks = 0;
    else if (mediaAdvanced) stalledTicks += 1;
    else stalledTicks = 0;

    lastPacketsSent = packets;
    lastWatchdogMediaTime = mediaTime;
    if (stalledTicks < 3) return;

    watchdogBusy = true;
    try {
      await replaceCapturedTrack();
    } finally {
      lastPacketsSent = null;
      lastWatchdogMediaTime = null;
      stalledTicks = 0;
      watchdogBusy = false;
    }
  }

  async function ensureBridge() {
    if (disposed) return;
    const audio = activeAudio();
    if (!audio) return;

    const src = String(audio.currentSrc || audio.src || '');
    const live = capturedStream?.getAudioTracks?.().some(track => track.readyState === 'live');
    if (peer && capturedAudio === audio && capturedSrc === src && live) return;

    await startBridge(audio);
  }

  function onMediaEvent(event) {
    if (event.target instanceof HTMLMediaElement) {
      void ensureBridge().catch(error => console.debug('[Suno Fix]', error?.message || error));
    }
  }

  document.addEventListener('play', onMediaEvent, true);
  document.addEventListener('loadedmetadata', onMediaEvent, true);

  monitorTimer = setInterval(() => {
    if (!ownsBridge()) return;
    void ensureBridge().catch(error => console.debug('[Suno Fix]', error?.message || error));
  }, 1000);

  telemetryTimer = setInterval(() => {
    if (!ownsBridge() || !capturedAudio) return;
    void signalLabs({ action: 'source', source: sourceSnapshot() }).catch(() => {});
  }, 1000);

  controlTimer = setInterval(() => {
    if (!ownsBridge()) return;
    void pollControl().catch(() => {});
  }, 700);
  if (ownsBridge()) void pollControl().catch(() => {});

  receiverTimer = setInterval(() => {
    if (!ownsBridge()) return;
    void pollReceiver().catch(error => console.debug('[Suno Fix receiver]', error?.message || error));
  }, 700);
  if (ownsBridge()) void pollReceiver().catch(() => {});

  watchdogTimer = setInterval(() => {
    if (!ownsBridge()) return;
    void watchCapture().catch(error => console.debug('[Suno Fix watchdog]', error?.message || error));
  }, 1000);


  async function bridgeStats() {
    if (!peer) return { ok: true, active: false, peerState: 'closed', outbound: null, outboundAll: [] };
    const report = await peer.getStats();
    const outboundAll = [];
    let transport = null;
    for (const stat of report.values()) {
      if (stat.type === 'outbound-rtp' && stat.kind === 'audio' && !stat.isRemote) {
        outboundAll.push({
          id: stat.id || '',
          ssrc: Number(stat.ssrc || 0),
          active: stat.active !== false,
          bytesSent: Number(stat.bytesSent || 0),
          packetsSent: Number(stat.packetsSent || 0),
          headerBytesSent: Number(stat.headerBytesSent || 0),
          retransmittedPacketsSent: Number(stat.retransmittedPacketsSent || 0),
          mediaSourceId: stat.mediaSourceId || '',
          codecId: stat.codecId || '',
          timestamp: Number(stat.timestamp || 0)
        });
      }
      if (stat.type === 'transport') {
        transport = {
          bytesSent: Number(stat.bytesSent || 0),
          bytesReceived: Number(stat.bytesReceived || 0),
          dtlsState: stat.dtlsState || '',
          iceRole: stat.iceRole || ''
        };
      }
    }
    const outbound = outboundAll.reduce((sum, stat) => ({
      bytesSent: sum.bytesSent + stat.bytesSent,
      packetsSent: sum.packetsSent + stat.packetsSent,
      headerBytesSent: sum.headerBytesSent + stat.headerBytesSent,
      retransmittedPacketsSent: sum.retransmittedPacketsSent + stat.retransmittedPacketsSent,
      timestamp: Math.max(sum.timestamp, stat.timestamp)
    }), { bytesSent: 0, packetsSent: 0, headerBytesSent: 0, retransmittedPacketsSent: 0, timestamp: 0 });
    return {
      ok: true,
      active: true,
      peerState: peer.connectionState,
      iceState: peer.iceConnectionState,
      senderTrack: audioSender?.track ? {
        id: audioSender.track.id,
        muted: audioSender.track.muted,
        readyState: audioSender.track.readyState,
        enabled: audioSender.track.enabled
      } : null,
      outbound,
      outboundAll,
      transport
    };
  }

  globalThis.__sunoFixBridgeStatus = () => ({
    version: VERSION,
    instanceId,
    owner: ownsBridge(),
    active: Boolean(peer),
    sessionId,
    src: capturedSrc,
    streamAvailable: Boolean(capturedStream?.getAudioTracks?.().some(track => track.readyState === 'live')),
    captureBackend,
    peerState: peer?.connectionState || 'closed',
    audioPaused: capturedAudio?.paused ?? null,
    trackMuted: capturedStream?.getAudioTracks?.()[0]?.muted ?? null,
    trackReadyState: capturedStream?.getAudioTracks?.()[0]?.readyState || null,
    takeover: takeoverDesired,
    mastering: masteringDesired,
    masteringPreset,
    sourceMuted: capturedAudio?.muted ?? null,
    recoveries,
    receiverId,
    receiverRestarts
  });

  globalThis.__sunoFixBridgeCleanup = () => {
    clearInterval(monitorTimer);
    clearInterval(telemetryTimer);
    clearInterval(controlTimer);
    controlTimer = null;
    clearInterval(receiverTimer);
    receiverTimer = null;
    clearInterval(watchdogTimer);
    watchdogTimer = null;
    takeoverDesired = false;
    masteringDesired = false;
    const mainBridge = document.getElementById('aurora-suno-fix-main-stream');
    if (mainBridge) {
      mainBridge.dataset.takeover = '0';
      mainBridge.dataset.mastering = '0';
    }
    document.removeEventListener('play', onMediaEvent, true);
    document.removeEventListener('loadedmetadata', onMediaEvent, true);
    if (runtimeMessageHandler) {
      try { chrome.runtime.onMessage.removeListener(runtimeMessageHandler); } catch (_) {}
      runtimeMessageHandler = null;
    }
    stopBridge({ publish: ownsBridge() });
    disposed = true;
  };

  runtimeMessageHandler = (message, _sender, sendResponse) => {
    if (!ownsBridge()) return false;
    if (message?.type === 'SUNO_FIX_STATUS' || message?.type === 'SUNO_FIX_V15_STATUS' || message?.type === 'SUNO_FIX_V16_STATUS' || message?.type === 'SUNO_FIX_V17_STATUS') {
      sendResponse({ ok: true, diagnosticChannel: message.type === 'SUNO_FIX_V17_STATUS' ? 'v17' : message.type === 'SUNO_FIX_V16_STATUS' ? 'v16' : message.type === 'SUNO_FIX_V15_STATUS' ? 'v15' : 'legacy', ...globalThis.__sunoFixBridgeStatus() });
      return false;
    }
    if (message?.type === 'SUNO_FIX_STATS' || message?.type === 'SUNO_FIX_V15_STATS' || message?.type === 'SUNO_FIX_V16_STATS' || message?.type === 'SUNO_FIX_V17_STATS') {
      bridgeStats().then(stats => sendResponse({ ...stats, diagnosticChannel: message.type === 'SUNO_FIX_V17_STATS' ? 'v17' : message.type === 'SUNO_FIX_V16_STATS' ? 'v16' : message.type === 'SUNO_FIX_V15_STATS' ? 'v15' : 'legacy', instanceId, owner: ownsBridge() })).catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
      return true;
    }
    return false;
  };
  chrome.runtime.onMessage.addListener(runtimeMessageHandler);

  if (ownsBridge()) void ensureBridge().catch(() => {});
})();
