// The person's MCP servers: their tools reach Pi and the relays as vesper
// tools (`mcp.<server>.<tool>`), each gated by the person's rules at the risk
// set here. Secrets never go in vesper's DB: the server's env keys are read
// from the file shown.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { onEvent } from '../../../events';
import { errorText, t } from '../../../i18n';

interface Tool { name: string; description: string; risk: string; enabled: boolean }
interface Server {
  id: string; name: string; transport: 'stdio' | 'http'; command: string | null; args: string[]; url: string | null;
  env_keys: string[]; env_file: string; enabled: boolean; last_error: string | null; connected_at: number | null; tools: Tool[];
}

const RISKS = ['low', 'medium', 'high'];

// A tool is classified by its actual catalog name, not a fictitious count.
// Unrecognized names remain discoverable in 'other' and 'all'.
function toolCategory(name: string): string {
  const n = name.toLowerCase();
  if (/(subagent|sub_agent|agent_manager|^aurora\.agent\.)/.test(n)) return 'subagents';
  // Pi's built-in filesystem and shell tools are named without an "aurora" prefix.
  if (/^(read|write|edit|ls|find|grep|bash|pi-skill)$/.test(n) || /(^|[._-])pi([._-]|$)/.test(n)) return 'pi';
  if (/(youtube|yt_|video|transcript)/.test(n)) return 'youtube';
  if (/(^|[._-])(cdp|debug)([._-]|$)/.test(n)) return 'cdp';
  if (/(vesper|scratchpad|notes[._]|productivity[._]|comfyui)/.test(n)) return 'vesper';
  if (/(^aurora\.browser\.|^aurora\.tabs\.|browser|webpage)/.test(n)) return 'browser';
  if (/^aurora\.(capture|meeting|forms|tasks)\./.test(n)) return 'capture';
  if (/^aurora\.(web|research|price)\./.test(n)) return 'web';
  if (/(terminal|shell|powershell|exec|command|^aurora\.process\.)/.test(n)) return 'terminal';
  if (/^(aurora\.services\.|aurora\.clipboard\.|ui_studio$)/.test(n)) return 'utilities';
  // Unknown namespaces become discoverable groups automatically, rather than
  // requiring a new hardcoded regex whenever Aurora gains a tool family.
  const parts = n.split(/[._]/).filter(Boolean);
  return parts[0] === 'aurora' && parts.length > 2 ? parts[1] : 'other';
}
function ownerOf(server: Server, tool: Tool): string {
  const n = tool.name.toLowerCase();
  if (/(^|[._-])pi([._-]|$)/.test(n)) return 'Pi';
  if (/^(vesper[._]|notes[._]|productivity[._]|comfyui[._])/.test(n)) return 'Vesper';
  if (/aurora/.test(server.name.toLowerCase()) || /^aurora[._]/.test(n)) return 'Aurora';
  return server.name;
}


function AddServer({ onAdded, onError, fixedName }: { onAdded: () => void; onError: (code: string) => void; fixedName?: string }) {
  const [form, setForm] = useState({ name: fixedName ?? '', transport: fixedName ? 'http' : 'stdio', command: '', args: '', url: fixedName === 'aurora' ? 'http://127.0.0.1:7779/mcp' : '', env_keys: fixedName === 'aurora' ? 'MCP_AUTH_TOKEN' : '' });
  const set = (key: string) => (e: any) => setForm(f => ({ ...f, [key]: e.currentTarget.value }));
  const add = () => api<{ id: string }>('/mcp/servers', {
    name: form.name, transport: form.transport,
    command: form.transport === 'stdio' ? form.command : undefined,
    args: form.args.split('\n').map(a => a.trim()).filter(Boolean),
    url: form.transport === 'http' ? form.url : undefined,
    env_keys: form.env_keys.split(/[\s,]+/).filter(Boolean),
  }).then(({ id }) => api(`/mcp/servers/${id}/refresh`, {}).catch(() => {})).then(() => {
    setForm({ name: fixedName ?? '', transport: fixedName ? 'http' : 'stdio', command: '', args: '', url: fixedName === 'aurora' ? 'http://127.0.0.1:7779/mcp' : '', env_keys: fixedName === 'aurora' ? 'MCP_AUTH_TOKEN' : '' });
    onAdded();
  }, (e: any) => onError(e.code ?? String(e)));
  return (
    <Card size="sm">
      <CardHeader><CardTitle>{t('mcp.add')}</CardTitle></CardHeader>
      <CardContent>
        <Stack gap={2}>
          <Row gap={2} wrap>
            <Input value={form.name} disabled={!!fixedName} placeholder={t('mcp.name')} aria-label={t('mcp.name')} onInput={set('name')} />
            <NativeSelect value={form.transport} aria-label={t('mcp.transport')} onChange={set('transport')}>
              <option value="stdio">{t('mcp.stdio')}</option>
              <option value="http">{t('mcp.http')}</option>
            </NativeSelect>
          </Row>
          {form.transport === 'stdio' ? (
            <>
              <Input value={form.command} placeholder={t('mcp.command')} aria-label={t('mcp.command')} onInput={set('command')} />
              <Textarea rows={3} value={form.args} placeholder={t('mcp.args')} aria-label={t('mcp.args')} onInput={set('args')} />
            </>
          ) : <Input value={form.url} placeholder="https://…/mcp" aria-label={t('mcp.url')} onInput={set('url')} />}
          <Input value={form.env_keys} placeholder={t('mcp.env_keys')} aria-label={t('mcp.env_keys')} onInput={set('env_keys')} />
          <Row><Button variant="primary" icon="plus" disabled={!form.name.trim()} onClick={add}>{t('mcp.add')}</Button></Row>
        </Stack>
      </CardContent>
    </Card>
  );
}

export function McpServers({ category = 'all', initialOwner = 'all', serverFilter, filterCategories = false, connections = false }: { category?: string; initialOwner?: string; serverFilter?: string; filterCategories?: boolean; connections?: boolean }) {
  const [servers, setServers] = useState<Server[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [owner, setOwner] = useState(initialOwner);
  useEffect(() => setOwner(initialOwner), [initialOwner]);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('all');
  const failed = (e: any) => setError(e.code ?? String(e));
  const reload = () => api<Server[]>('/mcp/servers').then(v => { setServers(v); setError(null); }, failed);
  useEffect(() => { reload(); return onEvent(e => { if (e.type === 'mcp_changed') reload(); }); }, []);
  const refresh = (s: Server) => { setBusy(s.id); setError(null); api(`/mcp/servers/${s.id}/refresh`, {}).then(reload, failed).finally(() => setBusy(null)); };
  const patchServer = (s: Server, body: object) => api(`/mcp/servers/${s.id}`, body, 'PATCH').then(reload, failed);
  const patchTool = (s: Server, tool: Tool, body: object) => api(`/mcp/servers/${s.id}/tools/${encodeURIComponent(tool.name)}`, body, 'PATCH').then(reload, failed);
  const owners = [...new Set((servers ?? []).flatMap(s => s.tools.map(tool => ownerOf(s, tool))))].sort();
  const entries = (servers ?? []).filter(s => !serverFilter || s.name.toLowerCase() === serverFilter.toLowerCase()).flatMap(s => s.tools.map(tool => ({ server: s, tool })));
  const categoryFilter = serverFilter || filterCategories ? group : category;
  const groupNames = [...new Set(entries.map(e => toolCategory(e.tool.name)))].sort();
  const knownGroups = ['subagents','pi','browser','cdp','youtube','capture','web','terminal','utilities','vesper','other'];
  const orderedGroups = [...knownGroups.filter(g => groupNames.includes(g)), ...groupNames.filter(g => !knownGroups.includes(g))];
  const visible = entries.filter(({ server, tool }) =>
    (owner === 'all' || ownerOf(server, tool) === owner) &&
    (categoryFilter === 'all' || toolCategory(tool.name) === categoryFilter) &&
    (tool.name + ' ' + tool.description + ' ' + server.name).toLowerCase().includes(query.trim().toLowerCase()));
  const showAllServers = owner === 'all' && categoryFilter === 'all' && !query.trim();
  return (
    <Stack as="section" gap={3}>
      <TypographyMuted>{t(connections ? 'mcp.servers_used_intro' : 'mcp.external_tools_intro')}</TypographyMuted>
      {error && <Alert tone="err" icon="warning" onDismiss={() => setError(null)}>{errorText(error)}</Alert>}
      {!connections && !serverFilter && <Tabs value={owner} onValueChange={setOwner}>
        <TabsList variant="underline" size="sm">
          <TabsTrigger value="all">{t('settings.mcp_all_owners')}</TabsTrigger>
          {owners.map(name => <TabsTrigger key={name} value={name}>{name}</TabsTrigger>)}
        </TabsList>
      </Tabs>}
      {!connections && serverFilter && <Tabs value={group} onValueChange={setGroup}><TabsList variant="underline" size="sm">
        <TabsTrigger value="all">{t('settings.aurora_cat_all')}</TabsTrigger>
        {orderedGroups.map(g => <TabsTrigger key={g} value={g}>{knownGroups.includes(g) ? t(`settings.aurora_cat_${g}`) : g}</TabsTrigger>)}
      </TabsList></Tabs>}
      {!connections && <Row gap={2} wrap>
        <Input value={query} onInput={(e: any) => setQuery(e.currentTarget.value)}
          placeholder={t('settings.mcp_search')} aria-label={t('settings.mcp_search')} />
        {filterCategories && orderedGroups.length > 0 &&
          <NativeSelect value={group} aria-label={t('mcp.tool_category')} onChange={(event: any) => setGroup(event.currentTarget.value)}>
            <option value="all">{t('settings.aurora_cat_all')}</option>
            {orderedGroups.map(g => <option key={g} value={g}>{knownGroups.includes(g) ? t(`settings.aurora_cat_${g}`) : g}</option>)}
          </NativeSelect>}
      </Row>}
      {!connections && servers && visible.length === 0 && <TypographyMuted>{t('settings.mcp_empty')}</TypographyMuted>}
      {(servers ?? []).filter(s => (!serverFilter || s.name.toLowerCase() === serverFilter.toLowerCase())
        && (connections || visible.some(e => e.server.id === s.id))).map(s => (
        <Card key={s.id} size="sm">
          <CardHeader>
            <Row gap={2} wrap>
              <CardTitle>{s.name}</CardTitle>
              <Badge variant="outline">{s.transport}</Badge>
              {s.last_error ? <Badge variant="destructive" title={s.last_error}>{t('mcp.failed')}</Badge>
                : s.connected_at ? <Badge variant="secondary">{t('mcp.tools_count', { count: s.tools.length })}</Badge> : null}
            </Row>
          </CardHeader>
          <CardContent>
            <Stack gap={2}>
              {connections && <>
              <TypographyInlineCode>{s.transport === 'stdio' ? [s.command, ...s.args].join(' ') : s.url}</TypographyInlineCode>
              {s.env_keys.length > 0 && <TypographyMuted>{t('mcp.env_hint', { keys: s.env_keys.join(', '), file: s.env_file })}</TypographyMuted>}
              {s.last_error && <Alert tone="err" icon="warning">{s.last_error}</Alert>}
              <Row gap={2} wrap>
                <Switch checked={s.enabled} onCheckedChange={(v: boolean) => patchServer(s, { enabled: v })} aria-label={t('mcp.enabled')} />
                <span>{t('mcp.enabled')}</span>
                <Button size="sm" icon="refresh" disabled={busy === s.id} onClick={() => refresh(s)}>{t(busy === s.id ? 'mcp.connecting' : 'mcp.refresh')}</Button>
                <Button size="sm" variant="ghost" icon="trash" disabled={busy === s.id}
                  onClick={() => { if (window.confirm(t('settings.aurora_rules.remove_server_confirm'))) api(`/mcp/servers/${s.id}`, undefined, 'DELETE').then(reload, failed); }}>{t('mcp.remove')}</Button>
              </Row>
              </>}
              {!connections && visible.filter(e => e.server.id === s.id).map(({ tool }) => (
                <Item key={tool.name}>
                  <ItemContent>
                    <ItemTitle>{tool.name}</ItemTitle>
                    {tool.description && <ItemDescription>{tool.description}</ItemDescription>}
                  </ItemContent>
                  <ItemActions>
                    <NativeSelect value={tool.risk} aria-label={t('mcp.risk')} onChange={(e: any) => patchTool(s, tool, { risk: e.currentTarget.value })}>
                      {RISKS.map(r => <option key={r} value={r}>{t(`rules.risk.${r}`, {}, r)}</option>)}
                    </NativeSelect>
                    <Switch checked={tool.enabled} onCheckedChange={(v: boolean) => patchTool(s, tool, { enabled: v })} aria-label={t('mcp.tool_enabled')} />
                  </ItemActions>
                </Item>
              ))}
            </Stack>
          </CardContent>
        </Card>
      ))}
      {connections && showAllServers && !serverFilter && <AddServer onAdded={reload} onError={setError} />}
      {connections && serverFilter && !(servers ?? []).some(s => s.name.toLowerCase() === serverFilter.toLowerCase()) &&
        <AddServer fixedName="aurora" onAdded={reload} onError={setError} />}
    </Stack>
  );
}
