// A single source selector for Remix and each Mix slot.
// Windows' native file dialog is opened by the browser's <input type="file">;
// external audio files are uploaded before they are used by either workflow.
import { h } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../../i18n';
import { label, type Track } from '../../../music/scripts/library';
import * as forge from '../../scripts/music/forge';
import { TrackAudioPreview } from './TrackAudioPreview.tsx';
import './track-source-picker.css';

export interface TrackSource {
  track?: string;
  source?: string;
  name: string;
}

const MAX_AUDIO_BYTES = 96 * 1024 * 1024;
const AUDIO_EXT = /\.(?:mp3|wav|flac|m4a|aac|ogg|opus|aif|aiff|wma|webm)$/i;
const FILE_TYPES = 'audio/*,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus,.aif,.aiff,.wma,.webm';
const VISIBLE = 8;

export function TrackSourcePicker({
  tracks, value = null, onSelect, onSelectMany, onClear, maxFiles = 1, disabled = false,
}: {
  tracks: Track[];
  value?: TrackSource | null;
  onSelect: (choice: TrackSource) => void;
  onSelectMany?: (choices: TrackSource[]) => void;
  onClear?: () => void;
  maxFiles?: number;
  disabled?: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const aliveRef = useRef(true);
  const inFlightRef = useRef(false);
  const [query, setQuery] = useState('');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return tracks.filter(item =>
      !needle || `${label(item)} ${item.artist ?? ''} ${item.path}`.toLowerCase().includes(needle)
    ).slice(0, VISIBLE);
  }, [query, tracks]);

  const browse = () => {
    if (!disabled && !inFlightRef.current) fileRef.current?.click();
  };

  const acceptFiles = async (input: File[]) => {
    if (disabled || inFlightRef.current || !input.length) return;
    const selected = input.slice(0, Math.max(1, maxFiles));
    const invalid = selected.find(file =>
      !file.size || file.size > MAX_AUDIO_BYTES || !AUDIO_EXT.test(file.name));
    if (invalid) {
      setError(!invalid.size ? t('suno.source_empty_file') :
        invalid.size > MAX_AUDIO_BYTES ? t('suno.source_too_large') :
        t('suno.source_not_audio'));
      return;
    }
    inFlightRef.current = true;
    setUploading(true);
    setError('');
    try {
      const sources: TrackSource[] = [];
      for (const file of selected) {
        const result = await forge.sendSource(file);
        sources.push({ source: result.source, name: file.name });
      }
      if (aliveRef.current) {
        if (sources.length > 1 && onSelectMany) onSelectMany(sources);
        else onSelect(sources[0]);
        setLibraryOpen(false);
      }
    } catch (err) {
      if (aliveRef.current) setError(errorText(err));
    } finally {
      inFlightRef.current = false;
      if (aliveRef.current) setUploading(false);
    }
  };

  const chooseTrack = (track: Track) => {
    if (disabled || uploading) return;
    onSelect({ track: track.path, name: label(track) });
    setQuery('');
    setLibraryOpen(false);
    setError('');
  };

  const drop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    if (disabled || uploading) return;
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length) {
      void acceptFiles(files);
      return;
    }
    const internalPath = event.dataTransfer?.getData('application/x-vesper-track');
    if (internalPath) {
      const track = tracks.find(item => item.path === internalPath);
      if (track) chooseTrack(track);
    }
  };

  return <Stack gap={2}
    className={dragging ? 'vesper-music-source-picker is-over' : 'vesper-music-source-picker'}
    onDragEnter={(event: DragEvent) => { event.preventDefault(); if (!disabled) setDragging(true); }}
    onDragOver={(event: DragEvent) => { event.preventDefault(); if (!disabled) setDragging(true); }}
    onDragLeave={(event: DragEvent) => {
      if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node)) setDragging(false);
    }}
    onDrop={drop}>
    <input
      ref={fileRef} type="file" className="vesper-music-source-file-input"
      accept={FILE_TYPES} multiple={maxFiles > 1}
      tabIndex={-1} aria-label={t('suno.source_browse')}
      onChange={(event: any) => {
        const input = event.currentTarget as HTMLInputElement;
        const chosen = Array.from(input.files ?? []);
        input.value = ''; // Permite seleccionar el mismo archivo otra vez.
        if (chosen.length) void acceptFiles(chosen);
      }}
    />
    {/* Un estado claro primero; los tres iconos son acciones secundarias. */}
    <div className={value ? 'vesper-music-source-current is-selected' : 'vesper-music-source-current is-empty'}
      title={value?.name || t('suno.source_empty')}>
      <Icon name="music" size={18} />
      <span className="vesper-music-source-current-content">
        {value ? <>
          <span className="vesper-music-source-current-label">{t('suno.source_active')}</span>
          <span className="vesper-music-source-current-name">{value.name}</span>
        </> : <span className="vesper-music-source-current-placeholder">
          {uploading ? t('suno.source_uploading') : t('suno.source_empty')}
        </span>}
      </span>
      {value && !uploading && <TrackAudioPreview source={value} />}
      {uploading ? <Spinner size={14} /> : value && onClear ?
        <Button iconOnly size="sm" variant="ghost" icon="close"
          title={t('suno.source_remove')} aria-label={t('suno.source_remove')}
          onClick={onClear} disabled={disabled} /> : null}
    </div>
    <div className="vesper-music-source-picker-actions" role="group" aria-label={t('suno.source_actions')}>
      <Button iconOnly size="sm" variant="outline" icon="folder"
        title={t('suno.source_browse')} aria-label={t('suno.source_browse')}
        onClick={browse} disabled={disabled || uploading} />
      <Button iconOnly size="sm" variant={libraryOpen ? 'secondary' : 'outline'} icon="search"
        title={t('suno.source_library')} aria-label={t('suno.source_library')}
        active={libraryOpen} onClick={() => setLibraryOpen(open => !open)}
        disabled={disabled || uploading} aria-expanded={libraryOpen} />
      <div className={dragging ? 'vesper-music-source-drop is-over' : 'vesper-music-source-drop'}
        role="button" tabIndex={disabled || uploading ? -1 : 0}
        title={maxFiles > 1 ? t('suno.source_drop_many', { count: maxFiles }) : t('suno.source_drop')}
        aria-label={maxFiles > 1 ? t('suno.source_drop_many', { count: maxFiles }) : t('suno.source_drop')}
        aria-disabled={disabled || uploading}
        onClick={browse}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            browse();
          }
        }}
        onDragEnter={(event: DragEvent) => { event.preventDefault(); if (!disabled) setDragging(true); }}
        onDragOver={(event: DragEvent) => { event.preventDefault(); if (!disabled) setDragging(true); }}
        onDragLeave={(event: DragEvent) => {
          if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node)) setDragging(false);
        }}
        onDrop={drop}>
        {uploading ? <Spinner size={14} /> : <Icon name="upload" size={18} />}
      </div>
    </div>
    {libraryOpen && <Stack gap={1} className="vesper-music-source-library">
      <Input type="search" value={query} placeholder={t('suno.search_track')}
        aria-label={t('suno.search_track')} disabled={disabled || uploading}
        onInput={(event: any) => setQuery(event.currentTarget.value)} />
      <Stack gap={0} className="vesper-music-source-results" role="list">
        {results.map(track => <button key={track.path} type="button"
          className="vesper-music-source-result" title={label(track)}
          disabled={disabled || uploading}
          onClick={() => chooseTrack(track)}>
          <span className="vesper-music-source-result-title">{label(track)}</span>
          {track.artist && <span className="vesper-music-source-result-subtitle">{track.artist}</span>}
        </button>)}
        {results.length === 0 && <TypographyMuted>{t('suno.source_no_results')}</TypographyMuted>}
      </Stack>
      {tracks.length > VISIBLE && !query.trim() &&
        <TypographyMuted>{t('suno.source_search_more', { count: tracks.length })}</TypographyMuted>}
    </Stack>}
    {error && <Alert tone="err" icon="warning" variant="inline" onDismiss={() => setError('')}>{error}</Alert>}
  </Stack>;
}
