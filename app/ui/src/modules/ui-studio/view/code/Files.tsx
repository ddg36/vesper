// The Code tool's files: every text file of ui/, by folder, filtered by kind
// and by name; a dot marks a file with changes in this blueprint.
import { useState } from 'preact/hooks';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemContent, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, type Size, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import type { CodeState } from '../../scripts/code';

const KINDS = ['all', 'tsx', 'ts', 'css', 'json', 'md'] as const;
const SHOWN = 2000;

export function Files({ s, w, onOpen }: { s: CodeState; w: Size; onOpen?: () => void }) {
  const [kind, setKind] = useState<(typeof KINDS)[number]>('all');
  const [q, setQ] = useState('');
  const changed = new Set(s.edits.map(e => e.file));
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = s.files.filter(f => (kind === 'all' || f.path.endsWith(`.${kind}`)) && words.every(word => f.path.toLowerCase().includes(word)));
  const groups = new Map<string, string[]>();
  for (const f of list.slice(0, SHOWN)) {
    const dir = f.path.slice(0, f.path.lastIndexOf('/'));
    groups.set(dir, [...(groups.get(dir) ?? []), f.path]);
  }
  return (
    <Stack gap={2} w={w} h="fill" className="vesper-code-files">
      <Input type="search" value={q} placeholder={t('studio.k.find_file')} aria-label={t('studio.k.find_file')} onInput={(e: Event) => setQ((e.currentTarget as HTMLInputElement).value)} />
      <Row scroll gap={1}>
        <ToggleGroup value={kind} onValueChange={(k: (typeof KINDS)[number] | null) => k && setKind(k)}>
          {KINDS.map(k => <ToggleGroupItem key={k} value={k}>{k === 'all' ? t('studio.k.all') : k}</ToggleGroupItem>)}
        </ToggleGroup>
      </Row>
      <Stack gap={2} h="fill" overflow="scroll-y">
        {[...groups].map(([dir, paths]) => (
          <Stack key={dir} gap={0}>
            <TypographyMuted>{dir.replace(/^ui\//, '')}</TypographyMuted>
            {paths.map(path => (
              <Item key={path} active={path === s.active} title={path} className="vesper-code-file" onClick={() => { s.open(path); onOpen?.(); }}>
                <ItemContent><ItemTitle>{changed.has(path) ? '● ' : ''}{path.slice(path.lastIndexOf('/') + 1)}</ItemTitle></ItemContent>
              </Item>
            ))}
          </Stack>
        ))}
        {!list.length && <TypographyMuted>{t('studio.k.no_files')}</TypographyMuted>}
        {list.length > SHOWN && <TypographyMuted>{t('studio.k.more_files', { n: list.length - SHOWN })}</TypographyMuted>}
      </Stack>
    </Stack>
  );
}
