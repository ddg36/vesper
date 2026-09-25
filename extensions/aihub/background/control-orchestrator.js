(() => {
  'use strict';

  const STORAGE_KEY = 'vesper:lyria_orchestrator_v1';
  const STORAGE_VERSION = 2;
  const DEFAULT_LEASE_MS = 120000;
  const MIN_LEASE_MS = 10000;
  const MAX_LEASE_MS = 10 * 60 * 1000;
  const clean = (value, max) => String(value || '').trim().slice(0, max);
  let mutationTail = Promise.resolve();

  function enqueueMutation(task) {
    const run = mutationTail.then(() => task(), () => task());
    mutationTail = run.catch(() => undefined);
    return run;
  }

  function clampLeaseMs(value) {
    const parsed = Number(value || DEFAULT_LEASE_MS);
    if (!Number.isFinite(parsed)) return DEFAULT_LEASE_MS;
    return Math.max(MIN_LEASE_MS, Math.min(MAX_LEASE_MS, Math.round(parsed)));
  }

  function fallbackToken(missionId, acquiredAt) {
    return clean(`legacy-${missionId}-${acquiredAt}`, 220);
  }

  function newLeaseToken() {
    return clean(globalThis.crypto?.randomUUID?.()
      || `lease-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`, 220);
  }

  function normalizeLease(raw = {}, now = Date.now()) {
    const missionId = clean(raw.missionId, 120);
    const writerKey = clean(raw.writerKey, 900);
    const acquiredAt = Number(raw.acquiredAt || 0);
    const expiresAt = Number(raw.expiresAt || 0);
    if (!missionId || !writerKey || !acquiredAt || !expiresAt) return null;
    const generation = Math.max(1, Math.floor(Number(raw.generation || 1)) || 1);
    return {
      missionId,
      writerKey,
      leaseToken: clean(raw.leaseToken, 220) || fallbackToken(missionId, acquiredAt),
      generation,
      acquiredAt,
      expiresAt,
      updatedAt: Number(raw.updatedAt || acquiredAt),
      active: expiresAt > now,
    };
  }

  async function loadState(now = Date.now()) {
    let stored = null;
    try { stored = (await chrome.storage.local.get([STORAGE_KEY]))[STORAGE_KEY]; } catch (_) {}
    const rawLeases = stored?.leases && typeof stored.leases === 'object' ? stored.leases : {};
    const rawGenerations = stored?.generations && typeof stored.generations === 'object' ? stored.generations : {};
    const leases = {};
    const generations = {};
    for (const [missionId, value] of Object.entries(rawLeases)) {
      const lease = normalizeLease({ ...value, missionId }, now);
      if (!lease) continue;
      generations[missionId] = Math.max(
        Number(rawGenerations[missionId] || 0),
        Number(lease.generation || 0),
      );
      if (lease.active) leases[missionId] = lease;
    }
    for (const [missionId, value] of Object.entries(rawGenerations)) {
      const id = clean(missionId, 120);
      const generation = Math.max(0, Math.floor(Number(value || 0)) || 0);
      if (id && generation) generations[id] = Math.max(generations[id] || 0, generation);
    }
    return { leases, generations };
  }

  async function saveState(state = {}) {
    const now = Date.now();
    const normalizedLeases = {};
    const normalizedGenerations = {};
    for (const [missionId, value] of Object.entries(state.leases || {})) {
      const lease = normalizeLease({ ...value, missionId }, now);
      if (!lease?.active) continue;
      normalizedLeases[missionId] = {
        writerKey: lease.writerKey,
        leaseToken: lease.leaseToken,
        generation: lease.generation,
        acquiredAt: lease.acquiredAt,
        expiresAt: lease.expiresAt,
        updatedAt: lease.updatedAt,
      };
      normalizedGenerations[missionId] = Math.max(
        normalizedGenerations[missionId] || 0,
        Number(lease.generation || 0),
      );
    }
    for (const [missionId, value] of Object.entries(state.generations || {})) {
      const id = clean(missionId, 120);
      const generation = Math.max(0, Math.floor(Number(value || 0)) || 0);
      if (id && generation) normalizedGenerations[id] = Math.max(normalizedGenerations[id] || 0, generation);
    }
    await chrome.storage.local.set({
      [STORAGE_KEY]: {
        version: STORAGE_VERSION,
        updatedAt: now,
        leases: normalizedLeases,
        generations: normalizedGenerations,
      },
    });
    return { leases: normalizedLeases, generations: normalizedGenerations };
  }

  async function load(now = Date.now()) {
    return (await loadState(now)).leases;
  }

  async function save(leases) {
    const current = await loadState();
    return (await saveState({ leases, generations: current.generations })).leases;
  }

  async function missionFor(id) {
    const missionId = clean(id, 120);
    if (!missionId) throw new Error('missing_mission_id');
    const missions = await VesperControlMissions.load();
    const mission = missions.find(item => item.id === missionId);
    if (!mission) throw new Error('mission_not_found');
    return mission;
  }

  function requireParticipant(mission, participantKey) {
    const key = clean(participantKey, 900);
    if (!key) throw new Error('missing_participant_key');
    if (!(mission.participants || []).includes(key)) throw new Error('participant_not_in_mission');
    return key;
  }

  function assertExpectedLease(existing, options = {}) {
    if (!existing) return;
    const expectedToken = clean(options.expectedToken, 220);
    const hasGeneration = options.expectedGeneration !== undefined && options.expectedGeneration !== null && options.expectedGeneration !== '';
    const expectedGeneration = hasGeneration ? Number(options.expectedGeneration) : null;
    if (expectedToken && expectedToken !== existing.leaseToken) throw new Error('writer_lease_stale');
    if (hasGeneration && expectedGeneration !== Number(existing.generation || 0)) throw new Error('writer_lease_stale');
  }

  async function recordMissionEvent(missionId, type, input = {}) {
    if (typeof VesperControlMissions?.recordEvent !== 'function') return null;
    return VesperControlMissions.recordEvent(missionId, type, input);
  }

  function publicLease(lease, now = Date.now(), extra = {}) {
    if (!lease) return null;
    return {
      missionId: lease.missionId,
      writerKey: lease.writerKey,
      leaseToken: lease.leaseToken,
      generation: lease.generation,
      active: lease.expiresAt > now,
      acquiredAt: lease.acquiredAt,
      expiresAt: lease.expiresAt,
      remainingMs: Math.max(0, lease.expiresAt - now),
      ...extra,
    };
  }

  async function status(missionId = '') {
    const now = Date.now();
    const { leases } = await loadState(now);
    const id = clean(missionId, 120);
    if (id) {
      const lease = leases[id] || null;
      return lease ? publicLease(lease, now) : {
        missionId: id,
        writerKey: null,
        leaseToken: null,
        generation: null,
        active: false,
        acquiredAt: null,
        expiresAt: null,
        remainingMs: 0,
      };
    }
    return Object.fromEntries(Object.entries(leases).map(([key, lease]) => [key, publicLease(lease, now)]));
  }

  function acquire(missionId, participantKey, options = {}) {
    return enqueueMutation(async () => {
      const mission = await missionFor(missionId);
      if (mission.status !== 'active') throw new Error('mission_not_active');
      const writerKey = requireParticipant(mission, participantKey);
      const now = Date.now();
      const ttlMs = clampLeaseMs(options.ttlMs);
      const state = await loadState(now);
      const existing = state.leases[mission.id] || null;
      if (existing && existing.writerKey !== writerKey) throw new Error('writer_lease_held');
      if (existing) assertExpectedLease(existing, options);
      const generation = existing?.generation || ((state.generations[mission.id] || 0) + 1);
      const lease = {
        missionId: mission.id,
        writerKey,
        leaseToken: existing?.leaseToken || newLeaseToken(),
        generation,
        acquiredAt: existing?.acquiredAt || now,
        expiresAt: now + ttlMs,
        updatedAt: now,
      };
      state.leases[mission.id] = lease;
      state.generations[mission.id] = Math.max(state.generations[mission.id] || 0, generation);
      await saveState(state);
      await recordMissionEvent(mission.id, existing ? 'writer.renewed' : 'writer.acquired', {
        actorKey: writerKey,
        toKey: writerKey,
        summary: existing ? 'Writer renovado' : 'Writer adquirido',
        detail: `generation=${generation} · ttl=${ttlMs}ms`,
      });
      return publicLease(lease, now, { remainingMs: ttlMs, renewed: !!existing });
    });
  }

  function release(missionId, participantKey = '', options = {}) {
    return enqueueMutation(async () => {
      const mission = await missionFor(missionId);
      const now = Date.now();
      const state = await loadState(now);
      const existing = state.leases[mission.id] || null;
      if (!existing) return { released: false, reason: 'idle', missionId: mission.id };
      const requested = clean(participantKey, 900);
      if (requested && existing.writerKey !== requested) throw new Error('writer_lease_owned_by_other_participant');
      assertExpectedLease(existing, options);
      delete state.leases[mission.id];
      state.generations[mission.id] = Math.max(state.generations[mission.id] || 0, existing.generation || 0);
      await saveState(state);
      await recordMissionEvent(mission.id, 'writer.released', {
        actorKey: existing.writerKey,
        fromKey: existing.writerKey,
        summary: 'Writer liberado',
        detail: `generation=${existing.generation}`,
      });
      return {
        released: true,
        missionId: mission.id,
        writerKey: existing.writerKey,
        leaseToken: existing.leaseToken,
        generation: existing.generation,
      };
    });
  }

  function handoff(missionId, fromKey, toKey, options = {}) {
    return enqueueMutation(async () => {
      const mission = await missionFor(missionId);
      if (mission.status !== 'active') throw new Error('mission_not_active');
      const from = requireParticipant(mission, fromKey);
      const to = requireParticipant(mission, toKey);
      if (from === to) throw new Error('handoff_requires_different_participant');
      const now = Date.now();
      const state = await loadState(now);
      const existing = state.leases[mission.id] || null;
      if (!existing) throw new Error('writer_lease_missing');
      if (existing.writerKey !== from) throw new Error('writer_lease_owned_by_other_participant');
      assertExpectedLease(existing, options);
      const ttlMs = clampLeaseMs(options.ttlMs);
      const generation = Math.max(existing.generation || 0, state.generations[mission.id] || 0) + 1;
      const lease = {
        missionId: mission.id,
        writerKey: to,
        leaseToken: newLeaseToken(),
        generation,
        acquiredAt: now,
        expiresAt: now + ttlMs,
        updatedAt: now,
      };
      state.leases[mission.id] = lease;
      state.generations[mission.id] = generation;
      await saveState(state);
      await recordMissionEvent(mission.id, 'writer.handoff', {
        actorKey: to,
        fromKey: from,
        toKey: to,
        summary: 'Writer transferido',
        detail: `generation=${generation} · ttl=${ttlMs}ms`,
      });
      return publicLease(lease, now, { remainingMs: ttlMs, fromKey: from });
    });
  }

  function clearMission(missionId) {
    return enqueueMutation(async () => {
      const id = clean(missionId, 120);
      if (!id) return false;
      const state = await loadState();
      if (!state.leases[id]) return false;
      const existing = state.leases[id];
      delete state.leases[id];
      state.generations[id] = Math.max(state.generations[id] || 0, existing.generation || 0);
      await saveState(state);
      await recordMissionEvent(id, 'writer.released', {
        actorKey: existing.writerKey,
        fromKey: existing.writerKey,
        summary: 'Writer limpiado por Mission Control',
        detail: `generation=${existing.generation}`,
      }).catch(() => {});
      return true;
    });
  }

  globalThis.VesperLyriaOrchestrator = Object.freeze({
    STORAGE_KEY, STORAGE_VERSION, DEFAULT_LEASE_MS, MIN_LEASE_MS, MAX_LEASE_MS,
    enqueueMutation, clampLeaseMs, normalizeLease, load, save, status,
    acquire, release, handoff, clearMission,
  });
})();
