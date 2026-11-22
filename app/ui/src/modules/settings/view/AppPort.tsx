// The local app listener is independent of the Vesper Unified MCP transport.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Label } from '/ui/components/basics/label/Label.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { errorText, t } from '../../../i18n';

type AppPortStatus = {
  current_port: number;
  configured_port: number;
  current_url: string;
  restart_required: boolean;
  restart_supported: boolean;
  environment_override: boolean;
};

export function AppPort({ summary = false }: { summary?: boolean }) {
  const [status, setStatus] = useState<AppPortStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const valid = /^\d{1,5}$/.test(input) && Number(input) > 1024 && Number(input) <= 65535;

  const refresh = async () => {
    try {
      setStatus(await api<AppPortStatus>('/settings/app-port'));
    } catch (error) { setProblem(errorText(error)); }
  };
  useEffect(() => { void refresh(); }, []);

  const open = () => {
    if (!status) return;
    setProblem('');
    setInput(String(status.current_port));
    setEditing(true);
  };
  const save = async () => {
    if (!valid || busy) return;
    setBusy(true); setProblem(''); setNotice('');
    try {
      const updated = await api<AppPortStatus>('/settings/app-port', { port: Number(input) }, 'PUT');
      setStatus(updated);
      setEditing(false);
      setNotice(t(updated.restart_required ? 'app_port.restart_needed' : 'app_port.saved'));
    } catch (error) { setProblem(errorText(error)); }
    finally { setBusy(false); }
  };
  const copy = async (url: string) => {
    try { await navigator.clipboard.writeText(url); }
    catch { setProblem(t('app_port.copy_failed')); }
  };
  const restart = async () => {
    if (!status?.restart_required || busy) return;
    setBusy(true); setProblem('');
    try {
      await api('/settings/app-port/restart', {}, 'POST');
      setNotice(t('app_port.restarting'));
    } catch (error) { setProblem(errorText(error)); setBusy(false); }
  };
  const content = <Stack gap={2}>
    {problem && <Alert tone="err" icon="warning" onDismiss={() => setProblem('')}>{problem}</Alert>}
    {status ? <>
      <Row align="center" wrap gap={2}>
        <Stack grow minW={180} gap={1}>
          <TypographyMuted>{t('app_port.current')}</TypographyMuted>
          <Input size="sm" aria-label={t('app_port.current')} readOnly value={status.current_url} />
        </Stack>
        <Button size="sm" variant="outline" onClick={() => void copy(status.current_url)}>{t('app_port.copy')}</Button>
        {!summary && <Button size="sm" variant="outline" disabled={status.environment_override} onClick={open}>{t('app_port.change')}</Button>}
      </Row>
      {status.environment_override && <TypographyMuted>{t('app_port.env_override')}</TypographyMuted>}
      {status.restart_required && <>
        <Alert tone="warn" icon="warning">{t('app_port.restart_needed')} {t('app_port.pending', { port: status.configured_port })}</Alert>
        <Row align="center" gap={2} wrap>
          <Input size="sm" aria-label={t('app_port.next_url')} readOnly value={`http://127.0.0.1:${status.configured_port}`} />
          <Button size="sm" variant="outline" onClick={() => void copy(`http://127.0.0.1:${status.configured_port}`)}>{t('app_port.copy')}</Button>
        </Row>
        {!summary && (status.restart_supported
          ? <Row><Button size="sm" disabled={busy} onClick={() => void restart()}>{t('app_port.restart')}</Button></Row>
          : <TypographyMuted>{t('app_port.restart_manual')}</TypographyMuted>)}
      </>}
      {notice && <TypographyMuted role="status">{notice}</TypographyMuted>}
    </> : !problem && <TypographyMuted>{t('common.loading')}</TypographyMuted>}
    <Dialog open={editing} onOpenChange={setEditing}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t('app_port.dialog_title')}</DialogTitle></DialogHeader>
        <DialogDescription>{t('app_port.dialog_help')}</DialogDescription>
        <Stack as="form" gap={2} onSubmit={event => { event.preventDefault(); void save(); }}>
          <Label htmlFor="vesper-app-port-input">{t('app_port.port')}</Label>
          <Input id="vesper-app-port-input" type="number" min={1025} max={65535} step={1} required
            value={input} invalid={!!input && !valid} disabled={busy} onInput={event => setInput((event.target as HTMLInputElement).value)} />
          <DialogFooter>
            <Row gap={2} justify="end">
              <Button variant="outline" disabled={busy} onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
              <Button type="submit" disabled={busy || !valid || Number(input) === status?.configured_port}>{t('app_port.save')}</Button>
            </Row>
          </DialogFooter>
        </Stack>
      </DialogContent>
    </Dialog>
  </Stack>;
  return summary ? content : <Card size="sm"><CardHeader><CardTitle>{t('app_port.title')}</CardTitle></CardHeader><CardContent>{content}</CardContent></Card>;
}
