// The chat's clock (Pulse): how long until this chat goes cold, its prompt
// cache on a cloud model and its Pi on any other (scripts/chat/pulse.ts).
// Fixed: ahora muestra estado REAL de Pi (ready/thinking/running/compiling/waiting_input/error)
// + cache, + herramientas activas, + tiempo de turno. Ya no solo cache.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '/ui/components/basics/hover-card/HoverCard.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { useActive } from '../../../../activity';
import { t } from '../../../../i18n';
import { cacheBreak, cacheCauses, causeKey, cachedPct, cacheTrail, clockOf, coldCost, leftLabel, readEta, slotWait, type Pulse, type Slot } from '../../scripts/chat/pulse';
import { socket } from '../../scripts/chat/socket';
import { tokenUse } from '../../scripts/chat/transcript';
import type { Chat } from '../../scripts/chat/useChat';
import { short } from './ComposerExtras';
import { derivePiStatus, formatElapsed } from '../../scripts/chat/piStatus';

const TICK_MS = 1_000; // para elapsed real
const POLL_MS = 30_000;
const WAIT_POLL_MS = 3_000;
const TRAIL = 24;
const RING = 2 * Math.PI * 7;
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const span = (ms: number) => (ms >= 3_600_000? `${ms / 3_600_000} h` : `${Math.round(ms / 60_000)} min`);

const STATE_LABEL: Record<string, string> = {
 ready: 'listo',
 thinking: 'pensando',
 running: 'ejecutando',
 compiling: 'compilando',
 waiting_input: 'esperando input',
 error: 'error',
};

const STATE_ICON: Record<string, string> = {
 ready: 'check',
 thinking: 'brain',
 running: 'play',
 compiling: 'hammer',
 waiting_input: 'message-circle',
 error: 'warning',
};

const waitText = (wait: ReturnType<typeof slotWait>, eta: number | null) =>
!wait? t('chat.idle_now')
 : wait.kind === 'queued'? t('chat.pulse.queued')
 : eta? t('chat.pulse.reading_eta', { pct: wait.pct, left: leftLabel(eta * 1000)?? '' })
 : t('chat.pulse.reading', { pct: wait.pct });

export function PulseClock({ chat, dialogs, onPromptSlot }: { chat: Chat; dialogs?: any[]; onPromptSlot?: (slot: Slot | null) => void }) {
 const [pulse, setPulse] = useState<Pulse | null>(null);
 const pulseRef = useRef(pulse);
 pulseRef.current = pulse;
 const [warmedAt, setWarmedAt] = useState(0);
 const [warming, setWarming] = useState(false);
 const [now, setNow] = useState(Date.now());
 const [server, setServer] = useState<{ provider: string | null; state: 'up' | 'loading' | 'down' | 'unknown'; ms?: number; slot?: Slot } | null>(null);
 const [streaming, setStreaming] = useState(false);
 const [eta, setEta] = useState<number | null>(null);
 const serverRef = useRef(server);
 serverRef.current = server;
 const sample = useRef<{ slot?: Slot; at: number }>({ at: 0 });
 const probing = useRef(false); // Prevent a failed control prompt from recursively triggering probes.
 const failedGeneration = useRef<number | null>(null); // One failed probe must not retrigger itself.

 const realStatus = derivePiStatus(chat.transcript, dialogs?? [], chat.piState);
 const isBusy = realStatus.state!== 'ready' && realStatus.state!== 'error';

 const ask = (type: 'pulse' | 'touch') => socket.command(chat.id, { type }).then(setPulse).catch(() => {});
 const probe = () => {
 // Wait for the lane pulse before probing. If the extension is stale, its
 // internal slash command may fall through to the model and start another turn.
 const currentPulse = pulseRef.current;
 if (!currentPulse?.alive || probing.current || currentPulse.extension_changed_at > currentPulse.loaded_at || failedGeneration.current === currentPulse.generation) return;
 const generation = currentPulse.generation;
 probing.current = true;
 return chat.run({ type: 'provider' }).then((next: any) => {
 const at = Date.now();
 setEta(next?.slot? readEta(sample.current.slot, next.slot, at - sample.current.at) : null);
 sample.current = { slot: next?.slot, at };
 setServer(next);
 }).catch(() => { failedGeneration.current = generation; }).finally(() => { probing.current = false; });
 };
 const waiting = Boolean(pulse?.busy || chat.transcript.busy) &&!streaming;
 // The same real llama.cpp slot data now powers the in-transcript progress.
 // NInfer currently reports no slot here; the chat will not invent a percentage.
 useEffect(() => {
   onPromptSlot?.(waiting ? server?.slot ?? null : null);
 }, [onPromptSlot, waiting, server?.slot, chat.id]);


 useEffect(() => {
 if (!waiting || !pulse?.alive || pulse.extension_changed_at > pulse.loaded_at || failedGeneration.current === pulse.generation) return;
 probe();
 // First probe may run before provider allocates a slot.
 const poll = setInterval(probe, WAIT_POLL_MS);
 return () => clearInterval(poll);
 }, [waiting, pulse?.alive, pulse?.generation, pulse?.loaded_at, pulse?.extension_changed_at]);

 const active = useActive();
 useEffect(() => {
 if (!active) return;
 ask('pulse');
 const tick = setInterval(() => setNow(Date.now()), TICK_MS);
 const poll = setInterval(() => ask('pulse'), POLL_MS);
 return () => { clearInterval(tick); clearInterval(poll); };
 }, [chat.id, active]);

 useEffect(() => {
 const off = socket.on((message: any) => {
 if (message.type!== 'pi_event' || message.chat_id!== chat.id) return;
 const ev = message.event;
 if (['agent_start', 'agent_end', 'vesper_process_exit'].includes(ev.type)) ask('pulse');
 if (ev.type === 'agent_end') probe();
 if (ev.type === 'message_update') setStreaming(true);
 if (['agent_start', 'tool_execution_end', 'agent_end'].includes(ev.type)) setStreaming(false);
 if (ev.type === 'entry_appended' && ev.entry?.type === 'usage' && ev.entry.kind === 'cache_warm') setWarmedAt(Date.parse(ev.entry.timestamp) || Date.now());
 });
 return off;
 }, [chat.id]);

 const written = Math.max(warmedAt,...chat.transcript.messages.filter(m => m.role === 'assistant').map(m => m.timestamp?? 0));
 const hasPulse =!!pulse ||!!written;

 // aunque no haya pulse, siempre mostramos estado real si está busy
 if (!hasPulse &&!chat.transcript.busy) return null;

 const model = chat.piState?.model;
 const busy = pulse?.busy || chat.transcript.busy || isBusy;
 const state = pulse? clockOf({...pulse, busy:!!busy }, model, written, now) : null;
 const left = state? leftLabel(state.left) : null;
 const context = tokenUse(chat.transcript.messages).context;
 const cost = state?.kind === 'cache'? coldCost(model, pulse!.cache_retention, context) : null;
 const fill = state?.span? state.left / state.span : 0;
 const down = server?.state === 'down' || server?.state === 'loading';
 const trail = cacheTrail(chat.transcript.messages as any);
 const broke = cacheBreak(trail);
 const cause = broke > 0? causeKey(cacheCauses(chat.transcript.messages as any)[broke]?? []) : 'elsewhere';
 const elapsed = realStatus.elapsedMs? formatElapsed(realStatus.elapsedMs) : null;

 // tono combinado: error > compilando > running > thinking > cache
 let tone = down? 'down' : 'warm';
 if (realStatus.state === 'error') tone = 'err';
 else if (realStatus.state === 'compiling') tone = 'compiling';
 else if (realStatus.state === 'running') tone = 'running';
 else if (realStatus.state === 'waiting_input') tone = 'waiting';
 else if (realStatus.state === 'thinking') tone = 'thinking';
 else if (state?.stale) tone = 'stale';
 else if (!left) tone = 'cold';
 else if (fill < 0.2) tone = 'low';

 const [reloading, setReloading] = useState(false);
 const apply = (type: 'reload' | 'kill') => { setReloading(true); chat.run({ type }).then(() => ask('pulse')).catch(() => {}).finally(() => setReloading(false)); };
 const reload = () => apply('reload');
 // Ends this chat's Pi; the next message starts a new one, with everything on disk as it is now.
 const restart = () => apply('kill');
 const keepWarm = () => chat.run({ type: 'preferences', change: { id: 'cache-warming', value: 'idle' } }).then(() => setWarming(true)).catch(() => {});

 const label = (() => {
 if (busy && waiting && server?.slot) return waitText(slotWait(server?.slot), eta);
 if (realStatus.state === 'running' && realStatus.activeTools > 0) {
 return `${realStatus.label} ${realStatus.activeToolNames[0]?? ''}`.trim() + (elapsed? ` · ${elapsed}` : '');
 }
 if (isBusy) return elapsed? `${realStatus.label} · ${elapsed}` : realStatus.label;
 if (left) return `${STATE_LABEL.ready} · ${left}`;
 return context? t('chat.pulse.cold_tokens', { tokens: short(context) }) : t('chat.pulse.cold');
 })();

 return (
 <HoverCard>
 <HoverCardTrigger>
 <Row as="span" gap={1} align="center" className={`vesper-composer-idle vesper-pulse is-${tone} is-${realStatus.state}`} aria-label={t('chat.pulse.title')} title={`${t('chat.pulse.title')} · ${realStatus.label}${elapsed? ` · ${elapsed}` : ''}${left? ` · cache ${left}` : ''}`}>
 <svg class="vesper-pulse-ring" viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">
 <circle cx="9" cy="9" r="7" class="vesper-pulse-track" />
 <circle cx="9" cy="9" r="7" class="vesper-pulse-fill" stroke-dasharray={RING} stroke-dashoffset={RING * (1 - (state? fill : isBusy? 0.85 : 1))} />
 </svg>
 {/* The ring itself identifies the pulse/cache state. PiStatusIndicator
      already draws the "ready" check: do not repeat it in this compact row. */}
 {isBusy ? <Spinner size={11} /> :
   realStatus.state !== 'ready' ? <Icon name={(STATE_ICON[realStatus.state] ?? 'warning') as any} size={12} /> : null}
 <span class="vesper-pulse-label">{label}</span>
 {realStatus.activeTools > 1 && <Badge variant="outline" className="vesper-pulse-tools">{realStatus.activeTools}</Badge>}
 </Row>
 </HoverCardTrigger>
 <HoverCardContent className="vesper-pulse-card vesper-pulse-card--real">
 <Stack gap={2}>
 <Stack gap={1}>
 <strong>Estado real de Pi</strong>
 <Row gap={1} align="center">
 <Badge variant={realStatus.state === 'error'? 'destructive' : realStatus.state === 'ready'? 'outline' : 'default'} className={`is-${realStatus.state}`}>
 <Icon name={(STATE_ICON[realStatus.state]?? 'check') as any} size={11} /> {realStatus.label}
 </Badge>
 {elapsed && <Badge variant="outline">{elapsed}</Badge>}
 {realStatus.isCompiling && <Badge variant="outline" className="is-compiling"><Icon name="hammer" size={11} /> compilando</Badge>}
 </Row>
 {realStatus.activeToolNames.length > 0 && (
 <Row gap={1} wrap>
 {realStatus.activeToolNames.map(n => (
 <Badge key={n} variant="outline" className="is-running"><Spinner size={9} /> {n}</Badge>
 ))}
 </Row>
 )}
 </Stack>

 <Stack gap={1}>
 <strong>{pulse?.born_at? t('chat.pulse.pi', { n: pulse.generation, time: clock(pulse.born_at) }) : t('chat.pulse.no_pi')}</strong>
 {state?.kind === 'cache' && (
 <span>
 {left? t('chat.pulse.cache_left', { tier: span(state.span), left })
 : t('chat.pulse.cache_cold', { tokens: short(context) }) + (cost!== null? ` (~$${cost.toFixed(2)})` : '')}
 </span>
 )}
 {server && server.state!== 'unknown' && (
 <span class={down? 'vesper-pulse-down' : undefined}>
 {t(`chat.pulse.server_${server.state}`, { provider: server.provider?? '', ms: server.ms?? 0 })}
 </span>
 )}
 {!!server?.slot?.cache && <span>{t('chat.pulse.cached', { pct: cachedPct(server.slot), tokens: short(server.slot.cache) })}</span>}
 </Stack>

 {trail.length > 1 && (
 <Stack gap={1}>
 <span class="vesper-pulse-trail-title">cache trail</span>
 <Row gap={0} className="vesper-pulse-trail" title={t('chat.pulse.trail_title')}>
 {trail.slice(-TRAIL).map((pct, i, shown) => (
 <span key={i} class={`vesper-pulse-trail-bar${i === broke - (trail.length - shown.length)? ' is-broken' : ''}`} style={{ height: `${Math.max(8, pct)}%` }} title={`${pct}%`} />
 ))}
 </Row>
 {broke > 0 && broke >= trail.length - TRAIL && <span class="vesper-pulse-stale">{t('chat.pulse.cache_broke', { ago: trail.length - broke, cause: t(`chat.pulse.cause_${cause}`) })}</span>}
 </Stack>
 )}

 <Stack gap={1}>
 <span>{pulse?.alive? t('chat.pulse.sleeps_in', { left: leftLabel((pulse?.sleep_at?? now) - now)?? '0s', idle: span(pulse?.idle_ms?? 0) }) : t('chat.pulse.asleep')}</span>
 {pulse?.alive && <span>{t('chat.pulse.loaded', { time: clock(pulse.loaded_at) })}</span>}
 {pulse && <span class={state?.stale? 'vesper-pulse-stale' : undefined}>{state?.stale? t('chat.pulse.stale', { time: clock(pulse.extension_changed_at) }) : t('chat.pulse.fresh')}</span>}
 {warming && <span>{t('chat.pulse.warm_on')}</span>}
 <Row gap={1} wrap>
 <Button size="xs" variant={state?.stale ? 'primary' : 'ghost'} disabled={!!busy || reloading} title={t('chat.pulse.reload_about')} onClick={reload}>{reloading ? <Spinner size={11} /> : <Icon name="rotate-right" size={12} />} {t('chat.pulse.reload')}</Button>
 {pulse?.alive && <Button size="xs" variant="ghost" disabled={(!!busy && !state?.stale) || reloading} title={t('chat.pulse.restart_about')} onClick={restart}><Icon name="refresh" size={12} /> {t('chat.pulse.restart')}</Button>}
 {pulse?.alive && <Button size="xs" variant="ghost" onClick={() => ask('touch')}>{t('chat.pulse.keep_awake')}</Button>}
 {pulse?.alive && <Button size="xs" variant="ghost" onClick={probe}>{t('chat.pulse.check_server')}</Button>}
 {state?.kind === 'cache' &&!warming && <Button size="xs" variant="ghost" onClick={keepWarm}>{t('chat.pulse.keep_warm')}</Button>}
 </Row>
 </Stack>
 </Stack>
 </HoverCardContent>
 </HoverCard>
 );
}
