// Audio preview for Remix and Mix. A native media element is the fast path;
// a Web Audio decoder is the fallback when Chromium never starts streaming.
// Never infer audible playback from the 'play' event alone.
import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { t } from '../../../../i18n';
import type { TrackSource } from './TrackSourcePicker.tsx';
import './track-audio-preview.css';

type PlaybackState = 'idle' | 'loading' | 'playing' | 'error';
type ActivePreview = { id: symbol; stop: () => void };
let activePreview: ActivePreview | null = null;

export function trackPreviewUrl(choice: TrackSource | null | undefined): string | null {
  if (!choice) return null;
  if (choice.track) return `/api/music/file?path=${encodeURIComponent(choice.track)}`;
  if (!choice.source) return null;
  return `/api/comfyui/view?filename=${encodeURIComponent(choice.source)}&type=input&subfolder=`;
}

export function TrackAudioPreview({ source, disabled = false }: {
  source: TrackSource | null | undefined;
  disabled?: boolean;
}) {
  const element = useRef<HTMLAudioElement>(null);
  const owner = useRef(Symbol('music-preview'));
  const version = useRef(0);
  const decoder = useRef<AudioContext | null>(null);
  const bufferSource = useRef<AudioBufferSourceNode | null>(null);
  const request = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<PlaybackState>('idle');
  const [detail, setDetail] = useState('');
  const url = trackPreviewUrl(source);

  const stop = (quiet = false) => {
    version.current += 1;
    request.current?.abort();
    request.current = null;
    if (bufferSource.current) {
      bufferSource.current.onended = null;
      try { bufferSource.current.stop(); } catch { /* already ended */ }
      bufferSource.current.disconnect();
      bufferSource.current = null;
    }
    if (decoder.current) {
      void decoder.current.close().catch(() => {});
      decoder.current = null;
    }
    const audio = element.current;
    if (audio) {
      audio.pause();
      try { audio.currentTime = 0; } catch { /* metadata unavailable */ }
    }
    if (activePreview?.id === owner.current) activePreview = null;
    if (!quiet) {
      setStatus('idle');
      setDetail('');
    }
  };

  // Switching tracks, Remix modes or Mix slots also stops their sound.
  useEffect(() => () => stop(true), [url]);

  const toggle = async () => {
    const audio = element.current;
    if (!url || disabled || !audio) return;
    if (status === 'playing' || status === 'loading') {
      stop();
      return;
    }
    activePreview?.stop();
    stop(true);
    const v = version.current;
    activePreview = { id: owner.current, stop: () => stop() };
    setStatus('loading');
    setDetail('');

    // Resume on the click itself so the browser does not reject the gesture.
    let ctx: AudioContext;
    try {
      ctx = new AudioContext();
      decoder.current = ctx;
      const resumed = ctx.resume();
      // Media streaming is cheap; wait briefly for it to actually become ready.
      const streamStarted = await Promise.race([
        audio.play().then(() => audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA,
          () => false),
        new Promise<boolean>(resolve => setTimeout(() => resolve(false), 2400)),
      ]);
      if (v !== version.current) return;
      if (streamStarted && !audio.paused && audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        await ctx.close();
        if (decoder.current === ctx) decoder.current = null;
        if (v === version.current) setStatus('playing');
        return;
      }

      // A media element can report 'play' while readyState=0 and time=0.
      // Decode the original bytes directly if that stream never started.
      audio.pause();
      await resumed;
      if (v !== version.current) return;
      const ctl = new AbortController();
      request.current = ctl;
      const response = await fetch(url, { signal: ctl.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.arrayBuffer();
      if (v !== version.current) return;
      const buffer = await ctx.decodeAudioData(data);
      if (v !== version.current) return;
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(ctx.destination);
      node.onended = () => {
        if (v === version.current) stop();
      };
      bufferSource.current = node;
      node.start();
      setStatus('playing');
    } catch (err) {
      if (v !== version.current) return;
      stop(true);
      setStatus('error');
      setDetail(err instanceof Error ? err.message : String(err));
    }
  };

  const unavailable = !url;
  const tooltip = unavailable ? t('suno.preview_unavailable') :
    status === 'loading' ? t('suno.preview_loading') :
    status === 'playing' ? t('suno.preview_pause') :
    status === 'error' ? `${t('suno.preview_retry')}: ${detail}` :
    t('suno.preview_play');

  return <span className="vesper-music-audio-preview" data-playback={status}>
    <Button iconOnly size="sm"
      variant={status === 'playing' ? 'secondary' : 'ghost'}
      className={status === 'playing' ? 'vesper-music-preview-button is-playing' :
        status === 'loading' ? 'vesper-music-preview-button is-loading' :
        status === 'error' ? 'vesper-music-preview-button is-error' : 'vesper-music-preview-button'}
      icon={status === 'playing' || status === 'loading' ? 'pause' : 'play'}
      title={tooltip} aria-label={tooltip}
      disabled={disabled || unavailable}
      onClick={() => { void toggle(); }} />
    {url && <audio ref={element} src={url} preload="metadata"
      onEnded={() => { if (!bufferSource.current) stop(); }}
      onError={() => {
        // Don't show a false failure before the Web Audio fallback completes.
      }}
    />}
  </span>;
}
