// The Characters tab of the AI chat (SillyTavern's character panel, on
// vesper's basics): the person's characters and groups as portraits (search,
// eleven orders, tags that filter or fold into folders, favorites on a
// hotswap bar, bulk editing, cards dropped in from anywhere), each one's
// editor; their lorebooks, personas, data bank and defaults beside them.
// Everything is kept on the server (scripts/characters/useLibrary.ts).
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { Card, CardDescription, CardFooter, CardHeader, CardImage, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { AvatarGroup } from '/ui/components/basics/avatar/Avatar.tsx';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Grid, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { DropZone } from '/ui/components/basics/drag-drop/DragDrop.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../../i18n';
import { usePlace } from '../../../../place';
import { resolveMacros, type CardData } from '../../scripts/characters/card.ts';
import { cardTokens, listView, nextTagState, SORTS, type Entity, type Sort, type TagState } from '../../scripts/characters/filters.ts';
import { exportPng, keep, readFile } from '../../scripts/characters/porting.ts';
import { fileUrl, useLibrary, type GroupData, type Rec } from '../../scripts/characters/useLibrary.ts';
import { BankPanel } from './BankPanel.tsx';
import { CharacterEditor } from './CharacterEditor.tsx';
import { DefaultsPanel } from './DefaultsPanel.tsx';
import { afterImport, DiscoverDialog, ImportTagsDialog, TagsDialog, UrlDialog } from './Dialogs.tsx';
import { GroupEditor } from './GroupEditor.tsx';
import { Portrait } from './parts.tsx';
import { PersonasPanel } from './PersonasPanel.tsx';
import { WorldEditor } from './WorldEditor.tsx';
import { type ReviewInput, type ReviewSection, ReviewWorkspace } from '../chat/ReviewWorkspace.tsx';
import './characters.css';

type Section = 'characters' | 'lorebooks' | 'personas' | 'bank' | 'defaults' | ReviewSection;
type Open = { kind: 'character' | 'group'; id: string } | null;
const CARD_FILES = '.png,.json,.charx,image/png,application/json';

export function CharactersHub({ onChat, review }: { onChat: (chatId: string) => void; review: ReviewInput }) {
  const lib = useLibrary();
  // The first tab item is the Characters ⇄ Review toggle: each side owns its
  // own tab row (Characters' sections, or the review workspace's).
  const [side, setSide] = usePlace<'characters' | 'review'>('chars.side', 'characters', v => v === 'characters' || v === 'review');
  const [section, setSection] = usePlace<Section>('chars.section', 'characters', v => ['characters', 'lorebooks', 'personas', 'bank', 'defaults', 'review-overview', 'review-time', 'review-audit', 'review-history', 'review-settings'].includes(v as string));
  const [open, setOpen] = usePlace<Open>('chars.open', null, v => v === null || (typeof v === 'object' && !!(v as any).id));
  const [sort, setSort] = usePlace<Sort>('chars.sort', 'name_asc', v => SORTS.includes(v as Sort));
  const [query, setQuery] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [groupsOnly, setGroupsOnly] = useState(false);
  const [tagFilter, setTagFilter] = useState<Record<string, TagState>>({});
  const [folder, setFolder] = useState<string | null>(null);
  const [seed, setSeed] = useState(1);
  const [bulk, setBulk] = useState<Set<string> | null>(null);
  const [bulkTag, setBulkTag] = useState('');
  const [bankOwner, setBankOwner] = useState('');
  const [dialog, setDialog] = useState<'tags' | 'url' | 'discover' | null>(null);
  const [askTags, setAskTags] = useState<Rec<CardData> | null>(null);
  const [worldOpen, setWorldOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const fail = (e: any) => setNotice(errorText(e?.code ?? e?.message ?? String(e)));
  // A stale persisted section (the other side's) lands on the characters list.
  const charsSection: Section = side === 'characters' && String(section).startsWith('review-') ? 'characters' : section;

  const entities: Entity[] = [
    ...(lib.characters ?? []).map(c => ({ kind: 'character' as const, ...c })),
    ...lib.groups.map(g => ({ kind: 'group' as const, ...g })),
  ];
  const view = listView(entities, lib.tags, { query, sort, seed, favoritesOnly, groupsOnly, tags: tagFilter, folder });
  const favorites = entities.filter(e => e.favorite);
  const character = open?.kind === 'character' ? lib.characters?.find(c => c.id === open.id) : undefined;
  const group = open?.kind === 'group' ? lib.groups.find(g => g.id === open.id) : undefined;
  useEffect(() => { if (open && lib.characters && !character && !group) setOpen(null); }, [lib.characters, lib.groups]);

  const imported = (rec: Rec<CardData> | null) => {
    setDialog(null);
    if (!rec) return;
    setOpen({ kind: 'character', id: rec.id });
    setNotice(t('chars.imported', { name: rec.name }));
    afterImport(lib, rec, setAskTags).catch(fail);
  };
  const importFiles = async (files: File[]) => {
    setBusy(true);
    let last: Rec<CardData> | null = null;
    let count = 0;
    let sprites = 0;
    for (const f of files) {
      try {
        const kept = await keep(lib, await readFile(f, f.name));
        if (kept.character) { last = kept.character; count++; sprites += kept.sprites ?? 0; await afterImport(lib, kept.character, setAskTags); }
        else if (kept.world) setNotice(t('chars.lore_imported', { name: kept.world.name }));
      } catch (e) { fail(e); }
    }
    setBusy(false);
    if (last) { setOpen({ kind: 'character', id: last.id }); setNotice([count > 1 ? t('chars.imported_n', { n: count }) : t('chars.imported', { name: last.name }), sprites ? t('chars.sprites_imported', { n: sprites }) : ''].filter(Boolean).join(' · ')); }
  };
  const newCharacter = () => lib.create<CardData>('character', { name: t('chars.new_name'), data: { talkativeness: 0.5 } }).then(c => setOpen({ kind: 'character', id: c.id }), fail);
  const newGroup = () => lib.create<GroupData>('group', { name: t('chars.new_group_name'), data: { strategy: 'natural', members: [] } }).then(g => setOpen({ kind: 'group', id: g.id }), fail);
  const pick = (e: Entity) => {
    if (bulk) {
      const next = new Set(bulk);
      next.has(e.id) ? next.delete(e.id) : next.add(e.id);
      setBulk(next);
    } else setOpen({ kind: e.kind, id: e.id });
  };
  const chosen = entities.filter(e => bulk?.has(e.id));
  const chosenIds = (kind: Entity['kind']) => chosen.filter(e => e.kind === kind).map(e => e.id);

  const portrait = (e: Entity) => {
    const members = e.kind === 'group' ? ((e.data as GroupData).members ?? []).map(m => lib.byId('character', m.id)).filter(Boolean) : [];
    const tokens = e.kind === 'character' ? cardTokens(e.name, e.data) : null;
    const tagline = e.kind === 'character' ? resolveMacros((e.data.creator_notes || e.data.description || '').split('\n')[0], e.name, t('chat.you')) : t('chars.members_n', { n: members.length });
    return (
      <Card key={`${e.kind}:${e.id}`} variant="portrait" favorite={e.favorite} selected={bulk?.has(e.id) || open?.id === e.id} onClick={() => pick(e)} title={e.name}>
        {e.avatar && <CardImage src={fileUrl(e.avatar)} alt={e.name} expandable={false} />}
        {!e.avatar && (
          <CardHeader>
            {e.kind === 'group'
              ? <AvatarGroup>{members.slice(0, 3).map(m => <Portrait key={m!.id} name={m!.name} avatar={m!.avatar} size="lg" shape="circle" />)}</AvatarGroup>
              : <Portrait name={e.name} avatar={null} size="xl" />}
          </CardHeader>
        )}
        <CardHeader>
          <CardTitle>{e.kind === 'group' && <Icon name="layers" size={13} />} {e.name}</CardTitle>
          {tagline && <CardDescription>{tagline}</CardDescription>}
        </CardHeader>
        <CardFooter>
          <Row gap={1} wrap>
            {e.tags.slice(0, 3).map(id => { const tag = lib.tags.find(x => x.id === id); return tag && <Badge key={id} color={tag.color || undefined} variant="secondary">{tag.name}</Badge>; })}
            {tokens && <Badge variant="outline">{t('chars.tokens', { n: tokens.total })}</Badge>}
            {e.uses > 0 && <Badge variant="outline">{t('chars.chats_n', { n: e.uses })}</Badge>}
          </Row>
        </CardFooter>
      </Card>
    );
  };

  const toolbar = (
    <Stack gap={2}>
      <Row gap={2} wrap w="fill" minW={0}>
        <Stack gap={0} w={280} maxW="100%">
          <Input size="sm" value={query} placeholder={t('chars.search')} aria-label={t('chars.search')} onInput={(e: Event) => setQuery((e.currentTarget as HTMLInputElement).value)} />
        </Stack>
        <Stack gap={0} w={180}>
          <NativeSelect value={sort} aria-label={t('chars.sort')} onChange={(e: any) => { setSort(e.currentTarget.value); if (e.currentTarget.value === 'random') setSeed(Date.now()); }}>
            {SORTS.map(s => <option key={s} value={s}>{t(`chars.sort_${s}`)}</option>)}
          </NativeSelect>
        </Stack>
        <Toggle pressed={favoritesOnly} onPressedChange={setFavoritesOnly} title={t('chars.only_favorites')} aria-label={t('chars.only_favorites')}><Icon name="star" size={15} /></Toggle>
        <Toggle pressed={groupsOnly} onPressedChange={setGroupsOnly} title={t('chars.only_groups')} aria-label={t('chars.only_groups')}><Icon name="layers" size={15} /></Toggle>
        <Toggle pressed={!!bulk} onPressedChange={(on: boolean) => setBulk(on ? new Set() : null)} title={t('chars.bulk')} aria-label={t('chars.bulk')}><Icon name="check" size={15} /></Toggle>
        <Spacer />
        <DropdownMenu>
          <DropdownMenuTrigger><Button size="sm" variant="primary" icon="plus">{t('chars.new')}</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon="user" onClick={newCharacter}>{t('chars.new_character')}</DropdownMenuItem>
            <DropdownMenuItem icon="layers" onClick={newGroup}>{t('chars.new_group')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger><Button size="sm" variant="outline" icon="upload">{t('chars.import')}</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem icon="file" onClick={() => fileInput.current?.click()}>{t('chars.import_file')}</DropdownMenuItem>
            <DropdownMenuItem icon="link" onClick={() => setDialog('url')}>{t('chars.import_url')}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon="globe" onClick={() => setDialog('discover')}>{t('chars.discover')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <input ref={fileInput} type="file" accept={CARD_FILES} multiple hidden onChange={(e: any) => { const f = [...(e.currentTarget.files ?? [])] as File[]; e.currentTarget.value = ''; importFiles(f); }} />
        <Button iconOnly size="sm" variant="ghost" icon="tag" title={t('chars.tags_manage')} onClick={() => setDialog('tags')} />
      </Row>
      {lib.tags.length > 0 && (
        <Row gap={1} wrap minW={0}>
          {lib.tags.map(tag => (
            <Badge key={tag.id} color={tag.color || undefined} variant="secondary" active={tagFilter[tag.id] === 'include'} crossed={tagFilter[tag.id] === 'exclude'}
              title={t(`chars.tag_filter_${tagFilter[tag.id] ?? 'off'}`)}
              onClick={() => setTagFilter(f => { const next = nextTagState(f[tag.id]); const { [tag.id]: _, ...rest } = f; return next ? { ...rest, [tag.id]: next } : rest; })}>
              {tag.folder !== 'none' && <Icon name="folder" size={11} />}{tag.name}
            </Badge>
          ))}
          {(Object.keys(tagFilter).length > 0 || favoritesOnly || groupsOnly || query) && (
            <Button size="xs" variant="ghost" icon="close" onClick={() => { setTagFilter({}); setFavoritesOnly(false); setGroupsOnly(false); setQuery(''); }}>{t('chars.clear_filters')}</Button>
          )}
        </Row>
      )}
      {lib.settings?.hotswap && favorites.length > 0 && (
        <Row gap={1} scroll w="fill" minW={0} className="vesper-chars-hotswap" aria-label={t('chars.hotswap')}>
          {favorites.map(f => (
            <Button key={f.id} variant="ghost" size="sm" title={t('chars.hotswap_chat', { name: f.name })}
              onClick={() => lib.startChat(f.kind, f.id).then(c => onChat(c.id), fail)}>
              <Portrait name={f.name} avatar={f.avatar} size="sm" shape="circle" />
            </Button>
          ))}
        </Row>
      )}
      {bulk && (
        <Row gap={2} wrap w="fill" minW={0} className="vesper-chars-bulk">
          <Badge variant="default">{t('chars.bulk_n', { n: bulk.size })}</Badge>
          <Button size="xs" variant="ghost" onClick={() => setBulk(new Set(view.rows.map(r => r.id)))}>{t('chars.bulk_all')}</Button>
          <Button size="xs" variant="ghost" onClick={() => setBulk(new Set())}>{t('chars.bulk_none')}</Button>
          <NativeSelect value={bulkTag} aria-label={t('chars.bulk_tag')} onChange={(e: any) => setBulkTag(e.currentTarget.value)}>
            <option value="">{t('chars.bulk_tag')}</option>
            {lib.tags.map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
          </NativeSelect>
          <Button size="xs" variant="outline" disabled={!bulkTag || !bulk.size} onClick={() => lib.link('add', [bulkTag], chosenIds('character'), chosenIds('group')).catch(fail)}>{t('chars.bulk_tag_add')}</Button>
          <Button size="xs" variant="outline" disabled={!bulkTag || !bulk.size} onClick={() => lib.link('remove', [bulkTag], chosenIds('character'), chosenIds('group')).catch(fail)}>{t('chars.bulk_tag_remove')}</Button>
          <Button size="xs" variant="ghost" disabled={!bulk.size} onClick={() => lib.link('clear', [], chosenIds('character'), chosenIds('group')).catch(fail)}>{t('chars.bulk_tag_clear')}</Button>
          <Button size="xs" variant="ghost" icon="star" disabled={!bulk.size} onClick={() => Promise.all(chosen.map(e => lib.save(e.kind, e.id, { favorite: !chosen.every(x => x.favorite) }))).catch(fail)}>{t('chars.favorite')}</Button>
          <Button size="xs" variant="ghost" icon="download" disabled={!chosenIds('character').length} onClick={() => Promise.all((lib.characters ?? []).filter(c => bulk.has(c.id)).map(c => exportPng(lib, c))).catch(fail)}>{t('chars.export_png')}</Button>
          <Button size="xs" variant="danger" icon="trash" disabled={!bulk.size} onClick={() => Promise.all(chosen.map(e => lib.remove(e.kind, e.id))).then(() => setBulk(new Set()), fail)}>{t('chars.delete')}</Button>
        </Row>
      )}
    </Stack>
  );

  const editor = character ? (
    <CharacterEditor key={character.id} lib={lib} rec={character} onChat={onChat} onClose={() => setOpen(null)} onImportTags={setAskTags} onNotice={setNotice}
      onOpenWorld={id => { setWorldOpen(id); setSection('lorebooks'); }} />
  ) : group ? (
    <GroupEditor key={group.id} lib={lib} rec={group} onChat={onChat} onClose={() => setOpen(null)} onNotice={setNotice} onPeek={id => setOpen({ kind: 'character', id })} />
  ) : null;

  const characters = (
    <DropZone variant="overlay" accept={CARD_FILES} onFiles={importFiles} label={t('chars.drop')} hint={t('chars.drop_hint')} onReject={() => setNotice(t('chars.drop_rejected'))}>
      <Stack gap={3} h="fill">
        {toolbar}
        {lib.characters === null ? <TypographyMuted>{t('chars.loading')}</TypographyMuted> : !entities.length ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia icon="user" />
              <EmptyTitle>{t('chars.empty')}</EmptyTitle>
              <EmptyDescription>{t('chars.empty_help')}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Row gap={2} wrap justify="center">
                <Button variant="primary" icon="plus" onClick={newCharacter}>{t('chars.new_character')}</Button>
                <Button variant="outline" icon="globe" onClick={() => setDialog('discover')}>{t('chars.discover')}</Button>
                <Button variant="ghost" icon="upload" onClick={() => fileInput.current?.click()}>{t('chars.import_file')}</Button>
              </Row>
            </EmptyContent>
          </Empty>
        ) : editor ? (
          <Row gap={4} align="start" h="fill" w="fill" minW={0}>
            <Stack gap={1} w={260} h="fill" overflow="scroll-y" className="vesper-chars-side">
              <ItemGroup label={t('chars.characters')}>
                {view.rows.map(e => (
                  <Item key={`${e.kind}:${e.id}`} active={open?.id === e.id} onClick={() => pick(e)}>
                    <Portrait name={e.name} avatar={e.avatar} size="sm" shape="circle" />
                    <ItemContent>
                      <ItemTitle>{e.favorite ? '★ ' : ''}{e.name}</ItemTitle>
                      <ItemDescription>{e.kind === 'group' ? t('chars.group') : resolveMacros((e.data.creator_notes || e.data.description || '').split('\n')[0], e.name, t('chat.you')).slice(0, 60)}</ItemDescription>
                    </ItemContent>
                  </Item>
                ))}
              </ItemGroup>
            </Stack>
            {/* min-width 0: a long row inside (the editor's tabs) scrolls in place, never widens the page. */}
            <Stack gap={0} grow h="fill" minW={0} overflow="scroll-y">{editor}</Stack>
          </Row>
        ) : (
          <Stack gap={2} grow h="fill" overflow="scroll-y">
            {folder && (
              <Row gap={2}>
                <Button size="sm" variant="ghost" icon="arrowLeft" onClick={() => setFolder(null)}>{t('chars.folder_back')}</Button>
                <Badge variant="secondary">{lib.tags.find(x => x.id === folder)?.name}</Badge>
              </Row>
            )}
            <Grid min="160px" gap={3}>
              {view.folders.map(f => (
                <Card key={`folder:${f.id}`} size="sm" onClick={() => setFolder(f.id)} title={f.name}>
                  <CardHeader>
                    <Row gap={2}><Icon name="folder" size={18} /><CardTitle>{f.name}</CardTitle></Row>
                    <CardDescription>{t('chars.folder_count', { n: f.count })}</CardDescription>
                  </CardHeader>
                </Card>
              ))}
              {view.rows.map(portrait)}
            </Grid>
            {!view.rows.length && !view.folders.length && <TypographyMuted>{t('chars.no_match')}</TypographyMuted>}
          </Stack>
        )}
      </Stack>
    </DropZone>
  );

  return (
    <Stack gap={3} h="fill" grow minW={0} className="vesper-chars">
      <Row gap={2} wrap w="fill" minW={0}>
        <ToggleGroup type="single" value={side} onValueChange={v => { setSide(v); setSection(v === 'characters' ? 'characters' : 'review-overview'); }}>
          <ToggleGroupItem value="characters" icon="user">{t('chars.characters')}</ToggleGroupItem>
          <ToggleGroupItem value="review" icon="review">{t('chars.review')}</ToggleGroupItem>
        </ToggleGroup>
        {side === 'characters' ? (
          <Tabs value={charsSection} onValueChange={setSection}>
            <TabsList variant="pill" size="sm">
              <TabsTrigger value="lorebooks" icon="book" count={lib.worlds.length || undefined}>{t('chars.lorebooks')}</TabsTrigger>
              <TabsTrigger value="personas" icon="bot" count={lib.personas.length || undefined}>{t('chars.personas')}</TabsTrigger>
              <TabsTrigger value="bank" icon="inbox">{t('chars.bank')}</TabsTrigger>
              <TabsTrigger value="defaults" icon="settings">{t('chars.defaults')}</TabsTrigger>
            </TabsList>
          </Tabs>
        ) : (
          <Tabs value={section} onValueChange={setSection}>
            <TabsList variant="pill" size="sm">
              <TabsTrigger value="review-overview" icon="file">{t('chat.review_tab_overview')}</TabsTrigger>
              <TabsTrigger value="review-time" icon="history">{t('chat.review_tab_time')}</TabsTrigger>
              <TabsTrigger value="review-audit" icon="search">{t('chat.review_tab_audit')}</TabsTrigger>
              <TabsTrigger value="review-history" icon="clock">{t('chat.review_tab_history')}</TabsTrigger>
              <TabsTrigger value="review-settings" icon="settings">{t('chat.review_tab_settings')}</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
        {busy && <TypographyMuted>{t('chars.importing')}</TypographyMuted>}
      </Row>
      {notice && <Alert tone="ok" icon="info" onDismiss={() => setNotice(null)}>{notice}</Alert>}
      {lib.error && <Alert tone="err" icon="warning">{errorText(lib.error)}</Alert>}
      <Stack gap={0} grow h="fill" overflow={side === 'characters' && (charsSection === 'characters' || charsSection === 'lorebooks') ? 'clip' : 'scroll-y'}>
        {side === 'characters' && charsSection === 'characters' && characters}
        {side === 'characters' && charsSection === 'lorebooks' && <WorldEditor lib={lib} openId={worldOpen} onNotice={setNotice} />}
        {side === 'characters' && charsSection === 'personas' && <PersonasPanel lib={lib} onNotice={setNotice} />}
        {side === 'characters' && charsSection === 'bank' && (
          <Stack gap={3} maxW={900}>
            <Row gap={2} wrap w="fill" minW={0}>
              <TypographyMuted>{t('chars.bank_about')}</TypographyMuted>
              <Spacer />
              <NativeSelect value={bankOwner} aria-label={t('chars.bank_scope')} onChange={(e: any) => setBankOwner(e.currentTarget.value)}>
                <option value="">{t('chars.bank_global')}</option>
                {(lib.characters ?? []).map(c => <option key={c.id} value={c.id}>{t('chars.bank_of', { name: c.name })}</option>)}
              </NativeSelect>
            </Row>
            <BankPanel key={bankOwner} lib={lib} settings place={bankOwner ? { scope: 'character', character_id: bankOwner } : { scope: 'global' }} onNotice={setNotice} />
          </Stack>
        )}
        {side === 'characters' && charsSection === 'defaults' && <DefaultsPanel lib={lib} onNotice={setNotice} />}
        {side === 'review' && <ReviewWorkspace section={section as ReviewSection} review={review} onOpenChat={onChat} onSection={s => setSection(s)} />}
      </Stack>
      {dialog === 'tags' && <TagsDialog lib={lib} onClose={() => setDialog(null)} onNotice={setNotice} />}
      {dialog === 'url' && <UrlDialog lib={lib} onClose={() => setDialog(null)} onImported={imported} onNotice={setNotice} />}
      {dialog === 'discover' && <DiscoverDialog lib={lib} onClose={() => setDialog(null)} onImported={imported} onNotice={setNotice} />}
      {askTags && <ImportTagsDialog lib={lib} rec={askTags} onClose={() => setAskTags(null)} onNotice={setNotice} />}
    </Stack>
  );
}
