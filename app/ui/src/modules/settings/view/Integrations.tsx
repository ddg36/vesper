import { useEffect, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { TypographyInlineCode } from '/ui/components/basics/typography/Typography.tsx';
import { useDevices } from '../scripts/devices';
import { errorText } from '../../../i18n';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { useActive } from '../../../activity';
import { t } from '../../../i18n';

export function Integrations() {
  const active = useActive();
  const [connected, setConnected] = useState<boolean | null>(null);
  const { devices, code, error, newCode, revoke } = useDevices();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const validCode = code && code.expires_at > now ? code : null;
  const extensions = devices?.filter(device => device.client === 'extension');
  useEffect(() => {
    if (!code) return;
    setCopyState('idle');
    setNow(Date.now());
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, code.expires_at - Date.now()));
    return () => clearTimeout(timer);
  }, [code]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      api<{ aurora_hub: boolean }>('/integrations/extension').then(value => {
        if (!cancelled) setConnected(value.aurora_hub);
      }, () => { if (!cancelled) setConnected(null); });
    };
    refresh();
    const timer = setInterval(refresh, 5000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [active]);

  return <Card size="sm">
    <CardHeader><Row gap={2} align="center" wrap>
      <CardTitle>{t('settings.integrations.extension_path')}</CardTitle>
      <Badge variant={connected ? 'secondary' : 'outline'}>{t(connected === null
        ? 'settings.integrations.extension_unknown'
        : connected ? 'settings.integrations.extension_connected' : 'settings.integrations.extension_disconnected')}</Badge>
    </Row></CardHeader>
    <CardContent><Stack gap={2}>
      <TypographyMuted>{t('settings.integrations.extension_pair_help')}</TypographyMuted>
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      <Row gap={2} wrap align="center">
        <Button variant="primary" icon="link" disabled={busy} onClick={() => {
          setBusy(true); void newCode('extension').finally(() => setBusy(false));
        }}>{t('settings.integrations.extension_generate')}</Button>
        {validCode && <Button icon="copy" variant="outline" onClick={() => {
          void navigator.clipboard.writeText(validCode.code).then(() => setCopyState('copied'), () => setCopyState('error'));
        }}>{t(copyState === 'copied' ? 'settings.integrations.extension_copied' : 'settings.integrations.extension_copy')}</Button>}
      </Row>
      {validCode && <Alert tone="ok" icon="link">
        <TypographyInlineCode>{validCode.code}</TypographyInlineCode>{' '}
        {t('devices.code_help', { time: new Date(validCode.expires_at).toLocaleTimeString() })}
      </Alert>}
      {copyState === 'error' && <TypographyMuted>{t('settings.integrations.extension_copy_error')}</TypographyMuted>}
      {extensions?.length === 0 && <TypographyMuted>{t('devices.none')}</TypographyMuted>}
      {extensions?.map(device => <Item key={device.id}>
        <ItemContent>
          <ItemTitle>{device.label || t('settings.integrations.extension_path')}</ItemTitle>
          <ItemDescription>{t('devices.last_used', { time: new Date(device.last_used_at).toLocaleString() })}</ItemDescription>
        </ItemContent>
        <ItemActions><Button size="sm" variant="ghost" onClick={() => revoke(device.id)}>{t('devices.revoke')}</Button></ItemActions>
      </Item>)}
      <TypographyMuted>{t('settings.integrations.extension_install_help')}</TypographyMuted>
    </Stack></CardContent>
  </Card>;
}
