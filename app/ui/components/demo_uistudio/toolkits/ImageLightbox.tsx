import { useEffect } from 'preact/hooks';
import { Portal } from '/ui/components/basics/_shared/Portal.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import type { LightboxProps } from '/ui/components/basics/lightbox/Lightbox.tsx';
import { ImageEditor } from './toolkits.tsx';

/** The lightbox with the editor inside: the image bar as always (zoom, real size, fit, grid, crop, turns,
 *  mirrors, download, close) and the wrench that shows or hides the drawing tools. Register it with
 *  `setLightboxEditor` and every image in the app opens in it. */
export function ImageLightbox({ src, alt = '', onClose, onSave, onPaint, onPrevious, onNext, mediaIndex, mediaCount, actionButtons }: LightboxProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // An open tool/color popover owns the first Escape. Closing the whole
      // picture at the same time would discard the editor unexpectedly.
      if (document.querySelector('.vesper-popover-content, .vesper-dropdown-menu-content')) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <Portal>
      <div class="vesper-lightbox" role="dialog" aria-modal="true" aria-label={alt || 'Image'}
        onMouseDown={(e: any) => { if (e.target === e.currentTarget) { e.stopPropagation(); onClose(); } }}
        onClick={(e: any) => e.stopPropagation()}>
        <Stack w="min(1280px, 94vw)" h="88vh" className="vesper-lightbox-editor">
          <ImageEditor src={src} onClose={onClose} onChange={onSave} onPaint={onPaint}
            onPrevious={onPrevious} onNext={onNext} mediaIndex={mediaIndex} mediaCount={mediaCount} actions={actionButtons} />
        </Stack>
      </div>
    </Portal>
  );
}
