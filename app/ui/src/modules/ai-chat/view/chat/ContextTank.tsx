// The context tank over the composer while a message is being written: the
// context now, what this message adds, and — when it gets tight — what would
// help (combine the images, drop the big files, compact the chat).
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { t } from '../../../../i18n';
import type { Tank } from '../../scripts/chat/tank';
import { short } from '../../scripts/chat/vision';

export function ContextTank({ tank, window, onCombine, onDropFiles, onCompact }: {
  tank: Tank; window: number; onCombine: () => void; onDropFiles: () => void; onCompact: () => void;
}) {
  const pct = (n: number) => `${Math.min(100, (n / window) * 100)}%`;
  const act = { combine: onCombine, drop_files: onDropFiles, compact: onCompact };
  return (
    <Stack gap={1} className={`vesper-tank is-${tank.level}`} title={t('chat.tank_title', { now: tank.now, adding: tank.adding, window })}>
      <Row gap={0} className="vesper-tank-bar">
        <span class="vesper-tank-now" style={{ width: pct(tank.now) }} />
        <span class="vesper-tank-adding" style={{ width: pct(Math.min(tank.adding, Math.max(0, window - tank.now))) }} />
      </Row>
      <Row gap={2}>
        <span class="vesper-tank-label">{t('chat.tank_label', { after: short(tank.after), window: short(window), pct: Math.round((tank.full ?? 0) * 100) })}</span>
        <Spacer />
        {tank.tips.map(tip => <Button key={tip} size="xs" variant="ghost" onClick={act[tip]}>{t(`chat.tank_${tip}`)}</Button>)}
      </Row>
    </Stack>
  );
}
