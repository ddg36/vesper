// ComfyUI tab: vesper does not install ComfyUI. When it runs on this machine
// its own node editor is shown here (another origin: it cannot reach vesper);
// agents drive it with the comfyui.* tools.
import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { api } from '../../../api';
import { Prompts } from './prompts/Prompts';
import { t } from '../../../i18n';
import './comfyui.css';

interface Status { url: string; reachable: boolean; system: { comfyui_version?: string } | null }

function Engine() {
  const [status, setStatus] = useState<Status | null>(null);
  const check = () => api<Status>('/comfyui/status').then(setStatus, () => setStatus(null));
  useEffect(() => { check(); const timer = setInterval(check, 15_000); return () => clearInterval(timer); }, []);
  if (!status) return <Stack grow align="center" justify="center"><Spinner /></Stack>;
  if (!status.reachable) {
    return (
      <Stack grow align="center" justify="center"><Empty>
        <EmptyHeader><EmptyMedia icon="image" /><EmptyTitle>{t('comfyui.down')}</EmptyTitle></EmptyHeader>
        <EmptyDescription>{t('comfyui.down_about')} <TypographyInlineCode>{status.url}</TypographyInlineCode></EmptyDescription>
        <Button icon="refresh" onClick={check}>{t('comfyui.retry')}</Button>
      </Empty></Stack>
    );
  }
  return (
    <Stack gap={0} className="vesper-comfyui">
      <Row gap={2} className="vesper-comfyui-bar">
        <TypographyMuted>{t('comfyui.up', { version: status.system?.comfyui_version ?? '' })}</TypographyMuted>
        <Spacer />
        <Button iconOnly size="sm" variant="ghost" icon="globe" title={status.url} onClick={() => window.open(status.url, '_blank', 'noopener')} />
      </Row>
      <iframe class="vesper-comfyui-frame" src={status.url} title="ComfyUI" />
    </Stack>
  );
}

export function ComfyUi() {
  return (
    <Tabs defaultValue="comfy" className="vesper-comfyui-tabs">
      <TabsList>
        <TabsTrigger value="comfy">ComfyUI</TabsTrigger>
        <TabsTrigger value="prompts">{t('prompts.title')}</TabsTrigger>
      </TabsList>
      <TabsContent value="comfy" forceMount className="vesper-comfyui-pane"><Engine /></TabsContent>
      <TabsContent value="prompts" className="vesper-comfyui-pane"><Prompts /></TabsContent>
    </Tabs>
  );
}
