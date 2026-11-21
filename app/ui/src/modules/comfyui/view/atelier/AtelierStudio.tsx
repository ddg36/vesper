import { h } from 'preact';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Atelier } from './Atelier.tsx';
import { Cinema } from '../cinema/Cinema.tsx';
import type { StudioMedium } from '../shared/StudioMediaSwitch.tsx';
import './atelier.css';

// Both controllers stay mounted so that active ComfyUI jobs, prompts and
// reference media survive a media switch. Only the presentation is hidden.
export function AtelierStudio({ medium, onMediaChange, incomingImage }: {
  medium: StudioMedium;
  onMediaChange: (medium: StudioMedium) => void;
  incomingImage?: { src: string; at: number } | null;
}) {
  return (
    <Stack gap={0} w="fill" h="fill" className="vesper-atelier-studio">
      <Stack gap={0} className={medium === 'image'
        ? 'vesper-atelier-studio-surface is-active'
        : 'vesper-atelier-studio-surface is-inactive'}
        aria-hidden={medium !== 'image'} inert={medium !== 'image'}>
        <Atelier incomingImage={incomingImage} onMediaChange={onMediaChange} />
      </Stack>
      <Stack gap={0} className={medium === 'video'
        ? 'vesper-atelier-studio-surface is-active'
        : 'vesper-atelier-studio-surface is-inactive'}
        aria-hidden={medium !== 'video'} inert={medium !== 'video'}>
        <Cinema onMediaChange={onMediaChange} />
      </Stack>
    </Stack>
  );
}
