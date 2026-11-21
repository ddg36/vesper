// ComfyUI's address for this person (user_settings `comfyui_url`): the chat's pictures, the
// atelier and the comfyui.* tools all use it (crate tools/comfyui.rs `get_url`).
import { useEffect, useState } from 'preact/hooks';
import { TypographyMuted, TypographyInlineCode } from '/ui/components/basics/typography/Typography.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { api } from '/ui/src/api';
import { errorText, t } from '../../../../i18n';

export function ComfyUISettings() {
  const [url, setUrl] = useState('');
  const [now, setNow] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState('');

  useEffect(() => {
    api<{ comfyui_url: string }>('/comfyui/settings').then(res => { setUrl(res.comfyui_url); setNow(res.comfyui_url); }, () => {}).finally(() => setLoading(false));
  }, []);

  const save = () => {
    setSaving(true);
    setSaid('');
    api<{ comfyui_url: string }>('/comfyui/settings', { key: 'comfyui_url', value: url.trim() }, 'POST')
      .then(res => { setNow(res.comfyui_url); setSaid(t('comfyui.saved')); window.dispatchEvent(new Event('vesper:comfyui-settings-updated')); }, (e: any) => setSaid(errorText(e?.code ?? e?.message ?? String(e))))
      .finally(() => setSaving(false));
  };

  if (loading) return <Spinner size={14} />;
  return (
    <Stack gap={2}>
      <TypographyMuted>{t('comfyui.url_help')}</TypographyMuted>
      <Row gap={2} align="end">
        <Input value={url} aria-label={t('comfyui.url')} placeholder="http://127.0.0.1:8188" onInput={(e: Event) => setUrl((e.currentTarget as HTMLInputElement).value)} />
        <Button size="sm" onClick={save} loading={saving}>{t('comfyui.save')}</Button>
      </Row>
      {said && <TypographyMuted>{said}</TypographyMuted>}
      <TypographyMuted>{t('comfyui.url_now', { url: '' })}<TypographyInlineCode>{now}</TypographyInlineCode></TypographyMuted>
    </Stack>
  );
}
