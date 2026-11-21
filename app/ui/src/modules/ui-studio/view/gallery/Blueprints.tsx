// The UI Studio's Blueprints (docs/UI_STUDIO.md): per page, the page as it
// is next to every blueprint of it (A / B / C...), the real app in each frame
// (the Vite plugin applies the edits in memory, so this needs the dev
// server), at a chosen width. "I like it" writes a blueprint's edits to the
// real files; applied blueprints can be reverted. Inside one of those frames
// it shows nothing: the app in a frame would open frames of itself forever.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyH2, TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import { withBlueprint } from '../../scripts/code';
import { type BlueprintEntry, type BlueprintLists, refreshBlueprints } from '../../scripts/gallery';


const pagesOf = (drafts: BlueprintEntry[]) => [...new Set(drafts.map(bp => bp.page ?? '/'))].sort();
const slug = (page: string) => page.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'root';
/** One nav entry per page (and one for the applied ones). */
export const blueprintNav = ({ drafts, applied }: BlueprintLists) => [
  ...pagesOf(drafts).map(page => ({ name: `${t('studio.g.page')} ${page}`, id: `blueprints-${slug(page)}` })),
  ...(applied.length ? [{ name: t('studio.g.applied'), id: 'blueprints-applied' }] : []),
];

const WIDTHS = { phone: 390, tablet: 820, desktop: 1280 } as const;
type Width = keyof typeof WIDTHS;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';


type Outcome = { ok: boolean; message: string };
const act = (action: 'check' | 'apply' | 'revert', name: string): Promise<Outcome> =>
  fetch(`/__blueprints/${action}/${encodeURIComponent(name)}`, { method: 'POST' })
    .then(r => r.json(), () => ({ ok: false, message: 'dev server unreachable' }));

/** A page at `width` px, scaled down to `room` px when it does not fit
 *  (a desktop frame next to others stays whole, in miniature). */
function Frame({ label, title, src, width, room, children }: { label: string; title?: string; src: string; width: number; room: number; children?: any }) {
  const scale = Math.min(1, room / width);
  const height = Math.max(480, window.innerHeight - 260);
  return (
    <Stack as="figure" gap={1} className="vesper-gallery-bp-frame" style={{ width: `${Math.round(width * scale)}px` }}>
      <Row as="figcaption" gap={1} wrap>
        <Badge variant={label === 'original' ? 'outline' : 'default'}>{label}</Badge>
        {title && <strong>{title}</strong>}
        {children}
      </Row>
      <div class="vesper-gallery-bp-screen" style={{ height: `${height}px` }}>
        <iframe src={src} title={title ?? label} loading="lazy"
          style={{ width: `${width}px`, height: `${height / scale}px`, transform: `scale(${scale})` }} />
      </div>
    </Stack>
  );
}

function PageSection({ page, drafts }: { page: string; drafts: BlueprintEntry[] }) {
  const [width, setWidth] = useState<Width>('phone');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const variants = drafts.filter(bp => (bp.page ?? '/') === page);
  // Room per frame: the row's width shared by the original and every variant.
  const row = useRef<HTMLElement>(null);
  const [rowWidth, setRowWidth] = useState(1200);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const seen = new ResizeObserver(([entry]) => setRowWidth(entry.contentRect.width));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const room = Math.floor((rowWidth - 16 * variants.length) / (variants.length + 1));
  const run = (action: 'check' | 'apply', name: string) => act(action, name).then(o => { setOutcome(o); refreshBlueprints(); });
  return (
    <Stack as="section" className="vesper-gallery-section" id={`blueprints-${slug(page)}`}>
      <TypographyH2>{t('studio.g.page')} <TypographyInlineCode>{page}</TypographyInlineCode></TypographyH2>
      <Row wrap className="vesper-gallery-bp-bar">
        <Badge>{t('studio.g.variants', { n: variants.length })}</Badge>
        <ToggleGroup value={width} onValueChange={(w: Width | null) => w && setWidth(w)}>
          {(Object.keys(WIDTHS) as Width[]).map(w => <ToggleGroupItem key={w} value={w}>{w}</ToggleGroupItem>)}
        </ToggleGroup>
      </Row>
      {outcome && <Alert tone={outcome.ok ? 'ok' : 'err'} icon={outcome.ok ? 'check' : 'warning'} onDismiss={() => setOutcome(null)}><pre class="vesper-gallery-bp-message">{outcome.message}</pre></Alert>}
      <Row gap={4} align="start" scroll elRef={row} className="vesper-gallery-bp-frames">
        <Frame label="original" src={page} width={WIDTHS[width]} room={room} />
        {variants.map((bp, i) => (
          <Frame key={bp.name} label={LETTERS[i] ?? bp.name} title={bp.title ?? bp.name} src={withBlueprint(page, bp.name)} width={WIDTHS[width]} room={room}>
            <Spacer />
            <Row as="span" gap={1}>
              <Button size="sm" variant="ghost" icon="check" title={t('studio.g.check_hint')} onClick={() => run('check', bp.name)}>{t('studio.g.check')}</Button>
              <Button size="sm" variant="primary" icon="heart" title={t('studio.g.like_hint')} onClick={() => run('apply', bp.name)}>{t('studio.g.like')}</Button>
            </Row>
            {bp.about && <TypographyMuted>{bp.about}</TypographyMuted>}
          </Frame>
        ))}
      </Row>
    </Stack>
  );
}

function AppliedSection({ applied }: { applied: BlueprintEntry[] }) {
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  return (
    <Stack as="section" className="vesper-gallery-section" id="blueprints-applied">
      <TypographyH2>{t('studio.g.applied')}</TypographyH2>
      <TypographyMuted>{t('studio.g.applied_about')}</TypographyMuted>
      {outcome && <Alert tone={outcome.ok ? 'ok' : 'err'} icon={outcome.ok ? 'check' : 'warning'} onDismiss={() => setOutcome(null)}><pre class="vesper-gallery-bp-message">{outcome.message}</pre></Alert>}
      {applied.map(bp => (
        <Item key={bp.name} variant="outline">
          <ItemContent>
            <ItemTitle>{bp.title ?? bp.name}</ItemTitle>
            <ItemDescription>{bp.files.join(', ')}</ItemDescription>
          </ItemContent>
          <ItemActions><Button size="sm" icon="refresh" onClick={() => act('revert', bp.name).then(o => { setOutcome(o); refreshBlueprints(); })}>{t('studio.g.revert')}</Button></ItemActions>
        </Item>
      ))}
    </Stack>
  );
}

export function Blueprints({ lists }: { lists: BlueprintLists }) {
  if (window.self !== window.top) return <Alert tone="info" icon="info">{t('studio.g.in_frame')}</Alert>;
  if (!import.meta.env.DEV) return <Alert tone="warn" icon="warning">{t('studio.g.needs_dev')}</Alert>;
  if (!lists.drafts.length && !lists.applied.length) return <TypographyMuted>{t('studio.g.no_blueprints')}</TypographyMuted>;
  return (
    <>
      {pagesOf(lists.drafts).map(page => <PageSection key={page} page={page} drafts={lists.drafts} />)}
      {lists.applied.length > 0 && <AppliedSection applied={lists.applied} />}
    </>
  );
}
