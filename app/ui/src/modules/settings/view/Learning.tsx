// Nightly learning (crate …/chat/dataset.rs): every finished turn that
// changed files becomes an example, accepted or rejected (restored); built at
// night, or now. A trainer set with VESPER_TRAIN_CMD gets the file.
import { useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { errorText, t } from '../../../i18n';

type Built = { file: string; accepted: number; rejected: number; trainer: boolean };

export function Learning() {
  const [built, setBuilt] = useState<Built | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const build = () => {
    setBusy(true); setError(null);
    api<Built>('/ai-chat/dataset', {}, 'POST').then(setBuilt, (e: any) => setError(e?.code ?? String(e))).finally(() => setBusy(false));
  };
  return (
    <Stack gap={2}>
      <TypographyMuted>{t('learning.about')}</TypographyMuted>
      <Row gap={2} wrap>
        <Button size="sm" icon="brain" disabled={busy} onClick={build}>{t(busy ? 'learning.building' : 'learning.build')}</Button>
        {built && <TypographyMuted>{t('learning.built', { accepted: built.accepted, rejected: built.rejected, file: built.file })}</TypographyMuted>}
      </Row>
      {built && <TypographyMuted>{t(built.trainer ? 'learning.trainer_on' : 'learning.trainer_off')}</TypographyMuted>}
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
    </Stack>
  );
}
