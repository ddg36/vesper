import { useState } from 'preact/hooks';
import { Presence, type PresenceMood, type PresenceState } from './Presence.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';

const STATES: PresenceState[] = ['ready', 'thinking', 'speaking', 'working', 'listening', 'error', 'sleeping'];
const MOODS: PresenceMood[] = ['neutral', 'happy', 'sad', 'surprised', 'focused', 'annoyed', 'curious'];

export function Demo() {
  const [picked, setPicked] = useState<PresenceState>('speaking');
  return (
    <Stack gap={3}>
      <Row wrap gap={3}>{STATES.map(s => <Stack key={s} gap={1} align="center"><Presence state={s} size={56} label={s} onClick={() => setPicked(s)} /><TypographyMuted>{s}</TypographyMuted></Stack>)}</Row>
      <Row wrap gap={3}>{MOODS.map(m => <Stack key={m} gap={1} align="center"><Presence state={picked} mood={m} size={56} label={m} /><TypographyMuted>{m}</TypographyMuted></Stack>)}</Row>
    </Stack>
  );
}
