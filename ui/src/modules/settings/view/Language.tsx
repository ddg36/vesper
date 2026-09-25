// The person's language, kept in vesper (it follows them to every device);
// "browser" uses each browser's own. The app redraws on every device.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { api } from '../../../api';
import { errorText, LOCALES, t } from '../../../i18n';

export function Language() {
  const [locale, setLocaleValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<{ locale: string }>('/auth/me').then(me => setLocaleValue(me.locale), e => setError(e.code)); }, []);
  const pick = (next: string) => {
    setLocaleValue(next);
    api('/auth/me/locale', { locale: next }, 'PUT').catch(e => setError(e.code));
  };
  return (
    <Row gap={3} wrap>
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      <NativeSelect value={locale ?? 'auto'} disabled={locale === null} aria-label={t('language.title')} onChange={(e: any) => pick(e.currentTarget.value)}>
        {LOCALES.map(l => <option key={l} value={l}>{t(`language.${l}`)}</option>)}
      </NativeSelect>
    </Row>
  );
}
