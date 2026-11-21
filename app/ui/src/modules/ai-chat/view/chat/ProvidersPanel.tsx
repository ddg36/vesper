// Provider credentials and catalog metadata come from Pi; the browser never receives keys.
import { useEffect, useState } from 'preact/hooks';
import { TypographyLink, TypographyMuted, TypographySmall } from '/ui/components/basics/typography/Typography.tsx';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { t } from '../../../../i18n';
import type { Chat } from '../../scripts/chat/useChat';
import { ColabBackupSection } from './ColabBackupSection';
import { catalogEntries, filteredEntries, modelPrice, modelSize, modelWeights,
  type AuthProvider, type CatalogModel, type ProviderFilter, type ProviderScope } from '../../scripts/chat/providerFilters';

const initial: ProviderFilter = { search: '', letter: 'all', family: 'all', price: 'all', weights: 'all', size: 'all' };
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const families = ['Qwen', 'DeepSeek', 'OpenAI', 'Anthropic'];

export function ProvidersPanel({ chat, onClose, onChanged }: { chat: Chat; onClose: () => void; onChanged: () => void }) {
  const [providers, setProviders] = useState<AuthProvider[] | null>(null);
  const [models, setModels] = useState<CatalogModel[]>([]);
  const [scope, setScope] = useState<ProviderScope>('cloud');
  const [filters, setFilters] = useState<ProviderFilter>(initial);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [modelsUnavailable, setModelsUnavailable] = useState(false);
  const load = async () => setProviders((await chat.run({ type: 'auth', operation: 'list' })).providers);

  useEffect(() => {
    void load().catch(() => setProviders([]));
    void chat.run({ type: 'model-config' }).then(result => {
      setModels(result.models ?? []);
      setModelsUnavailable(false);
    }, () => setModelsUnavailable(true));
  }, []);

  const act = async (command: Record<string, unknown>) => {
    setBusy(true);
    try {
      setProviders((await chat.run({ type: 'auth', ...command })).providers);
      onChanged();
    } catch { /* Pi error is surfaced by the chat. */ }
    finally { setBusy(false); }
  };
  let authEvent: any = null;
  try { authEvent = JSON.parse(chat.status['vesper-auth-event'] ?? 'null'); } catch { /* Not JSON. */ }
  const entries = catalogEntries(providers ?? [], models);
  const configured = (providers ?? []).filter(provider => Boolean(provider.stored));
  const localConfigured = entries.filter(entry => entry.scopes.includes('local') && entry.models.some(model => model.local) && !entry.provider.stored);
  const visible = filteredEntries(entries, scope, filters);
  const registeredWithoutAuth = entries.filter(e => !(providers ?? []).some(p => p.id === e.provider.id));
  const changeScope = (next: ProviderScope) => {
    setScope(next); setFilters(initial); setExpanded(null);
  };
  const focusConfigured = (provider: AuthProvider) => {
    const entry = entries.find(item => item.provider.id === provider.id);
    const nextScope: ProviderScope = provider.stored === 'oauth' && entry?.scopes.includes('subscription')
      ? 'subscription' : entry?.scopes.includes('cloud') ? 'cloud'
        : entry?.scopes.includes('local') ? 'local' : 'subscription';
    setScope(nextScope);
    setFilters({ ...initial, search: provider.id });
    setExpanded(provider.id);
  };
  const update = (part: Partial<ProviderFilter>) => setFilters(current => ({ ...current, ...part }));
  const filter = (field: 'family' | 'price' | 'weights' | 'size', label: string, values: { value: string; label: string }[]) => (
    <Stack gap={1}>
      <TypographySmall>{label}</TypographySmall>
      <ToggleGroup className="vesper-providers-options" type="single" value={filters[field]} onValueChange={(value: string | null) => update({ [field]: value ?? 'all' })}>
        {values.map(v => <ToggleGroupItem key={v.value} value={v.value} title={v.label}>{v.label}</ToggleGroupItem>)}
      </ToggleGroup>
    </Stack>
  );
  const all = { value: 'all', label: t('providers.filter_all') };

  return (
    <DialogContent open onOpenChange={onClose} className="vesper-providers">
      <DialogHeader><DialogTitle>{t('providers.title')}</DialogTitle>
        <TypographyMuted>{t('providers.subtitle')}</TypographyMuted>
      </DialogHeader>
      {busy && authEvent?.type === 'auth_url' && (
        <Alert tone="warn" icon="link">{authEvent.instructions ?? t('providers.open_link')}
          <TypographyLink href={authEvent.url}>{authEvent.url}</TypographyLink></Alert>
      )}
      {busy && authEvent?.type === 'device_code' && (
        <Alert tone="warn" icon="link">{t('providers.device_code', { code: authEvent.userCode })}
          <TypographyLink href={authEvent.verificationUri}>{authEvent.verificationUri}</TypographyLink></Alert>
      )}
      {busy && <Alert tone="ok" icon="clock" onDismiss={() => chat.run({ type: 'auth-cancel' })}>
        <Spinner size={12} /> {t('providers.waiting')}</Alert>}
      <Stack gap={2} className="vesper-providers-configured">
        <Row justify="between" gap={2}>
          <TypographySmall>{t('providers.configured')}</TypographySmall>
          <Badge variant="secondary">{configured.length + localConfigured.length}</Badge>
        </Row>
        {!providers ? <Spinner size={12} /> : configured.length + localConfigured.length === 0
          ? <TypographyMuted>{t('providers.configured_empty')}</TypographyMuted>
          : <Row wrap gap={2}>
            {configured.map(provider => <Button key={provider.id} size="sm" variant="outline"
              onClick={() => focusConfigured(provider)} title={t('providers.configured_open')}>
              {provider.name}
              <Badge variant="green">{t('providers.connected')}</Badge>
              <Badge variant="secondary">{provider.stored === 'oauth' ? t('providers.account') : t('providers.api_key')}</Badge>
            </Button>)}
            {localConfigured.map(entry => <Button key={entry.provider.id} size="sm" variant="outline"
              onClick={() => { setScope('local'); setFilters({ ...initial, search: entry.provider.id }); setExpanded(entry.provider.id); }}
              title={t('providers.configured_open')}>
              {entry.provider.name}
              <Badge variant="secondary">{t('providers.scope_local')}</Badge>
              <Badge variant="outline">{t('providers.registered')}</Badge>
            </Button>)}
          </Row>}
      </Stack>
      <Tabs value={scope} onValueChange={changeScope}>
        <TabsList variant="segmented" fullWidth>
          <TabsTrigger value="local" icon="monitor">{t('providers.scope_local')}</TabsTrigger>
          <TabsTrigger value="cloud" icon="cloud">{t('providers.scope_cloud')}</TabsTrigger>
          <TabsTrigger value="subscription" icon="user">{t('providers.scope_subscription')}</TabsTrigger>
          <TabsTrigger value="custom" icon="settings">{t('providers.scope_custom')}</TabsTrigger>
        </TabsList>
        <TabsContent value={scope} className="vesper-providers-content">
          {scope === 'custom' ? (
            <Stack gap={3} className="vesper-providers-custom">
              <ColabBackupSection chat={chat} onChanged={() => {
                onChanged();
                void load().catch(() => setProviders([]));
                void chat.run({ type: 'model-config' }).then(result => setModels(result.models ?? []), () => setModelsUnavailable(true));
              }} />
              <TypographySmall>{t('providers.custom_about')}</TypographySmall>
              <Item><ItemMedia icon="settings" /><ItemContent>
                <ItemTitle>{t('providers.custom_setup')}</ItemTitle>
                <ItemDescription>{t('providers.custom_path')}</ItemDescription>
              </ItemContent></Item>
              <TypographyMuted>{t('providers.custom_instructions')}</TypographyMuted>
              <TypographySmall>{t('providers.custom_detected')}</TypographySmall>
              {registeredWithoutAuth.length === 0 && <TypographyMuted>{t('providers.custom_empty')}</TypographyMuted>}
              {registeredWithoutAuth.map(e => <Item key={e.provider.id}>
                <ItemMedia icon="server" />
                <ItemContent><ItemTitle>{e.provider.name}</ItemTitle>
                  <ItemDescription>{t('providers.models_count', { count: e.models.length })}</ItemDescription></ItemContent>
              </Item>)}
            </Stack>
          ) : (
            <Stack gap={3}>
              <Input type="search" value={filters.search} onInput={(e: any) => update({ search: e.currentTarget.value })}
                placeholder={t('providers.search')} aria-label={t('providers.search')} />
              <Row gap={1} scroll className="vesper-providers-alphabet" aria-label={t('providers.alphabet')}>
                <ToggleGroup type="single" value={filters.letter} onValueChange={(value: string | null) => update({ letter: value ?? 'all' })}>
                  <ToggleGroupItem value="all" title={t('providers.filter_all')}>{t('providers.filter_all')}</ToggleGroupItem>
                  {alphabet.map(letter => <ToggleGroupItem key={letter} value={letter} title={letter}>{letter}</ToggleGroupItem>)}
                </ToggleGroup>
              </Row>
              <Row align="start" gap={3} className="vesper-providers-browser">
                <Stack gap={3} className="vesper-providers-sidebar">
                  <TypographySmall>{t('providers.filters')}</TypographySmall>
                  <Stack gap={1}>
                    <TypographySmall>{t('providers.filter_family')}</TypographySmall>
                    <NativeSelect value={filters.family} aria-label={t('providers.filter_family')}
                      onChange={(e: any) => update({ family: e.currentTarget.value })}>
                      <option value="all">{t('providers.filter_all')}</option>
                      {families.map(value => <option key={value} value={value}>{value}</option>)}
                    </NativeSelect>
                  </Stack>
                  {filter('price', t('providers.filter_price'), [all, { value: 'free', label: t('providers.filter_free') }, { value: 'paid', label: t('providers.filter_paid') }])}
                  {filter('weights', t('providers.filter_weights'), [all, { value: 'open', label: t('providers.filter_open') }, { value: 'closed', label: t('providers.filter_closed') }])}
                  {filter('size', t('providers.filter_size'), [all, { value: 'small', label: t('providers.filter_small') }, { value: 'large', label: t('providers.filter_large') }])}
                  <Button variant="outline" size="sm" onClick={() => setFilters(initial)}>{t('providers.reset')}</Button>
                </Stack>
                <Stack grow gap={2} minW={0} className="vesper-providers-results" overflow="scroll-y">
                  <Row justify="between">
                    <TypographySmall>{t('providers.results')}</TypographySmall>
                    <Badge variant="secondary">{visible.length}</Badge>
                  </Row>
                  {!providers ? <Spinner /> : visible.length === 0 ? (
                    <Stack gap={2} className="vesper-providers-empty">
                      <TypographyMuted>{t('providers.no_results')}</TypographyMuted>
                      <Button size="sm" variant="outline" onClick={() => setFilters(initial)}>{t('providers.reset')}</Button>
                    </Stack>
                  ) : visible.map(entry => {
                    const p = entry.provider;
                    const open = expanded === p.id;
                    const relevant = entry.models.filter(m => scope !== 'local' || m.local);
                    return <Stack key={p.id} gap={1} className="vesper-providers-result">
                      <Item variant="outline" active={open} onClick={() => setExpanded(open ? null : p.id)}>
                        <ItemMedia icon={scope === 'local' ? 'monitor' : scope === 'subscription' ? 'user' : 'cloud'} />
                        <ItemContent>
                          <ItemTitle>{p.name} {p.stored && <Badge variant="green">{t('providers.connected')}</Badge>}</ItemTitle>
                          <ItemDescription>{relevant.length > 0 ? t('providers.models_count', { count: relevant.length }) + ' · ' : ''}{scope === 'local' && relevant.length > 0 ? t('providers.local_endpoint') : p.oauth && p.apiKey
                            ? t('providers.methods_both') : p.oauth ? t('providers.oauth') : p.apiKey ? t('providers.api_key') : t('providers.registry_only')}</ItemDescription>
                        </ItemContent>
                      </Item>
                      {open && <Stack gap={2} className="vesper-providers-detail">
                        {relevant.length > 0 && <Stack gap={1}>
                          <TypographySmall>{t('providers.models_available')}</TypographySmall>
                          {relevant.slice(0, 12).map(m => <Row key={m.modelId} wrap gap={1}>
                            <Badge variant="outline">{m.name}</Badge>
                            {modelPrice(m) !== 'unknown' && <Badge variant="secondary">{t(modelPrice(m) === 'free' ? 'providers.filter_free' : 'providers.filter_paid')}</Badge>}
                            {modelWeights(m) !== 'unknown' && <Badge variant="outline">{t(modelWeights(m) === 'open' ? 'providers.filter_open' : 'providers.filter_closed')}</Badge>}
                            {modelSize(m) !== 'unknown' && <Badge variant="outline">{t(modelSize(m) === 'small' ? 'providers.filter_small' : 'providers.filter_large')}</Badge>}
                          </Row>)}
                        </Stack>}
                        <Row wrap gap={2}>
                          {p.stored ? <Button size="sm" disabled={busy} variant="outline" onClick={() => void act({ operation: 'logout', provider: p.id })}>{t('providers.logout')}</Button> : <>
                            {p.apiKey && <Button size="sm" disabled={busy} onClick={() => void act({ operation: 'login', provider: p.id, authType: 'api_key' })}>{t('providers.api_key')}</Button>}
                            {p.oauth && <Button size="sm" disabled={busy} onClick={() => void act({ operation: 'login', provider: p.id, authType: 'oauth' })}>{t('providers.oauth')}</Button>}
                          </>}
                        </Row>
                      </Stack>}
                    </Stack>;
                  })}
                </Stack>
              </Row>
              <TypographyMuted>{modelsUnavailable ? t('providers.models_unavailable') : t('providers.filter_disclaimer')}</TypographyMuted>
            </Stack>
          )}
        </TabsContent>
      </Tabs>
    </DialogContent>
  );
}
