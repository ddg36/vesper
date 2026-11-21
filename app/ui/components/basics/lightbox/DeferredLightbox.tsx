import type { ComponentType, FunctionComponent } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Portal } from '../_shared/Portal.tsx';
import { useModalFocus } from '../_shared/useModalFocus.ts';
import { Stack } from '../layout/Layout.tsx';
import { Spinner } from '../spinner/Spinner.tsx';
import { PlainLightbox, type LightboxProps } from './Lightbox.tsx';
import { LightboxBar } from './LightboxBar.tsx';

function LoadingImage(props: LightboxProps) {
  const panel = useRef<HTMLDivElement>(null);
  useModalFocus(true, panel, props.onClose);
  return <div ref={panel} class="vesper-lightbox" role="dialog" aria-modal="true" aria-busy="true" aria-label={props.alt || undefined}
    onMouseDown={event => { if (event.target === event.currentTarget) props.onClose(); }}>
    <Stack align="center" gap={3}>
      <img src={props.src} alt={props.alt ?? ''} />
      <Spinner size={24} />
    </Stack>
    <LightboxBar zoom={1} onClose={props.onClose} onPrevious={props.onPrevious} onNext={props.onNext}
      mediaIndex={props.mediaIndex} mediaCount={props.mediaCount} />
  </div>;
}

/** Inject the app's editor loader without importing a higher-level component.
 *  Share the code request, never image state. Reopening retries a failed load. */
export function deferLightboxEditor(load: () => Promise<ComponentType<LightboxProps>>): FunctionComponent<LightboxProps> {
  let Loaded: ComponentType<LightboxProps> | null = null;
  let pending: Promise<ComponentType<LightboxProps>> | null = null;
  const request = () => pending ??= Promise.resolve().then(load).then(component => {
    Loaded = component;
    return component;
  }).finally(() => { pending = null; });

  return function DeferredLightbox(props: LightboxProps) {
    const [Editor, setEditor] = useState(() => Loaded);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (Editor) return;
      let disposed = false;
      request().then(component => {
        if (!disposed) setEditor(() => component);
      }, () => { if (!disposed) setFailed(true); });
      return () => { disposed = true; };
    }, []);
    if (Editor) return <Editor {...props} />;
    // Keep a working basic viewer if the optional editor chunk is unavailable.
    if (failed) return <PlainLightbox {...props} />;
    return <Portal><LoadingImage {...props} /></Portal>;
  };
}
