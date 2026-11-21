// One block of a note, as Aurora drew it: a CollapsibleBlock card (its
// rail by kind, its number, type, own title and tools) around what the
// block holds — rows of text in the prose editor (numbered, bulleted or
// checkable, a note per task), code in the code editor, or its own view.
import { useState, useRef } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card } from '/ui/components/basics/card/Card.tsx';
import { CodeEditor, type Lang } from '/ui/components/basics/code-editor/CodeEditor.tsx';
import { CollapsibleBlock } from '/ui/components/basics/collapsible/Collapsible.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Field, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Item, ItemContent, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { CodePreview } from '/ui/components/basics/markdown/Markdown.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Separator } from '/ui/components/basics/separator/Separator.tsx';
import { SimpleImage, ImageInlinePreview, fileTokens, visionTokens, short } from '/ui/components/basics/image/Image.tsx';
import '/ui/components/basics/image/image.css';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { TypographyBlockquote, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../i18n';
import { type Block, blockTitleLevel, filterTypes, normalize, peekOf, ROWS, rowCount, rowsChecked, spliceRows, typeOf, TYPES } from '../scripts/blocks';
import type { useNote } from '../scripts/notes';
import { CodeRun } from './CodeRun';
import { ImageBlock } from './ImageBlock';
import { emptyTable, MiniTable } from './MiniTable';
import { BookmarkBlock, FormFieldBlock, KanbanBlock, ToggleBlock } from './MoreBlocks';
import { DrawingBlock, DrawingModeSwitch, type DrawArea } from '../../../shared/DrawingBlock.tsx';

function inlineParts(text: string): ({ kind: 'text'; txt: string } | { kind: 'img'; alt: string; src: string })[] {
 const re = /!\[([^\]]*)\]\(([^)]+)\)/g;
 const out: ({ kind: 'text'; txt: string } | { kind: 'img'; alt: string; src: string })[] = [];
 let last = 0;
 let m: RegExpExecArray | null;
 while ((m = re.exec(text))!== null) {
 if (m.index > last) out.push({ kind: 'text', txt: text.slice(last, m.index) });
 out.push({ kind: 'img', alt: m[1], src: m[2] });
 last = m.index + m[0].length;
 }
 if (last < text.length) out.push({ kind: 'text', txt: text.slice(last) });
 // file:// sueltos y data:image pegados directo (sin markdown) también los contamos como img
 const fileRe = /(file:\/\/[^\s]+|data:image\/[^;]+;base64,[^\s)]+)/g;
 let fm;
 while ((fm = fileRe.exec(text))!== null) {
 const already = out.some(p => p.kind === 'img' && p.src === fm![0]);
 if (!already) out.push({ kind: 'img', alt: 'image', src: fm[0] });
 }
 return out;
}

function InlinePreview({ text }: { text: string }) {
 return <ImageInlinePreview text={text} />;
}

function createImageMarkdown(src: string, name = 'image') {
 return `![${name}](${src})`;
}

async function handleImageFile(file: File, uploadImage: (file: Blob) => Promise<string>): Promise<string> {
 const fileId = await uploadImage(file);
 return createImageMarkdown(`/api/scratchpad/files/${fileId}`, file.name || 'image');
}

export type Doc = ReturnType<typeof useNote>;
export interface Slash { blockId: string; query: string; index: number }

/** What the note does for a block (NoteEditor owns the note's order). */
export interface Ops {
 keys: (block: Block, e: KeyboardEvent) => void;
 text: (block: Block, text: string) => void;
 focus: (block: Block) => void;
 head: (block: Block, e: PointerEvent) => void;
 add: (block: Block | null, type?: string) => void;
 move: (block: Block, dir: -1 | 1) => void;
 duplicate: (block: Block) => void;
 remove: (block: Block) => void;
 setType: (block: Block, type: string) => void;
 expand: (block: Block) => void;
 copy: (block: Block) => void;
 copyImage: (block: Block, from?: Element) => void;
 ask: (block: Block) => void;
 draw: (block: Block, area: DrawArea) => void;
 pick: (block: Block, type: string) => void;
}

export const typeName = (type: string) => t(`scratchpad.type_${type}`);
const SIZE: Record<string, 'h1' | 'h2' | 'h3'> = { heading_1: 'h1', heading_2: 'h2', heading_3: 'h3' };
const LANG: Record<string, Lang> = { ts: 'ts', typescript: 'ts', tsx: 'tsx', js: 'js', javascript: 'js', node: 'js', json: 'json', css: 'css', html: 'html', svg: 'svg', md: 'md', markdown: 'md' };
const PREVIEWABLE = ['html', 'svg', 'css'];
const TONES = ['info', 'ok', 'warn', 'err'] as const;
const previewText = (lang: string, code: string) =>
 lang === 'css'? `<style>${code}</style><main><h2>CSS</h2><p>Text in these styles.</p><button>A button</button></main>` : code;

export function BlockCard({ block, index, first, last, doc, ops, slash, drop }: {
 block: Block; index: number; first: boolean; last: boolean; doc: Doc; ops: Ops; slash: Slash | null; drop: 'before' | 'after' | null;
}) {
 const [menu, setMenu] = useState(false);
 const [noteRow, setNoteRow] = useState<number | null>(null);
 const [previewing, setPreviewing] = useState(false);
 const { type, data } = block;
 const kind = typeOf(type);
 const rows = rowCount(block.text);
 const notes: string[] = data.notes?? [];
 const lang = String(data.lang?? '').toLowerCase();
 const setData = (patch: Record<string, any>) => doc.setData(block.id, {...data,...patch });
 const textAreaRef = useRef<HTMLTextAreaElement | null>(null);

 const onProsePaste = async (e: ClipboardEvent) => {
 const files = [...((e as any).clipboardData?.files as FileList || [])].filter((f: any) => f.type?.startsWith('image/'));
 if (!files.length) return;
 e.preventDefault();
 const el = textAreaRef.current;
 const start = el?.selectionStart?? block.text.length;
 const endSel = el?.selectionEnd?? start;
 const before = block.text.slice(0, start);
 const after = block.text.slice(endSel);
 const mds: string[] = [];
 for (const file of files) {
 try { mds.push(await handleImageFile(file, doc.uploadImage)); }
 catch (err) { console.warn('[scratchpad] image paste failed', err); }
 }
 if (!mds.length) return;
 const sepB = before &&!before.endsWith('\n') &&!before.endsWith(' ')? ' ' : '';
 const sepA = after &&!after.startsWith(' ') &&!after.startsWith('\n')? ' ' : '';
 ops.text(block, before + sepB + mds.join(' ') + sepA + after);
 setTimeout(()=>{
 const el2 = textAreaRef.current;
 if(el2){ const cur = before.length + sepB.length + mds.join(' ').length + sepA.length; el2.focus(); el2.setSelectionRange(cur,cur); }
 },0);
 };

 const onProseDrop = async (e: DragEvent) => {
 const files = [...((e as any).dataTransfer?.files as FileList || [])].filter((f: any) => f.type?.startsWith('image/'));
 if (!files.length) return;
 e.preventDefault();
 const mds: string[] = [];
 for (const file of files) {
 try { mds.push(await handleImageFile(file, doc.uploadImage)); }
 catch (err) { console.warn('[scratchpad] image drop failed', err); }
 }
 if (mds.length) ops.text(block, block.text + (block.text &&!block.text.endsWith('\n')?' ':'') + mds.join(' '));
 };

 const prose = (
 <div onPaste={onProsePaste as any} onDrop={onProseDrop as any} onDragOver={(e: any) => e.preventDefault()}>
 <CodeEditor variant="prose" size={SIZE[type]?? 'body'} marker={type === 'bullet'? 'bullet' : type === 'todo'? 'check' : 'number'}
 textRef={textAreaRef as any}
 value={block.text} label={typeName(type)} placeholder={index === 0 &&!block.text? t('scratchpad.placeholder') : ''}
 onChange={text => ops.text(block, text)} onKeyDown={e => ops.keys(block, e)} onFocus={() => ops.focus(block)}
 checked={type === 'todo'? rowsChecked(data, rows) : undefined}
 onCheck={(i, on) => setData({ checked: rowsChecked(data, rows).map((v, j) => (j === i? on : v)) })}
 rowAction={type === 'todo'? i => (
 <Button iconOnly size="sm" variant="ghost" icon="note" className={notes[i]? 'is-on' : ''} title={t('scratchpad.task_note', { n: i + 1 })}
 onClick={() => setNoteRow(r => (r === i? null : i))} />
 ) : undefined} />
 </div>
 );

 // FIX: no duplicar abajo. El chip dentro del CodeEditor ya es suficiente
 // y se expande con Lightbox al click. Evita la grilla que ensuciaba.
 const hasInlineImages = false;
 const proseWithPreview = prose;

 const body = (() => {

 if (ROWS.includes(type)) {
 if (type === 'quote') return <TypographyBlockquote>{(typeof proseWithPreview!== 'undefined'? proseWithPreview : prose) as any}</TypographyBlockquote>;
 if (type === 'callout') return <Alert tone={data.tone?? 'info'} icon={{ info: 'info', ok: 'check', warn: 'warning', err: 'warning' }[data.tone as string]?? 'info'}>{(typeof proseWithPreview!== 'undefined'? proseWithPreview : prose) as any}</Alert>;
 return (typeof proseWithPreview!== 'undefined'? proseWithPreview : prose) as any;
 }
 switch (type) {
 case 'code': return (
 <Stack gap={1}>
 <div
 onPaste={(e: ClipboardEvent) => {
 const file = (e as any).clipboardData?.files?.[0];
 if (!file ||!file.type.startsWith('image/')) return;
 e.preventDefault();
 void handleImageFile(file, doc.uploadImage).then(md => {
 const comment = (lang === 'js' || lang === 'ts' || lang === 'tsx' || lang === 'javascript')? `// ${md}` : (lang === 'py' || lang === 'python')? `# ${md}` : `/* ${md} */`;
 ops.text(block, block.text + '\n' + comment);
 }).catch(err => console.warn('[scratchpad] image paste failed', err));
 }}
 onDrop={(e: DragEvent) => {
 const file = (e as any).dataTransfer?.files?.[0];
 if (!file ||!file.type.startsWith('image/')) return;
 e.preventDefault();
 void handleImageFile(file, doc.uploadImage).then(md => {
 const comment = (lang === 'js' || lang === 'ts' || lang === 'tsx')? `// ${md}` : `/* ${md} */`;
 ops.text(block, block.text + '\n' + comment);
 }).catch(err => console.warn('[scratchpad] image drop failed', err));
 }}
 onDragOver={(e: any) => e.preventDefault()}
 >
 <CodeEditor fit value={block.text} lang={LANG[lang]?? 'text'} label={typeName(type)}
 onChange={text => ops.text(block, text)} onKeyDown={e => ops.keys(block, e)} onFocus={() => ops.focus(block)} />
 </div>
 {inlineParts(block.text).some(p => p.kind === 'img') && (
 <Row gap={2} wrap className="vesper-code-image-preview" style={{ padding: '6px 0' }}>
 <InlinePreview text={block.text} />
 </Row>
 )}
 <Row gap={1} wrap>
 <CodeRun lang={data.lang?? ''} run={doc.runs[block.id]} onLang={l => setData({ lang: l })} onRun={() => doc.run(block.id)} />
 {PREVIEWABLE.includes(lang) && <Button size="sm" variant="ghost" icon="eye" onClick={() => setPreviewing(p =>!p)}>{t(previewing? 'scratchpad.preview_close' : 'scratchpad.preview')}</Button>}
 </Row>
 {previewing && PREVIEWABLE.includes(lang) && <CodePreview lang={lang === 'svg'? 'svg' : 'html'} text={previewText(lang, block.text)} title={t('scratchpad.preview')} />}
 </Stack>
 );
 case 'divider': return <Separator />;
 case 'mini_table': return <MiniTable data={data.columns? data as any : emptyTable()} onChange={d => setData(d)} />;
 case 'mini_kanban': return <KanbanBlock data={data} onChange={d => setData(d)} />;
 case 'form_field': return <FormFieldBlock label={block.text} data={data} fieldId={`vesper-block-${block.id}`} onLabel={text => doc.setText(block.id, text)} onData={d => doc.setData(block.id, d)} />;
 case 'bookmark': return <BookmarkBlock title={block.text} data={data} onUrl={url => doc.bookmark(block.id, url)} />;
 case 'drawing': return <DrawingBlock data={data} onChange={d => doc.change(block.id, { data: d })} onDraw={area => ops.draw(block, area)} showModeSwitch={false} />;
 case 'toggle': return <ToggleBlock summary={block.text} body={data.body?? ''} fieldId={`vesper-block-${block.id}`} onSummary={text => doc.setText(block.id, text)} onBody={b => setData({ body: b })} />;
 case 'image': return (
 <ImageBlock fileId={data.file_id} caption={block.text} fieldId={`vesper-block-${block.id}`} upload={doc.uploadImage}
 onCaption={text => doc.setText(block.id, text)} onFile={fileId => doc.change(block.id, { data: {...data, file_id: fileId } })} />
 );
 default: return prose;
 }
 })();

 const tools = (
 <>
 <Button iconOnly size="sm" variant="ghost" icon="plus" title={t('scratchpad.add_below')} onClick={() => ops.add(block, block.type)} />
 <Button iconOnly size="sm" variant="ghost" icon="arrowUp" title={t('scratchpad.move_up')} disabled={first} onClick={() => ops.move(block, -1)} />
 <Button iconOnly size="sm" variant="ghost" icon="arrowDown" title={t('scratchpad.move_down')} disabled={last} onClick={() => ops.move(block, 1)} />
 <Button iconOnly size="sm" variant="ghost" icon="duplicateTab" title={t('scratchpad.duplicate')} onClick={() => ops.duplicate(block)} />
 <DropdownMenu open={menu} onOpenChange={setMenu}>
 <DropdownMenuTrigger><Button iconOnly size="sm" variant="ghost" icon="chevronDown" title={`${t('scratchpad.block_type')}: ${typeName(type)}`} /></DropdownMenuTrigger>
 <DropdownMenuContent open={menu} closeMenu={() => setMenu(false)}>
 {TYPES.map(k => <DropdownMenuItem key={k.type} icon={k.icon} onClick={() => { ops.setType(block, k.type); setMenu(false); }}>{typeName(k.type)}</DropdownMenuItem>)}
 </DropdownMenuContent>
 </DropdownMenu>
 {type === 'callout' && (
 <NativeSelect value={data.tone?? 'info'} aria-label={t('scratchpad.callout_tone')} onChange={(e: Event) => setData({ tone: (e.currentTarget as HTMLSelectElement).value })}>
 {TONES.map(tone => <option key={tone} value={tone}>{t(`scratchpad.tone_${tone}`)}</option>)}
 </NativeSelect>
 )}
 {ROWS.includes(type) && <Button iconOnly size="sm" variant="ghost" icon="spark" title={t('scratchpad.normalize')} disabled={!block.text.trim()} onClick={() => ops.text(block, normalize(block.text))} />}
 {type === 'paragraph' && <Button iconOnly size="sm" variant="ghost" icon="wand" title={t('scratchpad.expand')} disabled={!block.text.trim()} onClick={() => ops.expand(block)} />}
 <Button iconOnly size="sm" variant="ghost" icon="copy" title={t('scratchpad.copy_block')} onClick={() => ops.copy(block)} />
 {type === 'drawing' && <Button iconOnly size="sm" variant="ghost" icon="image" title={t('scratchpad.copy_image')} onClick={(e: MouseEvent) => ops.copyImage(block, e.currentTarget as Element)} />}
 <Button iconOnly size="sm" variant="ghost" icon="bot" title={t('scratchpad.ask_block')} onClick={() => ops.ask(block)} />
 <Button iconOnly size="sm" variant="ghost" icon="close" title={t('scratchpad.delete_block')} onClick={() => ops.remove(block)} />
 </>
 );

 const shown = slash?.blockId === block.id? filterTypes(slash.query, typeName) : null;
 return (
 <CollapsibleBlock variant="overlay" number={index + 1} type={typeName(type)} icon={kind.icon} iconOnlyType tone={kind.tone} peek={peekOf(block)}
 typeControls={type === 'drawing' ? <DrawingModeSwitch data={data} onChange={d => doc.change(block.id, { data: d })} compact /> : null}
 title={data.label?? ''} onTitle={label => setData({ label })} titlePlaceholder={t('scratchpad.block_title')}
 titleControls={typeof data.label === 'string' && data.label.trim() ? (
   <NativeSelect className="vesper-block-heading-level" value={String(blockTitleLevel(block))}
     aria-label={t('scratchpad.block_heading_level')}
     title={t('scratchpad.block_heading_level')}
     onChange={(e: Event) => setData({ title_level: Number((e.currentTarget as HTMLSelectElement).value) })}>
     <option value="1">H1</option><option value="2">H2</option><option value="3">H3</option>
   </NativeSelect>
 ) : null}
 open={!data.collapsed} onOpenChange={open => doc.change(block.id, { data: {...data, collapsed:!open } })}
 onHead={e => ops.head(block, e)} drop={drop} actions={tools}>
 {body}
 {type === 'todo' && noteRow!== null && noteRow < rows && (
 <Stack className="vesper-task-note">
 <Field orientation="vertical">
 <FieldLabel htmlFor={`vesper-task-note-${block.id}`}>{t('scratchpad.task_note', { n: noteRow + 1 })}</FieldLabel>
 <Textarea id={`vesper-task-note-${block.id}`} rows={2} value={notes[noteRow]?? ''} placeholder={t('scratchpad.task_note_hint')}
 onInput={(e: Event) => setData({ notes: spliceRows(notes.length < rows? [...notes,...Array(rows - notes.length).fill('')] : notes, noteRow, 1, 1, (e.currentTarget as HTMLTextAreaElement).value) })} />
 </Field>
 </Stack>
 )}
 {shown && (
 <Card size="sm">
 <Stack gap={0} maxH={280} overflow="scroll-y" role="listbox" aria-label={t('scratchpad.slash')}>
 {shown.length? shown.map((type, i) => (
 <Item key={type} active={i === slash!.index} onClick={() => ops.pick(block, type)}>
 <ItemMedia icon={typeOf(type).icon} />
 <ItemContent><ItemTitle>{typeName(type)}</ItemTitle></ItemContent>
 </Item>
 )) : <TypographyMuted>{t('scratchpad.slash_none')}</TypographyMuted>}
 </Stack>
 </Card>
 )}
 </CollapsibleBlock>
 );
}
