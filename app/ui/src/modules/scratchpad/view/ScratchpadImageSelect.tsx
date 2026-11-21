// Reusable Select + Image Chip for scratchpad - ATOMIC MEDIUM CHIP (14ch)
// Usa el mismo markup que highlight.ts y SelectImageChip para consistencia
// - 14 figure spaces en textarea = 14ch en view = alineación perfecta
// - Visual = vesper-image is-inline is-chip is-medium
// - Comportamiento = Select atómico
import { h } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { SelectImageChip } from '/ui/components/basics/select/SelectImageChip.tsx';
import { Lightbox } from '/ui/components/basics/lightbox/Lightbox.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { fileTokens, short, visionTokens } from '/ui/components/basics/image/Image.tsx';

type Img = { src: string; alt: string };

function parseImages(text: string): Img[] {
 const out: Img[] = [];
 if (!text) return out;
 const mdRe = /!\[([^\]]*)\]\(([^)]+)\)/g;
 let m: RegExpExecArray | null;
 while ((m = mdRe.exec(text))!== null) {
 if (m[2]) out.push({ alt: m[1] || 'foto', src: m[2] });
 }
 // bare file:// y data: sueltos
 const bareRe = /(file:\/\/[^\s)]+|data:image\/[^;]+;base64,[^\s)]+|\/api\/scratchpad\/files\/[^\s)]+)/g;
 let b: RegExpExecArray | null;
 while ((b = bareRe.exec(text))!== null) {
 if (!out.some(o => o.src === b![1])) out.push({ alt: 'foto', src: b![1] });
 }
 return out;
}

function tokenFor(src: string, alt: string): string {
 if (src.startsWith('data:')) {
 const approx = Math.max(12, Math.round((src.length * 0.75) / 24));
 return `≈${short(approx)}`;
 }
 if (src.startsWith('/api/scratchpad/files/')) return '≈128';
 // intenta sacar número del alt como en captura
 const n = Math.max(24, (alt.length * 17 + src.length % 100));
 return `≈${short(n)}`;
}

export function ScratchpadImageSelect({
 text,
 onRemove,
 onInsert,
 editable = true,
 maxVisible = 20,
}: {
 text: string;
 onRemove?: (src: string) => void;
 onInsert?: (md: string) => void;
 editable?: boolean;
 maxVisible?: number;
}) {
 const images = useMemo(() => parseImages(text).slice(0, maxVisible), [text, maxVisible]);
 const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
 const [selected, setSelected] = useState<number | null>(null);

 if (!images.length) return null;

 return (
 <>
 <Row gap={1} wrap align="center">
 {images.map((img, i) => (
 <SelectImageChip
 key={`${img.src}-${i}`}
 src={img.src}
 alt={img.alt}
 label={img.alt}
 token={tokenFor(img.src, img.alt)}
 selected={selected === i}
 removable={!!editable &&!!onRemove}
 expandable={true}
 widthCh={14}
 onSelect={() => setSelected(s => (s === i? null : i))}
 onRemove={() => onRemove?.(img.src)}
 onExpand={(src, alt) => setLightbox({ src, alt })}
 />
 ))}
 </Row>
 {lightbox && <Lightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} />}
 </>
 );
}

// Variante compacta para toolbar del scratchpad
// Mismo chip pero en versión Select dropdown
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '/ui/components/basics/select/Select.tsx';

export function ScratchpadBlockTypeSelect({
 value,
 onChange,
 types,
}: {
 value: string;
 onChange: (v: string) => void;
 types: { type: string; icon: string; label: string }[];
}) {
 return (
 <Select value={value} onValueChange={onChange}>
 <SelectTrigger>
 <SelectValue placeholder="Tipo" />
 </SelectTrigger>
 <SelectContent>
 {types.map(t => (
 <SelectItem key={t.type} value={t.type} icon={t.icon}>
 {t.label}
 </SelectItem>
 ))}
 </SelectContent>
 </Select>
 );
}

// Hook reusable: mismo que usa CodeEditor para atomic select
// Para que el scratch pad también pueda tener textarea con chips atómicos de 14ch
import { useRef } from 'preact/hooks';
export function useScratchpadAtomicChips(widthCh = 14) {
 const CHIP_CHAR = ' '; // figure space = 1ch
 const ref = useRef<HTMLTextAreaElement>(null);
 const chipPlaceholder = CHIP_CHAR.repeat(widthCh);

 const getChipRanges = (disp: string) => {
 const ranges: { start: number; end: number; idx: number }[] = [];
 let order = 0;
 let i = 0;
 while (i < disp.length) {
 if (disp[i] === CHIP_CHAR) {
 let j = i;
 while (j < disp.length && disp[j] === CHIP_CHAR) j++;
 ranges.push({ start: i, end: j, idx: order });
 order++;
 i = j;
 } else i++;
 }
 return ranges;
 };

 const handleKeyDown = (e: KeyboardEvent) => {
 const el = ref.current;
 if (!el) return;
 const s = el.selectionStart;
 const t = el.selectionEnd;
 const ranges = getChipRanges(el.value);
 if (s!== t && (e.key === 'Backspace' || e.key === 'Delete')) {
 const overlapping = ranges.filter(r => s < r.end && t > r.start);
 if (overlapping.length) {
 e.preventDefault();
 let expS = s;
 let expT = t;
 for (const r of ranges) if (r.start < expT && r.end > expS) { expS = Math.min(expS, r.start); expT = Math.max(expT, r.end); }
 const next = el.value.slice(0, expS) + el.value.slice(expT);
 el.value = next;
 el.setSelectionRange(expS, expS);
 el.dispatchEvent(new Event('input', { bubbles: true }));
 }
 }
 };

 return { ref, chipPlaceholder, getChipRanges, handleKeyDown, CHIP_CHAR, widthCh };
}

export default ScratchpadImageSelect;
