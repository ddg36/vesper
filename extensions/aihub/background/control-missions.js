(() => {
  'use strict';

  const STORAGE_KEY = 'vesper:control_missions_v1';
  const MAX_MISSIONS = 100;
  const MAX_STEPS = 200;
  const MAX_TIMELINE_EVENTS = 500;
  const STATUSES = new Set(['active', 'paused', 'done']);
  const STEP_STATUSES = new Set(['todo', 'assigned', 'working', 'done', 'failed']);
  const clean = (value, max) => String(value || '').trim().slice(0, max);
  const EVENT_TYPES = new Set([
    'mission.created', 'mission.updated', 'mission.status', 'mission.participants',
    'step.created', 'step.updated', 'step.status', 'step.assignee', 'step.result', 'step.deleted',
    'writer.acquired', 'writer.renewed', 'writer.handoff', 'writer.released',
  ]);
  let mutationTail = Promise.resolve();

  function enqueueMutation(task) {
    const run = mutationTail.then(() => task(), () => task());
    mutationTail = run.catch(() => undefined);
    return run;
  }

  function normalizeParticipants(values) {
    return [...new Set((Array.isArray(values) ? values : [])
      .map(value => clean(value, 900))
      .filter(Boolean))]
      .slice(0, 64);
  }

  function normalizeStep(raw = {}, participants = []) {
    const id = clean(raw.id, 120);
    const instruction = clean(raw.instruction, 4000);
    if (!id || !instruction) return null;
    const participantSet = new Set(participants || []);
    let assigneeKey = clean(raw.assigneeKey, 900);
    if (assigneeKey && !participantSet.has(assigneeKey)) assigneeKey = '';
    let status = STEP_STATUSES.has(raw.status) ? raw.status : (assigneeKey ? 'assigned' : 'todo');
    if (!assigneeKey && ['assigned', 'working'].includes(status)) status = 'todo';
    return {
      id,
      instruction,
      status,
      assigneeKey,
      result: clean(raw.result, 8000),
      createdAt: Number(raw.createdAt || Date.now()),
      updatedAt: Number(raw.updatedAt || Date.now()),
    };
  }

  function normalizeSteps(values, participants = []) {
    return (Array.isArray(values) ? values : [])
      .map(value => normalizeStep(value, participants))
      .filter(Boolean)
      .slice(0, MAX_STEPS);
  }

  function normalizeTimelineEvent(raw = {}) {
    const id = clean(raw.id, 120);
    const type = clean(raw.type, 80);
    if (!id || !EVENT_TYPES.has(type)) return null;
    return {
      id,
      type,
      ts: Number(raw.ts || Date.now()),
      stepId: clean(raw.stepId, 120),
      actorKey: clean(raw.actorKey, 900),
      fromKey: clean(raw.fromKey, 900),
      toKey: clean(raw.toKey, 900),
      fromStatus: clean(raw.fromStatus, 40),
      toStatus: clean(raw.toStatus, 40),
      summary: clean(raw.summary, 1000),
      detail: clean(raw.detail, 4000),
    };
  }

  function normalizeTimeline(values) {
    return (Array.isArray(values) ? values : [])
      .map(normalizeTimelineEvent)
      .filter(Boolean)
      .sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0))
      .slice(-MAX_TIMELINE_EVENTS);
  }

  function newTimelineEvent(type, input = {}, now = Date.now()) {
    return normalizeTimelineEvent({
      id: newId('event'),
      type,
      ts: now,
      stepId: input.stepId,
      actorKey: input.actorKey,
      fromKey: input.fromKey,
      toKey: input.toKey,
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
      summary: input.summary,
      detail: input.detail,
    });
  }

  function pushTimeline(mission, event) {
    if (!event) return mission;
    mission.timeline = [...(mission.timeline || []), event].slice(-MAX_TIMELINE_EVENTS);
    return mission;
  }

  function normalizeMission(raw = {}) {
    const id = clean(raw.id, 120);
    if (!id) return null;
    const name = clean(raw.name, 100);
    if (!name) return null;
    const status = STATUSES.has(raw.status) ? raw.status : 'active';
    const participants = normalizeParticipants(raw.participants);
    return {
      id,
      name,
      objective: clean(raw.objective, 2000),
      status,
      participants,
      steps: normalizeSteps(raw.steps, participants),
      timeline: normalizeTimeline(raw.timeline),
      createdAt: Number(raw.createdAt || Date.now()),
      updatedAt: Number(raw.updatedAt || Date.now()),
    };
  }

  async function load() {
    let stored = null;
    try { stored = (await chrome.storage.local.get([STORAGE_KEY]))[STORAGE_KEY]; } catch (_) {}
    return (Array.isArray(stored?.missions) ? stored.missions : [])
      .map(normalizeMission)
      .filter(Boolean)
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
  }

  async function save(missions) {
    const normalized = (Array.isArray(missions) ? missions : [])
      .map(normalizeMission)
      .filter(Boolean)
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
      .slice(0, MAX_MISSIONS);
    await chrome.storage.local.set({
      [STORAGE_KEY]: { version: 1, updatedAt: Date.now(), missions: normalized },
    });
    return normalized;
  }

  function newId(prefix = 'mission') {
    return globalThis.crypto?.randomUUID?.()
      || `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function create(input = {}) {
    return enqueueMutation(async () => {
      const name = clean(input.name, 100);
      if (!name) throw new Error('La misión necesita un nombre.');
      const now = Date.now();
      const mission = normalizeMission({
        id: newId('mission'),
        name,
        objective: input.objective,
        status: input.status,
        participants: input.participants,
        steps: input.steps,
        timeline: [],
        createdAt: now,
        updatedAt: now,
      });
      pushTimeline(mission, newTimelineEvent('mission.created', {
        toStatus: mission.status,
        summary: `Misión creada: ${mission.name}`,
        detail: mission.objective,
      }, now));
      const missions = await load();
      await save([mission, ...missions]);
      return mission;
    });
  }

  function update(id, patch = {}) {
    return enqueueMutation(async () => {
      const missionId = clean(id, 120);
      if (!missionId) throw new Error('missing_mission_id');
      const missions = await load();
      const index = missions.findIndex(item => item.id === missionId);
      if (index < 0) throw new Error('mission_not_found');
      const current = missions[index];
      const candidate = normalizeMission({
        ...current,
        ...(Object.prototype.hasOwnProperty.call(patch, 'name') ? { name: patch.name } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, 'objective') ? { objective: patch.objective } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, 'status') ? { status: patch.status } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, 'participants') ? { participants: patch.participants } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, 'steps') ? { steps: patch.steps } : {}),
        timeline: current.timeline,
        id: current.id,
        createdAt: current.createdAt,
        updatedAt: Date.now(),
      });
      if (!candidate) throw new Error('invalid_mission');
      const now = candidate.updatedAt;
      if (candidate.status !== current.status) {
        pushTimeline(candidate, newTimelineEvent('mission.status', {
          fromStatus: current.status, toStatus: candidate.status,
          summary: `Estado de misión: ${current.status} → ${candidate.status}`,
        }, now));
      }
      const beforeParticipants = JSON.stringify(current.participants || []);
      const afterParticipants = JSON.stringify(candidate.participants || []);
      if (beforeParticipants !== afterParticipants) {
        pushTimeline(candidate, newTimelineEvent('mission.participants', {
          summary: `Equipo actualizado: ${(candidate.participants || []).length} participante(s)`,
        }, now));
      }
      const changedGeneral = ['name', 'objective'].some(key =>
        Object.prototype.hasOwnProperty.call(patch, key) && candidate[key] !== current[key]);
      if (changedGeneral) {
        pushTimeline(candidate, newTimelineEvent('mission.updated', { summary: 'Datos de misión actualizados' }, now));
      }
      missions[index] = candidate;
      await save(missions);
      return candidate;
    });
  }

  function remove(id) {
    return enqueueMutation(async () => {
      const missionId = clean(id, 120);
      if (!missionId) throw new Error('missing_mission_id');
      const missions = await load();
      const next = missions.filter(item => item.id !== missionId);
      if (next.length === missions.length) return false;
      await save(next);
      return true;
    });
  }

  function addStep(missionId, input = {}) {
    return enqueueMutation(async () => {
      const id = clean(missionId, 120);
      if (!id) throw new Error('missing_mission_id');
      const instruction = clean(input.instruction, 4000);
      if (!instruction) throw new Error('step_instruction_required');
      const missions = await load();
      const index = missions.findIndex(item => item.id === id);
      if (index < 0) throw new Error('mission_not_found');
      const mission = missions[index];
      const assigneeKey = clean(input.assigneeKey, 900);
      if (assigneeKey && !(mission.participants || []).includes(assigneeKey)) {
        throw new Error('step_assignee_not_in_mission');
      }
      const now = Date.now();
      const step = normalizeStep({
        id: newId('step'),
        instruction,
        assigneeKey,
        status: input.status || (assigneeKey ? 'assigned' : 'todo'),
        result: input.result,
        createdAt: now,
        updatedAt: now,
      }, mission.participants);
      mission.steps = [...(mission.steps || []), step].slice(0, MAX_STEPS);
      pushTimeline(mission, newTimelineEvent('step.created', {
        stepId: step.id, actorKey: step.assigneeKey,
        toStatus: step.status,
        summary: `Step creado: ${step.instruction.slice(0, 180)}`,
      }, now));
      mission.updatedAt = now;
      missions[index] = mission;
      await save(missions);
      return step;
    });
  }

  function updateStep(missionId, stepId, patch = {}) {
    return enqueueMutation(async () => {
      const id = clean(missionId, 120);
      const targetStepId = clean(stepId, 120);
      if (!id) throw new Error('missing_mission_id');
      if (!targetStepId) throw new Error('missing_step_id');
      const missions = await load();
      const missionIndex = missions.findIndex(item => item.id === id);
      if (missionIndex < 0) throw new Error('mission_not_found');
      const mission = missions[missionIndex];
      const stepIndex = (mission.steps || []).findIndex(item => item.id === targetStepId);
      if (stepIndex < 0) throw new Error('step_not_found');
      const current = mission.steps[stepIndex];
      const assigneeKey = Object.prototype.hasOwnProperty.call(patch, 'assigneeKey')
        ? clean(patch.assigneeKey, 900) : current.assigneeKey;
      if (assigneeKey && !(mission.participants || []).includes(assigneeKey)) {
        throw new Error('step_assignee_not_in_mission');
      }
      const candidate = normalizeStep({
        ...current,
        ...(Object.prototype.hasOwnProperty.call(patch, 'instruction') ? { instruction: patch.instruction } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, 'status') ? { status: patch.status } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, 'assigneeKey') ? { assigneeKey } : {}),
        ...(Object.prototype.hasOwnProperty.call(patch, 'result') ? { result: patch.result } : {}),
        id: current.id,
        createdAt: current.createdAt,
        updatedAt: Date.now(),
      }, mission.participants);
      if (!candidate) throw new Error('invalid_step');
      const now = candidate.updatedAt;
      mission.steps[stepIndex] = candidate;
      if (candidate.status !== current.status) {
        pushTimeline(mission, newTimelineEvent('step.status', {
          stepId: candidate.id, actorKey: candidate.assigneeKey,
          fromStatus: current.status, toStatus: candidate.status,
          summary: `Step: ${current.status} → ${candidate.status}`,
          detail: candidate.status === 'failed' ? candidate.result : '',
        }, now));
      }
      if (candidate.assigneeKey !== current.assigneeKey) {
        pushTimeline(mission, newTimelineEvent('step.assignee', {
          stepId: candidate.id, actorKey: candidate.assigneeKey,
          fromKey: current.assigneeKey, toKey: candidate.assigneeKey,
          summary: candidate.assigneeKey ? 'Responsable del Step actualizado' : 'Step quedó sin responsable',
        }, now));
      }
      if (candidate.result !== current.result && candidate.result) {
        pushTimeline(mission, newTimelineEvent('step.result', {
          stepId: candidate.id, actorKey: candidate.assigneeKey,
          summary: candidate.status === 'done' ? 'Resultado final del Step guardado' : 'Resultado del Step actualizado',
          detail: candidate.result,
        }, now));
      }
      const instructionChanged = candidate.instruction !== current.instruction;
      if (instructionChanged) {
        pushTimeline(mission, newTimelineEvent('step.updated', {
          stepId: candidate.id, summary: 'Instrucción del Step actualizada', detail: candidate.instruction,
        }, now));
      }
      mission.updatedAt = now;
      missions[missionIndex] = mission;
      await save(missions);
      return candidate;
    });
  }

  function removeStep(missionId, stepId) {
    return enqueueMutation(async () => {
      const id = clean(missionId, 120);
      const targetStepId = clean(stepId, 120);
      if (!id) throw new Error('missing_mission_id');
      if (!targetStepId) throw new Error('missing_step_id');
      const missions = await load();
      const missionIndex = missions.findIndex(item => item.id === id);
      if (missionIndex < 0) throw new Error('mission_not_found');
      const mission = missions[missionIndex];
      const next = (mission.steps || []).filter(item => item.id !== targetStepId);
      if (next.length === (mission.steps || []).length) return false;
      const removedStep = (mission.steps || []).find(item => item.id === targetStepId);
      mission.steps = next;
      const now = Date.now();
      pushTimeline(mission, newTimelineEvent('step.deleted', {
        stepId: targetStepId, actorKey: removedStep?.assigneeKey,
        summary: `Step eliminado: ${String(removedStep?.instruction || targetStepId).slice(0, 180)}`,
      }, now));
      mission.updatedAt = now;
      missions[missionIndex] = mission;
      await save(missions);
      return true;
    });
  }

  function recordEvent(missionId, type, input = {}) {
    return enqueueMutation(async () => {
      const id = clean(missionId, 120);
      if (!id) throw new Error('missing_mission_id');
      if (!EVENT_TYPES.has(clean(type, 80))) throw new Error('invalid_timeline_event_type');
      const missions = await load();
      const index = missions.findIndex(item => item.id === id);
      if (index < 0) throw new Error('mission_not_found');
      const mission = missions[index];
      const event = newTimelineEvent(type, input);
      pushTimeline(mission, event);
      mission.updatedAt = Math.max(Number(mission.updatedAt || 0), Number(event.ts || 0));
      missions[index] = mission;
      await save(missions);
      return event;
    });
  }

  globalThis.VesperControlMissions = Object.freeze({
    STORAGE_KEY, MAX_MISSIONS, MAX_STEPS, MAX_TIMELINE_EVENTS, STEP_STATUSES, EVENT_TYPES,
    enqueueMutation, normalizeParticipants, normalizeStep, normalizeSteps, normalizeTimelineEvent, normalizeTimeline, normalizeMission,
    load, save, create, update, remove, addStep, updateStep, removeStep, recordEvent,
  });
})();
