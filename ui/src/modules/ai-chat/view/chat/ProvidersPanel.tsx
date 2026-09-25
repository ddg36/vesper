// Log in to AI providers through Pi's native login (vesper Pi extension,
// action `auth`). Keys are typed into a Pi dialog and stay inside Pi.
import { useEffect, useState } from 'preact/hooks';
import { TypographyLink } from '/ui/components/basics/typography/Typography.tsx';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Item, ItemActions, ItemContent, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { t } from '../../../../i18n';
import type { Chat } from '../../scripts/chat/useChat';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function ProvidersPanel({ chat, onClose, onChanged }: { chat: Chat; onClose: () => void; onChanged: () => void }) {
  const [providers, setProviders] = useState<any[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => setProviders((await chat.run({ type: 'auth', operation: 'list' })).providers);
  useEffect(() => { load().catch(() => setProviders([])); }, []);

  const act = async (command: Record<string, unknown>) => {
    setBusy(true);
    try {
      setProviders((await chat.run({ type: 'auth', ...command })).providers);
      onChanged();
    } catch { /* shown by chat.error */ } finally {
      setBusy(false);
    }
  };

  let authEvent: any = null;
  try { authEvent = JSON.parse(chat.status['vesper-auth-event'] ?? 'null'); } catch { /* not JSON */ }
  const stored = providers?.filter(p => p.stored) ?? [];
  const others = providers?.filter(p => !p.stored) ?? [];

  return (
    <DialogContent open onOpenChange={onClose} className="vesper-providers">
      <DialogHeader><DialogTitle>{t('providers.title')}</DialogTitle></DialogHeader>
      {busy && authEvent?.type === 'auth_url' && (
        <Alert tone="warn" icon="link">
          {authEvent.instructions ?? t('providers.open_link')} <TypographyLink href={authEvent.url}>{authEvent.url}</TypographyLink>
        </Alert>
      )}
      {busy && authEvent?.type === 'device_code' && (
        <Alert tone="warn" icon="link">
          {t('providers.device_code', { code: authEvent.userCode })} <TypographyLink href={authEvent.verificationUri}>{authEvent.verificationUri}</TypographyLink>
        </Alert>
      )}
      {busy && (
        <Alert tone="ok" icon="clock" onDismiss={() => chat.run({ type: 'auth-cancel' })}>
          <Spinner size={12} /> {t('providers.waiting')}
        </Alert>
      )}
      {!providers ? <Spinner /> : (
        <Stack gap={0} className="vesper-providers-list">
          {[...stored, ...others].map(p => (
            <Item key={p.id}>
              <ItemContent>
                <ItemTitle>{p.name} {p.stored && <Badge variant="green">{t('providers.connected')}</Badge>}</ItemTitle>
              </ItemContent>
              <ItemActions>
                {p.stored ? (
                  <Button size="sm" disabled={busy} onClick={() => act({ operation: 'logout', provider: p.id })}>{t('providers.logout')}</Button>
                ) : (
                  <>
                    {p.apiKey && <Button size="sm" disabled={busy} onClick={() => act({ operation: 'login', provider: p.id, authType: 'api_key' })}>{t('providers.api_key')}</Button>}
                    {p.oauth && <Button size="sm" disabled={busy} onClick={() => act({ operation: 'login', provider: p.id, authType: 'oauth' })}>{t('providers.oauth')}</Button>}
                  </>
                )}
              </ItemActions>
            </Item>
          ))}
        </Stack>
      )}
    </DialogContent>
  );
}
