// Shows Codex subscription allowance next to Pi's context indicator.
// These windows are account-level percentages, never inferred from Pi tokens.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../../../../api';
import { useActive } from '../../../../activity';
import { currentLang, t } from '../../../../i18n';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { quotaLevel, quotaPercent, validQuota, type CodexQuotaSnapshot, type CodexQuotaWindow } from '../../scripts/chat/codexQuota.ts';
import type { Chat } from '../../scripts/chat/useChat';

const POLL_MS = 180_000;
const MIN_REFRESH_MS = 25_000;
const date = (unixSeconds: number | null) => {
  if (!unixSeconds) return '—';
  return new Date(unixSeconds * 1000).toLocaleString(currentLang() === 'es' ? 'es-PE' : 'en-US', {
    dateStyle: 'medium', timeStyle: 'short',
  });
};

function QuotaWindow({ label, window }: { label: string; window: CodexQuotaWindow | null }) {
  const remaining = window?.remainingPercent ?? null;
  const level = quotaLevel(remaining);
  return (
    <Stack gap={1} className={`vesper-codex-quota-window is-${level}`}>
      <Row justify="between" align="center" gap={2}>
        <strong>{label}</strong>
        <strong className="vesper-codex-quota-value">{quotaPercent(remaining)} {t('chat.codex_quota.free')}</strong>
      </Row>
      <div className="vesper-codex-quota-progress" role="progressbar"
        aria-label={`${label}: ${t('chat.codex_quota.free')}`}
        aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={remaining === null ? undefined : Math.round(remaining)}>
        {remaining !== null && <span style={{ width: `${remaining}%` }} />}
      </div>
      <Row justify="between" gap={2} className="vesper-codex-quota-detail">
        <span>{window ? `${quotaPercent(window.usedPercent)} ${t('chat.codex_quota.used')}` : t('chat.codex_quota.unknown')}</span>
        <span title={window?.resetsAt ? date(window.resetsAt) : undefined}>
          {t('chat.codex_quota.reset')}: {date(window?.resetsAt ?? null)}
        </span>
      </Row>
    </Stack>
  );
}

export function CodexQuotaIndicator({ chat }: { chat: Chat }) {
  const active = useActive();
  const codex = chat.piState?.model?.provider === 'openai-codex';
  const [quota, setQuota] = useState<CodexQuotaSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const refresh = useRef<() => void>(() => {});

  useEffect(() => {
    if (!active || !codex) {
      refresh.current = () => {};
      return;
    }
    let alive = true;
    let inFlight = false;
    let lastAttempt = 0;
    const load = async (forced = false) => {
      if (!alive || inFlight || (!forced && Date.now() - lastAttempt < MIN_REFRESH_MS)) return;
      inFlight = true;
      lastAttempt = Date.now();
      setLoading(true);
      try {
        const response = await api<unknown>('/ai-chat/codex-usage' + (forced ? '?refresh=true' : ''));
        const normalized = validQuota(response);
        if (!normalized) throw new Error('missing quota windows');
        if (!alive) return;
        setQuota(normalized);
        setError(false);
      } catch {
        if (!alive) return;
        // Never present an old snapshot as a fresh allowance.
        setQuota(null);
        setError(true);
      } finally {
        inFlight = false;
        if (alive) setLoading(false);
      }
    };
    refresh.current = () => { void load(true); };
    void load();
    const poll = window.setInterval(() => {
      if (!document.hidden) void load();
    }, POLL_MS);
    const onFocus = () => { if (!document.hidden) void load(); };
    window.addEventListener('focus', onFocus);
    return () => {
      alive = false;
      window.clearInterval(poll);
      window.removeEventListener('focus', onFocus);
      refresh.current = () => {};
    };
  }, [active, codex]);

  if (!codex) return null;
  const first = quota?.primary?.remainingPercent ?? null;
  const second = quota?.secondary?.remainingPercent ?? null;
  const blocked = quota?.ordinaryUsageAllowed === false;
  const level = blocked ? 'critical' : quotaLevel(first === null ? second : second === null ? first : Math.min(first, second));
  const title = blocked ? t('chat.codex_quota.blocked') :
    `${t('chat.codex_quota.title')}: 5h ${quotaPercent(first)} · 7d ${quotaPercent(second)} ${t('chat.codex_quota.free')}`;

  return (
    <Popover className="vesper-codex-quota">
      <PopoverTrigger>
        <Button type="button" size="sm" variant="ghost"
          className={`vesper-codex-quota-trigger is-${level}`}
          title={title} aria-label={title}>
          {loading && !quota ? <Spinner size={12} /> : <Icon name="gauge" size={13} />}
          <span className="vesper-codex-quota-main">
            <span>5h <strong>{quotaPercent(first)}</strong></span>
            <span className="vesper-codex-quota-separator">·</span>
            <span>7d <strong>{quotaPercent(second)}</strong></span>
          </span>
          {blocked && <Icon name="alert-triangle" size={13} />}
          {error && <Icon name="circle-alert" size={12} />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="vesper-codex-quota-card">
        <Stack gap={3}>
          <Row align="center" justify="between" gap={2}>
            <strong>{t('chat.codex_quota.title')}</strong>
            <Button size="xs" iconOnly icon="refresh" variant="ghost" disabled={loading}
              title={t('chat.codex_quota.refresh')} aria-label={t('chat.codex_quota.refresh')}
              onClick={() => refresh.current()} />
          </Row>
          {quota ? (
            <>
              {blocked && <span className="vesper-codex-quota-warning">{t('chat.codex_quota.blocked')}</span>}
              <QuotaWindow label={t('chat.codex_quota.five_hours')} window={quota.primary} />
              <QuotaWindow label={t('chat.codex_quota.weekly')} window={quota.secondary} />
              <small className="vesper-codex-quota-muted">
                {t('chat.codex_quota.updated')}: {date(quota.fetchedAt)}
              </small>
            </>
          ) : (
            <span className="vesper-codex-quota-muted">
              {loading ? t('chat.codex_quota.loading') : error ? t('chat.codex_quota.unavailable') : t('chat.codex_quota.unknown')}
            </span>
          )}
          <small className="vesper-codex-quota-muted">{t('chat.codex_quota.explainer')}</small>
        </Stack>
      </PopoverContent>
    </Popover>
  );
}
