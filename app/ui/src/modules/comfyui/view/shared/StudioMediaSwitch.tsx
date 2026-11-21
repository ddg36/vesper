import { h } from 'preact';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { t } from '../../../../i18n';

export type StudioMedium = 'image' | 'video';

// The same two compact icon buttons are used in both media toolbars.
// The active renderer owns its modalities and generation controls.
export function StudioMediaSwitch({ medium, onChange }: {
  medium: StudioMedium;
  onChange: (medium: StudioMedium) => void;
}) {
  return (
    <ToggleGroup className="is-compact" value={medium} onValueChange={value => {
      if (value === 'image' || value === 'video') onChange(value);
    }}>
      <ToggleGroupItem value="image" icon="image"
        title={t('comfyui.studio_image')} aria-label={t('comfyui.studio_image')} />
      <ToggleGroupItem value="video" icon="film"
        title={t('comfyui.studio_video')} aria-label={t('comfyui.studio_video')} />
    </ToggleGroup>
  );
}
