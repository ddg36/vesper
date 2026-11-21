// A Pi session read straight from its file, without making it a chat: no
// row, no Pi started. "Continue" makes it a chat in its folder and opens it.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { errorText, t } from '../../../../i18n';
import { emptyTranscript, fromEntries } from '../../scripts/chat/transcript';
import { TranscriptView } from './TranscriptView';

export function SessionPreview({ file, onContinue, onClose }: { file: string; onContinue: (chatId: string) => void; onClose: () => void }) {
  const [transcript, setTranscript] = useState(emptyTranscript);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ entries: any[]; leafId: string | null }>(`/ai-chat/pi-sessions/entries?file=${encodeURIComponent(file)}`)
      .then(({ entries, leafId }) => setTranscript(fromEntries(entries, leafId)), e => setError(e.code));
  }, [file]);
  const continueIt = () => api<{ id: string }>('/ai-chat/pi-sessions/open', { file }).then(chat => onContinue(chat.id), e => setError(e.code));
  return (
    <Stack as="section" gap={0} h="fill" className="vesper-chat">
      <Row as="header" wrap justify="between" className="vesper-chat-header">
        <TypographyMuted>{t('pi_sessions.preview')}</TypographyMuted>
        <Row gap={2}>
          <Button size="sm" icon="close" onClick={onClose}>{t('pi_sessions.close_preview')}</Button>
          <Button size="sm" variant="primary" icon="bot" onClick={continueIt}>{t('pi_sessions.continue')}</Button>
        </Row>
      </Row>
      {error && <Alert tone="err" icon="warning" className="vesper-chat-alert">{errorText(error)}</Alert>}
      <TranscriptView transcript={transcript} />
    </Stack>
  );
}
