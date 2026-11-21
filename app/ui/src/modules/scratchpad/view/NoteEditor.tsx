// One note, as Aurora drew it: an icon and a title, a menu bar (Files /
// Edit / Selection), the blocks as cards (BlockCard), and a footer that
// counts. Surfaces: the blocks, the note read as markdown, and a form of
// its fields. Aurora's keys work across blocks (Ctrl+Enter a new block,
// Alt+↑↓ moves it, ↑ at the start goes to the one above…); Ctrl+Z is the
// server's undo, across blocks and devices.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '/ui/components/basics/alert-dialog/AlertDialog.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Field, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Markdown } from '/ui/components/basics/markdown/Markdown.tsx';
import { Menubar, MenubarContent, MenubarMenu, MenubarTrigger } from '/ui/components/basics/menubar/Menubar.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { SheetContent, SheetHeader, SheetTitle } from '/ui/components/basics/sheet/Sheet.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { errorText, t } from '../../../i18n';
import { navigate } from '../../../navigate';
import { usePlace } from '../../../place';
import { type Block, blockHeadings, blockMarkdown, ENDS_ON_EMPTY, filterTypes, gridOf, noteMarkdown, rowChange, rowCount, ROWS, rowsChecked, spliceRows, stats, TYPES } from '../scripts/blocks';
import { onAPhone } from '../../settings/scripts/pclink';
import { type Note, sendNoteToPc, useNote } from '../scripts/notes';
import { BlockCard, type Ops, type Slash, typeName } from './BlockCard';
import { emptyTable } from './MiniTable';
import { emptyBoard } from './MoreBlocks';
import { copyDrawingPng } from '../../../shared/DrawingBlock.tsx';
import { PromptVoiceTranslate } from '../../../shared/PromptVoiceTranslate.tsx';

const SHORTCUTS: [string, string][] = [
  ['### ', 'heading_3'], ['## ', 'heading_2'], ['# ', 'heading_1'], ['- [ ] ', 'todo'], ['[] ', 'todo'], ['- ', 'bullet'], ['* ', 'bullet'],
  ['> ', 'quote'], ['```', 'code'], ['---', 'divider'],
];
const EMOJI = ['📝', '📌', '📋', '✅', '🎯', '💡', '🔥', '⭐', '🚀', '📚', '📖', '📁', '🔖', '💻', '⚙️', '🔧', '🎨', '🎵', '🎮', '📷', '📊', '📈', '🧠', '💬', '🔗', '🌐', '☕', '🌙', '☀️', '🌈', '🐱', '🐶', '👾', '🏆', '🏠', '🔒'];
const GROUPS = ['basic', 'rich', 'views'] as const;
/** What a new block of a type starts with. */
const starter = (type: string): Record<string, any> | undefined =>
  type === 'todo' ? { checked: [false] } : type === 'mini_table' ? emptyTable() : type === 'mini_kanban' ? emptyBoard() : type === 'drawing' ? { mode: 'sketch' } : undefined;

const at = (id: string) => document.querySelector(`[data-block-id="${id}"]`);
// The block's own text first; a field of its body otherwise — never the
// title in its head (a multi-selector query returns the first in the page).
const fieldOf = (id: string) => at(id)?.querySelector<HTMLTextAreaElement>('textarea.vesper-code-editor-input')
  ?? at(id)?.querySelector<HTMLTextAreaElement | HTMLInputElement>('.vesper-collapsible-block-body :is(textarea, input:not([type=checkbox]))') ?? null;

export function NoteEditor({ note, onRename, onIcon, onNew, onArchive, chatOpen, onChat }: {
  note: Note; onRename: (title: string) => void; onIcon: (icon: string) => void; onNew: () => void; onArchive: () => void;
  chatOpen?: boolean; onChat?: () => void;
}) {
  const doc = useNote(note.id);
  const [title, setTitle] = useState(note.title);
  useEffect(() => setTitle(note.title), [note.id, note.title]);
  const [surface, setSurface] = usePlace('scratchpad.surface', 'blocks', v => v === 'blocks' || v === 'reading' || v === 'form');
  const [focusTo, setFocusTo] = useState<{ id: string; at: 'start' | 'end' | number } | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [slash, setSlash] = useState<Slash | null>(null);
  const [inserting, setInserting] = useState(false);
  const [emoji, setEmoji] = useState(false);
  const [outline, setOutline] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState('');
  const [drop, setDrop] = useState<{ id: string; before: boolean } | null>(null);
  const list = useRef<HTMLElement>(null);

  // The block to focus once it is drawn (a new one, the neighbour of a
  // deleted one). An effect, not requestAnimationFrame: rAF does not run in
  // background tabs.
  useEffect(() => {
    if (!focusTo) return;
    const el = fieldOf(focusTo.id);
    if (!el) return;
    setFocusTo(null);
    el.focus();
    const pos = focusTo.at === 'start' ? 0 : focusTo.at === 'end' ? el.value.length : focusTo.at;
    el.setSelectionRange?.(pos, pos);
  }, [focusTo, doc.blocks]);

  if (!doc.blocks) return doc.error ? <Alert tone="err" icon="warning">{errorText(doc.error)}</Alert> : <Spinner />;
  const blocks = doc.blocks;
  const indexOf = (b: Block) => blocks.findIndex(x => x.id === b.id);
  const activeBlock = blocks.find(b => b.id === active) ?? null;

  const add = async (after: Block | null, type?: string, text = '') => {
    const kind = type ?? (after && ENDS_ON_EMPTY.includes(after.type) ? after.type : 'paragraph');
    const made = await doc.add(after?.id ?? (blocks.length ? blocks[blocks.length - 1].id : null), kind, text, starter(kind));
    setActive(made.id);
    setFocusTo({ id: made.id, at: 'start' });
    return made;
  };
  const setType = (block: Block, type: string) => {
    const data = type === 'mini_table' && !block.data.columns ? emptyTable(block.text)
      : type === 'mini_kanban' && !block.data.columns ? emptyBoard(block.text)
      : type === 'todo' ? { ...block.data, checked: rowsChecked(block.data, rowCount(block.text)) }
      : type === 'drawing' && !block.data.mode ? { mode: 'sketch' } : block.data;
    doc.change(block.id, { type, data });
    setFocusTo({ id: block.id, at: 'end' });
  };
  const move = (block: Block, dir: -1 | 1) => {
    const i = indexOf(block);
    const after = dir < 0 ? (i >= 2 ? blocks[i - 2].id : '') : blocks[i + 1]?.id;
    if (after === undefined || (dir < 0 && i === 0)) return;
    doc.move(block.id, after);
    setFocusTo({ id: block.id, at: 'end' });
  };
  const duplicate = async (block: Block, above = false) => {
    const i = indexOf(block);
    const made = await doc.add(above ? (blocks[i - 1]?.id ?? null) : block.id, block.type, block.text, block.data);
    if (above && i === 0) await doc.move(made.id, '');
    setFocusTo({ id: made.id, at: 'end' });
  };
  const remove = async (block: Block) => {
    const i = indexOf(block);
    await doc.remove(block.id);
    const near = blocks[i - 1] ?? blocks[i + 1];
    if (near) setFocusTo({ id: near.id, at: 'end' });
  };
 const copyText = (text: string) => navigator.clipboard?.writeText(text).then(() => setNotice(t('scratchpad.copied')), () => {});

 const copyRich = async (block: Block) => {
 const md = blockMarkdown(block);
 const srcs: string[] = [];
 const mdRe = /!\[[^\]]*\]\(([^)]+)\)/g;
 let m: RegExpExecArray | null;
 while ((m = mdRe.exec(md))!== null) {
 if (m[1]) srcs.push(m[1].trim());
 }
 const dataRe = /(data:image\/[^;]+;base64,[A-Za-z0-9+\/=\n\r]+)/g;
 let dm: RegExpExecArray | null;
 while ((dm = dataRe.exec(block.text))!== null) {
 if (dm[1] &&!srcs.includes(dm[1])) srcs.push(dm[1]);
 }

 const uniq = [...new Set(srcs)].filter(s =>!!s &&!s.startsWith('file://'));
 const blobs: { blob: Blob; type: string }[] = [];
 for (const src of uniq) {
 try {
 if (src.startsWith('data:')) {
 const res = await fetch(src);
 if (!res.ok) continue;
 const blob = await res.blob();
 if (blob.size) blobs.push({ blob, type: blob.type || 'image/png' });
 } else if (src.startsWith('/api/')) {
 const res = await fetch(src);
 if (!res.ok) continue;
 const blob = await res.blob();
 if (blob.size && blob.type.startsWith('image/')) blobs.push({ blob, type: blob.type });
 } else if (/^https?:\/\//.test(src)) {
 try {
 const res = await fetch(src);
 if (!res.ok) continue;
 const blob = await res.blob();
 if (blob.type.startsWith('image/')) blobs.push({ blob, type: blob.type });
 } catch {}
 }
 } catch {}
 }
 if (blobs.length && typeof (window as any).ClipboardItem!== 'undefined' && navigator.clipboard?.write) {
 try {
 const textBlob = new Blob([md], { type: 'text/plain' });
 const items: ClipboardItem[] = [];
 const first = blobs[0];
 items.push(new (window as any).ClipboardItem({
 'text/plain': textBlob,
 [first.type]: first.blob,
 }));
 for (let i = 1; i < blobs.length; i++) {
 items.push(new (window as any).ClipboardItem({ [blobs[i].type]: blobs[i].blob }));
 }
 await navigator.clipboard.write(items);
 setNotice(t('scratchpad.copied'));
 return;
 } catch (err) {
 console.warn('[scratchpad] rich copy failed, fallback', err);
 }
 }
 copyText(md);
 };
 const copyMarkdownRich = async (md: string) => {
 const mdRe = /!\[[^\]]*\]\(([^)]+)\)/g;
 const srcs: string[] = [];
 let m: RegExpExecArray | null;
 while ((m = mdRe.exec(md))!== null) { if (m[1]) srcs.push(m[1].trim()); }
 const uniq = [...new Set(srcs)].filter(s =>!!s &&!s.startsWith('file://'));
 const blobs: { blob: Blob; type: string }[] = [];
 for (const src of uniq) {
 try {
 if (src.startsWith('data:')) {
 const res = await fetch(src);
 if (!res.ok) continue;
 const blob = await res.blob();
 if (blob.size) blobs.push({ blob, type: blob.type || 'image/png' });
 } else if (src.startsWith('/api/')) {
 const res = await fetch(src);
 if (!res.ok) continue;
 const blob = await res.blob();
 if (blob.size && blob.type.startsWith('image/')) blobs.push({ blob, type: blob.type });
 } else if (/^https?:\/\//.test(src)) {
 try { const res = await fetch(src); if (!res.ok) continue; const blob = await res.blob(); if (blob.type.startsWith('image/')) blobs.push({ blob, type: blob.type }); } catch {}
 }
 } catch {}
 }
 if (blobs.length && typeof (window as any).ClipboardItem!== 'undefined' && navigator.clipboard?.write) {
 try {
 const textBlob = new Blob([md], { type: 'text/plain' });
 const items: ClipboardItem[] = [];
 const first = blobs[0];
 items.push(new (window as any).ClipboardItem({ 'text/plain': textBlob, [first.type]: first.blob }));
 for (let i=1;i<blobs.length;i++) items.push(new (window as any).ClipboardItem({ [blobs[i].type]: blobs[i].blob }));
 await navigator.clipboard.write(items);
 setNotice(t('scratchpad.copied'));
 return;
 } catch (err) { console.warn('[scratchpad] rich copy md failed', err); }
 }
 copyText(md);
 };


 const ops: Ops = {
 focus: b => setActive(b.id),
 expand: b => {
   if (!b.text.trim()) return;
   void doc.insertMarkdown(b.id, b.text).then(async made => {
     // Only replace the original when the server produced new blocks.
     if (made.length) await doc.remove(b.id);
   }).catch(err => setNotice(errorText(err)));
 },
 add: (b, type) => add(b, type),
 move, remove, setType,
 duplicate: b => duplicate(b),
 copy: b => copyRich(b),
 copyImage: (b, from) => { if (b.type === 'drawing') copyDrawingPng(b.data, from); },

    ask: async b => {
      const chat = await api<{ id: string }>('/ai-chat/chats', { title: '' });
      await api(`/ai-chat/chats/${chat.id}`, { draft: t('scratchpad.ask_text', { note: title || t('scratchpad.untitled'), n: indexOf(b) + 1 }) + `\n\n${blockMarkdown(b)}\n` }, 'PATCH');
      navigate({ view: 'ai-chat', id: chat.id });
    },
    // The smart brush: a chat whose draft says where to draw; the person adds what.
    draw: async (b, area) => {
      const chat = await api<{ id: string }>('/ai-chat/chats', { title: '' });
      const grid = gridOf(b.data ?? {}).split('\n');
      const draft = t('scratchpad.grid_ai_text', { note: title || t('scratchpad.untitled'), n: indexOf(b) + 1, rows: grid.length, cols: grid[0]?.length ?? 0,
        top: area.top, bottom: area.top + area.rows - 1, left: area.left, right: area.left + area.cols - 1, height: area.rows, width: area.cols });
      await api(`/ai-chat/chats/${chat.id}`, { draft }, 'PATCH');
      navigate({ view: 'ai-chat', id: chat.id });
    },
    pick: (b, type) => { setSlash(null); doc.change(b.id, { type, text: '', data: starter(type) ?? b.data }); setFocusTo({ id: b.id, at: 'start' }); },
    text: (b, text) => {
      const shortcut = b.type === 'paragraph' && !text.includes('\n') && SHORTCUTS.find(([prefix]) => text.startsWith(prefix));
      if (shortcut) {
        doc.change(b.id, { type: shortcut[1], text: text.slice(shortcut[0].length), data: starter(shortcut[1]) ?? b.data });
        setFocusTo({ id: b.id, at: 'end' });
        return;
      }
      if (text.startsWith('/') && !text.includes('\n')) setSlash(s => ({ blockId: b.id, query: text.slice(1), index: s?.blockId === b.id ? Math.min(s.index, 16) : 0 }));
      else if (slash?.blockId === b.id) setSlash(null);
      // A task's check and note follow its row when rows come or go.
      if (b.type === 'todo') {
        const ch = rowChange(b.text, text);
        if (ch.removed || ch.added) {
          const rows = rowCount(b.text);
          doc.setData(b.id, { ...b.data, checked: spliceRows(rowsChecked(b.data, rows), ch.at, ch.removed, ch.added, false), notes: spliceRows(b.data.notes ?? [], ch.at, ch.removed, ch.added, '') });
        }
      }
      doc.setText(b.id, text);
    },
    keys: (b, e) => {
      const el = e.currentTarget as HTMLTextAreaElement;
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      const i = indexOf(b);
      const take = (fn: () => void) => { e.preventDefault(); fn(); };
      if (slash?.blockId === b.id) {
        const shown = filterTypes(slash.query, typeName);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') return take(() => setSlash({ ...slash, index: (slash.index + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % Math.max(1, shown.length) }));
        if ((e.key === 'Enter' || e.key === 'Tab') && shown[slash.index]) return take(() => ops.pick(b, shown[slash.index]));
        if (e.key === 'Escape') return take(() => setSlash(null));
      }
      if (e.altKey && !mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return take(() => (e.shiftKey ? duplicate(b, e.key === 'ArrowUp') : move(b, e.key === 'ArrowUp' ? -1 : 1)));
      if (mod && !e.shiftKey && !e.altKey && k === 'd') return take(() => duplicate(b));
      if (mod && e.shiftKey && (k === 'k' || e.key === 'Backspace' || e.key === 'Delete')) return take(() => remove(b));
      if (mod && e.shiftKey && e.key === 'Enter') return take(() => add(blocks[i - 1] ?? null, 'paragraph').then(made => (i === 0 ? doc.move(made.id, '') : undefined)));
      if (mod && (e.key === 'Home' || e.key === 'End')) return take(() => { const edge = e.key === 'Home' ? blocks[0] : blocks[blocks.length - 1]; if (edge) setFocusTo({ id: edge.id, at: e.key === 'Home' ? 'start' : 'end' }); });
      if (b.type === 'code' && mod && e.key === 'Enter') return take(() => doc.run(b.id));
      const splits = (mod && e.key === 'Enter') || (e.key === 'Enter' && !e.shiftKey && !e.altKey && b.type.startsWith('heading') && !!el.value.trim());
      if (splits) {
        return take(async () => {
          const cut = el.selectionStart;
          const tail = el.value.slice(cut);
          doc.change(b.id, { text: el.value.slice(0, cut) });
          await add(b, 'paragraph', tail);
        });
      }
      if (e.key === 'Enter' && !mod && !e.shiftKey && !e.altKey && !el.value.trim() && b.type !== 'code') {
        return take(() => (ENDS_ON_EMPTY.includes(b.type) ? setType(b, 'paragraph') : add(b, 'paragraph')));
      }
      if (e.key === 'Backspace' && !el.value && blocks.length > 1 && !mod) return take(() => remove(b));
      const plain = !mod && !e.shiftKey && !e.altKey && el.selectionStart === el.selectionEnd;
      if (plain && e.key === 'ArrowUp' && el.selectionStart === 0 && blocks[i - 1]) return take(() => setFocusTo({ id: blocks[i - 1].id, at: 'end' }));
      if (plain && e.key === 'ArrowDown' && el.selectionEnd === el.value.length && blocks[i + 1]) return take(() => setFocusTo({ id: blocks[i + 1].id, at: 'start' }));
    },
    // Dragging a card by its head: a line shows where it lands.
    head: (b, e) => {
      if (e.button !== 0) return;
      const start = e.clientY;
      let target: { id: string; before: boolean } | null = null;
      const moveTo = (ev: PointerEvent) => {
        if (Math.abs(ev.clientY - start) < 5 && !target) return;
        const cards = [...(list.current?.querySelectorAll<HTMLElement>(':scope > [data-block-id]') ?? [])].filter(c => c.dataset.blockId !== b.id);
        const over = cards.find(c => { const r = c.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
        target = over ? { id: over.dataset.blockId!, before: true } : cards.length ? { id: cards[cards.length - 1].dataset.blockId!, before: false } : null;
        setDrop(target);
      };
      const up = () => {
        window.removeEventListener('pointermove', moveTo);
        window.removeEventListener('pointerup', up);
        setDrop(null);
        if (!target) return;
        const rest = blocks.filter(x => x.id !== b.id);
        const t0 = rest.findIndex(x => x.id === target!.id);
        const after = target.before ? (rest[t0 - 1]?.id ?? '') : target.id;
        doc.move(b.id, after);
      };
      window.addEventListener('pointermove', moveTo);
      window.addEventListener('pointerup', up);
    },
  };

  // Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y) in the blocks is the server's undo: it
  // crosses blocks and devices and includes what Pi wrote. The title keeps
  // the browser's undo.
  const onUndoKey = (e: KeyboardEvent) => {
    // The embedded drawing editors own their own undo/redo histories.
    if (e.defaultPrevented || (e.target as Element)?.closest('.vesper-drawing, .vesper-grid-wrap')) return;
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    e.preventDefault();
    const index = blocks.findIndex(b => b.id === active);
    doc.undo(key === 'y' || e.shiftKey).then(fresh => {
      if (!fresh?.length || fresh.some(b => b.id === active)) return;
      setFocusTo({ id: fresh[Math.min(Math.max(index - 1, 0), fresh.length - 1)].id, at: 'end' });
    });
  };

  const s = stats(blocks);
  // Both optional block labels and legacy heading blocks participate.
  const headings = blocks.flatMap(b => blockHeadings(b).map(h => ({ ...h, id: b.id })));
  const fields = blocks.filter(b => b.type === 'form_field');
  const selection = (fn: (b: Block) => void) => () => activeBlock && fn(activeBlock);
  const clearNote = async () => { for (const b of blocks) await doc.remove(b.id); await doc.add(null); setClearing(false); };
  const pasteImages = async (files: FileList | File[]) => {
 const imgs = [...files].filter((f: any) => f.type?.startsWith('image/'));
 if (!imgs.length) return false;
 const target = activeBlock && ROWS.includes(activeBlock.type)? activeBlock : null;
 if (target) {
 // INLINE como chat: texto texto [image] texto [image] - todas dentro del mismo bloque
 const el = fieldOf(target.id) as HTMLTextAreaElement | null;
 let cursorStart = el?.selectionStart?? target.text.length;
 let cursorEnd = el?.selectionEnd?? cursorStart;
 let newText = target.text;
 const before = newText.slice(0, cursorStart);
 const after = newText.slice(cursorEnd);
 const mds: string[] = [];
 for (const file of imgs) {
 try {
 const fileId = await doc.uploadImage(file as Blob);
 const url = `/api/scratchpad/files/${fileId}`;
 mds.push(`![image](${url})`);
 } catch {}
 }
 if (!mds.length) return false;
 const needsSpaceBefore = before &&!before.endsWith(' ') &&!before.endsWith('\n');
 const needsSpaceAfter = after &&!after.startsWith(' ') &&!after.startsWith('\n');
 const insert = `${needsSpaceBefore? ' ' : ''}${mds.join(' ')}${needsSpaceAfter? ' ' : ''}`;
 newText = before + insert + after;
 doc.setText(target.id, newText);
 const finalCursor = before.length + insert.length;
 setTimeout(() => {
 const el2 = fieldOf(target.id) as HTMLTextAreaElement | null;
 if (el2) { el2.focus(); el2.setSelectionRange(finalCursor, finalCursor); }
 }, 0);
 return true;
 }
 // sin bloque de texto activo: una por bloque (fallback)
 let after = activeBlock?? blocks[blocks.length - 1]?? null;
 let afterId: string | null = after?.id?? null;
 for (const file of imgs) {
 try {
 const fileId = await doc.uploadImage(file as Blob);
 const made = await doc.add(afterId, 'image', '', { file_id: fileId });
 afterId = made.id;
 setActive(made.id);
 } catch {}
 }
 return true;
 };


  const onBlocksPaste = async (e: ClipboardEvent) => {
    const files = (e as any).clipboardData?.files as FileList;
    if (!files?.length) return;
    const imgs = [...files].filter((f: any) => f.type?.startsWith('image/'));
    if (!imgs.length) return;
    (e as any).preventDefault();
    await pasteImages(files);
  };
  const onBlocksDrop = async (e: DragEvent) => {
    const files = (e as any).dataTransfer?.files as FileList;
    if (!files?.length) return;
    const imgs = [...files].filter((f: any) => f.type?.startsWith('image/'));
    if (!imgs.length) return;
    (e as any).preventDefault();
    await pasteImages(files);
  };

  return (
    <Stack as="article" gap={2} w="fill" className="vesper-note">
      <Row gap={2} align="center">
        <Popover open={emoji} onOpenChange={setEmoji}>
          <PopoverTrigger><Button variant="outline" size="lg" title={t('scratchpad.icon')}>{note.icon || (title.trim()[0] ?? '•').toUpperCase()}</Button></PopoverTrigger>
          <PopoverContent open={emoji}>
            <Stack gap={2} w={280}>
              <Input value={note.icon ?? ''} maxLength={4} placeholder={t('scratchpad.icon_custom')} aria-label={t('scratchpad.icon_custom')} onInput={(e: Event) => onIcon((e.currentTarget as HTMLInputElement).value)} />
              <Row wrap gap={1}>
                <Button iconOnly size="sm" variant="ghost" icon="close" title={t('scratchpad.icon_none')} onClick={() => { onIcon(''); setEmoji(false); }} />
                {EMOJI.map(e => <Button key={e} size="sm" variant="ghost" onClick={() => { onIcon(e); setEmoji(false); }}>{e}</Button>)}
              </Row>
            </Stack>
          </PopoverContent>
        </Popover>
        <Input variant="title" value={title} placeholder={t('scratchpad.untitled')}
          onInput={(e: any) => setTitle(e.currentTarget.value)}
          onBlur={() => title !== note.title && onRename(title)}
          onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); }} />
      </Row>
      <Row gap={1} scroll className="vesper-note-bar">
        <Menubar>
          <MenubarMenu>
            <MenubarTrigger>{t('scratchpad.menu_files')}</MenubarTrigger>
            <MenubarContent>
              <DropdownMenuItem icon="plus" onClick={onNew}>{t('scratchpad.new')}</DropdownMenuItem>
              <DropdownMenuItem icon="copy" onClick={() => copyMarkdownRich(noteMarkdown(title, blocks))}>{t('scratchpad.copy_note')}</DropdownMenuItem>
              <DropdownMenuItem icon="clipboard" onClick={() => navigator.clipboard?.readText().then(text => text && doc.insertMarkdown(null, text), () => {})}>{t('scratchpad.paste_note')}</DropdownMenuItem>
              <DropdownMenuItem icon="upload" onClick={() => doc.exportNote().then(path => setNotice(t('scratchpad.exported', { path })), () => {})}>{t('scratchpad.export')}</DropdownMenuItem>
              {onAPhone() && <DropdownMenuItem icon="link" onClick={() => sendNoteToPc(title, noteMarkdown(title, blocks)).then(() => setNotice(t('scratchpad.sent_to_pc')), err => setNotice(errorText(err)))}>{t('scratchpad.send_to_pc')}</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem icon="package" onClick={onArchive}>{t('scratchpad.archive')}</DropdownMenuItem>
            </MenubarContent>
          </MenubarMenu>
          <MenubarMenu>
            <MenubarTrigger>{t('scratchpad.menu_edit')}</MenubarTrigger>
            <MenubarContent>
              <DropdownMenuItem icon="undo" onClick={() => doc.undo(false)}>{t('scratchpad.undo')}<DropdownMenuShortcut>Ctrl+Z</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuItem icon="redo" onClick={() => doc.undo(true)}>{t('scratchpad.redo')}<DropdownMenuShortcut>Ctrl+Y</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuItem icon="plus" onClick={() => setInserting(true)}>{t('scratchpad.insert')}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem danger icon="trash" onClick={() => setClearing(true)}>{t('scratchpad.clear_note')}</DropdownMenuItem>
            </MenubarContent>
          </MenubarMenu>
          <MenubarMenu>
            <MenubarTrigger>{t('scratchpad.menu_selection')}</MenubarTrigger>
            <MenubarContent>
              <DropdownMenuLabel>{activeBlock ? t('scratchpad.selection_of', { n: indexOf(activeBlock) + 1 }) : t('scratchpad.selection_none')}</DropdownMenuLabel>
              <DropdownMenuItem icon="duplicateTab" disabled={!activeBlock} onClick={selection(b => duplicate(b))}>{t('scratchpad.duplicate')}<DropdownMenuShortcut>Ctrl+D</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuItem icon="arrowUp" disabled={!activeBlock} onClick={selection(b => move(b, -1))}>{t('scratchpad.move_up')}<DropdownMenuShortcut>Alt+↑</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuItem icon="arrowDown" disabled={!activeBlock} onClick={selection(b => move(b, 1))}>{t('scratchpad.move_down')}<DropdownMenuShortcut>Alt+↓</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuItem icon="copy" disabled={!activeBlock} onClick={selection(b => copyRich(b))}>{t('scratchpad.copy_block')}</DropdownMenuItem>
              <DropdownMenuItem danger icon="trash" disabled={!activeBlock} onClick={selection(remove)}>{t('scratchpad.delete_block')}<DropdownMenuShortcut>Ctrl+Shift+K</DropdownMenuShortcut></DropdownMenuItem>
            </MenubarContent>
          </MenubarMenu>
        </Menubar>
        <Tabs value={surface} onValueChange={setSurface}>
          <TabsList variant="segmented" size="sm" className="vesper-scratchpad-view-switch">
            <TabsTrigger value="blocks" icon="layers" label={t('scratchpad.surface_blocks')} />
            <TabsTrigger value="reading" icon="book" label={t('scratchpad.surface_reading')} />
            {fields.length > 0 && <TabsTrigger value="form" icon="clipboard" label={t('scratchpad.surface_form')} />}
          </TabsList>
        </Tabs>
        <Spacer />
        {surface === 'blocks' && <PromptVoiceTranslate inlineRecorder
          value={activeBlock && ROWS.includes(activeBlock.type as any) ? activeBlock.text : ''}
          onChange={text => {
            if (activeBlock && ROWS.includes(activeBlock.type as any)) doc.setText(activeBlock.id, text);
            else if (text.trim()) void add(blocks[blocks.length - 1] ?? null, 'paragraph', text);
          }} />}
        {onChat && <Button size="sm" variant={chatOpen ? 'outline' : 'ghost'} icon="bot" title={t('scratchpad.chat_hint')} onClick={onChat}>{t('scratchpad.chat')}</Button>}
        <DropdownMenu open={outline} onOpenChange={setOutline}>
          <DropdownMenuTrigger><Button size="sm" variant="ghost" icon="menu" disabled={!headings.length}>{t('scratchpad.outline')}</Button></DropdownMenuTrigger>
          <DropdownMenuContent open={outline} closeMenu={() => setOutline(false)} align="end">
            {headings.map((h, i) => (
              <DropdownMenuItem key={`${h.id}:${i}`} onClick={() => {
                if (surface === 'reading') {
                  const before = headings.slice(0, i).filter(x => x.level === h.level && x.text === h.text).length;
                  const matches = Array.from(document.querySelectorAll<HTMLElement>(`.vesper-note-reading h${h.level}`))
                    .filter(el => el.textContent?.trim() === h.text);
                  matches[before]?.scrollIntoView({ block: 'start', behavior: 'smooth' });
                } else at(h.id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
                setOutline(false);
              }}>
                {'  '.repeat(h.level - 1)}{h.text}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="sm" variant="outline" icon="plus" onClick={() => setInserting(true)}>{t('scratchpad.insert')}</Button>
      </Row>
      {doc.error && <Alert tone="err" icon="warning">{errorText(doc.error)}</Alert>}
      {notice && <Alert tone="ok" icon="check" onDismiss={() => setNotice('')}>{notice}</Alert>}

      {surface === 'reading' ? <div className="vesper-note-reading"><Markdown text={noteMarkdown(title, blocks) || t('scratchpad.empty')} /></div>
      : surface === 'form' && fields.length ? (
        <Stack gap={3} maxW={560}>
          {fields.map((b, i) => (
            <Field key={b.id} orientation="vertical">
              <FieldLabel>{b.text || t('scratchpad.field_n', { n: i + 1 })}</FieldLabel>
              {b.data.field === 'checkbox' ? <Checkbox checked={!!b.data.value} onCheckedChange={(value: boolean) => doc.setData(b.id, { ...b.data, value })} />
                : <Input type={['number', 'date'].includes(b.data.field) ? b.data.field : 'text'} value={b.data.value ?? ''} onInput={(e: Event) => doc.setData(b.id, { ...b.data, value: (e.currentTarget as HTMLInputElement).value })} />}
            </Field>
          ))}
          <Button icon="copy" onClick={() => copyText(JSON.stringify({ note: title, answers: Object.fromEntries(fields.map((b, i) => [b.text || `field_${i + 1}`, b.data.value ?? ''])) }, null, 2))}>{t('scratchpad.copy_answers')}</Button>
        </Stack>
      ) : (
        <Stack gap={2} elRef={list} onKeyDown={onUndoKey} onPaste={onBlocksPaste} onDragOver={(e: DragEvent) => { if ((e as any).dataTransfer?.types?.includes('Files')) (e as any).preventDefault(); }} onDrop={onBlocksDrop}>
          {blocks.map((block, i) => (
            <Stack key={block.id} gap={0} data-block-id={block.id}>
              <BlockCard block={block} index={i} first={i === 0} last={i === blocks.length - 1} doc={doc} ops={ops} slash={slash}
                drop={drop?.id === block.id ? (drop.before ? 'before' : 'after') : null} />
            </Stack>
          ))}
        </Stack>
      )}
      {surface === 'blocks' && <Button variant="outline" icon="plus" onClick={() => add(blocks[blocks.length - 1] ?? null, 'paragraph')}>{t('scratchpad.add_block')}</Button>}
      <Row gap={2} wrap className="vesper-note-footer">
        <TypographyMuted>{t('scratchpad.stats', { blocks: s.blocks, words: s.words, tokens: s.tokens, minutes: s.minutes, sections: s.sections })}</TypographyMuted>
        {s.tasks > 0 && <Badge variant={s.done === s.tasks ? 'green' : 'outline'}>{t('scratchpad.stats_tasks', { done: s.done, tasks: s.tasks })}</Badge>}
      </Row>

      {inserting && (
        <SheetContent open side="right" onOpenChange={() => setInserting(false)}>
          <SheetHeader><SheetTitle>{t('scratchpad.insert')}</SheetTitle></SheetHeader>
          <Stack gap={3}>
            {GROUPS.map(group => (
              <ItemGroup key={group} label={t(`scratchpad.group_${group}`)}>
                {TYPES.filter(k => k.group === group).map(k => (
                  <Item key={k.type} onClick={() => add(activeBlock ?? blocks[blocks.length - 1] ?? null, k.type)}>
                    <ItemMedia icon={k.icon} />
                    <ItemContent><ItemTitle>{typeName(k.type)}</ItemTitle><ItemDescription>{t(`scratchpad.hint_${k.type}`)}</ItemDescription></ItemContent>
                  </Item>
                ))}
              </ItemGroup>
            ))}
          </Stack>
        </SheetContent>
      )}
      {clearing && (
        <AlertDialog open onOpenChange={() => setClearing(false)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('scratchpad.clear_title')}</AlertDialogTitle>
              <AlertDialogDescription>{t('scratchpad.clear_body', { n: blocks.length })}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => setClearing(false)}>{t('studio.k.cancel')}</AlertDialogCancel>
              <AlertDialogAction danger onClick={clearNote}>{t('scratchpad.clear_note')}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </Stack>
  );
}
