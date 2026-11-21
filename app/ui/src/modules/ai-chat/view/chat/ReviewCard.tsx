// The last turn's review (the local model reading what the turn changed):
// problems as a short list, or LGTM. "Send to Pi" hands the list back to the
// chat to fix; the switch stops reviewing turns on this device.
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Markdown } from '/ui/components/basics/markdown/Markdown.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../../i18n';

export type Review = { status: 'loading' } | { status: 'done'; text: string } | { status: 'error'; code: string };

export const isLgtm = (text: string) => /^\W*lgtm\W*$/i.test(text.trim());

export function ReviewCard({ review, auto, onAuto, onSend, onClose }: {
  review: Review; auto: boolean; onAuto: (on: boolean) => void; onSend: (text: string) => void; onClose: () => void;
}) {
  const ok = review.status === 'done' && isLgtm(review.text);
  const failed = review.status === 'error';
  return (
    <Stack gap={1} className={['vesper-review', ok && 'is-ok', failed && 'is-error'].filter(Boolean).join(' ')}>
      <Row gap={2}>
        <strong>{t(failed ? 'chat.review_short' : 'chat.review_title')}</strong>
        {failed && <TypographyMuted title={errorText(review.code)}>{t('chat.review_unavailable')}</TypographyMuted>}
        {review.status === 'loading' && <Spinner size={12} label={t('chat.review_reading')} />}
        {ok && <span class="vesper-review-ok">✓ LGTM</span>}
        <Spacer />
        <Row as="label" gap={1} className="vesper-review-auto"><Switch checked={auto} onCheckedChange={onAuto} /> {t('chat.review_auto')}</Row>
        <Button iconOnly size="xs" variant="ghost" icon="close" title={t('common.close')} onClick={onClose} />
      </Row>
      {review.status === 'done' && !ok && (
        <>
          <Markdown text={review.text} />
          <Row gap={2}><Spacer /><Button size="sm" variant="outline" icon="send" onClick={() => onSend(review.text)}>{t('chat.review_send')}</Button></Row>
        </>
      )}
    </Stack>
  );
}
