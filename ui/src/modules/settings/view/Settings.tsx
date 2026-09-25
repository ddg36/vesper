// Settings tab. Today: appearance, permission rules and paired devices; the
// rest of Aurora's ajustes (Pi preferences, runtime) comes here section by section.
import { TypographyH3 } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../i18n';
import { Appearance } from './appearance/Appearance';
import { Devices } from './Devices';
import { Language } from './Language';
import { McpServers } from './McpServers';
import { Rules } from './Rules';
import './settings.css';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Settings() {
  return (
    <Stack gap={3} className="vesper-settings">
      <TypographyH3>{t('appearance.title')}</TypographyH3>
      <Appearance />
      <TypographyH3>{t('language.title')}</TypographyH3>
      <Language />
      <TypographyH3>{t('rules.title')}</TypographyH3>
      <Rules />
      <TypographyH3>{t('devices.title')}</TypographyH3>
      <Devices />
      <TypographyH3>{t('mcp.title')}</TypographyH3>
      <McpServers />
    </Stack>
  );
}
