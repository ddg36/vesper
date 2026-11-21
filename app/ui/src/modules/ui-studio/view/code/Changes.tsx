// The blueprint's side panel: its edits as diffs (each can be taken back),
// the versions saved this session (restore one), and every draft blueprint
// (open one, or start a new one).
import { useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import type { CodeState } from '../../scripts/code';
import type { Edit } from '../../../../shared/edits.ts';

const diff = (e: Edit) => [...e.old.split('\n').map(l => `- ${l}`), ...e.new.split('\n').map(l => `+ ${l}`)].join('\n');

export function Changes({ s, onGo }: { s: CodeState; onGo: (file: string) => void }) {
  const [part, setPart] = useState('changes');
  const files = [...new Set(s.edits.map(e => e.file))];
  return (
    <Stack gap={3} h="fill" className="vesper-code-changes">
      <Tabs value={part} onValueChange={setPart}>
        <TabsList>
          <TabsTrigger value="changes">{t('studio.k.changes')} {s.edits.length}</TabsTrigger>
          <TabsTrigger value="history">{t('studio.k.history')} {s.versions.length}</TabsTrigger>
          <TabsTrigger value="drafts">{t('studio.k.drafts')} {s.drafts.length}</TabsTrigger>
        </TabsList>
      </Tabs>
      <Stack gap={3} h="fill" overflow="scroll-y">
        {part === 'changes' && (files.length ? files.map(file => (
          <Stack key={file} gap={2}>
            <Row gap={1} wrap>
              <Button size="sm" variant="ghost" icon="file" onClick={() => onGo(file)}>{file}</Button>
              <Badge variant="outline">{t('studio.k.file_edits', { n: s.edits.filter(e => e.file === file).length })}</Badge>
            </Row>
            {s.edits.filter(e => e.file === file).map((e, i) => (
              <CodeView key={i} lang="diff" text={diff(e)}
                actions={<Button iconOnly size="sm" variant="ghost" icon="undo" title={t('studio.k.undo_edit')} onClick={() => s.undoEdit(e)} />} />
            ))}
          </Stack>
        )) : (
          <Empty><EmptyHeader><EmptyMedia icon="check" /><EmptyTitle>{t('studio.k.no_changes')}</EmptyTitle><EmptyDescription>{t('studio.k.no_changes_hint')}</EmptyDescription></EmptyHeader></Empty>
        ))}
        {part === 'history' && (s.versions.length ? [...s.versions].reverse().map((v, i) => (
          <Item key={v.at} variant="outline">
            <ItemContent>
              <ItemTitle>{new Date(v.at).toLocaleTimeString()}{i === 0 ? ` · ${t('studio.k.latest')}` : ''}</ItemTitle>
              <ItemDescription>{t('studio.k.version_edits', { n: v.edits.length, files: new Set(v.edits.map(e => e.file)).size })}</ItemDescription>
            </ItemContent>
            {i > 0 && <ItemActions><Button size="sm" icon="history" onClick={() => s.restore(v)}>{t('studio.k.restore')}</Button></ItemActions>}
          </Item>
        )) : <TypographyMuted>{t('studio.k.no_history')}</TypographyMuted>)}
        {part === 'drafts' && (
          <>
            <Button size="sm" icon="plus" onClick={s.fresh}>{t('studio.k.new_blueprint')}</Button>
            {s.drafts.map(d => (
              <Item key={d.name} variant="outline" active={d.name === s.name} onClick={() => s.switchTo(d.name)}>
                <ItemContent>
                  <ItemTitle>{d.title || d.name}</ItemTitle>
                  <ItemDescription><TypographyInlineCode>{d.name}</TypographyInlineCode> · {d.page} · {t('studio.k.version_edits', { n: d.edits, files: d.files.length })}</ItemDescription>
                </ItemContent>
              </Item>
            ))}
          </>
        )}
      </Stack>
    </Stack>
  );
}
