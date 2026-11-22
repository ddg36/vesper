import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../i18n';
import { useDevices } from '../scripts/devices';

const MOBILE_CAPABILITIES = ['chat.read', 'chat.create', 'chat.stream', 'chat.send',
  'comfyui.status', 'comfyui.results', 'events.read'];

export function Devices() {
  const { devices, capabilities, error, revoke, setCapability } = useDevices();
  return (
    <Stack as="section" gap={2}>
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      {!devices && !error && <TypographyMuted>{t('common.loading')}</TypographyMuted>}
      {devices?.length === 0 && <TypographyMuted>{t('devices.none')}</TypographyMuted>}
      {devices?.map(d => (
        <Item key={d.id}>
          <ItemContent>
            <ItemTitle><Badge variant="outline">{t(`devices.client_${d.client}`)}</Badge> {d.label}</ItemTitle>
            <ItemDescription>{t('devices.last_used', { time: new Date(d.last_used_at).toLocaleString() })}</ItemDescription>
            {d.client === 'mobile' && <Stack gap={1}>
              <TypographyMuted>{t('devices.capabilities')}</TypographyMuted>
              <Row gap={1} wrap>
                {MOBILE_CAPABILITIES.map(cap => {
                  const enabled = (capabilities[d.id] ?? []).includes(cap);
                  return <Button key={cap} size="sm" variant={enabled ? 'green' : 'outline'} aria-pressed={enabled}
                    onClick={() => setCapability(d.id, cap, !enabled)}>
                    {t(`devices.cap_${cap.replace('.', '_')}`)}
                  </Button>;
                })}
              </Row>
            </Stack>}
          </ItemContent>
          <ItemActions><Button size="sm" variant="ghost" onClick={() => revoke(d.id)}>{t('devices.revoke')}</Button></ItemActions>
        </Item>
      ))}
    </Stack>
  );
}
