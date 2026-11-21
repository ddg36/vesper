// The avatar, chosen by the person: a name, and for each state (ready,
// thinking, speaking…) an image from their own computer; with a mood picked,
// the images for that mood. Nothing set: the face drawn in code. The images
// go to the person's file store on the server, never into the app.
import { useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Presence } from '/ui/components/basics/presence/Presence.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../../i18n';
import { imageFor, MOODS, STATES, type AvatarMood } from '../../scripts/chat/avatar';
import { useAvatar } from '../../scripts/chat/useAvatar';

const IMAGE_TYPES = 'image/png,image/jpeg,image/gif,image/webp';
export const avatarUrl = (fileId: string | null) => (fileId ? `/api/scratchpad/files/${fileId}` : null);

export function AvatarDialog({ onClose }: { onClose: () => void }) {
  const avatar = useAvatar();
  const [mood, setMood] = useState<AvatarMood>('neutral');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const config = avatar.config ?? { name: '', images: {} };
  const keyOf = (state: string) => (mood === 'neutral' ? state : `${state}:${mood}`);
  const setImage = (key: string, id: string | null) => {
    const images = { ...config.images };
    if (id) images[key] = id; else delete images[key];
    return avatar.save({ ...config, images }).catch((e: any) => setError(e.code ?? String(e)));
  };
  return (
    <DialogContent open onOpenChange={onClose} className="vesper-chat-panel">
      <DialogHeader><DialogTitle>{t('chat.avatar.title')}</DialogTitle></DialogHeader>
      <Stack gap={2} className="vesper-chat-panel-body">
        <TypographyMuted>{t('chat.avatar.intro')}</TypographyMuted>
        <Row gap={2} wrap>
          <Input value={config.name} placeholder={t('chat.avatar.name')} aria-label={t('chat.avatar.name')}
            onChange={(e: any) => avatar.save({ ...config, name: e.currentTarget.value }).catch((err: any) => setError(err.code ?? String(err)))} />
          <NativeSelect value={mood} aria-label={t('chat.avatar.mood')} onChange={(e: any) => setMood(e.currentTarget.value)}>
            {MOODS.map(m => <option key={m} value={m}>{m === 'neutral' ? t('chat.avatar.every_mood') : t(`chat.avatar.mood_${m}`)}</option>)}
          </NativeSelect>
        </Row>
        {error && <Alert tone="err" icon="warning" onDismiss={() => setError(null)}>{errorText(error)}</Alert>}
        {STATES.map(state => {
          const own = config.images[keyOf(state)];
          return (
            <Row key={state} gap={2} className="vesper-avatar-slot">
              <Presence state={state} mood={mood} src={avatarUrl(imageFor(config.images, state, mood))} size={44} label={t(`chat.avatar.state_${state}`)} />
              <Stack gap={0} grow>
                <span>{t(`chat.avatar.state_${state}`)}</span>
                <TypographyMuted>{own ? t('chat.avatar.own') : t('chat.avatar.inherited')}</TypographyMuted>
              </Stack>
              {busy === state ? <Spinner size={14} /> : (
                <Input type="file" size="sm" accept={IMAGE_TYPES} aria-label={t('chat.avatar.choose', { state: t(`chat.avatar.state_${state}`) })}
                  onChange={async (e: any) => {
                    const file = e.currentTarget.files?.[0];
                    if (!file) return;
                    setBusy(state); setError(null);
                    await avatar.upload(file).then(id => setImage(keyOf(state), id), (err: any) => setError(err.code ?? String(err)));
                    setBusy(null);
                  }} />
              )}
              {own && <Button iconOnly size="sm" variant="ghost" icon="close" title={t('chat.avatar.clear')} onClick={() => setImage(keyOf(state), null)} />}
            </Row>
          );
        })}
      </Stack>
    </DialogContent>
  );
}
