import { h, render } from 'preact';
import { useState, useMemo } from 'preact/hooks';
import { cloneElement } from 'preact';
import { Lightbox } from '../lightbox/Lightbox.tsx';
import { Row } from '../layout/Layout.tsx';
import './image.css';

type ImageStatus = 'loading' | 'loaded' | 'error';

// ── utils que estaban inventados en cada módulo, ahora centralizados ──
export function fileTokens(size: number) { return Math.max(12, Math.round((size || 80000) / 24)); }
export function visionTokens(w: number, h: number) {
 if (!w || !h) return 0;
 // aprox OpenAI vision: 85 base + 170 * tiles (512px)
 const tilesW = Math.ceil(w / 512);
 const tilesH = Math.ceil(h / 512);
 return 85 + 170 * tilesW * tilesH;
}
export function short(n: number) { return n >= 1000? `${(n/1000).toFixed(1)}k` : `${n}`; }
export function artSrc(path?: string) {
 if (!path) return '';
 if (path.startsWith('http') || path.startsWith('data:') || path.startsWith('blob:')) return path;
 // vesper music: /api/music/art?path=...
 return `/api/music/art?path=${encodeURIComponent(path)}`;
}
export function dataUrlOf(img: { mimeType: string; data: string }) { return `data:${img.mimeType};base64,${img.data}`; }

// Helper para abrir lightbox desde DOM creado a mano (textarea inline)
export function openImageLightbox(src: string, alt = '') {
 const host = document.createElement('div');
 document.body.appendChild(host);
 const close = () => { render(null, host); host.remove(); };
 render(<Lightbox src={src} alt={alt} onClose={close} />, host);
}

// Root: maneja loading | loaded | error + expandable
export function Image({
 className = '',
 variant = 'default',
 size,
 radius,
 aspect,
 fit = 'cover',
 expandable = false,
 lightboxSrc,
 onSave,
 alt = '',
 src,
 children,
 style = {},
 onClick,
 ...rest
}: any) {
 const [status, setStatus] = useState<ImageStatus>('loading');
 const [open, setOpen] = useState(false);
 const kids = (Array.isArray(children)? children : [children]).filter(Boolean);
 const sizeStyle = typeof size === 'number'? { width: size, height: size } : {};
 const aspectStyle = aspect? { aspectRatio: aspect } : {};
 const mergedStyle = {...aspectStyle,...sizeStyle,...style };
 const fullSrc = lightboxSrc || src || (kids.find((c: any) => c.type === ImageSrc)?.props?.src);
 const cls = ['vesper-image', `is-${variant}`, size && typeof size === 'string'? `is-size-${size}` : '', radius? `is-radius-${radius}` : '', fit? `is-fit-${fit}` : '', `is-status-${status}`, expandable? 'is-expandable' : '', className].filter(Boolean).join(' ');
 const handleClick = (e: any) => { if (open) { e.stopPropagation(); return; } onClick?.(e); if (expandable && fullSrc) setOpen(true); };
 return (
 <>
 <span class={cls} style={mergedStyle} onClick={expandable? handleClick : onClick} {...rest}>
 {kids.map((child: any) => {
 if (child.type === ImageSrc) {
 if (status === 'error') return null;
 return cloneElement(child, { onLoad: () => setStatus('loaded'), onError: () => setStatus('error'), fit, status });
 }
 if (child.type === ImageFallback) return status === 'loaded'? null : child;
 return child;
 })}
 </span>
 {expandable && open && fullSrc && <Lightbox src={fullSrc} alt={alt} onClose={() => setOpen(false)} onSave={onSave && ((url: string) => { onSave(url); setOpen(false); })} />}
 </>
 );
}

export function ImageSrc({ src, alt = '', className = '', onLoad, onError, fit, status, loading = 'lazy', ...rest }: any) {
 return <img class={['vesper-image-src', className].filter(Boolean).join(' ')} src={src} alt={alt} loading={loading} onLoad={onLoad} onError={onError} data-status={status} {...rest} />;
}
export function ImageFallback({ children, className = '', ...rest }: any) {
 return <span class={['vesper-image-fallback', className].filter(Boolean).join(' ')} {...rest}>{children || 'IMG'}</span>;
}
export function ImageBadge({ children, variant = 'default', className = '', ...rest }: any) {
 const cls = ['vesper-image-badge', `is-${variant}`, className].filter(Boolean).join(' ');
 return <span class={cls} {...rest}>{children}</span>;
}
export function ImageActions({ children, className = '', ...rest }: any) {
 return <span class={['vesper-image-actions', className].filter(Boolean).join(' ')} {...rest}>{children}</span>;
}
// ── traído de Avatar: status dot mapeado a tonos semánticos ──
export function ImageStatusDot({ status = 'online', className = '', ...rest }: any) {
 const cls = ['vesper-image-badge', 'is-dot', `vesper-avatar-badge-${status}`, `is-${status}`, className].filter(Boolean).join(' ');
 return <span class={cls} title={status} {...rest} />;
}
export function ImageGroupCount({ children, className = '', ...rest }: any) {
 return <span class={['vesper-image', 'is-avatar', 'vesper-avatar-group-count', className].filter(Boolean).join(' ')} {...rest}>{children}</span>;
}

// Inline chip — trae features de textarea viejo: name, tokens, sizeLabel, remove, expandable, fileTokens
export function ImageInline({ src, name = 'foto', tokens, sizeLabel, onRemove, onExpand, expandable = true, className = '', alt, w, h, ...rest }: any) {
 const [open, setOpen] = useState(false);
 const badge = useMemo(() => {
 if (sizeLabel) return sizeLabel;
 if (tokens!== undefined) return `≈${typeof tokens === 'number'? short(tokens) : tokens}`;
 if (w && h) return `≈${short(visionTokens(w,h))}`;
 return undefined;
 }, [tokens, sizeLabel, w, h]);
 return (
 <>
 <span class={['vesper-image', 'is-inline', 'is-chip', expandable? 'is-expandable' : '', className].filter(Boolean).join(' ')} contentEditable={false} onClick={expandable? () => onExpand ? onExpand() : setOpen(true) : undefined} data-name={name} {...rest}>
 <img class="vesper-image-src is-thumb" src={src} alt={alt || name} />
 <span class="vesper-image-label">{name}</span>
 {badge && <span class="vesper-image-badge is-token">{badge}</span>}
 {onRemove && <button type="button" class="vesper-image-remove" onClick={(e: any) => { e.stopPropagation(); onRemove(); }} title="Quitar">×</button>}
 </span>
 {expandable && !onExpand && open && <Lightbox src={src} alt={alt || name} onClose={() => setOpen(false)} />}
 </>
 );
}

// Attachment — trae features de ChatView: visionTokens, draw, remove, token badge
export function ImageAttachment({ src, name = 'imagen', tokens, sizeLabel, onRemove, onEdit, expandable = true, className = '', alt, w, h, mimeType, data, ...rest }: any) {
 const [open, setOpen] = useState(false);
 const fullSrc = src || (mimeType && data? dataUrlOf({ mimeType, data }) : '');
 const badge = useMemo(() => {
 if (sizeLabel) return sizeLabel;
 if (tokens!== undefined) return `≈${typeof tokens === 'number'? short(tokens) : tokens}`;
 if (w && h) return `≈${short(visionTokens(w,h))}`;
 return undefined;
 }, [tokens, sizeLabel, w, h]);
 return (
 <>
 <span class={['vesper-image', 'is-attachment', expandable? 'is-expandable' : '', className].filter(Boolean).join(' ')} {...rest}>
 {fullSrc? <img class="vesper-image-src is-thumb" src={fullSrc} alt={alt || name} onClick={(e: any) => { if (expandable) { e.stopPropagation(); setOpen(true); } onEdit?.(e); }} /> : <span class="vesper-image-fallback">IMG</span>}
 <span class="vesper-image-label">{name}</span>
 {badge && <span class="vesper-image-badge is-token" title={w && h? `${w}×${h}` : undefined}>{badge}</span>}
 {onEdit && <button type="button" class="vesper-image-action" onClick={onEdit} title="Dibujar / Editar">Edit</button>}
 {onRemove && <button type="button" class="vesper-image-action is-remove" onClick={(e: any) => { e.stopPropagation(); onRemove(); }} title="Quitar">×</button>}
 </span>
 {expandable && open && fullSrc && <Lightbox src={fullSrc} alt={alt || name} onClose={() => setOpen(false)} />}
 </>
 );
}

// Traído de BlockCard: parsea![alt](src) y file:// dentro de texto - inline tipo chat
// texto [img] texto texto [img] texto texto - render como chat

export function ImageInlinePreview({ text, className = '', maxVisible = 20, inline = false,...rest }: any) {
 const parts = useMemo(() => {
 if (!text) return [];
 const re = /!\[([^\]]*)\]\(([^)]+)\)/g;
 const out: any[] = [];
 let last = 0;
 let m: RegExpExecArray | null;
 while ((m = re.exec(text))!== null) {
 if (m.index > last) out.push({ kind: 'text', txt: text.slice(last, m.index) });
 out.push({ kind: 'img', alt: m[1], src: m[2] });
 last = m.index + m[0].length;
 }
 if (last < text.length) out.push({ kind: 'text', txt: text.slice(last) });
 const fileUrlRe = /file:\/\/[^\s]+/g;
 for (const u of (text.match(fileUrlRe) || [])) {
 if (!out.some((p:any)=>p.src===u)) out.push({ kind: 'img', alt: 'image', src: u });
 }
 const dataUrlRe = /data:image\/[^;]+;base64,[^\s)]+/g;
 for (const u of (text.match(dataUrlRe) || [])) {
 if (!out.some((p:any)=>p.src===u)) out.push({ kind: 'img', alt: 'image', src: u });
 }
 return out;
 }, [text]);
 if (!parts.length) return null;
 return (
 <span class={['vesper-inline-preview', className].filter(Boolean).join(' ')} style={{ display: inline? 'inline' : 'block', lineHeight: '1.7', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxWidth: '100%' }} {...rest}>
 {parts.map((p:any,i:number)=> p.kind==='text'? (
 <span key={i} style={{ whiteSpace: 'pre-wrap' }}>{p.txt}</span>
 ) : (
 <span key={i} style={{ display: 'inline-block', verticalAlign: 'middle', margin: '3px 6px' }}>
 <SimpleImage src={p.src} alt={p.alt||'image'} radius="md" size={72} expandable={true} style={{ maxWidth: '200px', maxHeight: '120px' }} />
 </span>
 ))}
 </span>
 );
}


// Traído de music: cover + thumb con artSrc y fallback icono
export function ImageMusicCover({ path, src, alt = '', fallbackIcon = 'music', radius = 'lg', expandable = true, className = '', style, ...rest }: any) {
 const finalSrc = src || artSrc(path);
 if (!finalSrc) return <span class={`vesper-music-group-empty ${className}`}>{fallbackIcon}</span>;
 return <SimpleImage src={finalSrc} alt={alt} radius={radius} expandable={expandable} className={className} style={style} {...rest} />;
}
export function ImageMusicThumb({ path, src, alt = '', size = 36, radius = 'sm', className = '', ...rest }: any) {
 const finalSrc = src || artSrc(path);
 if (!finalSrc) return <span class={`vesper-music-thumb is-empty ${className}`}><span>IMG</span></span>;
 return <SimpleImage src={finalSrc} alt={alt} size={size} radius={radius} className={['vesper-music-thumb', className].filter(Boolean).join(' ')} expandable={false} {...rest} />;
}

// Traído de Atelier: imagen principal + historial con slider
// (el slider/badge lo maneja el padre, aquí solo el strip de thumbs)
export function ImageHistoryStrip({ images, idx, onSelect, className = '', ...rest }: any) {
 if (!images?.length) return null;
 return (
   <Row gap={1} scroll w="fill" aria-label="Historial de imágenes"
     className={['vesper-image-history', className].filter(Boolean).join(' ')} {...rest}>
     {images.map((o: any, i: number) => (
       <button type="button" key={o.id || i}
         class={['vesper-image-history-item', i === idx && 'is-active'].filter(Boolean).join(' ')}
         aria-label={`Imagen ${i + 1} de ${images.length}`}
         aria-pressed={i === idx} onClick={() => onSelect?.(i)}>
         <SimpleImage src={o.url || o.src} alt="" size={64} radius="md" expandable={false} />
       </button>
     ))}
   </Row>
 );
}

// Traído de ChatView: tray de attachments con combine + trash all
export function ImageAttachmentTray({ attachments, onRemoveAt, onRemoveAll, onCombine, onDraw, combineCost, className = '', ...rest }: any) {
 if (!attachments?.length) return null;
 const hasImages = attachments.filter((a:any) => a.image).length > 1;
 return (
 <div class={['vesper-image-tray', className].filter(Boolean).join(' ')} style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }} {...rest}>
 {attachments.map((a:any,i:number) => (
 <ImageAttachment key={i} src={a.image? dataUrlOf(a.image) : undefined} name={a.name} w={a.size?.w} h={a.size?.h} mimeType={a.image?.mimeType} data={a.image?.data} onRemove={() => onRemoveAt?.(i)} onEdit={a.image? () => onDraw?.(i, a) : undefined} />
 ))}
 {hasImages && onCombine && <button class="vesper-image-action" onClick={onCombine} title={`Combinar — ${combineCost? combineCost() : ''}`}>layers</button>}
 {attachments.length > 1 && onRemoveAll && <button class="vesper-image-action is-remove" onClick={onRemoveAll} title="Quitar todo">trash</button>}
 </div>
 );
}

export function ImageGroup({ className = '', columns = 3, gap = 2, scroll = false, children, ...rest }: any) {
 return <div class={['vesper-image-group', scroll ? 'is-scroll' : '', className].filter(Boolean).join(' ')} style={{ '--vesper-image-group-columns': columns, '--vesper-image-group-gap': `${gap * 4}px` } as any} {...rest}>{children}</div>;
}

// SimpleImage — ahora con token auto, w/h → visionTokens, y status dot opcional
export function SimpleImage({ src, alt = '', fallback, variant = 'default', size, radius = 'md', aspect, fit = 'cover', tokens, w, h, statusDot, expandable = true, className = '', ...rest }: any) {
  const badge = useMemo(() => {
    if (tokens !== undefined) return `≈${typeof tokens === 'number' ? short(tokens) : tokens}`;
    if (w && h) return `≈${short(visionTokens(w, h))}`;
    return undefined;
  }, [tokens, w, h]);
  return (
    <Image variant={variant} size={size} radius={radius} aspect={aspect} fit={fit} src={src} alt={alt} expandable={expandable} lightboxSrc={src} className={`${expandable ? 'is-expandable' : ''} ${className}`.trim()} {...rest}>
      <ImageSrc src={src} alt={alt} />
      <ImageFallback>{fallback || alt?.slice(0, 2).toUpperCase() || 'IMG'}</ImageFallback>
      {badge && <ImageBadge variant="token">{badge}</ImageBadge>}
      {statusDot && <ImageStatusDot status={statusDot} />}
    </Image>
  );
}

// Variante dedicada: clic para expandir
export function ImageExpandable({ src, alt = '', fallback, variant = 'default', size, radius = 'md', aspect, fit = 'cover', tokens, className = '', ...rest }: any) {
 return <SimpleImage src={src} alt={alt} fallback={fallback} variant={variant} size={size} radius={radius} aspect={aspect} fit={fit} tokens={tokens} expandable={true} className={className} {...rest} />;
}

export * from './viewer.tsx';
