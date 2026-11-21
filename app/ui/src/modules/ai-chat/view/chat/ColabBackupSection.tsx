import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted, TypographySmall } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import type { Chat } from '../../scripts/chat/useChat';

type BackupState = {
  configured: boolean; registered: boolean; endpoint: string | null;
  modelId: string | null; state: 'not_configured' | 'offline' | 'online' | 'requires_key' | 'invalid_model';
  httpStatus?: number;
};

export function ColabBackupSection({ chat, onChanged }: { chat: Chat; onChanged: () => void }) {
  const [backup, setBackup] = useState<BackupState | null>(null);
  const [endpoint, setEndpoint] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const command = (task: string, extra: Record<string, unknown> = {}): Promise<BackupState> =>
    chat.run({ type: 'provider', operation: 'colab-backup', task, ...extra }) as Promise<BackupState>;

  useEffect(() => {
    void command('status').then(result => {
      setBackup(result); setEndpoint(result.endpoint ?? '');
    }, () => setError(t('providers.colab_unavailable')));
  }, []);

  const act = async (task: string) => {
    setBusy(true); setError(null);
    try {
      if (task === 'save' && backup?.registered && backup.endpoint !== endpoint.trim()) {
        throw new Error(t('providers.colab_deactivate_first'));
      }
      const result = await command(task, task === 'save' ? { endpoint: endpoint.trim() } : {});
      setBackup(result); setEndpoint(result.endpoint ?? '');
      if (task === 'activate' || task === 'deactivate') onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('providers.colab_unavailable'));
    } finally { setBusy(false); }
  };

  const useModel = async () => {
    if (!backup?.registered || backup.state !== 'online' || !backup.modelId) return;
    setBusy(true); setError(null);
    try {
      await chat.run({ type: 'set_model', provider: 'colab-backup', modelId: backup.modelId });
      await chat.refreshState();
      onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : t('providers.colab_unavailable')); }
    finally { setBusy(false); }
  };

  const login = async () => {
    setBusy(true); setError(null);
    try {
      await chat.run({ type: 'auth', operation: 'login', provider: 'colab-backup', authType: 'api_key' });
      const result = await command('test');
      setBackup(result); onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : t('providers.colab_unavailable')); }
    finally { setBusy(false); }
  };

  const status = backup?.state === 'online' ? t('providers.colab_online')
    : backup?.state === 'requires_key' ? t('providers.colab_auth_required')
    : backup?.state === 'invalid_model' ? t('providers.colab_wrong_model')
    : backup?.configured ? t('providers.colab_offline')
    : t('providers.colab_not_configured');

  return <Stack gap={2} className="vesper-colab-backup">
    <Item variant="outline">
      <ItemMedia icon="cloud" />
      <ItemContent>
        <ItemTitle>{t('providers.colab_title')}</ItemTitle>
        <ItemDescription>{t('providers.colab_description')}</ItemDescription>
      </ItemContent>
    </Item>
    <TypographySmall>{t('providers.colab_endpoint')}</TypographySmall>
    <Input type="url" value={endpoint} onInput={(event: any) => setEndpoint(event.currentTarget.value)}
      placeholder="https://tu-servidor-autenticado/v1" aria-label={t('providers.colab_endpoint')} disabled={busy} />
    <TypographyMuted>{t('providers.colab_security')}</TypographyMuted>
    <Row gap={2} wrap>
      <Button size="sm" variant="outline" disabled={busy || !endpoint.trim()} onClick={() => void act('save')}>{t('providers.colab_save')}</Button>
      <Button size="sm" variant="outline" disabled={busy || !backup?.configured} onClick={() => void act('test')}>{t('providers.colab_test')}</Button>
      {!backup?.registered
        ? <Button size="sm" disabled={busy || !backup?.configured} onClick={() => void act('activate')}>{t('providers.colab_activate')}</Button>
        : <Button size="sm" variant="outline" disabled={busy} onClick={() => void act('deactivate')}>{t('providers.colab_deactivate')}</Button>}
    </Row>
    <TypographySmall>{t('providers.colab_status')}: {status}{backup?.httpStatus ? ` (HTTP ${backup.httpStatus})` : ''}</TypographySmall>
    {backup?.registered && backup.state === 'requires_key' && <Button size="sm" variant="outline" disabled={busy} onClick={() => void login()}>
      {t('providers.colab_key')}
    </Button>}
    {backup?.registered && backup.state === 'online' && <Button size="sm" disabled={busy} onClick={() => void useModel()}>
      {t('providers.colab_use')}
    </Button>}
    {error && <Alert tone="warn" icon="alert-triangle">{error}</Alert>}
    <TypographyMuted>{t('providers.colab_limitations')}</TypographyMuted>
  </Stack>;
}
