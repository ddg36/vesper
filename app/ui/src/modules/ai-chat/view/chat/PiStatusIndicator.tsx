// One compact control for Pi activity and the last measured model context.
// Context tokens come from Pi's last completed usage report, not from a timer;
// model contextWindow is a ceiling, not a promise of usable prompt space.
import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { t } from '../../../../i18n';
import type { Chat } from '../../scripts/chat/useChat';
import { tokenUse } from '../../scripts/chat/transcript';
import { contextSnapshot } from '../../scripts/chat/contextStatus';
import { derivePiStatus, formatElapsed } from '../../scripts/chat/piStatus';

const CIRCUMFERENCE = 2 * Math.PI * 7;
const tokens = (n: number | null) => n === null ? '—' : n.toLocaleString();
// Compact display, including million-token windows ("1M", not "1000k").
const compact = (n: number) => n >= 1_000_000
  ? `${Number((n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1))}M`
  : n >= 1000 ? `${Number((n / 1000).toFixed(n % 1000 === 0 ? 0 : 1))}k` : String(n);

export function PiStatusIndicator({ chat, dialogs = [] }: { chat: Chat; dialogs?: any[] }) {
  const [, refresh] = useState(0);
  const working = chat.transcript.busy;
  useEffect(() => {
    if (!working) return;
    const id = setInterval(() => refresh(n => n + 1), 1000);
    return () => clearInterval(id);
  }, [working, chat.transcript.startedAt]);

  const real = derivePiStatus(chat.transcript, dialogs, chat.piState);
  // A freshly opened/failed lane is not "ready" until its state arrives.
  const state = chat.piState ? real.state : 'offline';
  const busy = state !== 'ready' && state !== 'error' && state !== 'offline';
  const model = chat.piState?.model;
  const usage = tokenUse(chat.transcript.messages);
  const snap = contextSnapshot(usage.context, model?.contextWindow);
  const ratio = snap.percent === null ? 0 : Math.max(0, Math.min(1, snap.percent / 100));
  const level = snap.percent === null ? 'unknown' : snap.percent >= 95 ? 'critical' : snap.percent >= 80 ? 'tight' : 'ok';
  const status = state === 'offline' ? t('chat.status_context.offline') : real.label;
  const elapsed = state !== 'offline' && real.elapsedMs ? formatElapsed(real.elapsedMs) : null;
  const measurement = snap.used === null ? '—'
    : snap.capacity === null ? compact(snap.used)
    : `${compact(snap.used)}/${compact(snap.capacity)}`;
  const title = `${t('chat.status_context.pi')}: ${status} · ${t('chat.status_context.title')}: ${measurement}${snap.percent !== null ? ` (${snap.percent}%)` : ''}`;

  return (
    <Popover className="vesper-status-context">
      <PopoverTrigger>
        <Button size="sm" variant="ghost" className={`vesper-status-context-trigger is-${state} is-context-${level}`}
          title={title} aria-label={title}>
          <span className={`vesper-status-context-led is-${state}`} aria-hidden="true" />
          <svg viewBox="0 0 18 18" width="18" height="18" className="vesper-status-context-ring" aria-hidden="true">
            <circle cx="9" cy="9" r="7" className="vesper-status-context-track" />
            {snap.percent !== null && (
              <circle cx="9" cy="9" r="7" className="vesper-status-context-fill"
                strokeDasharray={CIRCUMFERENCE}
                strokeDashoffset={CIRCUMFERENCE * (1 - ratio)} />
            )}
          </svg>
          <span className="vesper-status-context-amount"><strong>{measurement}</strong></span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="vesper-status-context-card">
        <Stack gap={2}>
          <strong>{t('chat.status_context.title')}</strong>
          <Row gap={2} align="center">
            <span className={`vesper-status-context-led is-${state}`} aria-hidden="true" />
            <span>{t('chat.status_context.pi')}: {status}</span>
            {elapsed && <span className="vesper-status-context-muted">{elapsed}</span>}
          </Row>
          <div className="vesper-status-context-model">
            {model ? `${model.name ?? model.id} · ${model.provider}` : t('chat.status_context.no_model')}
          </div>
          {real.activeToolNames.length > 0 && <div className="vesper-status-context-muted">
            {t('chat.status_context.tools')}: {real.activeToolNames.join(', ')}
          </div>}
          <div className="vesper-status-context-divider" />
          <Row justify="between" gap={3}>
            <span>{t('chat.status_context.used')}</span>
            <strong>{tokens(snap.used)}</strong>
          </Row>
          <Row justify="between" gap={3}>
            <span>{t('chat.status_context.remaining')}</span>
            <strong>{snap.remaining === null ? '—' : '≈' + tokens(snap.remaining)}</strong>
          </Row>
          <Row justify="between" gap={3}>
            <span>{t('chat.status_context.capacity')}</span>
            <strong>{tokens(snap.capacity)}</strong>
          </Row>
          {snap.percent !== null && (
            <div className="vesper-status-context-progress" role="progressbar"
              aria-label={t('chat.status_context.used')} aria-valuenow={Math.min(100, snap.percent)}
              aria-valuemin={0} aria-valuemax={100}>
              <span style={{ width: `${Math.min(100, snap.percent)}%` }} className={`is-${level}`} />
            </div>
          )}
          <small className="vesper-status-context-muted">
            {snap.used === null ? t('chat.status_context.no_usage') : t('chat.status_context.last_usage')}
          </small>
        </Stack>
      </PopoverContent>
    </Popover>
  );
}
