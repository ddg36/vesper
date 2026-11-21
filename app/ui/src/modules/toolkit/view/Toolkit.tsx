// Toolkit tab: every tool vesper's agents have (built-in, MCP, forged), and
// the Tool Forge — write a tool, test it in the sandbox, read its code,
// approve it by typing its name@version, retire it. Agents can only draft.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { onEvent } from '../../../events';
import { errorText, t } from '../../../i18n';
import './toolkit.css';

interface Version {
  package_id: string; name: string; id: string; version: string; description: string; permissions: string[]; risk: string;
  status: string; active: boolean; test_report: { passed: boolean; cases: { case: number; ok: boolean; error: string | null }[] } | null;
}
interface CatalogTool { name: string; description: string }

const TEMPLATE_MANIFEST = JSON.stringify({
  name: 'forge.word_count', version: '1.0.0', description: 'Counts the words of a text', language: 'python',
  input_schema: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } },
  tests: [{ input: { text: 'one two three' }, expect: { words: 3 } }], permissions: [], risk: 'low', timeout: 10,
}, null, 2);
const TEMPLATE_CODE = 'import json, sys\nargs = json.load(sys.stdin)\nprint(json.dumps({"words": len(args["text"].split())}))\n';

const STATUS_BADGE: Record<string, string> = { draft: 'outline', tested: 'secondary', failed: 'destructive', approved: 'green', retired: 'outline' };

function Approve({ version, onDone, onClose }: { version: Version; onDone: () => void; onClose: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const target = `${version.name}@${version.version}`;
  useEffect(() => { api<{ code: string }>(`/toolkit/forge/${version.id}/code`).then(d => setCode(d.code), e => setError(e.code)); }, [version.id]);
  return (
    <DialogContent open onOpenChange={onClose} className="vesper-toolkit-dialog">
      <DialogHeader><DialogTitle>{t('toolkit.approve_title', { name: target })}</DialogTitle></DialogHeader>
      <TypographyMuted>{t('toolkit.approve_about', { risk: t(`rules.risk.${version.risk}`, {}, version.risk), permissions: version.permissions.join(', ') || '—' })}</TypographyMuted>
      {code !== null && <CodeView lang="code" text={code} />}
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      <Input value={typed} placeholder={target} aria-label={t('toolkit.type_to_approve')} onInput={(e: any) => setTyped(e.currentTarget.value)} />
      <DialogFooter>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" disabled={typed.trim() !== target}
          onClick={() => api(`/toolkit/forge/${version.id}/approve`, { confirmation: typed.trim() }).then(() => { onDone(); onClose(); }, e => setError(e.code))}>{t('toolkit.approve')}</Button>
      </DialogFooter>
    </DialogContent>
  );
}

function Forge() {
  const [data, setData] = useState<{ sandbox: boolean; versions: Version[] } | null>(null);
  const [manifest, setManifest] = useState(TEMPLATE_MANIFEST);
  const [code, setCode] = useState(TEMPLATE_CODE);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [approving, setApproving] = useState<Version | null>(null);
  const failed = (e: any) => setError(e.code ? (e.detail ? `${e.code}: ${e.detail}` : e.code) : String(e));
  const reload = () => api<{ sandbox: boolean; versions: Version[] }>('/toolkit/forge').then(setData, failed);
  useEffect(() => { reload(); return onEvent(e => { if (e.type === 'forge_changed') reload(); }); }, []);
  const create = () => {
    let parsed;
    try { parsed = JSON.parse(manifest); } catch { return setError('toolkit.bad_json'); }
    api('/toolkit/forge', { manifest: parsed, code }).then(reload, failed);
  };
  const test = (v: Version) => { setBusy(v.id); api(`/toolkit/forge/${v.id}/test`, {}).then(reload, failed).finally(() => setBusy(null)); };
  return (
    <Stack gap={3}>
      {data && !data.sandbox && <Alert tone="err" icon="warning">{t('toolkit.no_sandbox')}</Alert>}
      {error && <Alert tone="err" icon="warning" onDismiss={() => setError(null)}>{errorText(error.split(': ')[0])}{error.includes(': ') ? ` — ${error.split(': ').slice(1).join(': ')}` : ''}</Alert>}
      {data?.versions.map(v => (
        <Item key={v.id}>
          <ItemContent>
            <ItemTitle>
              <TypographyInlineCode>{v.name}@{v.version}</TypographyInlineCode>
              <Badge variant={STATUS_BADGE[v.status] ?? 'outline'}>{t(`toolkit.status.${v.status}`)}</Badge>
              {v.active && <Badge variant="green">{t('toolkit.active')}</Badge>}
            </ItemTitle>
            <ItemDescription>{v.description}</ItemDescription>
            {v.test_report && !v.test_report.passed && (
              <ItemDescription>{v.test_report.cases.filter(c => !c.ok).map(c => `#${c.case}: ${c.error ?? t('toolkit.unexpected')}`).join(' · ')}</ItemDescription>
            )}
          </ItemContent>
          <ItemActions>
            {['draft', 'tested', 'failed'].includes(v.status) && <Button size="sm" icon="play" disabled={busy === v.id || !data?.sandbox} onClick={() => test(v)}>{busy === v.id ? t('toolkit.testing') : t('toolkit.test')}</Button>}
            {v.status === 'tested' && <Button size="sm" variant="primary" icon="check" onClick={() => setApproving(v)}>{t('toolkit.approve')}</Button>}
            {v.status !== 'retired' && <Button iconOnly size="sm" variant="ghost" icon="package" title={t('toolkit.retire')} onClick={() => api(`/toolkit/forge/${v.id}/retire`, {}).then(reload, failed)} />}
          </ItemActions>
        </Item>
      ))}
      <Card>
        <CardHeader><CardTitle>{t('toolkit.new')}</CardTitle></CardHeader>
        <CardContent><Stack gap={2}>
          <TypographyMuted>{t('toolkit.new_about')}</TypographyMuted>
          <Textarea rows={10} className="vesper-toolkit-code" value={manifest} aria-label={t('toolkit.manifest')} onInput={(e: any) => setManifest(e.currentTarget.value)} />
          <Textarea rows={8} className="vesper-toolkit-code" value={code} aria-label={t('toolkit.code')} onInput={(e: any) => setCode(e.currentTarget.value)} />
          <Row><Button variant="primary" icon="plus" onClick={create}>{t('toolkit.create')}</Button></Row>
        </Stack></CardContent>
      </Card>
      {approving && <Approve version={approving} onDone={reload} onClose={() => setApproving(null)} />}
    </Stack>
  );
}

function Catalog() {
  const [tools, setTools] = useState<CatalogTool[]>([]);
  const [filter, setFilter] = useState('');
  useEffect(() => { api<{ catalog: CatalogTool[] }>('/toolkit/forge').then(d => setTools(d.catalog), () => {}); }, []);
  const words = filter.trim().toLowerCase();
  const shown = tools.filter(tool => !words || `${tool.name} ${tool.description}`.toLowerCase().includes(words));
  return (
    <Stack gap={2}>
      <TypographyMuted>{t('toolkit.catalog_about', { count: tools.length })}</TypographyMuted>
      <Input type="search" value={filter} placeholder={t('toolkit.search')} aria-label={t('toolkit.search')} onInput={(e: any) => setFilter(e.currentTarget.value)} />
      {shown.map(tool => (
        <Item key={tool.name}>
          <ItemContent>
            <ItemTitle><TypographyInlineCode>{tool.name}</TypographyInlineCode></ItemTitle>
            <ItemDescription>{tool.description}</ItemDescription>
          </ItemContent>
        </Item>
      ))}
    </Stack>
  );
}

export function Toolkit() {
  return (
    <Stack gap={3} className="vesper-toolkit">
      <Tabs defaultValue="catalog">
        <TabsList>
          <TabsTrigger value="catalog">{t('toolkit.catalog')}</TabsTrigger>
          <TabsTrigger value="forge">{t('toolkit.forge')}</TabsTrigger>
        </TabsList>
        <TabsContent value="catalog"><Catalog /></TabsContent>
        <TabsContent value="forge"><Forge /></TabsContent>
      </Tabs>
    </Stack>
  );
}
