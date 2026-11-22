import { h, render as preactRender } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { frameTask } from '../_shared/frameTask.ts';
import './textarea.css';
import '../image/image.css';
import '../lightbox/lightbox.css';
import { ImageAttachment, fileTokens, visionTokens, short as ImageTrayAttachment } from '../image/Image.tsx';
import { Lightbox } from '../lightbox/Lightbox.tsx';

function isImageFile(f: File) { return f.type.startsWith('image/'); }

function getImageFilesFromClipboard(e: ClipboardEvent): File[] {
 const files: File[] = [];
 const dt = e.clipboardData; if (!dt) return files;
 if (dt.items) {
 for (let i = 0; i < dt.items.length; i++) {
 const item = dt.items[i];
 if (item.kind === 'file' && item.type.startsWith('image/')) { const file = item.getAsFile(); if (file) files.push(file); }
 }
 }
 if (files.length === 0 && dt.files && dt.files.length) {
 for (let i = 0; i < dt.files.length; i++) { const f = dt.files[i]; if (isImageFile(f)) files.push(f); }
 }
 return files;
}

function getImageFilesFromDataTransfer(dt: DataTransfer | null): File[] {
 if (!dt) return [];
 const files: File[] = [];
 if (dt.files && dt.files.length) {
 for (let i = 0; i < dt.files.length; i++) { const f = dt.files[i]; if (isImageFile(f)) files.push(f); }
 }
 return files;
}

function insertNodeAtCursor(editor: HTMLElement, node: Node) {
 editor.focus();
 const sel = window.getSelection();
 if (!sel || sel.rangeCount === 0) { editor.appendChild(node); return; }
 let range = sel.getRangeAt(0);
 if (!editor.contains(range.commonAncestorContainer)) { range = document.createRange(); range.selectNodeContents(editor); range.collapse(false); }
 range.deleteContents();
 range.insertNode(node);
 const after = document.createTextNode('\u00A0');
 // ChildNode.after() compat
 const parent = node.parentNode;
 if (parent) parent.insertBefore(after, node.nextSibling);
 range.setStartAfter(after); range.setEndAfter(after);
 sel.removeAllRanges(); sel.addRange(range);
}

const IMAGE_LABEL = 'image';
let chipCount = 0;

const chipsOf = (editor: HTMLElement) => [...editor.querySelectorAll<HTMLElement>('.vesper-image.is-inline')];

/** The editor as text: each picture is `[image N]`, N by its place in the text. */
function serializeInline(editor: HTMLElement, label = IMAGE_LABEL) {
 // Ordinary typing normally has just one native text node. Avoid traversing
 // the rich editor tree until a newline or inline image actually needs it.
 if (editor.childNodes.length === 1 && editor.firstChild?.nodeType === Node.TEXT_NODE) {
   return (editor.firstChild.textContent || '').replace(/\u00A0/g, ' ');
 }
 let out = '';
 let n = 0;
 const walk = (parent: Node) => parent.childNodes.forEach((node) => {
 if (node.nodeType === Node.TEXT_NODE) out += (node.textContent || '').replace(/\u00A0/g, ' ');
 else if (node instanceof HTMLElement) {
 if (node.classList.contains('vesper-image') && node.classList.contains('is-inline')) out += `[${label} ${++n}]`;
 else if (node.tagName === 'BR') out += '\n';
 else { if (node.tagName === 'DIV' && out &&!out.endsWith('\n')) out += '\n'; walk(node); }
 }
 });
 walk(editor);
 return out;
}

function openLightbox(src: string, alt = '') {
 const host = document.createElement('div');
 document.body.appendChild(host);
 const close = () => { preactRender(null, host); host.remove(); };
 preactRender(<Lightbox src={src} alt={alt} onClose={close} />, host);
}

export function createInlineChip(file: File, src: string, removeLabel = 'Remove', onRemove?: () => void, onOpen?: (id: string) => void) {
 const chip = document.createElement('span');
 const name = file.name || `pasted-${Date.now()}.png`;
 chip.contentEditable = 'false';
 chip.className = 'vesper-image is-inline is-chip is-expandable';
 chip.dataset.id = `chip-${Date.now().toString(36)}-${++chipCount}`;
 chip.dataset.name = name;
 chip.dataset.size = String(file.size);
 chip.dataset.src = src;
 const thumb = document.createElement('img');
 thumb.className = 'vesper-image-src is-thumb';
 thumb.src = src;
 thumb.alt = name;
 const label = document.createElement('span');
 label.className = 'vesper-image-label';
 label.textContent = name;
 const badge = document.createElement('span');
 badge.className = 'vesper-image-badge is-token';
 badge.textContent = `≈${fileTokens(file.size)}`;
 const remove = document.createElement('button');
 remove.className = 'vesper-image-remove';
 remove.type = 'button';
 remove.title = removeLabel;
 remove.textContent = '×';
 chip.append(thumb, label, badge, remove);
 chip.addEventListener('click', (e) => {
 if ((e.target as HTMLElement).classList.contains('vesper-image-remove')) return;
 if (onOpen) onOpen(chip.dataset.id!);
 else openLightbox(src, name);
 });
 remove.addEventListener('click', (e) => {
 e.preventDefault(); e.stopPropagation();
 const next = chip.nextSibling;
 chip.remove();
 if (next && next.nodeType === Node.TEXT_NODE && next.textContent === '\u00A0') (next as Text).remove();
 onRemove?.();
 });
 return chip;
}

function InlineRichTextarea({ value = '', placeholder = '', onInput, onFiles, onRemoveFile, onOpenFile, onOrder, onKeyDown, wrapperClassName = '', className = '', maxRows = 8, hidden, attachments, removeLabel = 'Remove', dropHint = 'Drop the image into the text', imageLabel = IMAGE_LABEL, ...rest }: any) {
 const editorRef = useRef<HTMLDivElement>(null);
 const emitted = useRef<string | null>(null);
 const known = useRef(new Set<string>());
 const latest = useRef({ onInput, onRemoveFile, onOrder });
 latest.current = { onInput, onRemoveFile, onOrder };
 const [dragOver, setDragOver] = useState(false);
 const [hasContent, setHasContent] = useState(() => Boolean(value));
 const hasContentNow = useRef(Boolean(value));
 const updateHasContent = (next: boolean) => {
   if (next === hasContentNow.current) return;
   hasContentNow.current = next;
   setHasContent(next);
 };
 const { onPaste: userOnPaste, onDrop: userOnDrop, onDragOver: userOnDragOver, onDragLeave: userOnDragLeave,...otherRest } = rest as any;

 // The editor says what it holds; the pictures that left it (removed, or erased with the text) are told apart.
 const emit = () => {
 const editor = editorRef.current; if (!editor) return;
 const text = serializeInline(editor, imageLabel);
 const order = chipsOf(editor).map((chip) => chip.dataset.id ?? '');
 const previousOrder = [...known.current];
 emitted.current = text;
 updateHasContent(text.length > 0 || order.length > 0);
 const now = new Set(order);
 known.current.forEach((id) => { if (!now.has(id)) latest.current.onRemoveFile?.(id); });
 known.current = now;
 if (previousOrder.length !== order.length || previousOrder.some((id, index) => id !== order[index])) {
   latest.current.onOrder?.(order);
 }
 latest.current.onInput?.({ currentTarget: { value: text, order, editor } } as any);
 };

 useLayoutEffect(() => {
 const el = editorRef.current; if (!el) return;
 el.contentEditable = 'plaintext-only';
 if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
 }, []);

 // A draft changed from outside (sent, recalled, completed, restored) replaces the editor's content.
 useLayoutEffect(() => {
 const editor = editorRef.current; if (!editor || value === emitted.current) return;
 editor.textContent = value;
 emitted.current = value;
 const hadChips = known.current.size > 0;
 known.current = new Set();
 if (hadChips) latest.current.onOrder?.([]);
 updateHasContent(value.length > 0);
 if (document.activeElement === editor) {
 const range = document.createRange(); range.selectNodeContents(editor); range.collapse(false);
 const sel = window.getSelection(); sel?.removeAllRanges(); sel?.addRange(range);
 }
 }, [value]);

 const insertFiles = (files: File[]) => {
 const editor = editorRef.current; if (!editor) return;
 const ids = files.map((file) => {
 const chip = createInlineChip(file, URL.createObjectURL(file), removeLabel, emit, onOpenFile);
 insertNodeAtCursor(editor, chip);
 return chip.dataset.id!;
 });
 onFiles?.(files, ids);
 emit();
 };
 const handleDrop = (e: DragEvent) => {
 const files = [...(e.dataTransfer?.files?? [])].filter(isImageFile);
 setDragOver(false);
 if (files.length) { e.preventDefault(); insertFiles(files); }
 (userOnDrop as any)?.(e);
 };
 const handlePaste = (e: ClipboardEvent) => {
 const imageFiles = getImageFilesFromClipboard(e as any);
 if (imageFiles.length) { e.preventDefault(); insertFiles(imageFiles); (userOnPaste as any)?.(e); return; }
 const text = (e as any).clipboardData?.getData('text/plain') || '';
 if (/file:\/\//.test(text)) { e.preventDefault(); document.execCommand('insertText', false, text.replace(/file:\/\/[^\s]+/g, '').trim()); }
 (userOnPaste as any)?.(e);
 };
 const handleDragOver = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); setDragOver(true); } (userOnDragOver as any)?.(e); };
 const handleDragLeave = (e: DragEvent) => { setDragOver(false); (userOnDragLeave as any)?.(e); };
 const wrapperCls = ['vesper-textarea-wrapper', 'is-inline', dragOver && 'is-dragging', attachments && 'has-attachments', wrapperClassName].filter(Boolean).join(' ');
 return (
 <div class={wrapperCls} style={hidden ? { display: 'none' } : undefined} onDrop={handleDrop as any} onDragOver={handleDragOver as any} onDragLeave={handleDragLeave as any}>
 <div ref={editorRef} class={`vesper-inline-editor vesper-textarea is-inline ${className}`.trim()} role="textbox" aria-multiline="true" data-placeholder={placeholder} data-has-content={hasContent? 'true' : 'false'} style={{ maxHeight: `calc(${maxRows} * 1.6em + 22px)`, overflowY: 'auto' }} onInput={emit} onPaste={handlePaste as any} onKeyDown={onKeyDown} {...otherRest} />
 {attachments? <div class="vesper-textarea-attachments">{attachments}</div> : null}
 {dragOver && <div class="vesper-textarea-drop-hint is-inline-hint"><span>{dropHint}</span></div>}
 </div>
 );
}

export function Textarea({ invalid, autoGrow = false, maxRows = 8, variant = 'default', className = '', wrapperClassName = '', attachments, onFiles, onInput, value, hidden, ...rest }: any) {
 if (['inline', 'inline-images', 'rich-inline', 'inline-composer'].includes(variant)) {
   const { onKeyDown, ...otherRest } = rest as any;
   return <InlineRichTextarea value={value} onInput={onInput} onFiles={onFiles} onKeyDown={onKeyDown} wrapperClassName={wrapperClassName} className={className} maxRows={maxRows} hidden={hidden} attachments={attachments} {...otherRest} />;
 }
 return <NativeTextarea invalid={invalid} autoGrow={autoGrow} maxRows={maxRows} variant={variant} className={className} wrapperClassName={wrapperClassName} attachments={attachments} onFiles={onFiles} onInput={onInput} value={value} hidden={hidden} {...rest} />;
}

// Separate native and contentEditable lifetimes so changing a variant never
// changes hook order or leaves a resize frame attached to an old element.
function NativeTextarea({ invalid, autoGrow = false, maxRows = 8, variant = 'default', className = '', wrapperClassName = '', attachments, onFiles, onInput, value, hidden, ...rest }: any) {
 const ref = useRef<HTMLTextAreaElement>(null);
 const [dragOver, setDragOver] = useState(false);
 const { onPaste: userOnPaste, onDrop: userOnDrop, onDragOver: userOnDragOver, onDragLeave: userOnDragLeave, onKeyDown: userOnKeyDown,...otherRest } = rest as any;
 const isComposerVariant = ['composer', 'chat', 'with-images', 'composer-filled'].includes(variant);
 const needsWrapper = isComposerVariant ||!!attachments ||!!onFiles;
 // Resize is a visual measurement, not part of the input event. Batch reads
 // and writes once per animation frame; never force layout for each keypress.
 const fitConfig = useRef({ autoGrow, maxRows });
 fitConfig.current = { autoGrow, maxRows };
 const fitTask = useRef<ReturnType<typeof frameTask> | null>(null);
 if (!fitTask.current) fitTask.current = frameTask(() => {
   const el = ref.current;
   const { autoGrow, maxRows } = fitConfig.current;
   if (!autoGrow || !el) return;
   const cs = getComputedStyle(el);
   const borders = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
   const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4;
   const most = line * maxRows + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + borders;
   el.style.height = 'auto';
   const wanted = el.scrollHeight + borders;
   el.style.height = `${Math.min(wanted, most)}px`;
   el.style.overflowY = wanted > most ? 'auto' : 'hidden';
 });
 useLayoutEffect(() => {
   if (autoGrow) fitTask.current?.schedule();
   else fitTask.current?.cancel();
 }, [autoGrow, maxRows, value, attachments]);
 useEffect(() => () => fitTask.current?.cancel(), []);
 const handlePaste = (e: ClipboardEvent) => {
 const imageFiles = getImageFilesFromClipboard(e as any);
 if (onFiles && imageFiles.length) { 
 e.preventDefault(); 
 onFiles(imageFiles); 
 (userOnPaste as any)?.(e);
 return; 
 }
 (userOnPaste as any)?.(e);
 };
 const handleDrop = (e: DragEvent) => {
 const imageFiles = getImageFilesFromDataTransfer(e.dataTransfer as any);
 if (onFiles && imageFiles.length) { 
 e.preventDefault(); 
 setDragOver(false); 
 onFiles(imageFiles); 
 (userOnDrop as any)?.(e);
 return;
 }
 if (onFiles && e.dataTransfer?.files?.length) { 
 e.preventDefault(); 
 setDragOver(false); 
 onFiles([...e.dataTransfer.files]); 
 (userOnDrop as any)?.(e);
 return;
 }
 (userOnDrop as any)?.(e);
 };
 const handleDragOver = (e: DragEvent) => {
 if (onFiles && e.dataTransfer?.types.includes('Files')) { e.preventDefault(); if (!dragOver) setDragOver(true); }
 (userOnDragOver as any)?.(e);
 };
 const handleDragLeave = (e: DragEvent) => { setDragOver(false); (userOnDragLeave as any)?.(e); };
 const handleKeyDown = (e: KeyboardEvent) => { (userOnKeyDown as any)?.(e); };
 const cls = ['vesper-textarea', autoGrow && 'is-auto', variant!== 'default' && `is-${variant}`, className].filter(Boolean).join(' ');
 const textareaEl = (
 <textarea
 ref={ref}
 class={cls}
 aria-invalid={invalid? 'true' : undefined}
 value={value}
 hidden={hidden}
 onInput={(e: any) => { onInput?.(e); if (autoGrow) fitTask.current?.schedule(); }}
 onPaste={handlePaste as any}
 onDrop={handleDrop as any}
 onDragOver={handleDragOver as any}
 onDragLeave={handleDragLeave as any}
 onKeyDown={handleKeyDown as any}
 {...otherRest}
 ></textarea>
 );
 if (!needsWrapper) return textareaEl;
 const wrapperCls = ['vesper-textarea-wrapper', `is-${variant}`, dragOver && 'is-dragging', attachments && 'has-attachments', wrapperClassName].filter(Boolean).join(' ');
 if (hidden) return <div class={wrapperCls} hidden style={{ display: 'none' }}>{textareaEl}</div>;
 return (
 <div class={wrapperCls} onDrop={handleDrop as any} onDragOver={handleDragOver as any} onDragLeave={handleDragLeave as any}>
 {textareaEl}
 {attachments? <div class="vesper-textarea-attachments">{attachments}</div> : null}
 {dragOver && <div class="vesper-textarea-drop-hint"><span>Soltar imagenes aqui</span></div>}
 </div>
 );
}

export function TextareaAttachment({ name, src, onRemove, onEdit, sizeLabel, tokens, children, className = '',...rest }: any) {
 const [open, setOpen] = useState(false);
 const badge = sizeLabel || (tokens!== undefined? `≈${tokens}` : undefined);
 return (
 <>
 <span class={`vesper-image is-attachment is-expandable ${className}`.trim()} {...rest}>
 {src? <img class="vesper-image-src is-thumb" src={src} alt={name} onClick={(e: any) => { if (src) { e.stopPropagation(); setOpen(true); } onEdit?.(e); }} /> : <span class="vesper-image-fallback">IMG</span>}
 <span class="vesper-image-label">{name}</span>
 {badge && <span class="vesper-image-badge is-token">{badge}</span>}
 {children}
 {onEdit && <button type="button" class="vesper-image-action" onClick={onEdit}>Edit</button>}
 {onRemove && <button type="button" class="vesper-image-action is-remove" title="Quitar" onClick={(e: any) => { e.stopPropagation(); onRemove(); }}>×</button>}
 </span>
 {open && src && <Lightbox src={src} alt={name} onClose={() => setOpen(false)} />}
 </>
 );
}

export function TextareaAttachments({ children, className = '' }: any) {
 return <div class={`vesper-textarea-attachments ${className}`.trim()}>{children}</div>;
}

const _ReExp = ImageTrayAttachment;
export { ImageTrayAttachment as ImageChip, ImageTrayAttachment };
