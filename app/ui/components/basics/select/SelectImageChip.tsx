import { h } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import '../image/image.css';
import './select-image.css';

type Props = {
 src: string;
 alt?: string;
 label?: string;
 token?: string | number;
 selected?: boolean;
 removable?: boolean;
 expandable?: boolean;
 widthCh?: number;
 onSelect?: (e: MouseEvent) => void;
 onRemove?: () => void;
 onExpand?: (src: string, alt: string) => void;
 className?: string;
};

// ── SelectImageChip: chip mediano atómico reutilizable ──
// Es el que viste en la captura: [thumb + consol + ≈128]
// - Visual = ImageInline is-chip
// - Comportamiento = Select atómico (14ch)
// - Reutilizable en code-editor prose Y en scratch pad
//
// Uso en prose editor: el highlight.ts ya genera este mismo markup
// Uso en scratch pad: import { SelectImageChip } directamente

export function SelectImageChip({
 src,
 alt = 'foto',
 label,
 token = '≈128',
 selected = false,
 removable = false,
 expandable = true,
 widthCh = 14,
 onSelect,
 onRemove,
 onExpand,
 className = ''
}: Props) {
 const ref = useRef<HTMLSpanElement>(null);
 const displayLabel = (label || alt || 'foto').slice(0, 6) || 'foto';

 const handleClick = (e: MouseEvent) => {
 e.stopPropagation();
 if ((e.target as HTMLElement).closest('.vesper-image-remove')) return;
 onSelect?.(e);
 if (expandable && onExpand) onExpand(src, alt);
 };

 const handleKeyDown = (e: KeyboardEvent) => {
 if (e.key === 'Enter' || e.key === ' ') {
 e.preventDefault();
 onSelect?.(e as any);
 }
 if (e.key === 'Backspace' || e.key === 'Delete') {
 e.preventDefault();
 onRemove?.();
 }
 };

 return (
 <span
 ref={ref}
 class={[
 'vesper-image', 'is-inline', 'is-chip',
 'vesper-prose-img-chip', 'is-medium', 'is-select',
 expandable && 'is-expandable',
 selected && 'is-selected',
 className
 ].filter(Boolean).join(' ')}
 style={{ width: `${widthCh}ch` }}
 data-src={src}
 data-alt={alt}
 title={alt}
 role="option"
 aria-selected={selected}
 tabIndex={0}
 contentEditable={false}
 onClick={handleClick}
 onKeyDown={handleKeyDown}
 >
 <img class="vesper-image-src is-thumb" src={src} alt={alt} loading="lazy" onError={(e) => (e.currentTarget as HTMLImageElement).style.display = 'none'} />
 <span class="vesper-image-label">{displayLabel}</span>
 <span class="vesper-image-badge is-token">{token}</span>
 {removable && (
 <button class="vesper-image-remove" aria-label="Quitar" onClick={(e) => { e.stopPropagation(); onRemove?.(); }}>×</button>
 )}
 </span>
 );
}

// ── Tipos de Select para imágenes ──
// Para que tengas "tipos de select!!" como pediste

export function SelectImageChipCompact(props: Props) {
 return <SelectImageChip {...props} widthCh={10} />;
}

export function SelectImageChipMedium(props: Props) {
 return <SelectImageChip {...props} widthCh={14} />;
}

export function SelectImageChipLarge(props: Props) {
 return <SelectImageChip {...props} widthCh={18} />;
}

// ── Hook para hacer cualquier chip atómico en un contentEditable / textarea overlay ──
export function useAtomicChip({
 widthCh = 14,
 onDelete,
}: {
 widthCh?: number;
 onDelete?: () => void;
}) {
 const CHIP_CHAR = " "; // figure space = 1ch
 const displayPlaceholder = CHIP_CHAR.repeat(widthCh);

 const getRanges = (text: string) => {
 const ranges: { start: number; end: number }[] = [];
 let i = 0;
 while (i < text.length) {
 if (text[i] === CHIP_CHAR) {
 let j = i;
 while (j < text.length && text[j] === CHIP_CHAR) j++;
 ranges.push({ start: i, end: j });
 i = j;
 } else i++;
 }
 return ranges;
 };

 const isInsideChip = (pos: number, text: string) => {
 return getRanges(text).some(r => r.start <= pos && pos < r.end);
 };

 const snapSelection = (el: HTMLTextAreaElement) => {
 const s = el.selectionStart;
 const t = el.selectionEnd;
 const ranges = getRanges(el.value);
 // si cursor está dentro de chip, snap a borde
 for (const r of ranges) {
 if (s === t && s > r.start && s < r.end) {
 // decide a que lado estaba
 const toStart = s - r.start < r.end - s;
 const pos = toStart? r.start : r.end;
 el.setSelectionRange(pos, pos);
 return true;
 }
 // si selección cruza chip parcialmente, expande a todo el chip
 if ((s < r.end && t > r.start) &&!(s <= r.start && t >= r.end)) {
 el.setSelectionRange(Math.min(s, r.start), Math.max(t, r.end));
 return true;
 }
 }
 return false;
 };

 return { displayPlaceholder, getRanges, isInsideChip, snapSelection, CHIP_CHAR, widthCh };
}

export default SelectImageChip;
