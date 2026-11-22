// About reads the installed binary's version from Rust, never a UI constant.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { AppPort } from './AppPort';
import { api } from '../../../api';
import { errorText, t } from '../../../i18n';

type AppInfo = { version: string; os: string; arch: string };

export function About() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    setLoading(true);
    setError('');
    try { setInfo(await api<AppInfo>('/app-info')); }
    catch (e) { setInfo(null); setError(errorText(e)); }
    finally { setLoading(false); }
  };

  useEffect(() => { void refresh(); }, []);

  return <Stack gap={3}>
    <Card size="sm">
      <CardHeader><CardTitle>Vesper</CardTitle></CardHeader>
      <CardContent><Stack gap={3}>
        <Row gap={2} wrap align="center">
          <TypographyMuted>{t('about.version')}</TypographyMuted>
          {info && <Badge variant="outline">{info.version}</Badge>}
          {!info && !error && <TypographyMuted>…</TypographyMuted>}
        </Row>
        {info && <Row gap={2} wrap align="center">
          <TypographyMuted>{t('about.platform')}</TypographyMuted>
          <span>{info.os} · {info.arch}</span>
        </Row>}
        <AppPort summary />
        <TypographyMuted>{t('about.source')}</TypographyMuted>
        <Row><Button size="sm" variant="outline" icon="refresh" disabled={loading} onClick={() => void refresh()}>{t('about.refresh')}</Button></Row>
        {error && <Alert tone="err">{error}</Alert>}
      </Stack></CardContent>
    </Card>
  </Stack>;
}
