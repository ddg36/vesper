(() => {
  'use strict';

  const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
  const DEFAULT_POLL_MS = 250;
  const DEFAULT_SETTLE_MS = 900;
  const WRITER_TTL_MS = 120000;
  const LEASE_RESERVE_MS = 30000;
  const MAX_EXECUTION_TIMEOUT_MS = Math.max(50000,
    Number(AuroraLyriaOrchestrator?.MAX_LEASE_MS || 10 * 60 * 1000) - LEASE_RESERVE_MS);
  const missionTails = new Map();
  const clean = (value, max = 8000) => String(value || '').trim().slice(0, max);

  function clamp(value, fallback, min, max) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
  }

  function enqueueMission(missionId, task) {
    const key = clean(missionId, 120);
    if (!key) return Promise.reject(new Error('missing_mission_id'));
    const previous = missionTails.get(key) || Promise.resolve();
    const run = previous.then(task, task);
    let tail = null;
    tail = run.catch(() => undefined).finally(() => {
      if (missionTails.get(key) === tail) missionTails.delete(key);
    });
    missionTails.set(key, tail);
    return run;
  }

  function participantRecords(mission, endpoints, identities) {
    const allowed = new Set(mission.participants || []);
    return (endpoints || []).map(endpoint => ({
      endpoint,
      identity: AuroraControlIdentities.resolve(endpoint, identities),
    })).filter(record => allowed.has(record.identity?.key));
  }

  function usable(record) {
    const endpoint = record?.endpoint || {};
    return !!record?.identity?.key
      && !['offline', 'discarded', 'frozen'].includes(endpoint.state)
      && endpoint.composerReady !== false
      && Number.isInteger(endpoint.tabId);
  }

  function pickRole(records, role, preferredKey = '') {
    const candidates = records.filter(record => usable(record) && record.identity?.role === role);
    if (preferredKey) {
      const preferred = candidates.find(record => record.identity.key === preferredKey);
      if (preferred) return preferred;
    }
    return candidates[0] || null;
  }

  function buildPrompt(mission, step) {
    return [
      'LYRIA MISSION STEP',
      `Mission: ${clean(mission.name, 200)}`,
      `Objective: ${clean(mission.objective, 4000) || '(no objective provided)'}`,
      `Step: ${clean(step.instruction, 4000)}`,
      '',
      'You are the DRIVER for this step. Execute or inspect what is requested using the tools available in this chat when needed.',
      'When the step is actually complete, finish with a concise result describing what was completed and any important evidence.',
    ].join('\n');
  }

  function cdpTarget(endpoint) {
    const provider = clean(endpoint?.providerId, 40).toLowerCase();
    const fragments = { chatgpt:'chatgpt.com', gemini:'gemini.google.com', deepseek:'chat.deepseek.com', claude:'claude.ai', grok:'grok.com', kimi:'kimi.com', qwen:'chat.qwen.ai', perplexity:'perplexity.ai', poe:'poe.com' };
    return {
      urlFragment: fragments[provider] || provider,
      targetUrl: String(endpoint?.conversationKey || ''),
      tabId: Number.isInteger(endpoint?.tabId) ? endpoint.tabId : null,
      paneId: String(endpoint?.paneId || ''),
    };
  }

  async function executeOnEndpoint(endpoint, delivery, options = {}) {
    const timeoutMs = clamp(options.timeoutMs, Math.min(DEFAULT_TIMEOUT_MS, MAX_EXECUTION_TIMEOUT_MS), 50, MAX_EXECUTION_TIMEOUT_MS);
    const pollMs = clamp(options.pollMs, DEFAULT_POLL_MS, 1, 5000);
    const settleMs = clamp(options.settleMs, DEFAULT_SETTLE_MS, 0, 30000);
    const target = cdpTarget(endpoint);
    if (!globalThis.AuroraCdpDeliver?.deliver || !globalThis.AuroraCdpDeliver?.deliverFeedback) return { ok:false, error:'cdp_delivery_unavailable' };
    if (!target.tabId && !target.paneId) return { ok:false, error:'missing_cdp_target' };

    const baseline = await AuroraCdpDeliver.deliver({ ...target, op:'read' });
    if (!baseline?.ok) return { ok:false, error:baseline?.error || 'provider_baseline_failed' };
    const baselineText = String(baseline.texto || '').trim();
    const baselineTurns = Number(baseline.turnos || 0);
    const baselineFirmas = new Set(Array.isArray(baseline.firmas) ? baseline.firmas.map(String) : []);

    const submitted = await AuroraCdpDeliver.deliverFeedback({ ...target, text:delivery.text, requestId:delivery.requestId, internal:false });
    if (!submitted?.ok) return { ok:false, error:submitted?.error || 'provider_submit_failed' };

    const deadline = Date.now() + timeoutMs;
    let stableSignature = '', stableSince = 0;
    while (Date.now() < deadline) {
      const current = await AuroraCdpDeliver.deliver({ ...target, op:'read' });
      if (current?.ok) {
        const text = String(current.texto || '').trim();
        const turns = Number(current.turnos || 0);
        const firmas = Array.isArray(current.firmas) ? current.firmas.map(String) : [];
        const changed = turns > baselineTurns || firmas.some(v => v && !baselineFirmas.has(v)) || (!!text && text !== baselineText);
        if (changed && text && current.generando !== true) {
          const tool = await AuroraCdpDeliver.deliver({ ...target, op:'tool_snapshot' });
          const toolPending = tool?.ok && (tool.hallazgo?.ok || tool.hallazgo?.error);
          if (!toolPending) {
            const signature = `${turns}\u0000${text}`;
            if (signature !== stableSignature) { stableSignature = signature; stableSince = Date.now(); }
            else if (Date.now() - stableSince >= settleMs) return { ok:true, result:text, turnId:tool?.turnId || '', submitted:true };
          } else { stableSignature = ''; stableSince = 0; }
        } else { stableSignature = ''; stableSince = 0; }
      }
      await new Promise(resolve => setTimeout(resolve, pollMs));
    }
    return { ok:false, error:'lyria_step_timeout' };
  }

  async function handoffTo(missionId, currentLease, toKey, ttlMs = WRITER_TTL_MS) {
    const requestedTtlMs = clamp(ttlMs, WRITER_TTL_MS,
      AuroraLyriaOrchestrator?.MIN_LEASE_MS || 10000,
      AuroraLyriaOrchestrator?.MAX_LEASE_MS || 10 * 60 * 1000);
    if (!currentLease?.active) {
      return AuroraLyriaOrchestrator.acquire(missionId, toKey, { ttlMs: requestedTtlMs });
    }
    if (currentLease.writerKey === toKey) {
      return AuroraLyriaOrchestrator.acquire(missionId, toKey, {
        ttlMs: requestedTtlMs,
        expectedToken: currentLease.leaseToken,
        expectedGeneration: currentLease.generation,
      });
    }
    return AuroraLyriaOrchestrator.handoff(missionId, currentLease.writerKey, toKey, {
      ttlMs: requestedTtlMs,
      expectedToken: currentLease.leaseToken,
      expectedGeneration: currentLease.generation,
    });
  }

  async function restoreReviewer(missionId, reviewerKey) {
    const lease = await AuroraLyriaOrchestrator.status(missionId);
    if (!lease?.active) {
      return reviewerKey
        ? AuroraLyriaOrchestrator.acquire(missionId, reviewerKey, { ttlMs: WRITER_TTL_MS })
        : null;
    }
    if (reviewerKey) return handoffTo(missionId, lease, reviewerKey);
    await AuroraLyriaOrchestrator.release(missionId, lease.writerKey, {
      expectedToken: lease.leaseToken,
      expectedGeneration: lease.generation,
    });
    return null;
  }

  async function runNextNow(missionId, options = {}) {
    const id = clean(missionId, 120);
    if (!id) throw new Error('missing_mission_id');
    const timeoutMs = clamp(options.timeoutMs, Math.min(DEFAULT_TIMEOUT_MS, MAX_EXECUTION_TIMEOUT_MS), 50, MAX_EXECUTION_TIMEOUT_MS);
    const pollMs = clamp(options.pollMs, DEFAULT_POLL_MS, 1, 5000);
    const settleMs = clamp(options.settleMs, DEFAULT_SETTLE_MS, 0, 30000);
    const runOptions = { ...options, timeoutMs, pollMs, settleMs };
    const driverLeaseTtlMs = Math.min(
      AuroraLyriaOrchestrator?.MAX_LEASE_MS || 10 * 60 * 1000,
      timeoutMs + LEASE_RESERVE_MS,
    );
    const missions = await AuroraControlMissions.load();
    const mission = missions.find(item => item.id === id);
    if (!mission) throw new Error('mission_not_found');
    if (mission.status !== 'active') throw new Error('mission_not_active');

    const requestedStepId = clean(options.stepId, 120);
    const step = requestedStepId
      ? (mission.steps || []).find(item => item.id === requestedStepId && ['todo', 'assigned'].includes(item.status))
      : (mission.steps || []).find(item => ['todo', 'assigned'].includes(item.status));
    if (!step) throw new Error('mission_step_not_available');

    const [endpoints, identities] = await Promise.all([
      AuroraEndpointRegistry.list(),
      AuroraControlIdentities.load(),
    ]);
    const records = participantRecords(mission, endpoints, identities);
    const driver = pickRole(records, 'DRIVER', step.assigneeKey || '');
    if (!driver) throw new Error('mission_driver_not_available');

    const initialLease = await AuroraLyriaOrchestrator.status(mission.id);
    const leaseWriterRecord = initialLease?.writerKey
      ? records.find(record => record.identity?.key === initialLease.writerKey) || null
      : null;
    const reviewer = leaseWriterRecord?.identity?.role === 'REVIEWER' && usable(leaseWriterRecord)
      ? leaseWriterRecord
      : pickRole(records, 'REVIEWER');
    const reviewerKey = reviewer?.identity?.key || '';
    const driverKey = driver.identity.key;

    let writerTaken = false;
    const requestId = `lyria-${mission.id}-${step.id}-${globalThis.crypto?.randomUUID?.() || Date.now()}`;
    const delivery = { requestId, text: buildPrompt(mission, step), images: [], files: [] };

    try {
      await handoffTo(mission.id, initialLease, driverKey, driverLeaseTtlMs);
      writerTaken = true;
      await AuroraControlMissions.updateStep(mission.id, step.id, {
        assigneeKey: driverKey,
        status: 'working',
        result: '',
      });
      const executed = await executeOnEndpoint(driver.endpoint, delivery, runOptions);
      if (!executed?.ok) throw new Error(executed?.error || 'lyria_step_execution_failed');
      const result = clean(executed.result, 8000);
      if (!result) throw new Error('lyria_step_empty_result');

      await AuroraControlMissions.updateStep(mission.id, step.id, {
        assigneeKey: driverKey,
        status: 'done',
        result,
      });

      await restoreReviewer(mission.id, reviewerKey);
      return {
        ok: true,
        missionId: mission.id,
        stepId: step.id,
        requestId,
        writerKey: driverKey,
        reviewerKey: reviewerKey || null,
        result,
      };
    } catch (error) {
      await AuroraControlMissions.updateStep(mission.id, step.id, {
        assigneeKey: driverKey,
        status: 'failed',
        result: clean(error?.message || String(error), 8000),
      }).catch(() => {});
      if (writerTaken) await restoreReviewer(mission.id, reviewerKey).catch(() => {});
      throw error;
    }
  }

  function runNext(missionId, options = {}) {
    const id = clean(missionId, 120);
    if (!id) return Promise.reject(new Error('missing_mission_id'));
    return enqueueMission(id, () => runNextNow(id, options));
  }

  globalThis.AuroraLyriaAutoCycle = Object.freeze({
    DEFAULT_TIMEOUT_MS, DEFAULT_POLL_MS, DEFAULT_SETTLE_MS, MAX_EXECUTION_TIMEOUT_MS,
    enqueueMission, buildPrompt, executeOnEndpoint, runNext,
  });
})();
