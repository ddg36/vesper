import { h } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { highlight, type Lang } from './highlight.ts';
import { type Change, deleteLines, duplicateLines, indent, lineStart, moveLines, newline, outdent, position, toggleComment } from './lines.ts';
import { Lightbox } from '../lightbox/Lightbox.tsx';
import { frameTask } from '../_shared/frameTask.ts';
import './code-editor.css';

export type { Lang } from './highlight.ts';
export { langOf } from './highlight.ts';
export * as lineOps from './lines.ts';

export interface Mark { line: number; message?: string }

export function applyChange(el: HTMLTextAreaElement, c: Change | null, onChange?: (value: string) => void) {
 if (!c || el.readOnly) return;
 el.focus();
 el.setSelectionRange(c.from, c.to);
 const done = c.text? document.execCommand('insertText', false, c.text) : c.from === c.to || document.execCommand('delete');
 if (!done) { el.setRangeText(c.text, c.from, c.to, 'end'); onChange?.(el.value); }
 el.setSelectionRange(c.start, c.end);
}

export type Marker = 'number' | 'bullet' | 'check';
type ImgEntry = { src: string; isBare: boolean; alt: string };
const isLongSrc = (src: string) => src.startsWith('file://') || src.startsWith('data:image/') || src.startsWith('/api/scratchpad/files/');

// ── ATOMIC MEDIUM CHIP (14ch) ──
import { MEDIUM_CHIP_WIDTH, CHIP_CHAR } from './highlight.ts';
const CHIP_LEN = MEDIUM_CHIP_WIDTH;
const chipChar = (_i: number) => CHIP_CHAR;
const isChipChar = (ch: string) => ch === CHIP_CHAR;
const chipIndex = (_ch: string) => 0;

function extractSrcs(s: string): ImgEntry[] {
 const matches: { index: number; end: number; alt: string; src: string; isBare: boolean }[] = [];
 let m: RegExpExecArray | null;
 const mdRe = /!\[([^\]]*)\]\(([^)]+)\)/g;
 const bareRe = /(file:\/\/[^\s)]+|data:image\/[^;]+;base64,[^\s)]+|\/api\/scratchpad\/files\/[^\s)]+)/g;
 mdRe.lastIndex = 0;
 while ((m = mdRe.exec(s))!== null) {
 if (isLongSrc(m[2])) matches.push({ index: m.index, end: m.index + m[0].length, alt: m[1], src: m[2], isBare: false });
 }
 bareRe.lastIndex = 0;
 while ((m = bareRe.exec(s))!== null) {
 const inside = matches.some(mm => m!.index >= mm.index && m!.index < mm.end);
 if (!inside) matches.push({ index: m.index, end: m.index + m[0].length, alt: 'image', src: m[1], isBare: true });
 }
 matches.sort((a, b) => a.index - b.index);
 return matches.map(mm => ({ src: mm.src, isBare: mm.isBare, alt: mm.alt }));
}

function toDisplay(real: string): string {
 const matches: { index: number; end: number }[] = [];
 let m: RegExpExecArray | null;
 const mdRe = /!\[([^\]]*)\]\(([^)]+)\)/g;
 const bareRe = /(file:\/\/[^\s)]+|data:image\/[^;]+;base64,[^\s)]+|\/api\/scratchpad\/files\/[^\s)]+)/g;
 mdRe.lastIndex = 0;
 while ((m = mdRe.exec(real))!== null) {
 if (isLongSrc(m[2])) matches.push({ index: m.index, end: m.index + m[0].length });
 }
 bareRe.lastIndex = 0;
 while ((m = bareRe.exec(real))!== null) {
 const inside = matches.some(mm => m!.index >= mm.index && m!.index < mm.end);
 if (!inside) matches.push({ index: m.index, end: m.index + m[0].length });
 }
 matches.sort((a, b) => a.index - b.index);
 let out = '';
 let last = 0;
 for (let i = 0; i < matches.length; i++) {
 const mm = matches[i];
 out += real.slice(last, mm.index);
 out += CHIP_CHAR.repeat(MEDIUM_CHIP_WIDTH);
 last = mm.end;
 }
 out += real.slice(last);
 return out;
}

function fromDisplay(display: string, srcs: ImgEntry[]): string {
 let res = '';
 let last = 0;
 let chipOrder = 0;
 let i = 0;
 while (i < display.length) {
 const ch = display[i];
 if (isChipChar(ch)) {
 let j = i;
 while (j < display.length && isChipChar(display[j])) j++;
 const entry = srcs[chipOrder];
 if (entry) {
 res += display.slice(last, i);
 res += entry.isBare? entry.src : `![${entry.alt}](${entry.src})`;
 } else {
 res += display.slice(last, i);
 }
 last = j;
 chipOrder++;
 i = j;
 continue;
 }
 i++;
 }
 res += display.slice(last);
 return res;
}

function getChipRanges(disp: string): { start: number; end: number; idx: number }[] {
 const ranges: { start: number; end: number; idx: number }[] = [];
 let order = 0;
 let i = 0;
 while (i < disp.length) {
 if (isChipChar(disp[i])) {
 let j = i;
 while (j < disp.length && isChipChar(disp[j])) j++;
 ranges.push({ start: i, end: j, idx: order });
 order++;
 i = j;
 continue;
 }
 i++;
 }
 return ranges;
}

export function CodeEditor({ value, onChange, lang = 'text', wrap = false, readOnly = false, error, lit, busy, jump, onCursor, onSave, onKeyDown, onContextMenu, textRef, label, className = '',
 variant = 'code', size = 'body', marker = 'number', checked, onCheck, rowAction, placeholder = '', onFocus, fit = false }: {
 value: string;
 lit?: { from: number; to: number } | null;
 busy?: { from: number; to: number } | null;
 fit?: boolean;
 variant?: 'code' | 'prose';
 size?: 'body' | 'h1' | 'h2' | 'h3';
 marker?: Marker;
 checked?: boolean[];
 onCheck?: (row: number, checked: boolean) => void;
 rowAction?: (row: number) => any;
 placeholder?: string;
 onFocus?: () => void;
 onChange?: (value: string) => void;
 lang?: Lang;
 wrap?: boolean;
 readOnly?: boolean;
 error?: Mark | null;
 jump?: { line: number; col?: number } | null;
 onCursor?: (at: { line: number; col: number }) => void;
 onSave?: () => void;
 onKeyDown?: (e: KeyboardEvent) => void;
 onContextMenu?: (e: MouseEvent) => void;
 textRef?: { current: HTMLTextAreaElement | null };
 label?: string;
 className?: string;
}) {
 const ta = useRef<HTMLTextAreaElement>(null);
 const view = useRef<HTMLPreElement>(null);
 const scroller = useRef<HTMLDivElement>(null);
 const [line, setLine] = useState(1);
 const leaving = useRef(false);
 const prose = variant === 'prose';
 const wraps = wrap || prose;
 const marked = marker === 'check' ||!!rowAction;
 const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
 const [expanded, setExpanded] = useState<Set<number>>(new Set());
 const srcListRef = useRef<ImgEntry[]>([]);
 const displayValue = useMemo(() => (prose? toDisplay(value) : value), [value, prose]);
 const lines = useMemo(() => highlight(value, lang), [value, lang]);
 const html = useMemo(() => {
   const empty = !value && placeholder ? `<span class="tk-placeholder">${placeholder.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>` : '';
   return lines.map((l, i) => `<div class="vesper-code-line${error?.line === i + 1 ? ' is-error' : ''}${checked?.[i] ? ' is-done' : ''}${lit && i + 1 >= lit.from && i + 1 <= lit.to ? ' is-lit' : ''}${busy && i + 1 >= busy.from && i + 1 <= busy.to ? ' is-busy' : ''}" data-n="${i + 1}">${(i === 0 && empty) || l || ''}</div>`).join('');
 }, [lines, value, placeholder, error?.line, checked, lit?.from, lit?.to, busy?.from, busy?.to]);
 const activeLine = useRef<Element | null>(null);
 useLayoutEffect(() => {
   // Cursor movement changes two classes, not the HTML of the whole document.
   activeLine.current?.classList.remove('is-current');
   activeLine.current = view.current?.children[line - 1] ?? null;
   activeLine.current?.classList.add('is-current');
 }, [line, html]);
 useLayoutEffect(() => { if (prose) srcListRef.current = extractSrcs(value); }, [value, prose]);
 const [tops, setTops] = useState<number[]>([]);
 const measure = () => {
 if (!marked) return;
 const rows = view.current?.children;
 if (!rows) return;
 const next = Array.from(rows, r => (r as HTMLElement).offsetTop);
 setTops(t => (t.length === next.length && t.every((v, i) => v === next[i])? t : next));
 };
 useLayoutEffect(measure, [value, wraps, size, displayValue, marked]);
 // re-aplica expanded tras highlight re-render
 useLayoutEffect(() => {
 if (!prose ||!view.current) return;
 const chips = view.current.querySelectorAll('.vesper-prose-img-chip.is-medium');
 chips.forEach((el) => {
 const idx = parseInt((el as HTMLElement).getAttribute('data-idx')||'-1',10);
 if (expanded.has(idx)) (el as HTMLElement).classList.add('is-expanded');
 });
 measure();
 }, [lines, expanded, prose, marked]);
 useEffect(() => {
 const el = view.current;
 if (!el || !marked) return;
 const task = frameTask(measure);
 const seen = new ResizeObserver(task.schedule);
 seen.observe(el);
 return () => { task.cancel(); seen.disconnect(); };
 }, [marked]);
 const rowAt = (clientY: number) => {
 const rows = view.current?.children;
 if (!rows?.length) return 0;
 // Line tops are ordered even when prose wraps or contains image chips.
 let low = 0, high = rows.length;
 while (low < high) {
   const middle = (low + high) >>> 1;
   if (rows[middle].getBoundingClientRect().top <= clientY) low = middle + 1;
   else high = middle;
 }
 return Math.max(0, low - 1);
 };
 const selectRows = (a: number, b: number) => {
 const el = ta.current;
 if (!el) return;
 const [from, to] = [Math.min(a, b), Math.max(a, b)];
 const start = lineStart(el.value, from + 1);
 const nl = el.value.indexOf('\n', lineStart(el.value, to + 1));
 el.focus({ preventScroll: true });
 el.setSelectionRange(start, nl === -1? el.value.length : nl + 1);
 };
 const inGutter = (e: MouseEvent) => {
 const first = view.current?.firstElementChild as HTMLElement | undefined;
 if (!first || e.button!== 0 || (e.target as HTMLElement).closest('input:not(.vesper-code-editor-input), button')) return false;
 return e.clientX < first.getBoundingClientRect().left + parseFloat(getComputedStyle(first).paddingLeft) - 4;
 };
 const stopGutter = useRef(() => {});
 useEffect(() => () => stopGutter.current(), []);
 const gutterDown = (e: PointerEvent) => {
 if (!inGutter(e)) return;
 e.preventDefault();
 stopGutter.current();
 const anchor = rowAt(e.clientY);
 selectRows(anchor, anchor);
 let y = e.clientY;
 const task = frameTask(() => selectRows(anchor, rowAt(y)));
 const move = (ev: PointerEvent) => {
   if (ev.pointerId !== e.pointerId) return;
   y = ev.clientY; task.schedule();
 };
 const finish = () => { task.flush(); stopGutter.current(); track(); };
 const up = (ev: PointerEvent) => {
   if (ev.pointerId !== e.pointerId) return;
   if (ev.type === 'pointerup' && ev.clientY !== y) move(ev);
   finish();
 };
 stopGutter.current = () => {
   task.cancel();
   window.removeEventListener('pointermove', move);
   window.removeEventListener('pointerup', up);
   window.removeEventListener('pointercancel', up);
   window.removeEventListener('blur', finish);
   stopGutter.current = () => {};
 };
 window.addEventListener('pointermove', move);
 window.addEventListener('pointerup', up);
 window.addEventListener('pointercancel', up);
 window.addEventListener('blur', finish);
 };
 const track = () => {
 const el = ta.current;
 if (!el) return;
 const disp = el.value;
 const s0 = el.selectionStart;
 const t0 = el.selectionEnd;
 if (prose) {
 try {
 const ranges = getChipRanges(disp);
 let s = s0, t = t0;
 let changed = false;
 for (const r of ranges) {
 if (s===t && s>=r.start && s<r.end) { s=r.start; t=r.end; changed=true; continue; }
 if (s > r.start && s < r.end) { s = r.start; changed = true; }
 if (t > r.start && t < r.end) { t = r.end; changed = true; }
 }
 if (changed && (s!==s0 || t!==t0)) {
 el.setSelectionRange(s, t);
 }
 } catch {}
 }
 const at = position(el.value, el.selectionStart);
 setLine(at.line);
 onCursor?.(at);
 if (prose && view.current) {
 try {
 const s = el.selectionStart;
 const t = el.selectionEnd;
 const ranges = getChipRanges(disp);
 const chipEls = view.current.querySelectorAll('.vesper-prose-img-chip');
 chipEls.forEach((ce, i) => {
 const r = ranges[i];
 if (!r) { (ce as HTMLElement).classList.remove('is-selected'); return; }
 const overlaps = s < r.end && t > r.start;
 const selected = s!==t && overlaps;
 (ce as HTMLElement).classList.toggle('is-selected',!!selected);
 });
 } catch {}
 }
 };
 const reveal = () => {
 const el = ta.current, box = scroller.current, row = view.current?.children[line - 1] as HTMLElement | undefined;
 if (!el ||!box ||!row) return;
 el.scrollTop = 0;
 el.scrollLeft = 0;
 if (document.activeElement!== el) return;
 if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
 else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight;
 };
 useLayoutEffect(reveal, [value, line, displayValue]);
 useEffect(() => {
 const el = ta.current, box = scroller.current;
 if (!jump ||!el ||!box) return;
 const at = Math.min(value.length, lineStart(value, jump.line) + Math.max(0, (jump.col?? 1) - 1));
 el.focus({ preventScroll: true });
 el.setSelectionRange(at, at);
 setLine(jump.line);
 onCursor?.(position(value, at));
 requestAnimationFrame(() => {
 const row = view.current?.children[jump.line - 1] as HTMLElement | undefined;
 if (row) box.scrollTop = Math.max(0, row.offsetTop - box.clientHeight / 3);
 box.scrollLeft = 0;
 });
 }, [jump]);
 const run = (c: Change | null) => {
 if (!ta.current) return;
 applyChange(ta.current, c, onChange);
 track();
 };
 const keys = (e: KeyboardEvent) => {
 onKeyDown?.(e);
 if (e.defaultPrevented) return;
 if (lightbox && e.key === 'Escape') { e.preventDefault(); setLightbox(null); return; }
 if (prose &&!readOnly) {
 const el = e.currentTarget as HTMLTextAreaElement;
 const s = el.selectionStart;
 const t = el.selectionEnd;
 const disp = el.value;
 const srcs = srcListRef.current;
 const ranges = getChipRanges(disp);
 if (s!==t && (e.key === 'Backspace' || e.key === 'Delete')) {
 const overlapping = ranges.filter(r => s < r.end && t > r.start);
 if (overlapping.length) {
 e.preventDefault();
 let expS = s;
 let expT = t;
 for (const r of ranges) {
 if (r.start < expT && r.end > expS) {
 expS = Math.min(expS, r.start);
 expT = Math.max(expT, r.end);
 }
 }
 const newDisp = disp.slice(0, expS) + disp.slice(expT);
 const newReal = fromDisplay(newDisp, srcs);
 srcListRef.current = extractSrcs(newReal);
 onChange?.(newReal);
 requestAnimationFrame(() => {
 const taEl = ta.current;
 if (taEl) {
 const nextDisplay = toDisplay(newReal);
 taEl.value = nextDisplay;
 const pos = Math.min(expS, nextDisplay.length);
 taEl.setSelectionRange(pos, pos);
 track();
 }
 });
 return;
 }
 }
 if (e.key === 'Backspace' && s===t && s>0) {
 const r = ranges.find(r => r.start < s && s <= r.end);
 if (r) {
 e.preventDefault();
 const newDisp = disp.slice(0, r.start) + disp.slice(r.end);
 const newReal = fromDisplay(newDisp, srcs);
 srcListRef.current = extractSrcs(newReal);
 onChange?.(newReal);
 requestAnimationFrame(() => {
 const taEl = ta.current;
 if (taEl) {
 const nd = toDisplay(newReal);
 taEl.value = nd;
 taEl.setSelectionRange(r.start, r.start);
 track();
 }
 });
 return;
 }
 }
 if (e.key === 'Delete' && s===t) {
 const r = ranges.find(r => r.start <= s && s < r.end);
 if (r) {
 e.preventDefault();
 const newDisp = disp.slice(0, r.start) + disp.slice(r.end);
 const newReal = fromDisplay(newDisp, srcs);
 srcListRef.current = extractSrcs(newReal);
 onChange?.(newReal);
 requestAnimationFrame(() => {
 const taEl = ta.current;
 if (taEl) {
 const nd = toDisplay(newReal);
 taEl.value = nd;
 taEl.setSelectionRange(r.start, r.start);
 track();
 }
 });
 return;
 }
 }
 if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && s===t) {
 const isLeft = e.key === 'ArrowLeft';
 const r = isLeft? ranges.find(r => r.start < s && s <= r.end) : ranges.find(r => r.start <= s && s < r.end);
 if (r) {
 if (!e.shiftKey) {
 e.preventDefault();
 const pos = isLeft? r.start : r.end;
 el.setSelectionRange(pos, pos);
 track();
 return;
 }
 }
 }
 }
 const vEl = e.currentTarget as HTMLTextAreaElement;
 const { value: v, selectionStart: s2, selectionEnd: t2 } = vEl;
 const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
 const take = (c: Change | null) => { e.preventDefault(); run(c); };
 if (mod && k === 's') { e.preventDefault(); onSave?.(); return; }
 if (e.key === 'Escape') { 
 // ESC colapsa expanded primero
 if (expanded.size>0) { e.preventDefault(); setExpanded(new Set()); return; }
 leaving.current = true; return; 
 }
 if (e.key === 'Tab' && leaving.current) { leaving.current = false; return; }
 leaving.current = false;
 if (readOnly) return;
 if (e.key === 'Tab') take(e.shiftKey? outdent(v, s2, t2) : indent(v, s2, t2));
 else if (e.key === 'Enter' &&!mod &&!e.shiftKey &&!e.altKey) take(newline(v, s2, t2));
 else if (mod && (k === '/' || e.code === 'Slash')) take(toggleComment(v, s2, t2, lang));
 else if ((mod && e.shiftKey && k === 'd') || (e.altKey && e.shiftKey && e.key === 'ArrowDown')) take(duplicateLines(v, s2, t2));
 else if (mod && e.shiftKey && k === 'k') take(deleteLines(v, s2, t2));
 else if (e.altKey &&!e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) take(moveLines(v, s2, t2, e.key === 'ArrowUp'? -1 : 1));
 };
 const cls = ['vesper-code-editor', wraps && 'is-wrap', readOnly && 'is-readonly', prose && `is-prose is-${size}`, prose && lines.length === 1 && 'is-single', (fit || prose) && 'is-fit', `is-${marker}`, className].filter(Boolean).join(' ');
 const digits = `${String(lines.length).length + 2}ch`;
 const onSizerClick = (e: MouseEvent) => {
 const target = e.target as HTMLElement;
 const chip = target.closest('.vesper-prose-img-chip') as HTMLElement | null;
 if (chip) {
 e.preventDefault();
 e.stopPropagation();
 const src = chip.getAttribute('data-src') || '';
 const alt = chip.getAttribute('data-alt') || 'image';
 // En prose, el chip siempre conserva su tamaño; el click abre la lightbox.
 if (src) setLightbox({ src, alt });
 }
 };
 return (
 <div class={[cls, rowAction && 'has-row-action'].filter(Boolean).join(' ')} style={{ '--vesper-code-number': digits, '--vesper-code-gutter': marker === 'check'? `calc(${digits} + 20px)` : marker === 'bullet'? `calc(${digits} + 1.2ch)` : digits }}>
 <div class="vesper-code-editor-scroll" ref={scroller}>
 <div class="vesper-code-editor-sizer" onPointerDown={gutterDown} onMouseDown={(e: MouseEvent) => { if (inGutter(e)) e.preventDefault(); }} onClick={onSizerClick}>
 <pre class="vesper-code-editor-view" aria-hidden="true" ref={view} dangerouslySetInnerHTML={{ __html: html }} />
 <textarea ref={el => { ta.current = el; if (textRef) textRef.current = el; }} class="vesper-code-editor-input"
 value={prose? displayValue : value} readOnly={readOnly} spellcheck={false} autocomplete="off" autocapitalize="off" wrap={wraps? 'soft' : 'off'}
 aria-label={label} aria-invalid={error? 'true' : undefined}
 onInput={(e: Event) => {
 const el = e.currentTarget as HTMLTextAreaElement;
 if (prose) {
 const newReal = fromDisplay(el.value, srcListRef.current);
 srcListRef.current = extractSrcs(newReal);
 onChange?.(newReal);
 } else {
 onChange?.(el.value);
 }
 track();
 }}
 onKeyDown={keys} onKeyUp={track} onClick={track} onFocus={() => { track(); onFocus?.(); }} onSelect={track} onContextMenu={onContextMenu} />
 {marked && (
 <div class="vesper-code-editor-marks">
 {tops.map((top, i) => (
 <div key={i} class="vesper-code-editor-mark" style={{ top: `${top}px` }}>
 {marker === 'check' && <input type="checkbox" class="vesper-code-editor-check" checked={!!checked?.[i]} aria-label={`${i + 1}`}
 disabled={readOnly} onChange={(e: Event) => onCheck?.(i, (e.currentTarget as HTMLInputElement).checked)} />}
 {rowAction && <span class="vesper-code-editor-row-action">{rowAction(i)}</span>}
 </div>
 ))}
 </div>
 )}
 </div>
 </div>
 {lightbox && <Lightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} />}
 </div>
 );
}
