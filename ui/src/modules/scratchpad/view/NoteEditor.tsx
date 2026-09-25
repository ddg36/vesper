// One note: its title and its blocks, each an auto-growing Textarea styled
// by type. Enter adds a block below (lists continue), Backspace on an empty
// block removes it, "# ", "- ", "[] ", "> ", "```" and "---" turn a
// paragraph into that type.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Separator } from '/ui/components/basics/separator/Separator.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { errorText, t } from '../../../i18n';
import { type Block, type Note, useNote } from '../scripts/notes';
import { ImageBlock } from './ImageBlock';
import { emptyTable, MiniTable } from './MiniTable';
import { CodeRun } from './CodeRun';
import { BookmarkBlock, DrawingBlock, emptyBoard, FormFieldBlock, KanbanBlock, ToggleBlock } from './MoreBlocks';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

const TYPES = ['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bullet', 'todo', 'quote', 'code', 'callout', 'divider', 'mini_table', 'image',
  'toggle', 'mini_kanban', 'form_field', 'bookmark', 'drawing'];
const CONTINUES = ['bullet', 'todo'];
const SHORTCUTS: [string, string][] = [
  ['### ', 'heading_3'], ['## ', 'heading_2'], ['# ', 'heading_1'], ['- ', 'bullet'], ['* ', 'bullet'],
  ['[] ', 'todo'], ['> ', 'quote'], ['```', 'code'], ['---', 'divider'],
];
const fieldId = (id: string) => `vesper-block-${id}`;


export function NoteEditor({ note, onRename }: { note: Note; onRename: (title: string) => void }) {
  const doc = useNote(note.id);
  const [title, setTitle] = useState(note.title);
  useEffect(() => setTitle(note.title), [note.id, note.title]);
  // The block to focus once it is rendered (a new one, the one before a
  // deleted one). An effect, not requestAnimationFrame: rAF does not run in
  // background tabs.
  // State, not a ref: asking for focus renders, and the render runs this.
  const [focusId, focus] = useState<string | null>(null);
  const [exported, setExported] = useState<string | null>(null);
  useEffect(() => {
    const el = focusId && (document.getElementById(fieldId(focusId)) as HTMLTextAreaElement | null);
    if (!el) return;
    focus(null);
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [focusId, doc.blocks]);

  if (!doc.blocks) return doc.error ? <Alert tone="err" icon="warning">{errorText(doc.error)}</Alert> : <Spinner />;
  const blocks = doc.blocks;

  const onInput = (block: Block, text: string) => {
    const shortcut = block.type === 'paragraph' && SHORTCUTS.find(([prefix]) => text.startsWith(prefix));
    if (shortcut) {
      doc.change(block.id, { type: shortcut[1], text: text.slice(shortcut[0].length) });
      focus(block.id);
    } else {
      doc.setText(block.id, text);
    }
  };
  const onKeyDown = async (block: Block, e: KeyboardEvent) => {
    const field = e.currentTarget as HTMLTextAreaElement;
    if (e.key === 'Enter' && !e.shiftKey && block.type !== 'code') {
      e.preventDefault();
      // An empty list item ends the list, like any editor.
      if (CONTINUES.includes(block.type) && !field.value) return doc.change(block.id, { type: 'paragraph' });
      const next = await doc.add(block.id, CONTINUES.includes(block.type) ? block.type : 'paragraph');
      focus(next.id);
    } else if (e.key === 'Backspace' && !field.value && blocks.length > 1) {
      e.preventDefault();
      const index = blocks.findIndex(b => b.id === block.id);
      await doc.remove(block.id);
      const previous = blocks[index - 1] ?? blocks[index + 1];
      if (previous) focus(previous.id);
    }
  };

  // A table or a board starts with the block's text as its first title.
  const setType = (block: Block, type: string) =>
    doc.change(block.id, type === 'mini_table' && !block.data.columns ? { type, data: emptyTable(block.text) }
      : type === 'mini_kanban' && !block.data.columns ? { type, data: emptyBoard(block.text) }
      : { type });
  // A pasted image becomes an image block below.
  const onPaste = async (block: Block, e: ClipboardEvent) => {
    const file = [...(e.clipboardData?.files ?? [])].find(f => f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    const fileId = await doc.uploadImage(file).catch(() => null);
    if (fileId) focus((await doc.add(block.id, 'image', '', { file_id: fileId })).id);
  };

  // Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y) in the blocks is the server's undo: it
  // crosses blocks and devices and includes what Pi wrote. The title keeps
  // the browser's undo.
  const onUndoKey = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    e.preventDefault();
    // Undoing a new block removes the field that had the focus: keep it in
    // the note (the nearest block) so the next Ctrl+Z still lands here.
    const index = blocks.findIndex(b => fieldId(b.id) === document.activeElement?.id);
    doc.undo(key === 'y' || e.shiftKey).then(fresh => {
      if (!fresh?.length || fresh.some(b => b.id === blocks[index]?.id)) return;
      focus(fresh[Math.min(Math.max(index - 1, 0), fresh.length - 1)].id);
    });
  };

  return (
    <Stack as="article" className="vesper-note">
      <Input className="vesper-note-title" value={title} placeholder={t('scratchpad.untitled')}
        onInput={(e: any) => setTitle(e.currentTarget.value)}
        onBlur={() => title !== note.title && onRename(title)}
        onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); }} />
      <Row>
        <Button size="sm" variant="ghost" icon="upload" onClick={() => doc.exportNote().then(setExported, () => {})}>{t('scratchpad.export')}</Button>
        {exported && <Badge variant="outline">{t('scratchpad.exported', { path: exported })}</Badge>}
      </Row>
      {doc.error && <Alert tone="err" icon="warning">{errorText(doc.error)}</Alert>}
      <Stack gap={0} onKeyDown={onUndoKey}>
        {blocks.map(block => (
          <div key={block.id} class={`vesper-block vesper-block-${block.type}`}>
            <Row gap={1} className="vesper-block-tools">
              <NativeSelect value={block.type} aria-label={t('scratchpad.block_type')}
                onChange={(e: any) => setType(block, e.currentTarget.value)}>
                {TYPES.map(type => <option key={type} value={type}>{t(`scratchpad.type_${type}`)}</option>)}
              </NativeSelect>
              <Button iconOnly variant="ghost" icon="trash" title={t('scratchpad.delete_block')} aria-label={t('scratchpad.delete_block')}
                onClick={() => doc.remove(block.id)} />
            </Row>
            {block.type === 'divider' ? <Separator />
            : block.type === 'mini_table' ? <MiniTable data={block.data.columns ? block.data as any : emptyTable()} onChange={data => doc.setData(block.id, data)} />
            : block.type === 'image' ? (
              <ImageBlock fileId={block.data.file_id} caption={block.text} fieldId={fieldId(block.id)} upload={doc.uploadImage}
                onCaption={text => doc.setText(block.id, text)} onFile={fileId => doc.change(block.id, { data: { file_id: fileId } })} />
            )
            : block.type === 'toggle' ? (
              <ToggleBlock summary={block.text} body={block.data.body ?? ''} fieldId={fieldId(block.id)}
                onSummary={text => doc.setText(block.id, text)} onBody={body => doc.setData(block.id, { ...block.data, body })} />
            )
            : block.type === 'mini_kanban' ? <KanbanBlock data={block.data.columns ? block.data : emptyBoard()} onChange={data => doc.setData(block.id, data)} />
            : block.type === 'form_field' ? (
              <FormFieldBlock label={block.text} data={block.data} fieldId={fieldId(block.id)}
                onLabel={text => doc.setText(block.id, text)} onData={data => doc.setData(block.id, data)} />
            )
            : block.type === 'bookmark' ? <BookmarkBlock title={block.text} data={block.data} onUrl={url => doc.bookmark(block.id, url)} />
            : block.type === 'drawing' ? <DrawingBlock data={block.data} onChange={data => doc.change(block.id, { data })} />
            : (
              <Row align="start" className="vesper-block-body">
                {block.type === 'todo' && (
                  <Checkbox checked={!!block.data.checked} onCheckedChange={(checked: boolean) => doc.change(block.id, { data: { ...block.data, checked } })} />
                )}
                <Textarea id={fieldId(block.id)} rows={1} value={block.text} spellcheck={block.type !== 'code'}
                  className={block.type === 'todo' && block.data.checked ? 'is-done' : ''}
                  placeholder={blocks.length === 1 ? t('scratchpad.placeholder') : ''}
                  onFocus={() => { doc.typing.current = block.id; }}
                  onBlur={() => { doc.typing.current = null; }}
                  onInput={(e: any) => onInput(block, e.currentTarget.value)}
                  onPaste={(e: ClipboardEvent) => onPaste(block, e)}
                  onKeyDown={(e: KeyboardEvent) => onKeyDown(block, e)} />
                {block.type === 'code' && <CodeRun lang={block.data.lang ?? ''} run={doc.runs[block.id]}
                  onLang={lang => doc.setData(block.id, { ...block.data, lang })} onRun={() => doc.run(block.id)} />}
              </Row>
            )}
          </div>
        ))}
      </Stack>
      <Button variant="ghost" icon="plus" onClick={async () => focus((await doc.add(null)).id)}>{t('scratchpad.add_block')}</Button>
    </Stack>
  );
}
