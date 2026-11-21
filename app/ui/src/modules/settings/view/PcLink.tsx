// The phone's link to a PC: the AI side (chat, Pi, images, ComfyUI, the permission gate) runs there, the rest stays
// on the phone. Enter a one-time code created in PC Devices; credentials stay in Rust.
import { useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../i18n';
import { usePcLink } from '../scripts/pclink';

export function PcLink() {
  const { status, error, busy, link, unlink } = usePcLink();
  const [url, setUrl] = useState('');
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const ready = status !== null && status.enabled !== false && !!url.trim() && !!code.trim() && !busy;
  return (
    <Stack as="section" gap={3}>
      <TypographyMuted>{t('pclink.intro')}</TypographyMuted>
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      {status?.revocation_pending && <Alert tone="warn" icon="warning">{t('pclink.revocation_pending')}</Alert>}
      {status?.enabled === false ? (
        <Alert tone="warn" icon="warning">{t('pclink.disabled')}</Alert>
      ) : status?.linked ? (
        <Stack gap={2}>
          <Row gap={2} wrap>
            <Badge variant="outline">{status.url}</Badge>
            <Badge variant={status.reachable && status.signed_in ? 'green' : 'red'}>
              {!status.reachable ? t('pclink.down') : status.signed_in ? t('pclink.up', { user: status.pc_user ?? '' }) : t('pclink.signed_out')}
            </Badge>
          </Row>
          <Row gap={2}><Button variant="outline" onClick={unlink}>{t('pclink.unlink')}</Button></Row>
        </Stack>
      ) : (
        <Stack gap={2}>
          <Input value={url} placeholder={t('pclink.url')} aria-label={t('pclink.url')} autocapitalize="off" inputMode="url"
            onInput={(e: any) => setUrl(e.currentTarget.value)} />
          <Input value={code} placeholder={t('pclink.code')} aria-label={t('pclink.code')} autocapitalize="characters"
            onInput={(e: any) => setCode(e.currentTarget.value)} />
          <Input value={label} placeholder={t('pclink.label')} aria-label={t('pclink.label')}
            onInput={(e: any) => setLabel(e.currentTarget.value)} />
          <Row gap={2}><Button variant="primary" disabled={!ready} onClick={() => link(url, code, label)}>{t('pclink.link')}</Button></Row>
        </Stack>
      )}
    </Stack>
  );
}
