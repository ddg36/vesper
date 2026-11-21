// Connected clients: a one-time code to pair a new one, the paired ones
// with when they were last used, and a way to disconnect each.
import { useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyHeader, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../i18n';
import { useDevices } from '../scripts/devices';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

const CLIENTS = ['extension', 'vscode', 'mcp', 'mobile'];
const MOBILE_CAPABILITIES = ['chat.read', 'chat.create', 'chat.stream', 'chat.send',
  'comfyui.status', 'comfyui.results', 'events.read'];

export function Devices() {
  const { devices, capabilities, code, error, newCode, revoke, setCapability } = useDevices();
  const [client, setClient] = useState('extension');
  return (
    <Stack as="section" gap={3}>
      <TypographyMuted>{t('devices.intro')}</TypographyMuted>
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      <Row gap={3}>
        <NativeSelect value={client} aria-label={t('devices.client')} onChange={(e: any) => setClient(e.currentTarget.value)}>
          {CLIENTS.map(c => <option key={c} value={c}>{t(`devices.client_${c}`)}</option>)}
        </NativeSelect>
        <Button variant="primary" onClick={() => newCode(client)}>{t('devices.new_code')}</Button>
      </Row>
      {code && (
        <Alert tone="ok" icon="link">
          {t('devices.code_help', { time: new Date(code.expires_at).toLocaleTimeString() })} <span class="vesper-devices-code"><TypographyInlineCode>{code.code}</TypographyInlineCode></span>
        </Alert>
      )}
      {devices?.length === 0 && <Empty><EmptyHeader><EmptyTitle>{t('devices.none')}</EmptyTitle></EmptyHeader></Empty>}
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
                  return <Button key={cap} size="sm" variant={enabled ? 'green' : 'outline'}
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
