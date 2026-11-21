const html = (...args) => globalThis.html(...args);
const { useCallback, useEffect, useMemo, useRef, useState } = globalThis.preactHooks;

import { sendToAIChat, cancelarMensaje, fetchModels } from '../../../../components/shared/ai-chat-ws.js';
import { crearChat, chatActualId } from '../../../ai-chat/scripts/chat/historial.js';
import { modeloSeleccionado, cargarModelo } from '../../../ai-chat/scripts/chat/parametros.js';
import { createPiTurnState, reducePiTurn, piTurnText } from '../../../ai-chat/scripts/chat/pi-turn-reducer.js';
import {
  AGENT_KINDS, AGENT_PHASES, agentPhaseForEvent, buildAgentSystemPrompt,
  collectAgentArtifacts, normalizeAgentKind, phaseIndex, summarizeAgentEvent,
} from '../agent-runtime.js';
import { Icon } from '../../../../components/basics/_shared/Icon.js';
import { Button } from '../../../../components/basics/button/Button.js';
import { Textarea } from '../../../../components/basics/textarea/Textarea.js';
import { ToggleGroup, ToggleGroupItem } from '../../../../components/basics/toggle-group/ToggleGroup.js';
import { Badge } from '../../../../components/basics/badge/Badge.js';
import { Card, CardContent } from '../../../../components/basics/card/Card.js';
import { Item, ItemMedia, ItemContent, ItemTitle, ItemDescription, ItemActions } from '../../../../components/basics/item/Item.js';
import { Alert, AlertTitle, AlertDescription } from '../../../../components/basics/alert/Alert.js';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from '../../../../components/basics/empty/Empty.js';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '../../../../components/basics/accordion/Accordion.js';

const ACTIVE_STATES = new Set(['planning', 'execution', 'verification', 'attention']);
const MAX_STEPS = 18;

function formatDuration(startedAt, finishedAt = Date.now()) {
  const start = Number(startedAt || 0);
  if (!start) return '';
  const seconds = Math.max(0, Math.round((Number(finishedAt || Date.now()) - start) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

function AgentPhaseRail({ phase }) {
  const current = phaseIndex(phase);
  return html`
    <div class="flex flex-wrap items-center gap-2" aria-label="Progreso del agente">
      ${AGENT_PHASES.map((item, index) => {
        const done = index < current || phase === 'result';
        const active = index === current && !['error', 'cancelled'].includes(phase);
        return html`
          <${Badge} key=${item.id} variant=${done ? 'secondary' : active ? 'default' : 'outline'}>
            ${done ? html`<${Icon} name="check" size=${11} />` : `${index + 1}.`}
            ${item.label}
          <//>
        `;
      })}
    </div>
  `;
}

function AgentToolRow({ block }) {
  const status = String(block?.status || 'pending');
  return html`
    <div class="flex flex-col gap-1">
      <${Item}>
        <${ItemMedia} icon="toolkit" />
        <${ItemContent}>
          <${ItemTitle}>${block?.name || 'tool'}<//>
          ${block?.args && html`<${ItemDescription}>${block.args}<//>`}
        <//>
        <${ItemActions}><${Badge} variant="outline">${status}<//><//>
      <//>
      ${block?.output && html`<pre class="text-[11px] whitespace-pre-wrap px-2 m-0" style="color:var(--aurora-text-dim);">${String(block.output).slice(0, 1800)}<//>`}
    </div>
  `;
}

export default function AgentHomeModule({ instance, active = false, services }) {
  const instanceId = String(instance?.id || '');
  const initialKind = normalizeAgentKind(instance?.state?.agentKind || 'code');
  const [objective, setObjective] = useState(() => String(instance?.state?.objective || ''));
  const [kind, setKind] = useState(initialKind);
  const [phase, setPhase] = useState(() => String(instance?.state?.phase || 'objective'));
  const [result, setResult] = useState(() => String(instance?.state?.result || ''));
  const [error, setError] = useState(() => String(instance?.state?.error || ''));
  const [steps, setSteps] = useState(() => Array.isArray(instance?.state?.steps) ? instance.state.steps.slice(-MAX_STEPS) : []);
  const [turn, setTurn] = useState(() => createPiTurnState());
  const [fallbackText, setFallbackText] = useState('');
  const [fallbackThinking, setFallbackThinking] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState(null);
  const [models, setModels] = useState([]);
  const [model, setModel] = useState(() => modeloSeleccionado.value || '');

  const runningRef = useRef(false);
  const nativeSeenRef = useRef(false);
  const turnRef = useRef(turn);
  const phaseRef = useRef(phase);
  const fallbackTextRef = useRef('');
  const fallbackThinkingRef = useRef('');
  const confirmRef = useRef(null);

  const running = ACTIVE_STATES.has(phase) || instance?.state?.runtimeActive === true;
  const tools = useMemo(() => (turn?.blocks || []).filter(block => block?.tipo === 'tool'), [turn]);
  const artifacts = useMemo(() => collectAgentArtifacts(turn), [turn]);
  const thinking = nativeSeenRef.current ? piTurnText(turn, 'thinking') : fallbackThinking;
  const liveText = nativeSeenRef.current ? piTurnText(turn, 'text') : fallbackText;

  const patch = useCallback(value => {
    if (!instanceId || !value || typeof value !== 'object') return;
    services.patchInstanceState?.(instanceId, value);
  }, [instanceId, services.patchInstanceState]);

  const appendStep = useCallback(step => {
    if (!step?.text) return;
    setSteps(previous => {
      const next = [...previous, { ...step, ts: Date.now() }].slice(-MAX_STEPS);
      patch({ steps: next });
      return next;
    });
  }, [patch]);

  const transition = useCallback(next => {
    const value = String(next || 'objective');
    phaseRef.current = value;
    setPhase(value);
    patch({ phase: value, runtimeState: value, runtimeActive: ACTIVE_STATES.has(value) });
  }, [patch]);

  useEffect(() => {
    cargarModelo().then(() => setModel(modeloSeleccionado.value || '')).catch(() => {});
    fetchModels().then(value => setModels(Array.isArray(value) ? value : [])).catch(() => {});
  }, []);

  useEffect(() => {
    const incoming = String(instance?.state?.objective || '');
    if (incoming && incoming !== objective && !runningRef.current) setObjective(incoming);
    const nextKind = normalizeAgentKind(instance?.state?.agentKind || kind);
    if (nextKind !== kind && !runningRef.current) setKind(nextKind);
  }, [instance?.state?.objective, instance?.state?.agentKind]);

  useEffect(() => {
    // Un flag persistido de una UI anterior no demuestra que el proceso Pi siga
    // conectado. Dentro de Home una ejecución real nunca desmonta este módulo;
    // tras un reload preferimos mostrar interrupción en vez de un "running" fantasma.
    if (!instanceId || runningRef.current || instance?.state?.runtimeActive !== true) return;
    patch({ runtimeActive: false, runtimeState: 'interrupted', phase: 'interrupted' });
    setPhase('interrupted');
    setError('La vista se recargó durante una ejecución. El estado quedó preservado, pero esta instancia ya no posee el stream activo.');
  }, [instanceId]);

  useEffect(() => {
    if (!active) {
      services.setContextToolbar?.(null);
      return undefined;
    }
    const kindInfo = AGENT_KINDS.find(item => item.id === kind) || AGENT_KINDS[0];
    const privacy = kindInfo.privacy === 'external' ? 'External' : kindInfo.privacy === 'mixed' ? 'Local + Web' : 'Local';
    services.setContextToolbar?.({
      moduleId: 'agent', instanceId,
      ariaLabel: 'Controles de Agent',
      items: [
        { id: 'phase', type: 'status', icon: 'brain', label: phase === 'objective' ? 'Ready' : phase, tone: running ? 'local' : undefined },
        {
          id: 'kind', type: 'select', icon: kindInfo.icon, label: 'Mode', value: kind,
          options: AGENT_KINDS.map(item => ({ value: item.id, label: item.label })), disabled: running,
          onChange: value => { const next = normalizeAgentKind(value); setKind(next); patch({ agentKind: next }); },
        },
        ...(models.length ? [{
          id: 'model', type: 'select', icon: 'bot', label: 'Model', value: model || '', disabled: running,
          options: models.map(item => ({ value: String(item?.id || item || ''), label: String(item?.id || item || '') })).filter(item => item.value),
          onChange: value => setModel(String(value || '')),
        }] : []),
        { id: 'privacy', type: 'status', icon: kindInfo.privacy === 'external' ? 'globe' : 'eye', label: privacy, tone: kindInfo.privacy === 'external' ? 'external' : 'local' },
        ...(running ? [{ id: 'cancel', type: 'button', icon: 'stop', label: 'Stop', onClick: () => cancelar() }] : []),
      ],
    });
    return () => services.setContextToolbar?.(null);
  }, [active, instanceId, kind, phase, running, model, models.length]);

  const resetRun = useCallback(() => {
    if (runningRef.current) return;
    setPhase('objective'); setResult(''); setError(''); setSteps([]);
    setTurn(createPiTurnState()); setFallbackText(''); setFallbackThinking(''); setPendingConfirm(null);
    nativeSeenRef.current = false; turnRef.current = createPiTurnState();
    fallbackTextRef.current = ''; fallbackThinkingRef.current = '';
    patch({ phase: 'objective', result: '', error: '', steps: [], runtimeActive: false, runtimeState: 'idle', requiresAttention: false });
  }, [patch]);

  const resolverConfirmacion = useCallback(approved => {
    const current = confirmRef.current;
    confirmRef.current = null;
    setPendingConfirm(null);
    patch({ requiresAttention: false });
    try { current?.confirm?.(Boolean(approved)); } catch (_) {}
    if (runningRef.current) transition('execution');
  }, [patch, transition]);

  const cancelar = useCallback(() => {
    if (!runningRef.current && !running) return;
    resolverConfirmacion(false);
    cancelarMensaje();
    runningRef.current = false;
    transition('cancelled');
    setError('Ejecución cancelada.');
    patch({ runtimeActive: false, runtimeState: 'cancelled', phase: 'cancelled', error: 'Ejecución cancelada.', finishedAt: Date.now() });
  }, [running, resolverConfirmacion, transition, patch]);

  const start = useCallback(async () => {
    const goal = objective.trim();
    if (!goal || runningRef.current) return;
    const other = (services.instanceManager?.list?.('agent') || []).find(item => item.id !== instanceId && item.state?.runtimeActive === true);
    if (other) {
      services.setNotice?.('Ya hay otra instancia de Agent ejecutándose. Aurora Pi procesa un objetivo a la vez.');
      return;
    }

    runningRef.current = true;
    nativeSeenRef.current = false;
    const blank = createPiTurnState();
    turnRef.current = blank;
    fallbackTextRef.current = '';
    fallbackThinkingRef.current = '';
    setTurn(blank); setFallbackText(''); setFallbackThinking(''); setResult(''); setError(''); setSteps([]); setPendingConfirm(null);
    const startedAt = Date.now();
    transition('planning');
    appendStep({ kind: 'planning', text: 'Objetivo recibido; preparando ejecución' });
    patch({ objective: goal, agentKind: kind, phase: 'planning', runtimeState: 'planning', runtimeActive: true, result: '', error: '', startedAt, finishedAt: null, requiresAttention: false });

    let agentChatId = instance?.state?.agentChatId || null;
    if (!agentChatId) {
      const previousChat = chatActualId.value;
      const created = await crearChat(`Agent · ${goal.slice(0, 42)}`);
      agentChatId = created?.id ?? null;
      chatActualId.value = previousChat;
      if (agentChatId != null) patch({ agentChatId });
    }
    if (agentChatId == null) {
      runningRef.current = false;
      transition('error');
      setError('No se pudo crear una sesión persistente para Agent.');
      patch({ runtimeActive: false, runtimeState: 'error', error: 'No se pudo crear una sesión persistente para Agent.' });
      return;
    }

    try {
      await sendToAIChat({
        message: goal,
        model: model || modeloSeleccionado.value || undefined,
        system: buildAgentSystemPrompt(kind),
        pure_system: true,
        chat_id: agentChatId,
        onPiEvent: (_event, envelope) => {
          nativeSeenRef.current = true;
          const next = reducePiTurn(turnRef.current, envelope);
          turnRef.current = next;
          setTurn(next);
          const event = envelope?.event || _event || {};
          const nextPhase = agentPhaseForEvent(event, phaseRef.current);
          if (nextPhase && nextPhase !== phaseRef.current && !['error', 'result'].includes(nextPhase)) transition(nextPhase);
          const summary = summarizeAgentEvent(event);
          if (summary) appendStep(summary);
        },
        onToken: token => {
          if (nativeSeenRef.current) return;
          fallbackTextRef.current += String(token || '');
          setFallbackText(fallbackTextRef.current);
        },
        onThinking: token => {
          if (nativeSeenRef.current) return;
          fallbackThinkingRef.current += String(token || '');
          setFallbackThinking(fallbackThinkingRef.current);
        },
        onToolCall: name => {
          transition('execution');
          if (!nativeSeenRef.current) appendStep({ kind: 'tool', text: `Ejecutando ${name || 'tool'}`, tool: name || '' });
        },
        onToolResult: (name, _output, isError) => {
          transition('execution');
          if (!nativeSeenRef.current) appendStep({ kind: isError ? 'error' : 'tool', text: `${name || 'tool'} ${isError ? 'falló' : 'completada'}`, tool: name || '' });
        },
        onAgentStart: () => transition('planning'),
        onAgentEnd: () => transition('verification'),
        onMessageEnd: () => transition('verification'),
        onConfirmRequest: (name, command, risk, confirm) => {
          const request = { name: String(name || 'tool'), command: String(command || ''), risk: String(risk || 'medium'), confirm };
          confirmRef.current = request;
          setPendingConfirm(request);
          patch({ requiresAttention: true });
          transition('attention');
        },
        onSessionInfo: (sessionId, sessionName) => patch({ piSessionId: sessionId || '', piSessionName: sessionName || '' }),
        onSessionSnapshot: snapshot => patch({ piSessionId: snapshot?.session_id || snapshot?.sessionId || '', piSessionPath: snapshot?.session_path || snapshot?.sessionPath || '' }),
      });

      const finalTurn = turnRef.current;
      const text = (nativeSeenRef.current ? piTurnText(finalTurn, 'text') : fallbackTextRef.current).trim() || 'Ejecución completada.';
      setResult(text);
      setError('');
      runningRef.current = false;
      transition('result');
      appendStep({ kind: 'result', text: 'Resultado verificado y listo' });
      patch({
        runtimeActive: false, runtimeState: 'result', phase: 'result', result: text, error: '',
        finishedAt: Date.now(), requiresAttention: false, artifacts: collectAgentArtifacts(finalTurn),
      });
    } catch (reason) {
      const message = reason?.message || String(reason);
      runningRef.current = false;
      transition('error');
      setError(message);
      patch({ runtimeActive: false, runtimeState: 'error', phase: 'error', error: message, finishedAt: Date.now(), requiresAttention: false });
    } finally {
      confirmRef.current = null;
      setPendingConfirm(null);
    }
  }, [objective, kind, model, instanceId, instance?.state?.agentChatId, services.instanceManager, services.setNotice, patch, transition, appendStep]);

  const persistedStarted = instance?.state?.startedAt || null;
  const persistedFinished = instance?.state?.finishedAt || null;
  const statusLabel = phase === 'objective' ? 'listo' : phase === 'result' ? 'completado' : phase === 'error' ? 'error' : phase === 'cancelled' ? 'cancelado' : phase === 'interrupted' ? 'interrumpido' : phase;
  const statusVariant = phase === 'error' ? 'destructive' : phase === 'result' ? 'secondary' : phase === 'objective' ? 'outline' : 'default';
  const artifactList = artifacts.length ? artifacts : (instance?.state?.artifacts || []);

  return html`
    <div class="flex flex-col gap-6 w-full max-w-[900px] mx-auto px-6 py-10" data-agent-phase=${phase} data-agent-running=${running ? '1' : '0'}>
      <div class="flex items-center justify-between gap-3 flex-wrap">
        <div class="flex items-center gap-3">
          <${ItemMedia} icon="brain" className="w-[34px] h-[34px]" />
          <div>
            <h1 class="text-lg font-semibold m-0" style="color:var(--aurora-text);">Agent<//>
            <p class="text-xs m-0 mt-0.5" style="color:var(--aurora-text-dim);">Objetivo → ejecución → verificación → resultado<//>
          <//>
        <//>
        <${Badge} variant=${statusVariant}>● ${statusLabel}${persistedStarted ? ` · ${formatDuration(persistedStarted, persistedFinished || Date.now())}` : ''}<//>
      <//>

      <${Card} size="sm">
        <${CardContent} className="flex flex-col gap-3">
          <${Textarea}
            value=${objective}
            rows="3"
            disabled=${running}
            placeholder="¿Qué quieres conseguir? Describe el resultado terminado, no una lista de clics."
            onInput=${event => setObjective(event.target.value)}
            onBlur=${() => patch({ objective: objective.trim() })}
            onKeyDown=${event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); start(); } }}
          />
          <div class="flex flex-wrap items-center gap-2">
            <${ToggleGroup} type="single" value=${kind} disabled=${running} onValueChange=${value => { const next = value || kind; setKind(next); patch({ agentKind: next }); }} className="flex-1">
              ${AGENT_KINDS.map(item => html`<${ToggleGroupItem} key=${item.id} value=${item.id} icon=${item.icon}>${item.label}<//>`)}
            <//>
            ${running
              ? html`<${Button} variant="outline" icon="stop" onClick=${cancelar}>Detener<//>`
              : html`<${Button} variant="primary" icon="play" disabled=${!objective.trim()} onClick=${start}>Iniciar Agent<//>`}
          </div>
        <//>
      <//>

      <${AgentPhaseRail} phase=${phase} />

      ${pendingConfirm && html`
        <${Alert} tone="warn" icon="warning">
          <${AlertTitle}>Agent requiere tu decisión — ${pendingConfirm.risk.toUpperCase()} · ${pendingConfirm.name}<//>
          <${AlertDescription}>
            <code class="text-[11px]">${pendingConfirm.command || 'La herramienta solicitó aprobación.'}<//>
            <div class="flex gap-2 mt-2">
              <${Button} variant="outline" size="sm" onClick=${() => resolverConfirmacion(false)}>Rechazar<//>
              <${Button} variant="primary" size="sm" onClick=${() => resolverConfirmacion(true)}>Permitir una vez<//>
            </div>
          <//>
        <//>
      `}

      <div class="flex flex-col gap-4">
        <div class="flex flex-col gap-3">
          ${thinking && running && html`
            <${Card} size="sm"><${CardContent}>
              <strong class="text-xs" style="color:var(--aurora-text-dim);">Planning notes<//>
              <pre class="text-[11px] whitespace-pre-wrap m-0 mt-1" style="color:var(--aurora-text-dim);">${thinking.slice(-6000)}<//>
            <//><//>
          `}
          ${liveText && running && html`
            <${Card} size="sm"><${CardContent}>
              <strong class="text-xs" style="color:var(--aurora-text);">Trabajo en curso<//>
              <p class="text-[13px] m-0 mt-1" style="color:var(--aurora-text);">${liveText.slice(-9000)}<//>
            <//><//>
          `}
          ${result && html`
            <${Alert} tone="ok" icon="check">
              <${AlertTitle}>Resultado<//>
              <${AlertDescription}>${result}<//>
            <//>
          `}
          ${error && html`
            <${Alert} tone="err" icon="warning">
              <${AlertTitle}>${phase === 'cancelled' ? 'Cancelado' : 'Agent necesita atención'}<//>
              <${AlertDescription}>
                ${error}
                ${!running && html`<div class="mt-2"><${Button} variant="outline" size="sm" onClick=${resetRun}>Preparar otro intento<//><//>`}
              <//>
            <//>
          `}
          ${!running && !result && !error && html`
            <${Empty}>
              <${EmptyHeader}>
                <${EmptyMedia} icon="brain" />
                <${EmptyTitle}>Declara un objetivo<//>
                <${EmptyDescription}>Aurora mostrará el plan y el progreso sin inundarte con logs.<//>
              <//>
            <//>
          `}
        </div>

        <${Accordion} multiple defaultValue=${phase === 'error' || phase === 'attention' ? ['activity'] : []}>
          <${AccordionItem} value="activity">
            <${AccordionTrigger}>Actividad <${Badge} variant="outline" className="ml-1">${steps.length}<//><//>
            <${AccordionContent}>
              <div class="flex flex-col gap-1">
                ${steps.length ? steps.map((step, index) => html`
                  <div key=${`${step.ts}-${index}`} class="flex items-center gap-2 text-[12px]" style="color:var(--aurora-text-dim);">
                    <span class="w-1.5 h-1.5 rounded-full" style=${`background:${step.kind === 'error' ? 'var(--aurora-danger,#e05252)' : 'var(--aurora-accent)'};`}></span>
                    <span>${step.text}<//>
                  </div>
                `) : html`<small style="color:var(--aurora-text-dim);">Sin actividad todavía.<//>`}
              </div>
            <//>
          <//>
          <${AccordionItem} value="tools">
            <${AccordionTrigger}>Tools <${Badge} variant="outline" className="ml-1">${tools.length}<//><//>
            <${AccordionContent}>
              <div class="flex flex-col gap-2">
                ${tools.length ? tools.map(block => html`<${AgentToolRow} key=${block.id || block.contentIndex} block=${block} />`) : html`<small style="color:var(--aurora-text-dim);">Sin tools ejecutadas.<//>`}
              </div>
            <//>
          <//>
          <${AccordionItem} value="artifacts">
            <${AccordionTrigger}>Artifacts <${Badge} variant="outline" className="ml-1">${artifactList.length}<//><//>
            <${AccordionContent}>
              <div class="flex flex-col gap-1">
                ${artifactList.map((item, index) => html`
                  <div key=${index} class="flex items-center gap-2 text-[12px]" style="color:var(--aurora-text-dim);">
                    <${Icon} name="file-text" size=${12} /><span>${item.path || item}<//>
                  </div>
                `)}
                ${!artifactList.length && html`<small style="color:var(--aurora-text-dim);">No hay artifacts registrados.<//>`}
              </div>
            <//>
          <//>
        <//>
      </div>
    </div>
  `;
}
