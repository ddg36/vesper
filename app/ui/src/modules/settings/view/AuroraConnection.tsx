// Native MCP and the paired browser extension have independent lifecycles.
import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { onEvent } from '../../../events';
import { errorText, t } from '../../../i18n';

interface Diagnostics {
  mcp: { status: 'disabled' | 'connected' | 'unavailable'; tool_count: number };
  extension: { status: 'connected' | 'disconnected' };
}
interface BrowserCheck {
  status: 'ready' | 'aurora_not_available' | 'unverified';
  workspace_tabs?: number;
}
interface CdpCheck { status: 'connected' | 'disconnected' | 'unverified' | 'aurora_not_available' }

function StateLine({ label, detail }: { label: string; detail: string }) {
  return <Row gap={2} justify="between" align="center" className="vesper-aurora-link-line">
    <span>{label}</span>
    <strong>{detail}</strong>
  </Row>;
}

export function AuroraConnection() {
  const [state, setState] = useState<Diagnostics | null>(null);
  const [browser, setBrowser] = useState<BrowserCheck | null>(null);
  const [cdp, setCdp] = useState<CdpCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkingCdp, setCheckingCdp] = useState(false);

  const refresh = () => {
    setLoading(true);
    setError(null);
    setBrowser(null); // a previously tested browser may have disconnected
    setCdp(null);
    api<Diagnostics>('/mcp/aurora/diagnostics')
      .then(setState, e => { setState(null); setError(errorText(e?.code ?? String(e))); })
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    refresh();
    return onEvent(e => { if (e.type === 'mcp_changed') refresh(); });
  }, []);

  const checkBrowser = () => {
    setChecking(true);
    setBrowser(null);
    api<BrowserCheck>('/mcp/aurora/browser-check')
      .then(setBrowser, e => setError(errorText(e?.code ?? String(e))))
      .finally(() => setChecking(false));
  };
  const checkCdp = () => {
    setCheckingCdp(true);
    setCdp(null);
    api<CdpCheck>('/mcp/aurora/cdp-check')
      .then(value => {
        if (!value || !['connected', 'disconnected', 'unverified', 'aurora_not_available'].includes(value.status)) {
          setError(t('settings.aurora_rules.backend_upgrade'));
          return;
        }
        setError(null);
        setCdp(value);
      }, e => setError(errorText(e?.code ?? String(e))))
      .finally(() => setCheckingCdp(false));
  };
  const checked = browser?.status === 'ready'
    ? t('settings.aurora_connection.browser_ready', { count: browser.workspace_tabs ?? 0 })
    : browser ? t('settings.aurora_connection.browser_' + browser.status)
    : t('settings.aurora_connection.browser_not_checked');

  return <Card size="sm">
    <CardHeader><CardTitle>{t('settings.aurora_connection.title')}</CardTitle></CardHeader>
    <CardContent>
      <Stack gap={2}>
        <TypographyMuted>{t('settings.aurora_connection.intro')}</TypographyMuted>
        {state ? <>
          <StateLine label={t('settings.aurora_connection.mcp')}
            detail={t('settings.aurora_connection.mcp_' + state.mcp.status)} />
          <TypographyMuted>{t('settings.aurora_connection.native_tools', { count: state.mcp.tool_count })}</TypographyMuted>
          <StateLine label={t('settings.aurora_connection.extension')}
            detail={t('settings.integrations.extension_' + state.extension.status)} />
          <StateLine label={t('settings.aurora_connection.cdp')}
            detail={t('settings.aurora_connection.cdp_' + (cdp?.status ?? 'not_checked'))} />
          <Row gap={2}>
            <Button size="sm" variant="ghost" icon="globe" disabled={checkingCdp || loading || state.extension.status !== 'connected'}
              onClick={checkCdp}>{t('settings.aurora_connection.check_cdp')}</Button>
          </Row>
          <StateLine label={t('settings.aurora_connection.browser')} detail={checked} />
          <Row gap={2}>
            <Button size="sm" variant="ghost" icon="globe" disabled={checking || loading || state.extension.status !== 'connected'}
              onClick={checkBrowser}>
              {t('settings.aurora_connection.check_browser')}
            </Button>
          </Row>
        </> : <TypographyMuted>{error || t('settings.aurora_loading')}</TypographyMuted>}
        {error && state && <TypographyMuted>{error}</TypographyMuted>}
        <Row><Button size="sm" variant="ghost" icon="refresh" disabled={loading}
          onClick={refresh}>{t('settings.audit_refresh')}</Button></Row>
      </Stack>
    </CardContent>
  </Card>;
}
