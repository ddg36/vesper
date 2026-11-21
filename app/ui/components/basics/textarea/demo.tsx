import { useState as useDemoState } from 'preact/hooks';
import { Stack as DemoStack } from '/ui/components/basics/layout/Layout.tsx';
import { Textarea, TextareaAttachment } from './Textarea.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { ImageInline, openImageLightbox } from '../image/Image.tsx';
import '../image/image.css';

function InlineDemo() {
 const [serialized, setSerialized] = useDemoState('');
 const loadExample = () => {
 const editor = document.querySelector('.demo-inline.vesper-inline-editor') as HTMLElement;
 if (!editor) return;
 editor.innerHTML = '';
 editor.appendChild(document.createTextNode('foto de consola '));
 // ahora usa clases de image, no inventadas
 const chip1 = document.createElement('span');
 chip1.contentEditable = 'false';
 chip1.className = 'vesper-image is-inline is-chip is-expandable';
 chip1.dataset.name = 'consola.png';
 chip1.innerHTML = `<img class="vesper-image-src is-thumb" src="https://picsum.photos/seed/consola1/80/80" alt="consola" /><span class="vesper-image-label">consola.png</span><span class="vesper-image-badge is-token">≈128</span><button class="vesper-image-remove" type="button" title="Quitar">×</button>`;
 chip1.querySelector('button')?.addEventListener('click', () => { chip1.remove(); });
 chip1.addEventListener('click', (e) => {
 const t = e.target as HTMLElement;
 if (t.classList.contains('vesper-image-remove')) return;
 const src = (chip1.querySelector('img') as HTMLImageElement)?.src;
 if (src) openImageLightbox(src, 'consola.png');
 });
 editor.appendChild(chip1);
 editor.appendChild(document.createTextNode(' luego aca hay foto dos de consola '));
 const chip2 = document.createElement('span');
 chip2.contentEditable = 'false';
 chip2.className = 'vesper-image is-inline is-chip is-expandable';
 chip2.dataset.name = 'consola2.png';
 chip2.innerHTML = `<img class="vesper-image-src is-thumb" src="https://picsum.photos/seed/consola2/80/80" alt="consola2" /><span class="vesper-image-label">consola2.png</span><span class="vesper-image-badge is-token">≈96</span><button class="vesper-image-remove" type="button" title="Quitar">×</button>`;
 chip2.querySelector('button')?.addEventListener('click', () => { chip2.remove(); });
 editor.appendChild(chip2);
 editor.appendChild(document.createTextNode(' y sigue el texto — ahora con image centralizado + expandible'));
 editor.dispatchEvent(new Event('input', { bubbles: true }));
 };
 return (
 <Stack gap={2} style="max-width:640px;" className="demo-inline">
 <h4 style="margin:0;font-size:12px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:var(--vesper-text-dim)">inline — reusa Image + expandible</h4>
 <Textarea
 variant="inline"
 placeholder="foto de consola [foto] luego aca hay foto dos... arrastra imagenes dentro del texto (clic para expandir)"
 onInput={(e: any) => setSerialized(e.currentTarget.value)}
 onFiles={(f: File[]) => console.log('inline files', f)}
 />
 <div style="display:flex;gap:8px;align-items:center;">
 <button style="font-size:11px;padding:5px 10px;border-radius:6px;border:1px solid var(--vesper-border);background:var(--vesper-surface);cursor:pointer;" onClick={loadExample}>Cargar ejemplo</button>
 <span style="font-size:11px;color:var(--vesper-text-dim);font-family:var(--vesper-font-mono)">{serialized}</span>
 </div>
 <div style="font-size:13px;line-height:1.8;padding:10px 12px;border:1px solid var(--vesper-border);border-radius:8px;background:var(--vesper-surface);">
 Usando Image directo:{' '}
 <ImageInline src="https://picsum.photos/seed/consola1/200/200" name="consola.png" tokens={128} expandable={true} />{' '}
 texto y mas
 </div>
 </Stack>
 );
}

function ComposerDemo() {
 const [text, setText] = useDemoState('');
 const [files, setFiles] = useDemoState<File[]>([]);
 const [previews, setPreviews] = useDemoState<{name: string, url: string}[]>([]);
 const handleFiles = (incoming: File[]) => {
 setFiles(f => [...f,...incoming]);
 incoming.forEach(file => { if (file.type.startsWith('image/')) { const url = URL.createObjectURL(file); setPreviews(p => [...p, { name: file.name, url }]); } });
 };
 const removeAt = (i: number) => {
 setFiles(f => f.filter((_, j) => j!== i));
 setPreviews(p => { const copy = [...p]; if (copy[i]?.url) URL.revokeObjectURL(copy[i].url); copy.splice(i, 1); return copy; });
 };
 return (
 <Stack gap={2} style="max-width:520px;">
 <h4 style="margin:0;font-size:12px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:var(--vesper-text-dim)">composer — reusa ImageAttachment expandible</h4>
 <Textarea variant="composer" autoGrow maxRows={8} rows={2} value={text} placeholder="Escribe, arrastra o pega — clic en thumb expande" onInput={(e: any) => setText(e.currentTarget.value)} onFiles={handleFiles} attachments={previews.map((p, i) => (<TextareaAttachment key={i} name={p.name} src={p.url} onRemove={() => removeAt(i)} sizeLabel={`${(files[i]?.size/1024|0)}kB`} />))} />
 <div style="font-size:11px;color:var(--vesper-text-dim)">{files.length} archivo(s)</div>
 </Stack>
 );
}

export function Demo() {
 const [text, setText] = useDemoState('');
 return (
 <DemoStack gap={8}>
 <InlineDemo />
 <ComposerDemo />
 <Stack gap={2} style="max-width:520px;">
 <h4 style="margin:0;font-size:12px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:var(--vesper-text-dim)">base</h4>
 <Textarea autoGrow maxRows={8} rows={2} value={text} variant={text.startsWith('!')? 'terminal' : 'default'} placeholder="autoGrow" onInput={(e: any) => setText(e.currentTarget.value)} />
 </Stack>
 </DemoStack>
 );
}
