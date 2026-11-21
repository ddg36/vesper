// ImageSelect - reusable Select component for scratchpad and code-editor
// Combina Select base + SelectImageChip atómico (14ch)
// Tipos de select!! para imágenes como pediste
import { h } from 'preact';
import { useState, useMemo } from 'preact/hooks';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from './Select.tsx';
import { SelectImageChip } from './SelectImageChip.tsx';
import { Lightbox } from '../lightbox/Lightbox.tsx';
import './select-image.css';

type ImageOption = {
 value: string; // src
 label: string;
 src: string;
 alt?: string;
 token?: string;
};

// ── ImageSelect: dropdown que muestra thumbs ──
export function ImageSelect({
 value,
 options,
 onChange,
 placeholder = 'Selecciona imagen',
}: {
 value?: string;
 options: ImageOption[];
 onChange?: (v: string) => void;
 placeholder?: string;
}) {
 return (
 <Select value={value} onValueChange={onChange}>
 <SelectTrigger>
 <SelectValue placeholder={placeholder} />
 </SelectTrigger>
 <SelectContent>
 {options.map(o => (
 <SelectItem key={o.value} value={o.value}>
 <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
 <img src={o.src} alt={o.alt || o.label} style={{ width: '22px', height: '22px', borderRadius: '6px', objectFit: 'cover' }} />
 {o.label} {o.token && <span style={{ opacity: 0.6, fontSize: '10px' }}>{o.token}</span>}
 </span>
 </SelectItem>
 ))}
 </SelectContent>
 </Select>
 );
}

// ── ImageChipSelect: lista de chips atómicos seleccionables (reusable scratch pad) ──
// Este es el componente que usas en scratch pad prose y en code-editor
// - 14ch = atomic, igual que highlight.ts
// - chip mediano = thumb + label(6) + ≈128
// - comportamiento Select: click selecciona, expand abre lightbox

export function ImageChipSelect({
 images,
 selectedIndex,
 onSelect,
 onRemove,
 removable = false,
 widthCh = 14,
 className = '',
}: {
 images: { src: string; alt?: string; label?: string; token?: string }[];
 selectedIndex?: number | null;
 onSelect?: (index: number, src: string) => void;
 onRemove?: (index: number, src: string) => void;
 removable?: boolean;
 widthCh?: number;
 className?: string;
}) {
 const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);

 return (
 <>
 <div class={['vesper-image-chip-select', className].filter(Boolean).join(' ')} style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', padding: '4px 0' }}>
 {images.map((img, i) => (
 <SelectImageChip
 key={`${img.src}-${i}`}
 src={img.src}
 alt={img.alt || img.label || 'foto'}
 label={img.label || img.alt}
 token={img.token || '≈128'}
 selected={selectedIndex === i}
 removable={removable}
 widthCh={widthCh}
 onSelect={() => onSelect?.(i, img.src)}
 onRemove={() => onRemove?.(i, img.src)}
 onExpand={(src, alt) => setLightbox({ src, alt })}
 />
 ))}
 </div>
 {lightbox && <Lightbox src={lightbox.src} alt={lightbox.alt} onClose={() => setLightbox(null)} />}
 </>
 );
}

// ── Hook para convertir texto con![alt](src) en options ──
export function useImageOptions(text: string) {
 return useMemo(() => {
 const re = /!\[([^\]]*)\]\(([^)]+)\)/g;
 const opts: ImageOption[] = [];
 let m: RegExpExecArray | null;
 while ((m = re.exec(text))!== null) {
 if (m[2]) opts.push({ value: m[2], label: (m[1] || 'foto').slice(0, 12), src: m[2], alt: m[1], token: '≈128' });
 }
 return opts;
 }, [text]);
}

export default ImageSelect;
