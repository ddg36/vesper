// The chat's folder, in the composer bar. Chosen while the chat is empty
// (recent folders, the default, or browsing); once it has messages it is
// fixed and the menu offers a new chat in another folder instead.
// Fixed + buscador real + quick picks + auth resilient + 2 botones extra: quitar y favoritos/default
import { useEffect, useState, useRef } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemContent, ItemGroup, ItemDescription, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { Separator } from '/ui/components/basics/separator/Separator.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { api } from '../../../../api';
import { errorText, t } from '../../../../i18n';
import { Stack, Row } from '/ui/components/basics/layout/Layout.tsx';

export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop()?? path;

type Listing = { path: string; parent: string | null; folders: { name: string; path: string }[]; git?: boolean; exists?: boolean };
type PathStatus = 'idle' | 'checking' | 'valid' | 'invalid' | 'error';

const QUICK_PICKS = [
 { label: 'Home', path: '/home/user' },
 { label: 'Aurora', path: '/media/almacen/deml/Downloads/core_instruction/aurora' },
 { label: 'Vesper', path: '/media/almacen/deml/Downloads/core_instruction/aurora/vesper' },
 { label: 'Projects', path: '/home/user/projects' },
 { label: '/tmp', path: '/tmp' },
 { label: '/', path: '/' },
];

const FAV_KEY = 'vesper.fav_workspaces';
const HIDDEN_KEY = 'vesper.hidden_workspaces';
const DEFAULT_KEY = 'vesper.default_override';

function loadArray(key: string): string[] {
 try { const v = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(v)? v : []; } catch { return []; }
}
function saveArray(key: string, arr: string[]) {
 try { localStorage.setItem(key, JSON.stringify(arr)); } catch {}
}

function usePathValidation(path: string) {
 const [status, setStatus] = useState<PathStatus>('idle');
 const [info, setInfo] = useState<Listing | null>(null);
 const [error, setError] = useState<string | null>(null);
 const timer = useRef<any>(null);

 useEffect(() => {
 const trimmed = path.trim();
 if (!trimmed) { setStatus('idle'); setInfo(null); setError(null); return; }
 const isAbs = trimmed.startsWith('/') || /^[A-Za-z]:[\\/]/.test(trimmed) || trimmed === '';
 if (!isAbs) { setStatus('invalid'); setError('La ruta debe ser absoluta'); setInfo(null); return; }
 setStatus('checking');
 clearTimeout(timer.current);
 timer.current = setTimeout(() => {
 if (trimmed === '') { setStatus('valid'); setInfo(null); setError(null); return; }
 api<Listing>(`/ai-chat/folders?path=${encodeURIComponent(trimmed)}`).then(l => {
 setInfo(l);
 setStatus('valid');
 setError(null);
 }, e => {
 const code = (e as any).code?? String(e);
 if (code.includes('auth') || code.includes('login')) {
 setInfo(null);
 setStatus('error');
 setError(code);
 } else {
 setInfo(null);
 setStatus('invalid');
 setError(code);
 }
 });
 }, 350);
 return () => clearTimeout(timer.current);
 }, [path]);

 return { status, info, error };
}

function Breadcrumbs({ path, onJump }: { path: string; onJump: (p: string) => void }) {
 const parts = path.split('/').filter(Boolean);
 let acc = '';
 return (
 <Row gap={1} wrap style={{ fontSize: '12px' }}>
 <Button size="sm" variant="ghost" onClick={() => onJump('/')} style={{ padding: '2px 6px' }}>/</Button>
 {parts.map((part, idx) => {
 acc += '/' + part;
 const cur = acc;
 const isLast = idx === parts.length - 1;
 return (
 <Row key={cur} gap={1} align="center">
 <span style={{ opacity: 0.4 }}>/</span>
 <Button size="sm" variant={isLast? 'secondary' : 'ghost'} onClick={() => onJump(cur)} style={{ padding: '2px 6px' }}>{part}</Button>
 </Row>
 );
 })}
 </Row>
 );
}

function FolderBrowser({ start, onPick, onClose }: { start?: string; onPick: (path: string) => void; onClose: () => void }) {
 const [listing, setListing] = useState<Listing | null>(null);
 const [error, setError] = useState<string | null>(null);
 const [manualPath, setManualPath] = useState(start?? '');
 const [folderQuery, setFolderQuery] = useState('');
 const { status: manualStatus, info: manualInfo, error: manualError } = usePathValidation(manualPath);

 const open = (path?: string) => {
 setError(null);
 setListing(null);
 api<Listing>(`/ai-chat/folders${path? `?path=${encodeURIComponent(path)}` : ''}`).then(l => { setListing(l); setManualPath(l.path); setError(null); }, e => setError((e as any).code?? String(e)));
 };
 useEffect(() => { open(start); }, []);

 const tryManual = () => {
 const trimmed = manualPath.trim();
 if (!trimmed) return;
 if (trimmed.startsWith('/') || /^[A-Za-z]:[\\/]/.test(trimmed)) {
 onPick(trimmed);
 }
 };

 const filteredFolders = (listing?.folders?? []).filter(f => {
 const q = folderQuery.trim().toLowerCase();
 if (!q) return true;
 return f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q);
 });

 const isAuthError = error && (error.includes('auth') || error.includes('login') || error.includes('unauthorized'));

 return (
 <DialogContent open onOpenChange={onClose} className="vesper-folder-browser" style={{ maxWidth: '560px' }}><Stack gap={2}>
 <DialogHeader><DialogTitle>{t('chat.workspace.choose') || 'Choose folder'}</DialogTitle></DialogHeader>
 {isAuthError? (
 <Alert tone="err" icon="warning">
 <Stack gap={1}>
 <span>{errorText(error!) || 'Sesión expirada. Por favor recarga.'}</span>
 <Row gap={1}><Button size="sm" variant="primary" onClick={() => location.reload()}>Recargar</Button><Button size="sm" variant="ghost" onClick={() => open(manualPath || start)}>Reintentar</Button></Row>
 </Stack>
 </Alert>
 ) : error? <Alert tone="err" icon="warning">{errorText(error)}</Alert> : null}
 {listing && <Breadcrumbs path={listing.path} onJump={open} />}
 {listing && <TypographyInlineCode style={{ wordBreak: 'break-all' }}>{listing.path}</TypographyInlineCode>}
 <Stack gap={1}>
 <Row gap={1} align="center">
 <Stack gap={0} grow><Input value={manualPath} onInput={(e: any) => setManualPath(e.currentTarget.value)} placeholder="/home/user/projects o C:\\projects" onKeyDown={(e: any) => { if (e.key === 'Enter') tryManual(); }} /></Stack>
 <Button variant="ghost" onClick={tryManual} disabled={!manualPath.trim()}>{t('chat.workspace.go')}</Button>
 </Row>
 {manualPath.trim() && (
 <Row gap={1} align="center" className="vesper-path-status" wrap>
 {manualStatus === 'checking' && <><Spinner size={12} /> <TypographyMuted>verificando...</TypographyMuted></>}
 {manualStatus === 'valid' && <><Icon name="check" size={12} /> <TypographyMuted className="is-ok">ruta válida {manualInfo?.folders?.length!= null? `· ${manualInfo.folders.length} carpetas` : ''}</TypographyMuted> {manualInfo?.git && <Badge variant="outline"><Icon name="git-branch" size={11} /> git</Badge>}</>}
 {manualStatus === 'invalid' && <><Icon name="warning" size={12} /> <TypographyMuted className="is-err">{manualError || 'ruta no válida, pero puedes forzar uso'}</TypographyMuted><Button size="sm" variant="ghost" onClick={tryManual}>Usar igual</Button></>}
 {manualStatus === 'error' && <><Icon name="warning" size={12} /> <TypographyMuted className="is-err">{errorText(manualError!) || manualError} - puedes usar igual</TypographyMuted><Button size="sm" variant="ghost" onClick={tryManual}>Forzar</Button></>}
 </Row>
 )}
 <Row gap={1} wrap>
 {QUICK_PICKS.map(q => (
 <Button key={q.path} size="sm" variant="outline" onClick={() => { setManualPath(q.path); open(q.path); }}>{q.label}</Button>
 ))}
 </Row>
 </Stack>
 <Row gap={1} style={{ marginBottom: '4px' } as any}>
 <Stack gap={0} grow><Input value={folderQuery} onInput={(e: any) => setFolderQuery(e.currentTarget.value)} placeholder="Filtrar carpetas..." /></Stack>
 {folderQuery && <Button iconOnly size="sm" variant="ghost" icon="close" onClick={() => setFolderQuery('')} />}
 </Row>
 <ItemGroup label={t('chat.workspace.choose') || 'Carpetas'} className="vesper-folder-list" style={{ maxHeight: '320px', overflowY: 'auto' } as any}>
 {listing?.parent && (
 <Item onClick={() => open(listing.parent!)}><ItemMedia icon="folder" /><ItemContent><ItemTitle>.. (subir)</ItemTitle><ItemDescription>{listing.parent}</ItemDescription></ItemContent></Item>
 )}
 {filteredFolders.map(f => (
 <Item key={f.path} onClick={() => open(f.path)}><ItemMedia icon="folder" /><ItemContent><ItemTitle>{f.name}</ItemTitle><ItemDescription>{f.path}</ItemDescription></ItemContent><Button size="sm" variant="ghost" icon="check" onClick={(e: any) => { e.stopPropagation(); onPick(f.path); }} title="Usar esta carpeta" /></Item>
 ))}
 {listing && filteredFolders.length === 0 &&!folderQuery && <TypographyMuted>{t('chat.workspace.no_folders') || 'Sin subcarpetas'}</TypographyMuted>}
 {listing && filteredFolders.length === 0 && folderQuery && <TypographyMuted>No coincide con "{folderQuery}"</TypographyMuted>}
 {!listing &&!error && <Row gap={1} align="center"><Spinner size={14} /><TypographyMuted>{t('common.loading')}</TypographyMuted></Row>}
 {!listing && error &&!isAuthError && <TypographyMuted>Error cargando listado. Usa la ruta manual arriba.</TypographyMuted>}
 </ItemGroup>
 <Row gap={1} wrap style={{ marginTop: '8px' }}>
 <Button size="sm" variant="ghost" icon="trash" onClick={() => { saveArray(FAV_KEY, []); saveArray(HIDDEN_KEY, []); setFolderQuery(''); }} title="Limpiar favoritos">Limpiar</Button>
 <Button size="sm" variant="outline" icon="close" onClick={() => { onPick(''); onClose(); }}>Quitar carpeta</Button>
 <Button size="sm" variant="outline" icon="star" onClick={() => { const p = manualPath.trim(); if (!p) return; const favs = loadArray(FAV_KEY); if (!favs.includes(p)) saveArray(FAV_KEY, [...favs, p]); onPick(p); }}>★ Favorito + usar</Button>
 </Row>
 <DialogFooter>
 <Button onClick={onClose}>{t('common.cancel') || 'Cancelar'}</Button>
 <Button variant="primary" disabled={!manualPath.trim()} onClick={() => onPick(manualPath.trim())}>{t('chat.workspace.use') || 'Usar esta carpeta'}</Button>
 </DialogFooter>
 </Stack></DialogContent>
 );
}

export function WorkspacePicker({ workspace, locked, onPick, onNewChatIn }: {
 workspace: string | null; locked: boolean; onPick: (path: string) => Promise<unknown>; onNewChatIn: (path: string) => Promise<unknown>;
}) {
 const [open, setOpen] = useState(false);
 const [browsing, setBrowsing] = useState(false);
 const [error, setError] = useState<string | null>(null);
 const [known, setKnown] = useState<{ default: string; recent: string[] } | null>(null);
 const [manualInput, setManualInput] = useState('');
 const [showManual, setShowManual] = useState(false);
 const [query, setQuery] = useState('');
 const { status: manualStatus, info: manualInfo, error: manualError } = usePathValidation(manualInput);
 const [currentInfo, setCurrentInfo] = useState<Listing | null>(null);
 const [favs, setFavs] = useState<string[]>(() => loadArray(FAV_KEY));
 const [hidden, setHidden] = useState<string[]>(() => loadArray(HIDDEN_KEY));
 const [localDefault, setLocalDefault] = useState<string>(() => { try { return localStorage.getItem(DEFAULT_KEY) || ''; } catch { return ''; } });

 useEffect(() => { if (open) api<{ default: string; recent: string[] }>('/ai-chat/workspaces').then(setKnown, () => {}); }, [open]);
 useEffect(() => {
 const cur = workspace?? known?.default?? '';
 if (!cur) { setCurrentInfo(null); return; }
 api<Listing>(`/ai-chat/folders?path=${encodeURIComponent(cur)}`).then(setCurrentInfo, () => setCurrentInfo(null));
 }, [workspace, known?.default, open]);

 const current = workspace?? known?.default?? '';
 const defaultPath = known?.default?? '';
 const isDefault =!workspace || workspace === defaultPath;

 const choose = (path: string) => {
 const trimmed = path.trim();
 if (!trimmed && defaultPath) {
 setError(null);
 (locked? onNewChatIn('') : onPick('')).then(() => { setOpen(false); setBrowsing(false); setShowManual(false); setManualInput(''); setQuery(''); }, e => setError((e as any).code?? String(e)));
 return;
 }
 if (!trimmed) return;
 setError(null);
 const finalPath = trimmed === defaultPath? '' : trimmed;
 (locked? onNewChatIn(finalPath) : onPick(finalPath)).then(() => { setOpen(false); setBrowsing(false); setShowManual(false); setManualInput(''); setQuery(''); }, e => setError((e as any).code?? String(e)));
 };

 const chooseDefault = () => choose('');

 const persistFavs = (next: string[]) => { setFavs(next); saveArray(FAV_KEY, next); };
 const persistHidden = (next: string[]) => { setHidden(next); saveArray(HIDDEN_KEY, next); };
 const toggleFav = (p: string) => {
 if (!p) return;
 const exists = favs.includes(p);
 persistFavs(exists? favs.filter(x => x!== p) : [...favs, p]);
 };
 const hidePath = (p: string) => { if (!hidden.includes(p)) persistHidden([...hidden, p]); };
 const setAsDefault = (p: string) => {
 const target = (p || current || defaultPath).trim();
 if (!target) return;
 try { localStorage.setItem(DEFAULT_KEY, target); } catch {}
 setLocalDefault(target);
 // intenta setear en backend si existe endpoint, no rompe si falla
 api('/users/workspace_root', { path: target }, 'PUT').catch(() => {});
 };
 const clearCurrent = () => {
 if (locked) {
 onNewChatIn('').then(() => setOpen(false), e => setError((e as any).code?? String(e)));
 } else {
 choose('');
 }
 };

 const allFolders = [...new Set([known?.default,...(known?.recent?? [])].filter(Boolean) as string[])];
 const q = query.trim().toLowerCase();
 const folders = q? allFolders.filter(p => p.toLowerCase().includes(q) || folderName(p).toLowerCase().includes(q)) : allFolders;

 return (
 <>
 <Popover open={open} onOpenChange={setOpen}>
 <PopoverTrigger>
 <Button size="sm" variant="ghost" icon="folder" className="vesper-composer-workspace"
   title={current || t('chat.workspace.title') || 'Carpeta'}
   aria-label={`${t('chat.workspace.title')}: ${current || t('chat.workspace.default')}`}>
   <span class="vesper-compact-label">{workspace? folderName(workspace) : (defaultPath? folderName(defaultPath) : t('chat.workspace.default') || 'Default')}</span>
 </Button>
 </PopoverTrigger>
 <PopoverContent className="vesper-composer-menu vesper-workspace-popover" style={{ width: '380px' } as any}><Stack gap={2}>
 <TypographyMuted>{t(locked? 'chat.workspace.locked' : 'chat.workspace.title') || (locked? 'Carpeta bloqueada' : 'Carpeta del chat')}</TypographyMuted>
 {current && (
 <Stack gap={1}>
 <TypographyInlineCode style={{ wordBreak: 'break-all' } as any}>{current || defaultPath}</TypographyInlineCode>
 <Row gap={1} align="center" className="vesper-workspace-real">
 {currentInfo? <><Badge variant="outline" className="is-ok"><Icon name="check" size={10} /> válido</Badge> {currentInfo.folders && <TypographyMuted>· {currentInfo.folders.length} carpetas</TypographyMuted>} {currentInfo.git && <Badge variant="outline"><Icon name="git-branch" size={10} /> git</Badge>}</> : <TypographyMuted>verificando...</TypographyMuted>}
 </Row>
 <Row gap={1} wrap>
 <Button size="sm" variant="outline" icon="close" onClick={clearCurrent} title="Quitar carpeta del chat actual (volver a default)">Quitar carpeta</Button>
 <Button size="sm" variant={favs.includes(current)? "secondary" : "outline"} icon="star" onClick={() => toggleFav(current)}>{favs.includes(current)? "★ Favorito" : "☆ Favorito"}</Button>
 <Button size="sm" variant={localDefault === current? "secondary" : "outline"} icon="pin" onClick={() => setAsDefault(current)}>{localDefault === current? "✓ Default" : "Default"}</Button>
 </Row>
 </Stack>
 )}
 {!current && defaultPath && <TypographyInlineCode>{defaultPath}</TypographyInlineCode>}
 <Row gap={1}>
 <Stack gap={0} grow><Input value={query} onInput={(e: any) => setQuery(e.currentTarget.value)} placeholder={t('chat.workspace.search_placeholder')} autoFocus /></Stack>
 {query && <Button iconOnly size="sm" variant="ghost" icon="close" onClick={() => setQuery('')} title="Limpiar" />}
 </Row>
 <Separator />
 {defaultPath && (
 <Item active={!locked && isDefault} onClick={chooseDefault}>
 <ItemMedia icon="folder" />
 <ItemContent>
 <ItemTitle>{folderName(defaultPath)} ({t('chat.workspace.default') || 'default'})</ItemTitle>
 <ItemDescription style={{ wordBreak: 'break-all' } as any}>{defaultPath}</ItemDescription>
 </ItemContent>
 <Row gap={0}>
 <Button iconOnly size="sm" variant="ghost" icon="star" onClick={(e: any) => { e.stopPropagation(); toggleFav(defaultPath); }} title="Favorito" />
 </Row>
 </Item>
 )}
 {folders.filter(p => p!== defaultPath &&!hidden.includes(p)).map(path => (
 <Item key={path} active={!locked && path === current} onClick={() => choose(path)}>
 <ItemMedia icon="folder" />
 <ItemContent>
 <ItemTitle><Row gap={1} align="center">{folderName(path)} {favs.includes(path) && <Icon name="star" size={10} />} {localDefault === path && <Badge variant="outline">default</Badge>}</Row></ItemTitle>
 <ItemDescription style={{ wordBreak: 'break-all' } as any}>{path}</ItemDescription>
 </ItemContent>
 <Row gap={0}>
 <Button iconOnly size="sm" variant="ghost" icon="star" onClick={(e: any) => { e.stopPropagation(); toggleFav(path); }} title={favs.includes(path)? "Quitar de favoritos" : "Agregar a favoritos"} />
 <Button iconOnly size="sm" variant="ghost" icon="pin" onClick={(e: any) => { e.stopPropagation(); setAsDefault(path); }} title="Establecer como default" />
 <Button iconOnly size="sm" variant="ghost" icon="close" onClick={(e: any) => { e.stopPropagation(); hidePath(path); }} title="Quitar de la lista" />
 </Row>
 </Item>
 ))}
 {favs.length > 0 && <><Separator /><TypographyMuted>★ Favoritos</TypographyMuted></>}
 {favs.filter(p =>!folders.includes(p) && p!== defaultPath &&!hidden.includes(p) && (q? p.toLowerCase().includes(q) : true)).map(path => (
 <Item key={'fav-' + path} active={!locked && path === current} onClick={() => choose(path)}>
 <ItemMedia icon="star" />
 <ItemContent><ItemTitle>{folderName(path)}</ItemTitle><ItemDescription style={{ wordBreak: 'break-all' } as any}>{path}</ItemDescription></ItemContent>
 <Row gap={0}>
 <Button iconOnly size="sm" variant="ghost" icon="close" onClick={(e: any) => { e.stopPropagation(); toggleFav(path); }} title="Quitar de favoritos" />
 <Button iconOnly size="sm" variant="ghost" icon="pin" onClick={(e: any) => { e.stopPropagation(); setAsDefault(path); }} />
 </Row>
 </Item>
 ))}
 {q && folders.length === 0 && favs.filter(p => p.toLowerCase().includes(q)).length === 0 && <TypographyMuted>No hay carpetas que coincidan con "{query}". Usa explorar o ruta manual.</TypographyMuted>}
 <Separator />
 <Item onClick={() => setBrowsing(true)}>
 <ItemMedia icon="search" />
 <ItemContent><ItemTitle>{t('chat.workspace.browse') || 'Explorar...'}</ItemTitle><ItemDescription>Buscador con filtro + quick picks</ItemDescription></ItemContent>
 </Item>
 <Item onClick={() => setShowManual(v =>!v)}>
 <ItemMedia icon="edit" />
 <ItemContent><ItemTitle>{t('chat.workspace.manual')}</ItemTitle></ItemContent>
 </Item>
 {showManual && (
 <Stack gap={1} className="vesper-manual-path">
 <Row gap={1}>
 <Stack gap={0} grow><Input value={manualInput} onInput={(e: any) => setManualInput(e.currentTarget.value)} placeholder="/ruta/absoluta/a/carpeta" onKeyDown={(e: any) => { if (e.key === 'Enter' && manualStatus!== 'invalid') choose(manualInput); }} autoFocus /></Stack>
 <Button variant="primary" size="sm" disabled={!manualInput.trim()} onClick={() => choose(manualInput)}>{t('chat.workspace.use') || 'Usar'}</Button>
 </Row>
 {manualInput.trim() && (
 <Row gap={1} align="center" className="vesper-path-status" wrap>
 {manualStatus === 'checking' && <><Spinner size={12} /> <TypographyMuted>verificando ruta...</TypographyMuted></>}
 {manualStatus === 'valid' && <><Icon name="check" size={12} /> <TypographyMuted className="is-ok">ruta válida {manualInfo?.folders?.length!= null? `· ${manualInfo.folders.length} subcarpetas` : ''}</TypographyMuted> {manualInfo?.git && <Badge variant="outline">git</Badge>}</>}
 {manualStatus === 'invalid' && <><Icon name="warning" size={12} /> <TypographyMuted className="is-err">{manualError || 'ruta inválida, pero puedes forzar'}</TypographyMuted><Button size="sm" variant="ghost" onClick={() => choose(manualInput)}>Forzar</Button></>}
 {manualStatus === 'error' && <><Icon name="warning" size={12} /> <TypographyMuted className="is-err">{manualError} - forzar</TypographyMuted><Button size="sm" variant="ghost" onClick={() => choose(manualInput)}>Forzar</Button></>}
 </Row>
 )}
 <TypographyMuted>{t('chat.workspace.manual_hint')}</TypographyMuted>
 </Stack>
 )}
 {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
 </Stack></PopoverContent>
 </Popover>
 {browsing && <FolderBrowser start={current || defaultPath || undefined} onPick={choose} onClose={() => setBrowsing(false)} />}
 </>
 );
}
