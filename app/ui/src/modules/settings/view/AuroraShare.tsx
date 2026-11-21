// Aurora's gateway is a separate service from Vesper's own MCP endpoint.
// Opening its onboarding page does not forward either service's credentials.
import { useState } from 'preact/hooks';
import type { JSX } from 'preact';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../i18n';

function gatewayOrigin(address: string): string {
  const url = new URL(address.trim());
  if (url.protocol !== 'https:' || url.username || url.password ||
      !['/', '/connect'].includes(url.pathname) || url.search || url.hash) throw new Error('Invalid gateway origin');
  return url.origin;
}

export function AuroraShare() {
  const [address, setAddress] = useState('');
  const [error, setError] = useState(false);
  const open = () => {
    try {
      window.open(`${gatewayOrigin(address)}/connect`, '_blank', 'noopener,noreferrer');
      setError(false);
    } catch {
      setError(true);
    }
  };
  return <Card size="sm">
    <CardHeader><CardTitle>{t('mcp.aurora_share_title')}</CardTitle></CardHeader>
    <CardContent><Stack gap={2}>
      <TypographyMuted>{t('mcp.aurora_share_intro')}</TypographyMuted>
      <Input type="url" value={address} aria-label={t('mcp.aurora_share_address')}
        placeholder={t('mcp.aurora_share_placeholder')} autoComplete="off"
        invalid={error} onInput={(event: JSX.TargetedEvent<HTMLInputElement, Event>) => { setAddress(event.currentTarget.value); setError(false); }} />
      {error && <Alert tone="err" icon="warning">{t('mcp.aurora_share_invalid')}</Alert>}
      <Alert tone="warn" icon="warning">{t('mcp.aurora_share_identity_unverified')}</Alert>
      <TypographyMuted>{t('mcp.aurora_share_security')}</TypographyMuted>
      <Row><Button size="sm" icon="link" onClick={open} disabled={!address.trim()}>{t('mcp.aurora_share_open')}</Button></Row>
    </Stack></CardContent>
  </Card>;
}
