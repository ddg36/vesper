// Clipboard PNG support shared by every image viewer and lightbox editor.
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '/ui/src/i18n.ts';

/** Browser clipboard writes must start from the click, before the image is rendered asynchronously. */
export function writeImagePng(png: Promise<Blob> | Blob): Promise<void> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    return Promise.reject(new Error('Image clipboard unavailable'));
  }
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': Promise.resolve(png) })]);
}

export function imageElementPng(image: HTMLImageElement): Promise<Blob> {
  if (!image.complete || !image.naturalWidth || !image.naturalHeight) return Promise.reject(new Error('Image not loaded'));
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('Canvas unavailable'));
  ctx.drawImage(image, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG export failed')), 'image/png'));
}

/** Handle copy, busy state, error and success once for every basic that supplies a PNG. */
export function useImageCopy(getPng?: () => Blob | Promise<Blob>) {
  const [copying, setCopying] = useState(false);
  const [status, setStatus] = useState('');
  const pending = useRef(false);
  const source = useRef(getPng);
  source.current = getPng;

  useEffect(() => {
    if (!status) return;
    const id = setTimeout(() => setStatus(''), 2500);
    return () => clearTimeout(id);
  }, [status]);

  const copy = async () => {
    if (!source.current || pending.current) return;
    pending.current = true;
    setCopying(true);
    setStatus('');
    try {
      // The clipboard write is invoked in this synchronous click handler.
      await writeImagePng(Promise.resolve().then(() => source.current!()));
      setStatus(t('lightbox.copied'));
    } catch {
      setStatus(t('lightbox.copy_error'));
    } finally {
      pending.current = false;
      setCopying(false);
    }
  };
  return { copy, copying, status };
}
