// A character's routines in this chat: at their hour (this machine's time) vesper tells it what to
// do, in the person's words, once a day; it answers in character, with its tools if it has them.
import { useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../../i18n';
import type { Cast } from '../../scripts/characters/useCast.ts';
import type { Routine } from '../../scripts/characters/useLibrary.ts';

export function RoutinesDialog({ cast, onClose }: { cast: Cast; onClose: () => void }) {
  const name = cast.character?.name ?? '';
  const routines = Object.entries(cast.binding?.data.routines ?? {}).sort(([, a], [, b]) => a.at.localeCompare(b.at));
  const [at, setAt] = useState('09:00');
  const [text, setText] = useState('');
  const [said, setSaid] = useState('');
  const save = (data: Record<string, Routine | null>) => cast.saveBinding({ data: { routines: data } }).catch((e: any) => { setSaid(errorText(e?.code ?? String(e))); throw e; });
  const add = () => { if (text.trim()) save({ [`r${Date.now().toString(36)}`]: { at, text: text.trim() } }).then(() => setText(''), () => {}); };
  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent className="vesper-routines">
        <DialogHeader>
          <DialogTitle>{t('chars.routines_title', { name })}</DialogTitle>
          <DialogDescription>{t('chars.routines_help', { name })}</DialogDescription>
        </DialogHeader>
        <Stack gap={2}>
          {routines.length === 0 && <TypographyMuted>{t('chars.routines_none')}</TypographyMuted>}
          {routines.map(([id, r]) => (
            <Row key={id} gap={2} align="center" className="vesper-routine">
              <Badge variant="outline">{r.at}</Badge>
              <span class="vesper-routine-text">{r.text}</span>
              <Spacer />
              {r.last && <TypographyMuted>{t('chars.routine_last', { day: r.last })}</TypographyMuted>}
              <Switch checked={!r.off} aria-label={t('chars.routine_on')} onCheckedChange={(on: boolean) => { save({ [id]: { ...r, off: !on } }).catch(() => {}); }} />
              <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chars.routine_delete')} onClick={() => { save({ [id]: null }).catch(() => {}); }} />
            </Row>
          ))}
          <Row gap={1} align="center">
            <Input type="time" size="sm" value={at} aria-label={t('chars.routine_at')} onInput={(e: Event) => setAt((e.currentTarget as HTMLInputElement).value)} />
            <Input size="sm" value={text} placeholder={t('chars.routine_placeholder', { name })} aria-label={t('chars.routine_text')}
              onInput={(e: Event) => setText((e.currentTarget as HTMLInputElement).value)} onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') add(); }} />
            <Button size="sm" variant="primary" icon="plus" disabled={!text.trim() || !at} onClick={add}>{t('chars.routine_add')}</Button>
          </Row>
          {said && <TypographyMuted>{said}</TypographyMuted>}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
