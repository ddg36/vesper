import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { Stack, Row } from '/ui/components/basics/layout/Layout.tsx';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '/ui/components/basics/card/Card.tsx';
import { NarrativeText } from '/ui/components/basics/fonts/NarrativeText.tsx';
import { t } from '../../../i18n';
import { useTextModes } from '../../../hooks/useTextModes';
import './TextModes.css';

export function TextModes() {
  const { mode, changeMode, customColor, changeColor } = useTextModes();

  return (
    <Stack gap={3} className="vesper-settings-text-modes">
      <Row gap={3} wrap>
        <span className="vesper-settings-appearance-label">{t('text_modes.mode', 'Mode')}</span>
        <ToggleGroup value={mode} onValueChange={changeMode}>
          <ToggleGroupItem value="normal" icon="check">{t('text_modes.normal', 'Normal')}</ToggleGroupItem>
          <ToggleGroupItem value="bold" icon="bold">{t('text_modes.bold', 'Bold')}</ToggleGroupItem>
          <ToggleGroupItem value="terminal" icon="terminal">{t('text_modes.terminal', 'Terminal')}</ToggleGroupItem>
          <ToggleGroupItem value="vesper" icon="sparkles">{t('text_modes.vesper', 'Vesper')}</ToggleGroupItem>
          <ToggleGroupItem value="custom" icon="palette">{t('text_modes.custom', 'Custom')}</ToggleGroupItem>
        </ToggleGroup>
      </Row>

      <Card className="vesper-settings-text-modes-preview">
        <CardHeader>
          <CardTitle>{t('text_modes.preview', 'Live preview')}</CardTitle>
          <CardDescription>{t('text_modes.preview_hint', 'This style applies to narrative text and AI conversations. Changes appear immediately.')}</CardDescription>
        </CardHeader>
        <CardContent>
          <Stack gap={3}>
            <NarrativeText>{t('text_modes.sample', 'A new message appears on the screen. *This part is italic*, while **these important words are bold**. "This is how dialogue looks," says the assistant.')}</NarrativeText>
            <NarrativeText variant="body-sm">{t('text_modes.sample_small', 'Smaller text: normal words, *italic detail*, and **bold emphasis**.')}</NarrativeText>
          </Stack>
        </CardContent>
      </Card>

      {mode === 'custom' && (
        <Row gap={3} wrap className="vesper-settings-text-modes-custom-picker">
          <span className="vesper-settings-appearance-label">{t('text_modes.color', 'Color')}</span>
          <input 
            type="color" 
            value={customColor} 
            onChange={(e) => changeColor(e.target.value)}
            className="vesper-settings-text-modes-color-input"
          />
          <span className="vesper-settings-text-modes-current-value">{customColor}</span>
        </Row>
      )}
    </Stack>
  );
}
