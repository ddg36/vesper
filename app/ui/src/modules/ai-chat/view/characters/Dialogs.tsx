// The characters tab's dialogs: managing tags, a card's embedded tags in,
// a card from a link, and Discover (Chub's public catalog).
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { Field, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardImage, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Item, ItemActions, ItemContent } from '/ui/components/basics/item/Item.tsx';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Grid, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Sortable, SortableHandle, SortableItem } from '/ui/components/basics/drag-drop/DragDrop.tsx';
import { moved } from '/ui/components/basics/drag-drop/reorder.ts';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { errorText, t } from '../../../../i18n';
import { splitTags, type CardData } from '../../scripts/characters/card.ts';
import type { Tag } from '../../scripts/characters/filters.ts';
import { download, fetchCard, keep, readFile } from '../../scripts/characters/porting.ts';
import type { Library, Rec } from '../../scripts/characters/useLibrary.ts';

const FOLDER_NEXT: Record<Tag['folder'], Tag['folder']> = { none: 'open', open: 'closed', closed: 'none' };
const FOLDER_ICON: Record<Tag['folder'], string> = { none: 'tag', open: 'folder', closed: 'lock' };

export function TagsDialog({ lib, onClose, onNotice }: { lib: Library; onClose: () => void; onNotice: (text: string) => void }) {
  const [name, setName] = useState('');
  const restoreRef = useRef<HTMLInputElement>(null);
  const fail = (e: any) => onNotice(errorText(e?.code ?? e?.message ?? String(e)));
  const uses = (id: string) => [...(lib.characters ?? []), ...lib.groups].filter(r => r.tags.includes(id)).length;
  const backup = () => {
    const names = new Map(lib.tags.map(x => [x.id, x.name]));
    const links = [
      ...(lib.characters ?? []).flatMap(c => c.tags.map(id => ({ tag: names.get(id), character: c.id }))),
      ...lib.groups.flatMap(g => g.tags.map(id => ({ tag: names.get(id), group: g.id }))),
    ];
    download(new Blob([JSON.stringify({ tags: lib.tags.map(({ name, color, folder, position }) => ({ name, color, folder, position })), links }, null, 2)], { type: 'application/json' }), 'vesper-tags.json');
  };
  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('chars.tags_manage')}</DialogTitle>
          <DialogDescription>{t('chars.tags_manage_help')}</DialogDescription>
        </DialogHeader>
        <Stack gap={2}>
          <Row as="form" gap={2} onSubmit={(e: Event) => { e.preventDefault(); if (name.trim()) lib.tag(name.trim()).then(() => setName(''), fail); }}>
            <Input value={name} placeholder={t('chars.tag_new')} aria-label={t('chars.tag_new')} onInput={(e: Event) => setName((e.currentTarget as HTMLInputElement).value)} />
            <Button type="submit" size="sm" variant="primary" icon="plus" disabled={!name.trim()}>{t('chars.tag_create')}</Button>
          </Row>
          <Stack gap={1} maxH={420} overflow="scroll-y">
            <Sortable label={t('chars.tags')} onMove={(from, to) => lib.orderTags(moved(lib.tags, from, to).map(x => x.id))}>
              {lib.tags.map((tag, i) => (
                <SortableItem key={tag.id} index={i}>
                  <Item variant="outline">
                    <SortableHandle index={i} label={t('chars.reorder')} />
                    <Input type="color" size="sm" className="vesper-tag-color" value={tag.color || '#888888'} aria-label={t('chars.tag_color')}
                      onChange={(e: any) => lib.saveTag(tag.id, { color: e.currentTarget.value }).catch(fail)} />
                    <ItemContent>
                      <Input size="sm" variant="ghost" value={tag.name} aria-label={t('chars.tag_name')} onChange={(e: any) => { const v = e.currentTarget.value.trim(); if (v && v !== tag.name) lib.saveTag(tag.id, { name: v }).catch(fail); }} />
                    </ItemContent>
                    <Badge variant="outline">{uses(tag.id)}</Badge>
                    <ItemActions>
                      <Button size="xs" variant={tag.folder === 'none' ? 'ghost' : 'outline'} icon={FOLDER_ICON[tag.folder]} title={t(`chars.folder_${tag.folder}_help`)}
                        onClick={() => lib.saveTag(tag.id, { folder: FOLDER_NEXT[tag.folder] }).catch(fail)}>{t(`chars.folder_${tag.folder}`)}</Button>
                      <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chars.tag_delete')} onClick={() => lib.removeTag(tag.id).catch(fail)} />
                    </ItemActions>
                  </Item>
                </SortableItem>
              ))}
            </Sortable>
            {!lib.tags.length && <TypographyMuted>{t('chars.tags_none')}</TypographyMuted>}
          </Stack>
        </Stack>
        <DialogFooter>
          <Button size="sm" variant="ghost" icon="download" onClick={backup}>{t('chars.tags_backup')}</Button>
          <Button size="sm" variant="ghost" icon="upload" onClick={() => restoreRef.current?.click()}>{t('chars.tags_restore')}</Button>
          <input ref={restoreRef} type="file" accept=".json,application/json" hidden onChange={async (e: any) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (!f) return;
            try { await lib.restoreTags(JSON.parse(await f.text())); onNotice(t('chars.tags_restored')); } catch (err) { fail(err); }
          }} />
          <Spacer />
          <Button variant="primary" onClick={onClose}>{t('common.accept')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A card's own tags into the person's: the ones they already have, the new ones, trimmed as they like. */
export function ImportTagsDialog({ lib, rec, onClose, onNotice }: { lib: Library; rec: Rec<CardData>; onClose: () => void; onNotice: (text: string) => void }) {
  const split = splitTags(rec.data.tags ?? [], lib.tags);
  const [existing, setExisting] = useState(split.existing);
  const [fresh, setFresh] = useState(split.fresh);
  const fail = (e: any) => onNotice(errorText(e?.code ?? String(e)));
  const apply = async (names: string[]) => {
    try {
      const made = await Promise.all(names.map(n => lib.tag(n)));
      if (made.length) await lib.link('add', made.map(x => x.id), [rec.id]);
      onClose();
    } catch (e) { fail(e); }
  };
  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('chars.import_tags_title', { name: rec.name })}</DialogTitle>
          <DialogDescription>{t('chars.import_tags_help')}</DialogDescription>
        </DialogHeader>
        <Stack gap={3}>
          <Stack gap={1}>
            <FieldLabel>{t('chars.import_tags_existing')}</FieldLabel>
            <Row gap={1} wrap w="fill" minW={0}>{existing.length ? existing.map(n => <Badge key={n} variant="secondary" onRemove={() => setExisting(l => l.filter(x => x !== n))}>{n}</Badge>) : <TypographyMuted>—</TypographyMuted>}</Row>
          </Stack>
          <Stack gap={1}>
            <FieldLabel>{t('chars.import_tags_new')}</FieldLabel>
            <Row gap={1} wrap w="fill" minW={0}>{fresh.length ? fresh.map(n => <Badge key={n} variant="default" onRemove={() => setFresh(l => l.filter(x => x !== n))}>{n}</Badge>) : <TypographyMuted>—</TypographyMuted>}</Row>
          </Stack>
        </Stack>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('chars.import_tags_none')}</Button>
          <Button variant="ghost" onClick={() => apply(split.existing)}>{t('chars.import_tags_only_existing')}</Button>
          <Button variant="ghost" onClick={() => apply([...split.existing, ...split.fresh])}>{t('chars.import_tags_all')}</Button>
          <Spacer />
          <Button variant="primary" onClick={() => apply([...existing, ...fresh])}>{t('chars.import_tags_go')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What a newly imported card does with its tags (the person's setting). */
export async function afterImport(lib: Library, rec: Rec<CardData>, ask: (rec: Rec<CardData>) => void) {
  const mode = lib.settings?.tags_import ?? 'ask';
  const embedded = rec.data.tags ?? [];
  if (!embedded.length || mode === 'none') return;
  if (mode === 'ask') return ask(rec);
  const { existing, fresh } = splitTags(embedded, lib.tags);
  const names = mode === 'all' ? [...existing, ...fresh] : existing;
  const made = await Promise.all(names.map(n => lib.tag(n)));
  if (made.length) await lib.link('add', made.map(x => x.id), [rec.id]);
}

export function UrlDialog({ lib, onClose, onImported, onNotice }: { lib: Library; onClose: () => void; onImported: (rec: Rec<CardData> | null) => void; onNotice: (text: string) => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const blob = await fetchCard(url);
      const kept = await keep(lib, await readFile(blob, url.split('/').pop() ?? ''), url.trim());
      onImported(kept.character ?? null);
      if (kept.world && !kept.character) onNotice(t('chars.lore_imported', { name: kept.world.name }));
      if (kept.sprites) onNotice(t('chars.sprites_imported', { n: kept.sprites }));
    } catch (e: any) { onNotice(errorText(e?.code ?? e?.message ?? String(e))); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('chars.url_title')}</DialogTitle>
          <DialogDescription>{t('chars.url_help')}</DialogDescription>
        </DialogHeader>
        <Row as="form" gap={2} onSubmit={(e: Event) => { e.preventDefault(); if (url.trim()) go(); }}>
          <Input value={url} placeholder="https://chub.ai/characters/…" aria-label={t('chars.url_title')} onInput={(e: Event) => setUrl((e.currentTarget as HTMLInputElement).value)} />
          <Button type="submit" variant="primary" disabled={busy || !url.trim()}>{busy ? <Spinner size={14} /> : t('chars.url_go')}</Button>
        </Row>
      </DialogContent>
    </Dialog>
  );
}

interface Found { name: string; path: string; tagline: string; tags: string[]; stars: number; tokens: number; avatar: string; card: string; url: string; hasImages?: boolean; hasGallery?: boolean; provider?: string; brings?: string[] }
const PROVIDERS = [
// nsfw: the site shows it to visitors without an account. images: its search
// tells which cards bring pictures (RisuRealm's by a peek at each CharX's first megabyte).
 { id: 'all', label: 'All sites', icon: '✨', nsfw: true, images: true },
 { id: 'chub', label: 'Chub AI', icon: '🌐', nsfw: true, images: true },
 { id: 'tavern', label: 'Character Tavern', icon: '🍺', nsfw: false, images: false },
 { id: 'risu', label: 'RisuRealm', icon: '🧩', nsfw: true, images: true },
 { id: 'pygmalion', label: 'Pygmalion', icon: '🤖', nsfw: false, images: true },
 { id: 'wyvern', label: 'Wyvern', icon: '🐉', nsfw: true, images: true },
] as const;
type ProviderId = typeof PROVIDERS[number]['id'];
/** What a card brings, as the search tells it. */
const BRINGS: Record<string, string> = { sprites: '🎭', gallery: '🖼', scene: '🌄', lorebook: '📚' };
/** Each site's search, tried once a week (they change shape without a word): kept here, a dot on its button. */
const HEALTH_KEY = 'vesper.discover.health';
type Health = { at: number } & Record<string, { ok: boolean; reason?: string } | number>;
function keptHealth(): Health | null { try { return JSON.parse(localStorage.getItem(HEALTH_KEY) ?? 'null'); } catch { return null; } }
const proxied = (url: string) => `/api/ai-chat/fetch?url=${encodeURIComponent(url)}`;

/** The person's sign-ins for the sites that keep things for signed-in people (Wyvern's sprites,
 *  Pygmalion's sensitive cards): a token or cookies, kept in the roleplay settings, sent to that site only. */
function SignIns({ onDone }: { onDone: () => void }) {
 const [kept, setKept] = useState<Record<string, string>>({});
 useEffect(() => { api<any>('/ai-chat/roleplay').then(s => setKept(s.providers ?? {}), () => {}); }, []);
 const save = () => api('/ai-chat/roleplay', { providers: kept }, 'PUT').then(onDone, () => {});
 return (
  <Stack gap={1} className="vesper-discover-signins">
   <TypographyMuted>{t('chars.sign_ins_help')}</TypographyMuted>
   {['wyvern', 'pygmalion'].map(site => (
    <Row key={site} gap={1} align="center">
     <span class="vesper-discover-signin-site">{PROVIDERS.find(p => p.id === site)?.icon} {PROVIDERS.find(p => p.id === site)?.label}</span>
     <Input size="sm" type="password" value={kept[site] ?? ''} placeholder={t('chars.sign_in_placeholder')} aria-label={t('chars.sign_in_for', { site })}
      onInput={(e: Event) => { const v = (e.currentTarget as HTMLInputElement).value; setKept(k => ({ ...k, [site]: v })); }} />
    </Row>
   ))}
   <Row gap={1}><Button size="sm" variant="primary" icon="check" onClick={save}>{t('common.save')}</Button></Row>
  </Stack>
 );
}

export function DiscoverDialog({ lib, onClose, onImported, onNotice }: { lib: Library; onClose: () => void; onImported: (rec: Rec<CardData> | null) => void; onNotice: (text: string) => void }) {
 const [q, setQ] = useState('');
 const [sort, setSort] = useState('stars');
 // How far the search goes: safe cards, all, NSFW only, or Wyvern's "mature".
 const [rating, setRating] = useState<'sfw' | 'all' | 'nsfw' | 'mature'>('sfw');
 const [health, setHealth] = useState<Health | null>(keptHealth);
 useEffect(() => {
  if (health && Date.now() - health.at < 7 * 86_400_000) return;
  api<Health>('/ai-chat/discover/health').then(h => { setHealth(h); try { localStorage.setItem(HEALTH_KEY, JSON.stringify(h)); } catch { /* not kept */ } }, () => {});
 }, []);
 const sick = (id: string) => { const h = health?.[id]; return h && typeof h === 'object' && !h.ok ? h : null; };
 const [signing, setSigning] = useState(false);
 const [hasImages, setHasImages] = useState(false);
 const [provider, setProvider] = useState<ProviderId>('chub');
 const [page, setPage] = useState(1);
 const [result, setResult] = useState<{ cards: Found[]; total: number; per_page: number; blocked?: boolean; provider?: string; provider_label?: string; reason?: string } | null>(null);
 const [loading, setLoading] = useState(false);
 const [taking, setTaking] = useState<string | null>(null);
 const currentProvider = PROVIDERS.find(p => p.id === provider)?? PROVIDERS[0];
 const search = (p = 1) => {
 setLoading(true);
 setPage(p);
 api<{ cards: Found[]; total: number; per_page: number; blocked?: boolean; provider?: string; provider_label?: string; reason?: string }>(`/ai-chat/discover?q=${encodeURIComponent(q)}&page=${p}&sort=${sort}&rating=${currentProvider.nsfw ? rating : 'sfw'}&has_images=${hasImages && currentProvider.images}&provider=${provider}`)
.then(setResult, (e: any) => onNotice(errorText(e?.code?? String(e)))).finally(() => setLoading(false));
 };
 useEffect(() => { search(1); }, [sort, rating, hasImages, provider]);
 const take = async (c: Found) => {
 setTaking(c.path);
 try {
 const kept = await keep(lib, await readFile(await fetchCard(c.card), `${c.name}.png`), c.url);
 onImported(kept.character?? null);
 if (kept.sprites) onNotice(t('chars.sprites_imported', { n: kept.sprites }));
 } catch (e: any) { onNotice(errorText(e?.code?? e?.message?? String(e))); } finally { setTaking(null); }
 };
 const pages = result? Math.max(1, Math.ceil(result.total / result.per_page)) : 1;
 return (
 <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
 <DialogContent className="vesper-discover" style="--discover-max: 900px; width: min(900px, 92vw)">
 <DialogHeader>
 <DialogTitle>{t('chars.discover')} — {currentProvider.label}</DialogTitle>
 <DialogDescription>{t('chars.discover_help')}</DialogDescription>
 </DialogHeader>
 <Stack gap={2}>
 <Row gap={1} wrap className="vesper-discover-providers">
 {PROVIDERS.map(pr => (
 <Button key={pr.id} size="sm" variant={provider === pr.id? 'primary' : 'ghost'} title={sick(pr.id) ? t('chars.discover_sick', { name: pr.label, reason: sick(pr.id)!.reason ?? '' }) : undefined}
  onClick={() => { setProvider(pr.id as ProviderId); setPage(1); }}>{pr.icon} {pr.label}{sick(pr.id) ? ' ⚠' : ''}</Button>
 ))}
 </Row>
 <Row as="form" gap={2} wrap onSubmit={(e: Event) => { e.preventDefault(); search(1); }}>
 <Input value={q} placeholder={t('chars.discover_search')} aria-label={t('chars.discover_search')} onInput={(e: Event) => setQ((e.currentTarget as HTMLInputElement).value)} />
 <NativeSelect value={provider} aria-label="Provider" onChange={(e: any) => setProvider(e.currentTarget.value as ProviderId)}>
 {PROVIDERS.map(p => <option key={p.id} value={p.id}>{p.icon} {p.label}</option>)}
 </NativeSelect>
 <NativeSelect value={sort} aria-label={t('chars.sort')} onChange={(e: any) => setSort(e.currentTarget.value)}>
 {['stars', 'downloads', 'new', 'active'].map(s => <option key={s} value={s}>{t(`chars.discover_sort_${s}`)}</option>)}
 </NativeSelect>
 <NativeSelect value={currentProvider.nsfw ? rating : 'sfw'} disabled={!currentProvider.nsfw} aria-label={t('chars.discover_rating')} title={currentProvider.nsfw ? t('chars.discover_rating') : t('chars.discover_safe_only', { name: currentProvider.label })} onChange={(e: any) => setRating(e.currentTarget.value)}>
  {(['sfw', 'all', 'nsfw', ...(provider === 'wyvern' ? ['mature'] : [])] as const).map(r => <option key={r} value={r}>{t(`chars.discover_rating_${r}`)}</option>)}
 </NativeSelect>
 {currentProvider.images && (
 <Field orientation="horizontal" title={t('chars.discover_has_images_help')}><Switch checked={hasImages} onCheckedChange={setHasImages} id="discover-images" /><FieldLabel htmlFor="discover-images">{t('chars.discover_images')}</FieldLabel></Field>
 )}
 <Button type="submit" variant="primary" icon="search">{t('chars.discover_go')}</Button>
 </Row>
 {rating !== 'sfw' && !currentProvider.nsfw && <TypographyMuted>{t('chars.discover_safe_only', { name: currentProvider.label })}</TypographyMuted>}
 {signing && <SignIns onDone={() => { setSigning(false); search(1); }} />}
 </Stack>
 <Stack gap={2} maxH="60vh" overflow="scroll-y">
 {loading && <Spinner size={18} label={t('chars.discover_loading')} />}
 {result?.blocked &&!loading && (
 <Stack gap={2}>
 <Alert tone="warn" icon="globe">{provider === 'chub' ? t('chars.discover_blocked') : t('chars.discover_unreachable', { name: currentProvider.label })}</Alert>
 {provider === 'chub' && <TypographyMuted>{t('chars.discover_blocked_help')}</TypographyMuted>}
 {result.reason && <TypographyMuted>Reason: {result.reason}</TypographyMuted>}
 </Stack>
 )}
 {result &&!result.cards.length &&!result.blocked &&!loading && (
 <Stack gap={1}>
 <TypographyMuted>{t('chars.discover_none')}</TypographyMuted>
  </Stack>
 )}
 <Grid min="150px" gap={2}>
 {result?.cards.map(c => (
 <Card key={`${c.provider?? provider}-${c.path}`} variant="portrait" title={c.tagline}>
 <CardImage src={c.avatar? proxied(c.avatar) : proxied(c.card)} alt={c.name} expandable={false} />
 <CardHeader>
 <CardTitle>{c.name}</CardTitle>
 <CardDescription>{c.tagline}</CardDescription>
 </CardHeader>
 <CardContent>
 <Row gap={1} wrap w="fill" minW={0}>
 <Badge variant="secondary">★ {c.stars}</Badge>
 {c.tokens? <Badge variant="secondary">{t('chars.tokens', { n: c.tokens })}</Badge> : null}
 {c.provider && <Badge variant="outline">{PROVIDERS.find(p=>p.id===c.provider)?.icon} {c.provider}</Badge>}
 {(c.brings ?? []).length > 0
  ? <Badge variant="default" title={(c.brings ?? []).map(b => t(`chars.brings_${b}`)).join(' · ')}>{(c.brings ?? []).map(b => BRINGS[b] ?? '').join(' ')}</Badge>
  : (c.hasImages || c.hasGallery) && <Badge variant="default" title={t('chars.discover_has_images_help')}>{t('chars.discover_has_images')}</Badge>}
 </Row>
 </CardContent>
 <CardFooter>
 <Row gap={1}>
 <Button size="sm" variant="primary" icon="download" disabled={taking!== null} onClick={() => take(c)}>{taking === c.path? <Spinner size={12} /> : t('chars.discover_take')}</Button>
 <Button iconOnly size="sm" variant="ghost" icon="externalLink" title={t('chars.source_open')} onClick={() => window.open(c.url, '_blank', 'noopener')} />
 </Row>
 </CardFooter>
 </Card>
 ))}
 </Grid>
 </Stack>
 <DialogFooter>
 <Button size="sm" variant="ghost" icon="chevronLeft" disabled={page <= 1 || loading} onClick={() => search(page - 1)}>{t('chars.prev')}</Button>
 <TypographyMuted>{t('chars.page_of', { page, pages })} — {currentProvider.icon} {result?.provider_label?? currentProvider.label}</TypographyMuted>
 <Button size="sm" variant="ghost" icon="chevronRight" disabled={page >= pages || loading} onClick={() => search(page + 1)}>{t('chars.next')}</Button>
 <Spacer />
 <Button size="sm" variant="ghost" icon="key" title={t('chars.sign_ins_help')} onClick={() => setSigning(x => !x)}>{t('chars.sign_ins')}</Button>
 <Button variant="primary" onClick={onClose}>{t('common.accept')}</Button>
 </DialogFooter>
 </DialogContent>
 </Dialog>
 );
}

