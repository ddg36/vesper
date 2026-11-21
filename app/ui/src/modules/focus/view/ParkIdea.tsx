// Alt+I anywhere in vesper: an idea parked in a second, the task in hand
// untouched (Focus shows the lot). Part of the frame, so it works in every
// tab without loading Focus. Alt+Shift+I opens it already listening (the
// chat's dictation: say the idea, Enter parks it).
import { useEffect, useRef, useState } from 'preact/hooks';
import { DialogContent, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { currentLang, t } from '../../../i18n';
import { useDictation } from '../../../shared/dictation.ts';
import { IDEA_TAG } from '../scripts/focus';

export function ParkIdea() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const dictation = useDictation(heard => setText(prev => (prev.trim() ? `${prev.trimEnd()} ${heard}` : heard)), currentLang());
  const listenOnOpen = useRef(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.key.toLowerCase() !== 'i') return;
      e.preventDefault();
      listenOnOpen.current = e.shiftKey;
      setOpen(true);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  useEffect(() => {
    if (!open) return;
    setTimeout(() => (box.current?.querySelector?.('input') ?? box.current)?.focus(), 0);
    if (listenOnOpen.current && dictation.supported && !dictation.listening) dictation.toggle();
  }, [open]);
  if (!open) return null;
  const close = () => { if (dictation.listening) dictation.toggle(); setOpen(false); };
  const park = (sent: string) => {
    if (sent) api('/productivity/clips', { content: sent, tags: [IDEA_TAG] }).catch(() => {});
    setText('');
    close();
  };
  return (
    <DialogContent open onOpenChange={close}>
      <DialogHeader><DialogTitle>{t('focus.park_title')}</DialogTitle></DialogHeader>
      <form onSubmit={e => { e.preventDefault(); park(((e.currentTarget as HTMLFormElement).querySelector('input')?.value ?? text).trim()); }}>
        <Row gap={1}>
          <Stack elRef={box as any} w="fill"><Input value={text} placeholder={t(dictation.listening ? 'focus.park_listening' : 'focus.park_placeholder')} aria-label={t('focus.park_title')} onInput={(e: any) => setText(e.currentTarget.value)} /></Stack>
          {dictation.supported && (
            <Toggle pressed={dictation.listening} onPressedChange={dictation.toggle} title={t(dictation.listening ? 'chat.voice_stop' : 'chat.voice_start')}
              aria-label={t(dictation.listening ? 'chat.voice_stop' : 'chat.voice_start')}><Icon name="mic" size={16} /></Toggle>
          )}
        </Row>
      </form>
      <TypographyMuted>{t('focus.park_hint')}</TypographyMuted>
    </DialogContent>
  );
}
