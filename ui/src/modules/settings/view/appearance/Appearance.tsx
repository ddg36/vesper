// Appearance: day/night, the interface skin and the theme (its accent),
// saved for the person and shown live on every device.
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { SKINS } from '/ui/components/complex/skins/skins.ts';
import { BACKGROUNDS } from '/ui/components/complex/backgrounds/backgrounds.ts';
import { useAppearance, useThemes, type Appearance as AppearanceState, type AppearanceChange, type Theme } from '../../../../appearance';
import { t } from '../../../../i18n';
import './appearance.css';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Appearance() {
  const { appearance, change } = useAppearance();
  const themes = useThemes();
  return appearance && <AppearanceView appearance={appearance} themes={themes} onChange={change} />;
}

/** The picker alone: the gallery drives it with local state. */
export function AppearanceView({ appearance, themes, onChange }: { appearance: AppearanceState; themes: Theme[]; onChange: (change: AppearanceChange) => void }) {
  const pick = (field: 'mode' | 'skin' | 'theme_id' | 'background') => (value: string | null) => { if (value) onChange({ [field]: value }); };
  const categories = themes.reduce<Record<string, Theme[]>>((all, theme) => ({ ...all, [theme.category]: [...(all[theme.category] ?? []), theme] }), {});

  return (
    <Stack gap={3} className="vesper-settings-appearance">
      <Row gap={3} wrap>
        <span class="vesper-settings-appearance-label">{t('appearance.mode')}</span>
        <ToggleGroup value={appearance.mode} onValueChange={pick('mode')}>
          <ToggleGroupItem value="dark" icon="moon">{t('appearance.night')}</ToggleGroupItem>
          <ToggleGroupItem value="light" icon="sun">{t('appearance.day')}</ToggleGroupItem>
        </ToggleGroup>
      </Row>
      <Row gap={3} wrap>
        <span class="vesper-settings-appearance-label">{t('appearance.skin')}</span>
        <ToggleGroup value={appearance.skin} onValueChange={pick('skin')}>
          {SKINS.map(skin => <ToggleGroupItem key={skin.id} value={skin.id}>{t(`skins.${skin.id}`, {}, skin.label)}</ToggleGroupItem>)}
        </ToggleGroup>
      </Row>
      <Row gap={3} wrap>
        <span class="vesper-settings-appearance-label">{t('appearance.background')}</span>
        <ToggleGroup value={appearance.background} onValueChange={pick('background')} className="vesper-settings-appearance-themes">
          {BACKGROUNDS.map(scene => <ToggleGroupItem key={scene.id} value={scene.id}>{t(`backgrounds.${scene.id}`, {}, scene.label)}</ToggleGroupItem>)}
        </ToggleGroup>
      </Row>
      <span class="vesper-settings-appearance-label">{t('appearance.theme')}</span>
      {Object.entries(categories).map(([category, list]) => (
        <div key={category} class="vesper-settings-appearance-row">
          <span class="vesper-settings-appearance-category">{t(`themes.category.${category}`, {}, category)}</span>
          <ToggleGroup value={appearance.theme_id} onValueChange={pick('theme_id')} className="vesper-settings-appearance-themes">
            {list.map(theme => (
              <ToggleGroupItem key={theme.id} value={theme.id} title={theme.tokens.accent}>
                <span class="vesper-settings-appearance-swatch" style={{ background: theme.tokens.accent }} />
                {t(`themes.${theme.id}`, {}, theme.name)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      ))}
    </Stack>
  );
}
