// Recent permission requests, with server-provided provenance only.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '/ui/components/basics/table/Table.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { Stack, Row } from '/ui/components/basics/layout/Layout.tsx';
import { api } from '../../../api';
import { onEvent } from '../../../events';
import { errorText, t } from '../../../i18n';

type Entry = { id: string; action: string; tool: string | null; status: string; client: string; session_label: string | null; automatic_approval: boolean; generated_by_client: string | null; generated_by_label: string | null; chat: string | null; created_at: number; resolved_at: number | null };
export function PermissionHistory() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const reload = () => api<Entry[]>('/permissions/history').then(v => { setEntries(v); setError(null); }, e => setError(e.code ?? String(e)));
  useEffect(() => { reload(); return onEvent(e => { if (['approval_requested', 'approval_resolved', 'permissions_changed', 'open'].includes(e.type)) reload(); }); }, []);
  return <Stack as="section" gap={3}>
    <Row align="center" gap={2}>
      <TypographyMuted>{t('settings.audit_intro')}</TypographyMuted>
      <Button size="sm" variant="ghost" icon="refresh" onClick={reload}>{t('settings.audit_refresh')}</Button>
    </Row>
    {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
    {entries.length === 0 && !error && <TypographyMuted>{t('settings.audit_empty')}</TypographyMuted>}
    {entries.length > 0 && <Table>
      <TableHeader><TableRow>
        <TableHead>{t('settings.audit_when')}</TableHead>
        <TableHead>{t('settings.audit_action')}</TableHead>
        <TableHead>{t('settings.audit_origin')}</TableHead>
        <TableHead>{t('settings.audit_status')}</TableHead>
      </TableRow></TableHeader>
      <TableBody>{entries.map(entry => <TableRow key={entry.id}>
        <TableCell>{new Date(entry.created_at).toLocaleString()}</TableCell>
        <TableCell>{entry.automatic_approval ? t('settings.audit_pair_code') : entry.tool || entry.action}</TableCell>
        <TableCell>{entry.automatic_approval ? <>{t('settings.audit_created_by')}: {entry.generated_by_label || entry.generated_by_client || t('settings.audit_legacy_unknown')} · {t('settings.audit_redeemed_by')}: {entry.session_label || entry.client}</> : <>{entry.session_label || entry.client}{entry.session_label ? ` (${entry.client})` : ''}{entry.chat ? ` · ${entry.chat}` : ''}</>}</TableCell>
        <TableCell><Badge variant={entry.status === 'denied' ? 'destructive' : 'outline'}>{entry.automatic_approval ? t('settings.audit_generated') : entry.status}</Badge></TableCell>
      </TableRow>)}</TableBody>
    </Table>}
  </Stack>;
}
