// File navigation and operations use the same Basics as other Vesper tabs.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '/ui/components/basics/context-menu/ContextMenu.tsx';
import { DropZone } from '/ui/components/basics/drag-drop/DragDrop.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { currentLang, errorText, t } from '../../../i18n';
import { FILE_DRAG_TYPE, displayedEntries, normalizePath, parentOf, safeTarget, selectionFromClick, type FileSelection, type SortField } from '../scripts/explorer';
import { localFiles, type Entry, type FileProvider, type Listing, type Root } from '../scripts/service';
import './files.css';

type Location = { root: string; path: string };
const bytes = (count: number) => count < 1024 ? `${count} B` : count < 1024 ** 2 ? `${(count / 1024).toFixed(1)} KB` : count < 1024 ** 3 ? `${(count / 1024 ** 2).toFixed(1)} MB` : `${(count / 1024 ** 3).toFixed(2)} GB`;
const locationKey = ({ root, path }: Location) => `${root}\0${path}`;

export function Files({ provider = localFiles, preview = false }: { provider?: FileProvider; preview?: boolean } = {}) {
  const [roots, setRoots] = useState<Root[]>([]);
  const [rootId, setRootId] = useState('');
  const [path, setPath] = useState('');
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [sortBy, setSortBy] = useState<SortField>('name');
  const [ascending, setAscending] = useState(true);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [showDetails, setShowDetails] = useState(false);
  const [clip, setClip] = useState<FileSelection | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [folderName, setFolderName] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<Entry | null>(null);
  const [newName, setNewName] = useState('');
  const [addingLocation, setAddingLocation] = useState(false);
  const [newRoot, setNewRoot] = useState('');
  const [newRootName, setNewRootName] = useState('');
  const [editingAddress, setEditingAddress] = useState(false);
  const [addressValue, setAddressValue] = useState('');
  const [favorites, setFavorites] = useState<Location[]>([]);
  const [revision, setRevision] = useState(0);
  const [navVersion, setNavVersion] = useState(0);
  const history = useRef<Location[]>([]);
  const historyIndex = useRef(-1);
  const anchor = useRef<string | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const rootEl = useRef<HTMLElement | null>(null);

  const currentRoot = roots.find(r => r.id === rootId);
  const unavailable = currentRoot?.online === false;
  const visible = displayedEntries(listing?.entries || [], filter, showHidden, sortBy, ascending);
  const selected = selectedPaths.length === 1 ? listing?.entries.find(entry => entry.path === selectedPaths[0]) : null;
  const crumbs = path ? path.split('/') : [];
  const canBack = historyIndex.current > 0;
  const canForward = historyIndex.current < history.current.length - 1;
  const pinKey = `vesper.files.favorites.${preview ? 'preview' : 'local'}`;
  const pinned = favorites.some(f => f.root === rootId && f.path === path);
  const refresh = () => setRevision(value => value + 1);

  const clearSelection = () => { setSelectedPaths([]); anchor.current = null; setShowDetails(false); };
  const applyLocation = (target: Location) => {
    if (target.root !== rootId) setListing(null);
    setRootId(target.root);
    setPath(target.path);
    setFilter('');
    setEditingAddress(false);
    setFolderName(null);
    setRenaming(null);
    clearSelection();
  };
  const navigate = (root: string, nextPath: string) => {
    if (root === rootId && nextPath === path) return;
    const target = { root, path: nextPath };
    const next = history.current.slice(0, historyIndex.current + 1);
    if (next.length && locationKey(next[next.length - 1]) === locationKey(target)) return;
    next.push(target);
    history.current = next.slice(-80);
    historyIndex.current = history.current.length - 1;
    setNavVersion(value => value + 1);
    applyLocation(target);
  };
  const visitHistory = (delta: number) => {
    const index = historyIndex.current + delta;
    if (index < 0 || index >= history.current.length) return;
    historyIndex.current = index;
    setNavVersion(value => value + 1);
    applyLocation(history.current[index]);
  };
  const goUp = () => { if (path) navigate(rootId, parentOf(path)); };
  const blockMouseNavigation = (event: MouseEvent) => {
    if (event.button !== 3 && event.button !== 4) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const handleMouseNavigation = (event: MouseEvent) => {
    if (event.button !== 3 && event.button !== 4) return;
    blockMouseNavigation(event);
    visitHistory(event.button === 3 ? -1 : 1);
  };

  useEffect(() => {
    let alive = true;
    provider.getRoots().then(result => {
      if (!alive) return;
      if (!result || !Array.isArray(result.roots)) { setError(t('files.backend_outdated')); return; }
      setRoots(result.roots);
      const first = result.roots[0]?.id;
      if (first) {
        history.current = [{ root: first, path: '' }];
        historyIndex.current = 0;
        setRootId(first);
      }
    }, reason => { if (alive) setError(errorText(reason)); });
    try {
      const value = JSON.parse(localStorage.getItem(pinKey) || '[]');
      if (Array.isArray(value)) setFavorites(value.filter((item: Location) =>
        item && typeof item.root === 'string' && typeof item.path === 'string').slice(0, 30));
    } catch { /* The explorer works when localStorage is disabled. */ }
    return () => { alive = false; };
  }, [provider, pinKey]);

  useEffect(() => {
    if (!rootId) return;
    let alive = true;
    setLoading(true);
    setError(null);
    provider.list(rootId, path).then(result => {
      if (!alive) return;
      if (result && Array.isArray(result.entries)) setListing(result);
      else { setListing(null); setError(t('files.backend_outdated')); }
    }, reason => {
      if (!alive) return;
      setListing(null);
      if (currentRoot?.online !== false) setError(errorText(reason));
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [provider, rootId, path, revision]);

  const run = async (action: () => Promise<unknown>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try { await action(); return true; }
    catch (reason) { setError(errorText(reason)); return false; }
    finally { setBusy(false); refresh(); }
  };

  const pinCurrent = () => {
    const next = pinned
      ? favorites.filter(f => !(f.root === rootId && f.path === path))
      : [...favorites, { root: rootId, path }].slice(-30);
    setFavorites(next);
    try { localStorage.setItem(pinKey, JSON.stringify(next)); } catch { /* Optional preference. */ }
  };
  const selectEntry = (entry: Entry, event?: MouseEvent) => {
    if (entry.kind === 'link') return;
    const order = visible.filter(row => row.kind !== 'link').map(row => row.path);
    const multi = Boolean(event?.ctrlKey || event?.metaKey);
    const range = Boolean(event?.shiftKey);
    setSelectedPaths(prev => selectionFromClick(prev, entry.path, anchor.current, order, multi, range));
    if (!range) anchor.current = entry.path;
  };
  const activate = (entry: Entry) => {
    if (entry.kind === 'link') return;
    if (entry.kind === 'directory') navigate(rootId, entry.path);
    else { setSelectedPaths([entry.path]); setShowDetails(true); }
  };
  const chooseAll = () => setSelectedPaths(visible.filter(e => e.kind !== 'link').map(e => e.path));
  const clipboard = (cut: boolean, entry?: Entry) => {
    const paths = entry && !selectedPaths.includes(entry.path) ? [entry.path] : selectedPaths;
    const available = (listing?.entries || []).filter(e => paths.includes(e.path) && e.kind !== 'link');
    if (available.length) {
      setClip({ root: rootId, paths: available.map(e => e.path), cut });
      if (entry && !selectedPaths.includes(entry.path)) setSelectedPaths([entry.path]);
    }
  };
  const transfer = async (selection: FileSelection, root: string, destination: string, copy: boolean) => {
    if (!safeTarget(selection, root, destination)) { setError(t('files.invalid_destination')); return false; }
    if (!copy && selection.root === root && selection.paths.every(p => parentOf(p) === destination)) return false;
    const succeeded = await run(async () => {
      for (const source of selection.paths) {
        await provider.transfer(selection.root, source, root, destination, !copy);
      }
    });
    if (succeeded) { if (!copy) setClip(null); clearSelection(); }
    return succeeded;
  };
  const paste = async (targetRoot = rootId, targetPath = path) => {
    if (clip) await transfer(clip, targetRoot, targetPath, !clip.cut);
  };

  const startDrag = (event: DragEvent, entry: Entry) => {
    if (!event.dataTransfer || entry.kind === 'link') return;
    const chosen = selectedPaths.includes(entry.path) ? selectedPaths : [entry.path];
    if (!selectedPaths.includes(entry.path)) setSelectedPaths([entry.path]);
    const dragData: FileSelection = { root: rootId, paths: chosen, cut: true };
    event.dataTransfer.setData(FILE_DRAG_TYPE, JSON.stringify(dragData));
    event.dataTransfer.setData('text/plain', chosen.join('\n'));
    event.dataTransfer.effectAllowed = 'copyMove';
  };
  const acceptsInternal = (event: DragEvent, targetRoot: string, targetPath: string) => {
    if (event.dataTransfer?.types.includes(FILE_DRAG_TYPE)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = event.altKey || event.ctrlKey ? 'copy' : 'move';
      setDropTarget(locationKey({ root: targetRoot, path: targetPath }));
      return true;
    }
    return false;
  };
  const drop = (event: DragEvent, targetRoot: string, targetPath: string) => {
    setDropTarget(null);
    if (event.dataTransfer?.types.includes(FILE_DRAG_TYPE)) {
      event.preventDefault(); event.stopPropagation();
      try {
        const selection: FileSelection = JSON.parse(event.dataTransfer.getData(FILE_DRAG_TYPE));
        if (selection && Array.isArray(selection.paths)) void transfer(selection, targetRoot, targetPath, event.altKey || event.ctrlKey);
      } catch { setError(t('files.invalid_destination')); }
    } else if (event.dataTransfer?.files?.length) {
      event.preventDefault(); event.stopPropagation();
      void uploadFiles(Array.from(event.dataTransfer.files), targetRoot, targetPath);
    }
  };

  const uploadFiles = async (files: File[], targetRoot = rootId, targetPath = path) => {
    if (!files.length || busy) return;
    await run(async () => {
      for (const file of files) await provider.upload(targetRoot, targetPath, file);
    });
  };
  const onUpload = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    void uploadFiles(Array.from(input.files || []));
    input.value = '';
  };
  const createFolder = async (event: Event) => {
    event.preventDefault();
    if (!folderName?.trim()) return;
    if (await run(() => provider.mkdir(rootId, path, folderName))) setFolderName(null);
  };
  const rename = async (event: Event) => {
    event.preventDefault();
    if (!renaming || !newName.trim()) return;
    if (await run(() => provider.rename(rootId, renaming.path, newName))) {
      setRenaming(null);
      clearSelection();
    }
  };
  const startRename = (entry: Entry) => { setRenaming(entry); setNewName(entry.name); };
  const addRoot = async (event: Event) => {
    event.preventDefault();
    if (!newRoot.trim()) return;
    await run(async () => {
      const result = await provider.addRoot(newRoot.trim(), newRootName.trim() || undefined);
      setRoots(items => items.some(item => item.id === result.root.id) ? items : [...items, result.root]);
      navigate(result.root.id, '');
      setNewRoot('');
      setNewRootName('');
      setAddingLocation(false);
    });
  };
  const removeRoot = async () => {
    if (rootId === 'home' || !window.confirm(t('files.remove_root_confirm'))) return;
    await run(async () => {
      await provider.removeRoot(rootId);
      setRoots(items => items.filter(item => item.id !== rootId));
      navigate('home', '');
    });
  };
  const goToAddress = async (event: Event) => {
    event.preventDefault();
    const normalized = normalizePath(addressValue);
    if (normalized === null) { setError(t('files.invalid_destination')); return; }
    try {
      await provider.list(rootId, normalized);
      navigate(rootId, normalized);
      setEditingAddress(false);
    } catch (reason) { setError(errorText(reason)); }
  };
  const copyPath = async (entry?: Entry) => {
    const base = currentRoot?.path || '';
    const relative = entry?.path ?? path;
    const full = relative ? base.replace(/[\\/]$/, '') + (base.includes('\\') ? '\\' : '/') + relative.replace(/\//g, base.includes('\\') ? '\\' : '/') : base;
    try { await navigator.clipboard.writeText(full); }
    catch { setError(t('files.clipboard_unavailable')); }
  };
  const changedAt = (entry: Entry) => entry.modified
    ? new Date(entry.modified).toLocaleDateString(currentLang(), { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
  const fileIcon = (entry: Entry) => entry.kind === 'directory' ? 'folder' :
    /\.(png|jpe?g|gif|webp)$/i.test(entry.name) ? 'image' :
    /\.(mp3|flac|wav|ogg)$/i.test(entry.name) ? 'music' :
    entry.kind === 'link' ? 'attachment' : 'file';

  const onKeyboard = (event: KeyboardEvent) => {
    if ((event.target as HTMLElement).closest('input,textarea,[contenteditable],select')) {
      if (event.key === 'Escape') { setEditingAddress(false); setRenaming(null); setFolderName(null); }
      return;
    }
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (event.altKey && key === 'arrowleft') { event.preventDefault(); visitHistory(-1); }
    else if (event.altKey && key === 'arrowright') { event.preventDefault(); visitHistory(1); }
    else if ((event.altKey && key === 'arrowup') || (key === 'backspace' && !ctrl)) { event.preventDefault(); goUp(); }
    else if (ctrl && key === 'a') { event.preventDefault(); chooseAll(); }
    else if (ctrl && key === 'c') { event.preventDefault(); clipboard(false); }
    else if (ctrl && key === 'x') { event.preventDefault(); clipboard(true); }
    else if (ctrl && key === 'v') { event.preventDefault(); void paste(); }
    else if (ctrl && key === 'l') { event.preventDefault(); setAddressValue(path); setEditingAddress(true); }
    else if (ctrl && key === 'f') { event.preventDefault(); searchInput.current?.focus(); }
    else if (ctrl && event.shiftKey && key === 'n') { event.preventDefault(); setFolderName(''); }
    else if (key === 'f2' && selected) { event.preventDefault(); startRename(selected); }
    else if (key === 'f5') { event.preventDefault(); refresh(); }
    else if (key === 'escape') { clearSelection(); setClip(null); }
    else if (['arrowup', 'arrowdown', 'home', 'end'].includes(key)) {
      if (!(event.target as HTMLElement).closest('.vesper-files-entries')) return;
      event.preventDefault();
      const enabled = visible.filter(item => item.kind !== 'link');
      const before = enabled.findIndex(item => item.path === selectedPaths[selectedPaths.length - 1]);
      const index = key === 'home' ? 0 : key === 'end' ? enabled.length - 1 :
        Math.max(0, Math.min(enabled.length - 1, (before < 0 ? (key === 'arrowdown' ? -1 : 1) : before) + (key === 'arrowdown' ? 1 : -1)));
      if (!enabled[index]) return;
      selectEntry(enabled[index]);
      const nodes = rootEl.current?.querySelectorAll<HTMLElement>('.vesper-files-entry[role="button"]');
      nodes?.[visible.findIndex(item => item.path === enabled[index].path)]?.focus();
    } else if (key === 'enter') {
      if (!(event.target as HTMLElement).closest('.vesper-files-entry')) return;
      const entry = visible.find(item => item.path === selectedPaths[selectedPaths.length - 1]);
      if (entry) { event.preventDefault(); event.stopPropagation(); activate(entry); }
    }
  };

  return (
    <Stack h="fill" gap={0} className="vesper-files" elRef={rootEl} onKeyDownCapture={onKeyboard}
      onMouseDownCapture={blockMouseNavigation} onMouseUpCapture={handleMouseNavigation}
      onAuxClickCapture={blockMouseNavigation}>
      <Row gap={0} grow h="fill" align="stretch" className="vesper-files-shell">
        <Stack gap={1} className="vesper-files-sidebar">
          <Row gap={1} align="center">
            <TypographyMuted>{t('files.locations')}</TypographyMuted>
            <Spacer />
            {currentRoot && currentRoot.id !== 'home' &&
              <Button iconOnly size="sm" variant="ghost" icon="close" title={t('files.remove_root')}
                disabled={busy} onClick={removeRoot} />}
            <Button iconOnly size="sm" variant="ghost" icon="plus" title={t('files.add_location')}
              onClick={() => setAddingLocation(value => !value)} />
          </Row>
          <ItemGroup label={t('files.locations')} className="vesper-files-location-list">
            {roots.map(root => (
              <Item key={root.id} density="compact" className="vesper-files-location"
                active={rootId === root.id || dropTarget === locationKey({ root: root.id, path: '' })}
                muted={root.online === false} onClick={() => navigate(root.id, '')}
                title={root.online === false ? t('files.offline') : root.path}
                onDragOver={(event) => { if (root.online !== false) acceptsInternal(event, root.id, ''); }}
                onDragLeave={() => setDropTarget(null)}
                onDrop={(event) => { if (root.online !== false) drop(event, root.id, ''); }}>
                <ItemMedia icon={root.platform === 'linux' ? 'terminal' : 'folder'} />
                <ItemContent><ItemTitle>{root.name}</ItemTitle></ItemContent>
                {root.online === false && <ItemDescription>{t('files.offline')}</ItemDescription>}
              </Item>
            ))}
          </ItemGroup>
          {favorites.length > 0 && <>
            <TypographyMuted>{t('files.favorites')}</TypographyMuted>
            <ItemGroup label={t('files.favorites')} className="vesper-files-favorites">
              {favorites.filter(item => roots.some(root => root.id === item.root)).map(fav => (
                <Item key={locationKey(fav)} density="compact" active={rootId === fav.root && path === fav.path}
                  onClick={() => navigate(fav.root, fav.path)} title={fav.path}>
                  <ItemMedia icon="star" />
                  <ItemContent><ItemTitle>{fav.path.split('/').pop() || roots.find(root => root.id === fav.root)?.name}</ItemTitle></ItemContent>
                </Item>
              ))}
            </ItemGroup>
          </>}
          {addingLocation && <Row as="form" gap={1} wrap className="vesper-files-add-root" onSubmit={addRoot}>
            <Input size="sm" value={newRoot} placeholder={t('files.absolute_path')}
              aria-label={t('files.absolute_path')} onInput={(event: Event) => setNewRoot((event.currentTarget as HTMLInputElement).value)} />
            <Input size="sm" value={newRootName} placeholder={t('files.location_name')}
              aria-label={t('files.location_name')} onInput={(event: Event) => setNewRootName((event.currentTarget as HTMLInputElement).value)} />
            <Button type="submit" size="sm" disabled={busy || !newRoot.trim()}>{t('files.add')}</Button>
          </Row>}
        </Stack>
        <Stack gap={0} grow h="fill" className="vesper-files-main">
          <Row gap={1} align="center" wrap className="vesper-files-toolbar">
            <Button iconOnly size="sm" icon="arrowLeft" variant="ghost" title={t('files.back')}
              disabled={!canBack} onClick={() => visitHistory(-1)} />
            <Button iconOnly size="sm" icon="arrowRight" variant="ghost" title={t('files.forward')}
              disabled={!canForward} onClick={() => visitHistory(1)} />
            <Button iconOnly size="sm" icon="chevronLeft" variant="ghost" title={t('files.up')}
              disabled={!path} onClick={goUp} />
            {editingAddress ? <Row as="form" gap={1} grow className="vesper-files-address" onSubmit={goToAddress}>
              <Input autoFocus size="sm" value={addressValue} aria-label={t('files.address')}
                onInput={(event: Event) => setAddressValue((event.currentTarget as HTMLInputElement).value)} />
              <Button type="submit" size="sm">{t('files.go')}</Button>
              <Button size="sm" variant="ghost" onClick={() => setEditingAddress(false)}>{t('common.cancel')}</Button>
            </Row> : <Row gap={0} className="vesper-files-breadcrumbs" scroll>
              <Button size="sm" variant="ghost" icon="folder" onClick={() => navigate(rootId, '')}>{currentRoot?.name || t('files.loading')}</Button>
              {crumbs.map((part, index) => <Button key={index} size="sm" variant="ghost"
                onClick={() => navigate(rootId, crumbs.slice(0, index + 1).join('/'))}>{part}</Button>)}
            </Row>}
            <Button iconOnly size="sm" icon={pinned ? 'star' : 'star'} variant={pinned ? 'secondary' : 'ghost'}
              title={pinned ? t('files.unpin') : t('files.pin')} disabled={!rootId} onClick={pinCurrent} />
            <Button iconOnly size="sm" icon="edit" variant="ghost" title={t('files.address')}
              disabled={!rootId} onClick={() => { setAddressValue(path); setEditingAddress(true); }} />
            <Spacer />
            <Input size="sm" className="vesper-files-search" value={filter} inputRef={searchInput}
              placeholder={t('files.search')} aria-label={t('files.search')}
              onInput={(event: Event) => setFilter((event.currentTarget as HTMLInputElement).value)} />
            <Button iconOnly size="sm" icon="plus" variant="ghost" title={t('files.new_folder')}
              disabled={busy || !rootId || unavailable} onClick={() => setFolderName('')} />
            <input ref={uploadInput} hidden type="file" multiple onChange={onUpload} />
            <Button iconOnly size="sm" icon="upload" variant="ghost" title={t('files.upload')}
              disabled={busy || !rootId || unavailable} onClick={() => uploadInput.current?.click()} />
            {clip && <Button size="sm" variant="outline" icon="clipboard" disabled={busy || unavailable} onClick={() => void paste()}>
              {clip.cut ? t('files.move_here') : t('files.copy_here')}
            </Button>}
            <DropdownMenu>
              <DropdownMenuTrigger><Button iconOnly size="sm" variant="ghost" icon="sort" title={t('files.sort')} /></DropdownMenuTrigger>
              <DropdownMenuContent>
                {(['name', 'modified', 'size', 'type'] as SortField[]).map(field =>
                  <DropdownMenuItem key={field} icon={sortBy === field ? 'check' : 'sort'}
                    onClick={() => setSortBy(field)}>{t('files.sort_' + field)}</DropdownMenuItem>)}
                <DropdownMenuSeparator />
                <DropdownMenuItem icon={ascending ? 'arrowDown' : 'arrowUp'}
                  onClick={() => setAscending(value => !value)}>{t(ascending ? 'files.descending' : 'files.ascending')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button iconOnly size="sm" icon={showHidden ? 'eye' : 'eyeOff'} variant={showHidden ? 'secondary' : 'ghost'}
              title={t(showHidden ? 'files.hide_hidden' : 'files.show_hidden')} onClick={() => setShowHidden(value => !value)} />
            <Button iconOnly size="sm" icon="refresh" variant="ghost" title={t('files.refresh')}
              disabled={loading || busy} onClick={refresh} />
            <Button iconOnly size="sm" icon={viewMode === 'list' ? 'grid' : 'menu'} variant="ghost"
              title={t(viewMode === 'list' ? 'files.grid_view' : 'files.list_view')}
              onClick={() => setViewMode(mode => mode === 'list' ? 'grid' : 'list')} />
            <Button iconOnly size="sm" icon="split" variant={showDetails ? 'secondary' : 'ghost'}
              title={t('files.details')} disabled={!selected} onClick={() => setShowDetails(value => !value)} />
          </Row>
          {folderName !== null && <Row as="form" gap={1} className="vesper-files-inline" onSubmit={createFolder}>
            <Input autoFocus size="sm" value={folderName} aria-label={t('files.folder_name')}
              placeholder={t('files.folder_name')} onInput={(event: Event) => setFolderName((event.currentTarget as HTMLInputElement).value)} />
            <Button type="submit" size="sm" variant="primary" disabled={!folderName.trim() || busy}>{t('files.create')}</Button>
            <Button size="sm" variant="ghost" onClick={() => setFolderName(null)}>{t('common.cancel')}</Button>
          </Row>}
          {renaming && <Row as="form" gap={1} className="vesper-files-inline" onSubmit={rename}>
            <Input autoFocus size="sm" value={newName} aria-label={t('files.rename')}
              onInput={(event: Event) => setNewName((event.currentTarget as HTMLInputElement).value)} />
            <Button type="submit" size="sm" variant="primary" disabled={!newName.trim() || busy}>{t('files.save')}</Button>
            <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>{t('common.cancel')}</Button>
          </Row>}
          {error && !unavailable && <Alert tone="err" icon="warning" onDismiss={() => setError(null)}>{error}</Alert>}
          {selectedPaths.length > 0 && <Row gap={1} className="vesper-files-selectionbar">
            <Badge>{t('files.selected_count', { count: selectedPaths.length })}</Badge>
            <Button size="sm" variant="ghost" icon="copy" title="Ctrl+C" onClick={() => clipboard(false)}>{t('files.copy')}</Button>
            <Button size="sm" variant="ghost" icon="clipboard" title="Ctrl+X" onClick={() => clipboard(true)}>{t('files.cut')}</Button>
            {selected && <Button size="sm" variant="ghost" icon="edit" title="F2" onClick={() => startRename(selected)}>{t('files.rename')}</Button>}
            <Button size="sm" variant="ghost" icon="close" onClick={clearSelection}>{t('files.clear_selection')}</Button>
            <Spacer />
            <Button size="sm" variant="ghost" onClick={chooseAll}>{t('files.select_all')}</Button>
          </Row>}
          <Row gap={0} grow h="fill" align="stretch" className="vesper-files-content">
            <DropZone variant="overlay" className="vesper-files-dropzone" disabled={busy || unavailable || !rootId}
              onFiles={files => void uploadFiles(files)} label={t('files.drop_upload')}>
              <Stack gap={0} grow overflow="scroll-y" className="vesper-files-entries"
                onDragOver={(event: DragEvent) => acceptsInternal(event, rootId, path)}
                onDrop={(event: DragEvent) => drop(event, rootId, path)}
                onDragLeave={() => setDropTarget(null)}>
                {loading && <Spinner label={t('files.loading')} />}
                {!loading && listing && (
                  <ItemGroup label={t('files.contents')}
                    className={viewMode === 'grid' ? 'vesper-files-items grid' : 'vesper-files-items list'}>
                    {visible.map(entry => (
                      <ContextMenu key={entry.path}>
                        <ContextMenuTrigger>
                          <Item density="compact" variant={viewMode === 'grid' ? 'outline' : 'default'}
                            className="vesper-files-entry" muted={entry.kind === 'link'}
                            active={selectedPaths.includes(entry.path) || (entry.kind === 'directory' && dropTarget === locationKey({ root: rootId, path: entry.path }))}
                            onClick={event => selectEntry(entry, event)}
                            onDoubleClick={() => activate(entry)}
                            title={entry.path} draggable={entry.kind !== 'link'}
                            onDragStart={event => startDrag(event, entry)}
                            onDragEnd={() => setDropTarget(null)}
                            onDragOver={event => { if (entry.kind === 'directory') acceptsInternal(event, rootId, entry.path); }}
                            onDragEnter={event => { if (entry.kind === 'directory') acceptsInternal(event, rootId, entry.path); }}
                            onDragLeave={() => setDropTarget(null)}
                            onDrop={event => { if (entry.kind === 'directory') drop(event, rootId, entry.path); }}>
                            <ItemMedia icon={fileIcon(entry)} />
                            <ItemContent><ItemTitle>{entry.name}</ItemTitle>
                              {entry.kind === 'file' && <ItemDescription>{bytes(entry.size)} · {changedAt(entry)}</ItemDescription>}
                            </ItemContent>
                            {entry.kind !== 'link' && <ItemActions>
                              {entry.kind === 'directory' &&
                                <Button iconOnly size="sm" variant="ghost" icon="chevronRight" title={t('files.open')}
                                  onClick={(event: MouseEvent) => { event.stopPropagation(); navigate(rootId, entry.path); }} />}
                              <Button iconOnly size="sm" variant="ghost" icon="moreHorizontal" title={t('files.details')}
                                onClick={(event: MouseEvent) => { event.stopPropagation(); setSelectedPaths([entry.path]); setShowDetails(true); }} />
                            </ItemActions>}
                          </Item>
                        </ContextMenuTrigger>
                        <ContextMenuContent>
                          {entry.kind === 'directory' && <DropdownMenuItem icon="folder" onClick={() => activate(entry)}>{t('files.open')}</DropdownMenuItem>}
                          <DropdownMenuItem icon="copy" disabled={entry.kind === 'link'} onClick={() => clipboard(false, entry)}>{t('files.copy')}</DropdownMenuItem>
                          <DropdownMenuItem icon="clipboard" disabled={entry.kind === 'link'} onClick={() => clipboard(true, entry)}>{t('files.cut')}</DropdownMenuItem>
                          <DropdownMenuItem icon="edit" disabled={entry.kind === 'link'} onClick={() => startRename(entry)}>{t('files.rename')}</DropdownMenuItem>
                          <DropdownMenuItem icon="file" onClick={() => void copyPath(entry)}>{t('files.copy_path')}</DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem icon="info" onClick={() => { setSelectedPaths([entry.path]); setShowDetails(true); }}>{t('files.details')}</DropdownMenuItem>
                        </ContextMenuContent>
                      </ContextMenu>
                    ))}
                    {!visible.length && <TypographyMuted>{filter ? t('files.no_matches') : t('files.empty')}</TypographyMuted>}
                    {listing.truncated && <TypographyMuted>{t('files.truncated')}</TypographyMuted>}
                  </ItemGroup>
                )}
                {!loading && unavailable && !listing && <TypographyMuted>{t('files.offline')}</TypographyMuted>}
              </Stack>
            </DropZone>
            {showDetails && selected && <Stack as="aside" gap={2} className="vesper-files-details">
              <Row gap={1} align="center"><TypographyMuted>{t('files.details')}</TypographyMuted><Spacer />
                <Button iconOnly size="sm" variant="ghost" icon="close" title={t('common.close')}
                  onClick={() => setShowDetails(false)} /></Row>
              <ItemMedia icon={fileIcon(selected)} />
              <strong className="vesper-files-details-name">{selected.name}</strong>
              <TypographyMuted>{selected.kind === 'file' ? bytes(selected.size) : t('files.folder')}</TypographyMuted>
              <TypographyMuted>{changedAt(selected)}</TypographyMuted>
              <TypographyMuted>{selected.path}</TypographyMuted>
              <Row gap={1} wrap>
                {provider.downloadUrl(rootId, selected.path) &&
                  <Button size="sm" variant="outline" icon="download"
                    onClick={() => window.location.assign(provider.downloadUrl(rootId, selected.path)!)}>{t('files.download')}</Button>}
                <Button size="sm" variant="outline" icon="edit" onClick={() => startRename(selected)}>{t('files.rename')}</Button>
              </Row>
            </Stack>}
          </Row>
          <Row gap={2} align="center" className="vesper-files-statusbar">
            {preview && <Badge variant="secondary" title={t('files.preview_description')}>{t('files.preview_label')}</Badge>}
            <TypographyMuted>{t('files.count', { count: visible.length })}</TypographyMuted>
            {clip && <TypographyMuted>{clip.cut ? t('files.cut') : t('files.copy')}: {clip.paths.length}</TypographyMuted>}
          </Row>
        </Stack>
      </Row>
    </Stack>
  );
}
