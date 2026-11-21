// The ComfyUI music forge delegates playback to Music's existing transport.
// Music owns the player and publishes its state to the Notifications widget.
import { useCallback, useEffect, useState } from 'preact/hooks';
import { api } from '../../../../api';
import { onEvent } from '../../../../events';
import type { Track } from '../../../music/scripts/library';
import { requestMusicPlayback } from '../../../music/scripts/playback';
import { AiMusic } from './AiMusic';

interface Library { tracks: Track[] }
interface MusicTarget { workspace?: string; path?: string }

export function MusicAudio({ navTarget }: { navTarget?: MusicTarget | null }) {
  const [tracks, setTracks] = useState<Track[]>([]);

  useEffect(() => {
    let mounted = true;
    const reload = () => {
      api<Library>('/music/library').then(
        library => { if (mounted) setTracks(library.tracks ?? []); },
        () => { if (mounted) setTracks([]); }
      );
    };
    reload();
    const unsubscribe = onEvent(event => {
      if (event.type === 'music_changed') reload();
    });
    return () => { mounted = false; unsubscribe(); };
  }, []);

  const onPlay = useCallback((path: string, playlist?: string[]) => {
    requestMusicPlayback({ path, playlist });
  }, []);

  return <AiMusic tracks={tracks} navTarget={navTarget} onPlay={onPlay} />;
}
