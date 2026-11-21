// What a character did with its tools (and its routines): the command, the file, when, in which
// chat, failed or not. With characters that work, what they touched matters as much as what they said.
import { useEffect, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { errorText, t } from '../../../../i18n';

interface Done { at: number; kind: string; what: string; failed: boolean; chat_id: string | null }

export function ActivityPanel({ characterId }: { characterId: string }) {
  const [done, setDone] = useState<Done[] | null>(null);
  const [said, setSaid] = useState('');
  const load = () => api<{ activity: Done[] }>(`/ai-chat/characters/${characterId}/activity`).then(r => setDone(r.activity), (e: any) => setSaid(errorText(e?.code ?? String(e))));
  useEffect(() => { load(); }, [characterId]);
  return (
    <Stack gap={2}>
      <Row gap={2} align="center">
        <TypographyMuted>{t('chars.activity_help')}</TypographyMuted>
        <Spacer />
        <Button size="sm" variant="ghost" icon="refresh" onClick={load}>{t('chars.activity_refresh')}</Button>
      </Row>
      {said && <TypographyMuted>{said}</TypographyMuted>}
      {done?.length === 0 && <TypographyMuted>{t('chars.activity_none')}</TypographyMuted>}
      {(done ?? []).map((d, i) => (
        <Row key={i} gap={2} align="center" className={['vesper-activity', d.failed && 'is-failed'].filter(Boolean).join(' ')}>
          <TypographyMuted className="vesper-activity-at">{new Date(d.at).toLocaleString()}</TypographyMuted>
          <Badge variant={d.failed ? 'destructive' : d.kind === 'routine' ? 'secondary' : 'outline'}>{d.kind === 'routine' ? `⏰ ${t('chars.activity_routine')}` : d.kind}</Badge>
          <code class="vesper-activity-what">{d.what}</code>
        </Row>
      ))}
    </Stack>
  );
}
