// Parked ideas processed one card at a time, in seconds: right (→ or a drag)
// makes it a task, left lets it go, down leaves it for later. When none is
// left: inbox zero.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../i18n';
import type { Clip } from '../../productivity/scripts/productivity';

/** How far a card is dragged to count as a choice (px). */
const DECIDE = 110;

export function IdeaInbox({ ideas, onYes, onNo, onClose }: { ideas: Clip[]; onYes: (idea: Clip) => void; onNo: (idea: Clip) => void; onClose: () => void }) {
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [dx, setDx] = useState(0);
  const start = useRef<number | null>(null);
  const idea = ideas.find(i => !skipped.has(i.id));
  const yes = () => { if (idea) onYes(idea); setDx(0); };
  const no = () => { if (idea) onNo(idea); setDx(0); };
  const later = () => { if (idea) setSkipped(s => new Set(s).add(idea.id)); setDx(0); };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') yes();
      else if (e.key === 'ArrowLeft') no();
      else if (e.key === 'ArrowDown' || e.key === ' ') later();
      else if (e.key === 'Escape') onClose();
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });

  if (!idea) {
    return (
      <Stack gap={2} align="center" className="vesper-focus-inbox is-empty">
        <span class="vesper-focus-inbox-zero">✓</span>
        <TypographyMuted>{t(ideas.length ? 'focus.inbox_later' : 'focus.inbox_zero')}</TypographyMuted>
        <Button size="sm" variant="ghost" onClick={onClose}>{t('focus.inbox_close')}</Button>
      </Stack>
    );
  }
  const leaning = dx > DECIDE / 2 ? 'yes' : dx < -DECIDE / 2 ? 'no' : '';
  return (
    <Stack gap={2} className="vesper-focus-inbox">
      <Stack align="center" justify="center" className={['vesper-focus-card', leaning && `is-${leaning}`].filter(Boolean).join(' ')} style={{ transform: `translateX(${dx}px) rotate(${dx / 30}deg)` }}
        onPointerDown={(e: PointerEvent) => { start.current = e.clientX; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
        onPointerMove={(e: PointerEvent) => { if (start.current !== null) setDx(e.clientX - start.current); }}
        onPointerUp={() => { start.current = null; if (dx > DECIDE) yes(); else if (dx < -DECIDE) no(); else setDx(0); }}>
        {idea.content}
      </Stack>
      <Row gap={2} justify="center">
        <Button size="sm" variant="ghost" icon="close" onClick={no}>{t('focus.inbox_no')}</Button>
        <Button size="sm" variant="ghost" icon="clock" onClick={later}>{t('focus.inbox_later_one')}</Button>
        <Button size="sm" icon="check" onClick={yes}>{t('focus.inbox_yes')}</Button>
      </Row>
      <TypographyMuted className="vesper-focus-hint">{t('focus.inbox_keys', { left: ideas.filter(i => !skipped.has(i.id)).length })}</TypographyMuted>
    </Stack>
  );
}
