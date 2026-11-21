import { useEffect, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { useActive } from '../../../activity';
import { t } from '../../../i18n';

export function Integrations() {
  const active = useActive();
  const [connected, setConnected] = useState<boolean | null>(null);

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
      <TypographyMuted>{t('settings.integrations.extension_install_help')}</TypographyMuted>
      <TypographyMuted>{t('settings.integrations.extension_pair_help')}</TypographyMuted>
    </Stack></CardContent>
  </Card>;
}
