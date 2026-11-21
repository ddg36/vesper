const html = (...args) => globalThis.html(...args);
const { useEffect, useRef, useState } = globalThis.preactHooks;

import { QUICK_ACTIONS } from '../../foot/actions.js';
import { addFavorite, addShortcut, removeFavorite, removeShortcut } from '../../scripts/home-data.js?v=v2-favorites';
import { copiarTexto } from '../../../../components/shared/clipboard.js';
import { buildUniversalSearchIndex, directNavigationResult, searchUniversal } from '../universal-search.js';

import { Icon } from '../../../../components/basics/_shared/Icon.js';
import { FloatingPanel } from '../../../../components/basics/_shared/floatingPanel.js';
import { useFloatingMenu } from '../../../../components/shared/iconButton.js';
import { Button } from '../../../../components/basics/button/Button.js';
import { ButtonGroup } from '../../../../components/basics/button-group/ButtonGroup.js';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupButton } from '../../../../components/basics/input-group/InputGroup.js';
import { Input } from '../../../../components/basics/input/Input.js';
import { Kbd } from '../../../../components/basics/kbd/Kbd.js';
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from '../../../../components/basics/card/Card.js';
import { Item, ItemMedia, ItemContent, ItemTitle, ItemDescription, ItemActions } from '../../../../components/basics/item/Item.js';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from '../../../../components/basics/empty/Empty.js';
import { NativeSelect } from '../../../../components/basics/native-select/NativeSelect.js';
import { DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent, DropdownMenuItem } from '../../../../components/basics/dropdown-menu/DropdownMenu.js';

function safeHost(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return String(url || ''); }
}


function relativeTime(timestamp) {
  const ts = Number(timestamp) || 0;
  if (!ts) return '';
  const delta = ts - Date.now();
  const abs = Math.abs(delta);
  const units = abs < 60_000 ? ['second', 1000] : abs < 3_600_000 ? ['minute', 60_000] : abs < 86_400_000 ? ['hour', 3_600_000] : ['day', 86_400_000];
  try { return new Intl.RelativeTimeFormat('es', { numeric: 'auto' }).format(Math.round(delta / units[1]), units[0]); }
  catch (_) { return ''; }
}

function initial(value) {
  const text = String(value || '').trim();
  return (text[0] || '•').toUpperCase();
}

// Mismo método que el bookmark en Aurora: la caché de favicons propia de
// Chrome vía el endpoint especial _favicon (permiso "favicon" + _favicon/* en
// web_accessible_resources). Si la extensión todavía no saludó, s2 de Google
// por hostname como red de seguridad -- nunca una inicial como ícono.
function faviconFor(url, extId) {
  if (!url) return '';
  if (extId && extId !== 'unknown') {
    return `chrome-extension://${extId}/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`;
  }
  const host = safeHost(url);
  return host ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64` : '';
}

// Forks Chromium fuera de Brave (p.ej. Helium) suelen tener la caché local de
// favicons más pobre: el endpoint _favicon del bookmark/homepage devuelve
// vacío aunque el permiso "favicon" esté declarado. Si el _favicon falla,
// reintenta una vez contra s2 de Google por hostname antes de rendirse.
function s2FallbackFor(pageUrl) {
  const host = safeHost(pageUrl);
  return host ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64` : '';
}

function BookmarkIcon({ item }) {
  const [src, setSrc] = useState(item.favIconUrl);
  const [broken, setBroken] = useState(false);
  useEffect(() => { setSrc(item.favIconUrl); setBroken(false); }, [item.favIconUrl]);
  const onError = () => {
    const fallback = s2FallbackFor(item.url);
    if (fallback && src !== fallback) setSrc(fallback);
    else setBroken(true);
  };
  if (broken || !src) return html`<${Icon} name="globe" size=${14}/>`;
  return html`<img src=${src} width="16" height="16" alt="" onError=${onError}/>`;
}

function BrowserTabIcon({ item }) {
  const [broken, setBroken] = useState(false);
  if (broken || !item?.favIconUrl) return html`<span>${initial(item?.title || item?.url)}</span>`;
  return html`<span title="Favicon de la pestaña"><img src=${item.favIconUrl} width="16" height="16" alt="" style="object-fit:contain" onError=${() => setBroken(true)}/></span>`;
}

function ShortcutIcon({ item, services }) {
  const known = services.browser.tabs.find(tab => tab.url === item?.url)
    || services.browser.topSites.find(tab => tab.url === item?.url);
  const initialSrc = item?.favIconUrl || known?.favIconUrl || faviconFor(item?.url, services.extension?.id);
  const [src, setSrc] = useState(initialSrc);
  const [broken, setBroken] = useState(false);
  useEffect(() => { setSrc(initialSrc); setBroken(false); }, [initialSrc]);
  const onError = () => {
    const fallback = s2FallbackFor(item?.url);
    if (fallback && src !== fallback) setSrc(fallback);
    else setBroken(true);
  };
  if (broken || !src) return html`<span>${initial(item?.label || item?.title || item?.url)}</span>`;
  return html`<img src=${src} width="16" height="16" alt="" style="object-fit:contain" onError=${onError}/> `;
}

// Fila dentro de un flyout desplegado -- ícono + texto, a diferencia de la
// barra de arriba que es solo ícono. Si el hijo es a su vez una carpeta, se
// recursa vía DropdownMenuSub (mismo mecanismo de hover-cascade que ya usa
// basics/ para submenús anidados, en vez de reimplementarlo a mano).
function BookmarkFlyoutRow({ node, services }) {
  if (node.children) {
    return html`
      <${DropdownMenuSub}>
        <${DropdownMenuSubTrigger} icon="folder">${node.title}<//>
        <${DropdownMenuSubContent}>
          ${node.children.map(child => html`<${BookmarkFlyoutRow} key=${child.id} node=${child} services=${services}/>`)}
        <//>
      <//>
    `;
  }
  return html`
    <${DropdownMenuItem}
      onClick=${() => services.openUrl(node.url, false)}
      onAuxClick=${event => { if (event.button === 1) { event.preventDefault(); services.openUrl(node.url, true); } }}
    >
      <${BookmarkIcon} item=${node}/><span>${node.title}</span>
    <//>
  `;
}

// Ítem de la barra horizontal -- solo ícono. Una carpeta despliega su
// contenido (con texto) al pasar el mouse por encima, igual que una barra de
// bookmarks real. Portal (useFloatingMenu) para que el flyout no quede
// recortado por el overflow-x:auto de la barra que lo contiene.
function BookmarkBarItem({ node, services }) {
  const [open, setOpen] = useState(false);
  const closeTimer = useRef(null);
  const openNow = () => { clearTimeout(closeTimer.current); setOpen(true); };
  const closeLater = () => { closeTimer.current = setTimeout(() => setOpen(false), 200); };
  const menu = useFloatingMenu({ anchor: 'below', openControlled: open, onRequestClose: () => setOpen(false) });

  if (node.children) {
    return [
      html`
        <button ref=${menu.anchorRef} type="button" class="au-button au-button-ghost au-button-icon au-icon-button-size" title=${node.title}
          onMouseEnter=${openNow} onMouseLeave=${closeLater}>
          <${Icon} name="folder" size=${15}/>
        </button>
      `,
      html`
        <${menu.FloatingMenu} class="au-dropdown-menu-content">
          <div onMouseEnter=${openNow} onMouseLeave=${closeLater}>
            ${node.children.map(child => html`<${BookmarkFlyoutRow} key=${child.id} node=${child} services=${services}/>`)}
          </div>
        <//>
      `,
    ];
  }
  return html`
    <button type="button" class="au-button au-button-ghost au-button-icon au-icon-button-size" title=${node.title}
      onClick=${() => services.openUrl(node.url, false)}
      onAuxClick=${event => { if (event.button === 1) { event.preventDefault(); services.openUrl(node.url, true); } }}>
      <${BookmarkIcon} item=${node}/>
    </button>
  `;
}



export default function SearchModule({ active, services, stateStore }) {
  const saved = stateStore.getModuleState('search', { query: '' }) || {};
  const [query, setQuery] = useState(String(saved.query || ''));
  const [adding, setAdding] = useState(false);
  const [shortcut, setShortcut] = useState({ label: '', url: '' });
  const [selectedResult, setSelectedResult] = useState(0);
  const [suggestion, setSuggestion] = useState('');
  const [resultsHidden, setResultsHidden] = useState(false);
  const [splitSource, setSplitSource] = useState(null);
  const [specialCancelled, setSpecialCancelled] = useState(false);
  const inputRef = useRef(null);
  const searchBarRef = useRef(null);

  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => stateStore.patchModuleState('search', { query }), 120);
    return () => clearTimeout(timer);
  }, [query, active]);

  // La lista de "Recientes" solo se cargaba al montar el modulo -- si el
  // usuario abria/cerraba/duplicaba pestañas por fuera mientras tanto, el
  // tabId detras de cada fila quedaba viejo (podia apuntar a una pestaña ya
  // cerrada, o a la pestaña "equivocada" entre dos con el mismo titulo) y
  // "ir" parecia no hacer nada. Refrescar cada vez que se vuelve a esta vista
  // evita el desfasaje sin necesidad de un listener en vivo.
  useEffect(() => {
    if (active) services.refreshBrowser?.();
  }, [active]);

  // Autocompletado tipo omnibox: le pide al navegador (history/topSites) el
  // hostname mas probable para lo tipeado -- Tab lo acepta, igual que en la
  // barra de direcciones real.
  useEffect(() => {
    const raw = query.trim();
    if (!active || !raw || raw.startsWith('>') || /\s/.test(raw) || !services.browserRequest) {
      setSuggestion('');
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const result = await services.browserRequest({ type: 'HOME_URL_SUGGEST', query: raw }).catch(() => null);
      if (!cancelled && result?.success) setSuggestion(result.suggestion || '');
    }, 150);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, active]);

  useEffect(() => {
    if (!active) return;
    const focus = event => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const tag = String(event.target?.tagName || '').toLowerCase();
      if (['input', 'textarea', 'select'].includes(tag) || event.target?.isContentEditable) return;
      event.preventDefault();
      inputRef.current?.focus?.();
    };
    globalThis.addEventListener?.('keydown', focus);
    return () => globalThis.removeEventListener?.('keydown', focus);
  }, [active]);

  const searchIndex = buildUniversalSearchIndex({
    modules: services.modules || [],
    commands: services.commandRegistry?.list?.() || [],
    browser: services.browser,
    personal: services.personal,
    resumeItems: services.resumeItems,
    capabilities: services.capabilities,
  });
  const rawQuery = query.trim();
  const suggestionRest = suggestion && suggestion.toLowerCase().startsWith(rawQuery.toLowerCase()) && suggestion.toLowerCase() !== rawQuery.toLowerCase()
    ? suggestion.slice(rawQuery.length)
    : '';
  const commandMode = rawQuery.startsWith('>');
  const special = !specialCancelled ? (() => {
    if (/^\/new(?:\s|$)/i.test(rawQuery)) return { id: 'special:new', category: 'command', title: 'Nueva pestaña', detail: 'Abrir una pestaña nueva', icon: 'plus', badge: 'Comando', action: { type: 'browser.new-tab', risk: 'read', label: 'Abrir nueva pestaña' } };
    const match = rawQuery.match(/^!(yt|gh|wiki)\s*(.*)$/i);
    if (!match) return null;
    const providers = { yt: ['YouTube', 'https://www.youtube.com/results?search_query='], gh: ['GitHub', 'https://github.com/search?q='], wiki: ['Wikipedia', 'https://es.wikipedia.org/w/index.php?search='] };
    const [label, base] = providers[match[1].toLowerCase()];
    const term = match[2].trim();
    return { id: `special:${match[1].toLowerCase()}`, category: 'command', title: `${label}${term ? `: ${term}` : ''}`, detail: term ? `Buscar en ${label}` : `Escribe una consulta para ${label}`, icon: 'search', badge: `!${match[1].toLowerCase()}`, action: term ? { type: 'url.open', risk: 'read', label: `Buscar en ${label}`, payload: { url: `${base}${encodeURIComponent(term)}` } } : null };
  })() : null;
  const directResult = commandMode ? null : directNavigationResult(rawQuery);
  // El buscador de Inicio es para web y datos del navegador. Los módulos de
  // Aurora (Agent, AI Chat, Launchpad, Reminders, etc.) ya tienen navegación
  // dedicada en la barra superior y no deben invadir las sugerencias normales.
  const SEARCHABLE_CATEGORIES = new Set(['tab', 'shortcut', 'bookmark', 'recent', 'topSite']);
  const universalResults = commandMode || special ? [] : searchUniversal(searchIndex, rawQuery, { limit: 12 })
    .filter(item => SEARCHABLE_CATEGORIES.has(item.category));
  const webResult = (!commandMode && rawQuery) ? {
    id: `web-search:${rawQuery}`,
    category: 'web', title: `Buscar “${rawQuery}” en la web`, detail: 'Buscador predeterminado del navegador', icon: 'search', badge: 'Web',
    action: { type: 'browser.search-web', risk: 'read', label: `Buscar ${rawQuery}`, payload: { query: rawQuery } },
  } : null;
  const visibleResults = special
    ? [special]
    : directResult
    ? [directResult, ...universalResults.filter(item => item.id !== directResult.id), ...(webResult ? [webResult] : [])].slice(0, 9)
    : [...universalResults, ...(webResult ? [webResult] : [])].slice(0, 9);
  const boundedSelection = Math.max(0, Math.min(selectedResult, Math.max(0, visibleResults.length - 1)));
  const resultsOpen = !commandMode && !!rawQuery && !resultsHidden;

  const executeResult = async (item, disposition = 'current') => {
    if (!item?.action) return;
    try {
      const result = await services.executeHomeAction?.(item.action, { disposition });
      if (result?.success === false) throw new Error(result.error || 'No se pudo ejecutar la búsqueda');
      if (item.category !== 'web') setQuery('');
    } catch (error) {
      services.setNotice(error?.message || String(error));
    }
  };

  const submit = event => {
    event.preventDefault();
    const raw = query.trim();
    if (!raw) return;
    if (special) {
      if (!special.action) { services.setNotice('Escribe una consulta después del prefijo'); return; }
      executeResult(special);
      return;
    }
    if (raw.startsWith('>')) {
      services.executeCommandText(raw).then(result => {
        if (!result?.ok) services.setNotice(`Comando desconocido: ${raw}`);
      }).catch(error => services.setNotice(error?.message || String(error)));
      return;
    }
    const selected = visibleResults[boundedSelection];
    if (selected) {
      executeResult(selected);
      return;
    }
    services.browserRequest({ type: 'HOME_WEB_SEARCH', query: raw, disposition: services.surfaceKind === 'newtab' ? 'current' : 'new' })
      .then(result => { if (!result?.success) services.setNotice(result?.error || 'No se pudo buscar'); })
      .catch(error => services.setNotice(error?.message || String(error)));
  };

  const onSearchKeyDown = event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      submit(event);
      return;
    }
    if (event.key === 'Tab' && suggestionRest) {
      event.preventDefault();
      setQuery(suggestion);
      setSuggestion('');
      setSelectedResult(0);
      return;
    }
    if (event.key === 'ArrowDown' && visibleResults.length) {
      event.preventDefault();
      setSelectedResult(value => (Math.min(value, visibleResults.length - 1) + 1) % visibleResults.length);
      return;
    }
    if (event.key === 'ArrowUp' && visibleResults.length) {
      event.preventDefault();
      setSelectedResult(value => (Math.min(value, visibleResults.length - 1) - 1 + visibleResults.length) % visibleResults.length);
      return;
    }
    if (event.key === 'Escape' && query) {
      event.preventDefault();
      if (special) { setSpecialCancelled(true); setResultsHidden(false); }
      else { setQuery(''); setSelectedResult(0); }
    }
  };

  const save = async event => {
    event.preventDefault();
    try {
      const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(shortcut.url.trim()) ? shortcut.url.trim() : `https://${shortcut.url.trim()}`;
      await addShortcut({ ...shortcut, url });
      setShortcut({ label: '', url: '' });
      setAdding(false);
      await services.refreshPersonal();
    } catch (error) {
      services.setNotice(error?.message || String(error));
    }
  };

  const remove = async id => {
    try {
      await removeShortcut(id);
      await services.refreshPersonal();
    } catch (error) {
      services.setNotice(error?.message || String(error));
    }
  };

  const quickLinks = services.personal.shortcuts.length
    ? services.personal.shortcuts
    : services.browser.topSites.slice(0, 8);
  const recent = services.browser.tabs;
  const bookmarks = services.browser.bookmarks || [];

  // Favoritos y Accesos son colecciones distintas: un favorito no ocupa uno
  // de los lugares que el usuario reservó para sus enlaces de uso diario.
  const favorites = services.personal.favorites || [];
  const favoriteEntry = url => favorites.find(item => item.url === url);
  const toggleFavorite = async item => {
    try {
      const existing = favoriteEntry(item.url);
      if (existing) await removeFavorite(existing.id);
      else await addFavorite({ label: item.title || safeHost(item.url), url: item.url });
      await services.refreshPersonal();
    } catch (error) {
      services.setNotice(error?.message || String(error));
    }
  };

  // Bookmark real del navegador -- distinto de Favorito/Accesos, que es
  // propio de Aurora. Mismo toggle por URL. bookmarks ahora es un árbol
  // (carpetas incluidas), así que la búsqueda tiene que bajar recursivamente.
  const bookmarkEntry = url => {
    const walk = nodes => {
      for (const node of nodes) {
        if (node.url === url) return node;
        if (node.children) { const found = walk(node.children); if (found) return found; }
      }
      return null;
    };
    return walk(bookmarks);
  };
  const toggleBookmark = async item => {
    try {
      const existing = bookmarkEntry(item.url);
      if (existing) await services.removeBookmark(existing.id);
      else await services.addBookmark(item.url, item.title || safeHost(item.url));
    } catch (error) {
      services.setNotice(error?.message || String(error));
    }
  };

  return html`
    <div class="flex flex-col gap-8 w-full max-w-[1100px] mx-auto px-6 py-10">
      <div class="flex flex-col items-center gap-1 w-full max-w-[720px] mx-auto text-center">
        <p class="text-[10px] uppercase tracking-wide" style="color:var(--aurora-accent);">${services.greeting}</p>
        <h1 class="text-[28px] font-bold tracking-tight m-0 mb-3" style="color:var(--aurora-text);">¿Qué quieres hacer?</h1>
        <div class="relative w-full" ref=${searchBarRef}>
          <form onSubmit=${submit}>
            <${InputGroup}>
              <${InputGroupAddon} icon="search" />
              <${InputGroupInput}
                ref=${inputRef}
                value=${query}
                onInput=${event => { setQuery(event.currentTarget.value); setSpecialCancelled(false); setSelectedResult(0); setResultsHidden(false); services.setNotice(''); }}
                onFocus=${() => setResultsHidden(false)}
                onKeyDown=${onSearchKeyDown}
                placeholder="Buscar tabs, apps, comandos, URL o web"
                autocomplete="off" spellcheck="false"
              />
              ${query && html`
                <${InputGroupButton} onClick=${() => { setQuery(''); setSpecialCancelled(false); setSuggestion(''); setResultsHidden(false); inputRef.current?.focus(); }}>
                  <${Icon} name="close" size=${12}/>
                <//>
              `}
              <span class="flex items-center gap-1 pr-2">
                <${Kbd}>/<//>${suggestionRest && html`<${Kbd}>Tab<//>`}<${Kbd}>Enter<//>
              </span>
            <//>
            ${suggestionRest && html`
              <div class="absolute inset-0 flex items-center pointer-events-none overflow-hidden whitespace-pre pl-9 text-[13px]" aria-hidden="true">
                <span class="invisible">${query}</span><span style="color:var(--aurora-text-dim);">${suggestionRest}</span>
              </div>
            `}
          </form>
          ${resultsOpen && html`
            <${FloatingPanel} anchorEl=${searchBarRef.current} axis="vertical" matchWidth class="au-command" role="listbox" aria-label="Resultados universales">
              <div class="au-command-list">
                ${!visibleResults.length && html`<div class="au-command-empty">Sin resultados.</div>`}
                ${visibleResults.map((item, index) => html`
                  <div
                    key=${item.id}
                    class=${`au-command-item${index === boundedSelection ? ' is-active' : ''}`}
                    onMouseEnter=${() => setSelectedResult(index)}
                    onClick=${() => executeResult(item)}
                    onAuxClick=${event => { if (event.button === 1) { event.preventDefault(); executeResult(item, 'new-tab'); } }}
                  >
                    <${Icon} name=${item.icon || 'search'} size=${13} class="au-command-item-icon"/>
                    <span class="flex-1 min-w-0 flex flex-col gap-0.5">
                      <strong class="block truncate text-[13px]" style="color:var(--aurora-text);">${item.title}</strong>
                      <small class="block truncate text-[11px]" style="color:var(--aurora-text-dim);">${item.detail || ''}</small>
                    </span>
                    <${Kbd}>${item.badge || item.category}<//>
                    <${Icon} name="chevronRight" size=${11}/>
                  </div>
                `)}
              </div>
            <//>
          `}
        </div>
        <div class="flex flex-wrap justify-center gap-1.5 mt-2" aria-label="Comandos rápidos">
          <${Button} variant="ghost" size="sm" onClick=${() => services.activateModule('agent')}>› agent<//>
          <${Button} variant="ghost" size="sm" onClick=${() => services.activateModule('ai-chat')}>› chat<//>
          <${Button} variant="ghost" size="sm" onClick=${() => services.activateModule('reminders')}>› reminder<//>
          <${Button} variant="ghost" size="sm" onClick=${() => services.activateModule('launchpad')}>› launch<//>
        </div>
      </div>

      ${(services.resumeItems || []).length > 0 && html`
        <${Card} size="sm" aria-label="Continuar trabajo reciente">
          <${CardHeader}>
            <${CardTitle}>Continuar<//>
            <${CardDescription}>Vuelve exactamente a donde estabas<//>
          <//>
          <${CardContent} className="au-card-content-edge au-card-content-edge-footer flex flex-col">
            ${(services.resumeItems || []).slice(0, 5).map(item => html`
              <button
                key=${item.id}
                type="button"
                class="au-item text-left w-full border-0 bg-transparent cursor-pointer"
                onClick=${() => services.openContinuityItem?.(item)}
                onAuxClick=${event => { if (event.button === 1) { event.preventDefault(); services.openContinuityItemInTab?.(item, true); } }}
              >
                <${ItemMedia} icon=${item.icon || 'history'} />
                <${ItemContent}>
                  <${ItemTitle}>${item.title}<//>
                  <${ItemDescription}>${item.detail || item.status || 'Continuar'}<//>
                <//>
                <span class="flex items-center gap-1 text-[11px]" style="color:var(--aurora-text-dim);">
                  <time>${relativeTime(item.updatedAt)}</time>
                  <${Icon} name="chevronRight" size=${11}/>
                </span>
              </button>
            `)}
          <//>
        <//>
      `}

      <${Card} size="sm">
        <${CardHeader}>
          <${CardTitle}>Accesos<//>
          <${CardDescription}>Sitios y herramientas frecuentes<//>
          <${CardAction}>
            <${Button} variant="ghost" size="sm" icon=${adding ? 'close' : 'plus'} onClick=${() => setAdding(value => !value)}>${adding ? 'Cancelar' : 'Añadir'}<//>
          <//>
        <//>
        ${adding && html`
          <form class="flex flex-wrap gap-2" onSubmit=${save}>
            <${Input} required value=${shortcut.label} placeholder="Nombre" className="flex-1 min-w-[140px]" onInput=${event => setShortcut(current => ({ ...current, label: event.currentTarget.value }))}/>
            <${Input} required type="text" value=${shortcut.url} placeholder="sitio.com" className="flex-1 min-w-[140px]" onInput=${event => setShortcut(current => ({ ...current, url: event.currentTarget.value }))}/>
            <${Button} type="submit" variant="primary">Guardar<//>
          </form>
        `}
        <div class="grid gap-2" style="grid-template-columns:repeat(auto-fill,minmax(160px,1fr));">
          ${quickLinks.map(item => html`
            <div key=${item.id || item.url} class="au-item au-item-outline">
              <button type="button" class="flex-1 min-w-0 flex items-center gap-2.5 border-0 bg-transparent text-left cursor-pointer" onClick=${() => services.openUrl(item.url, false)} onAuxClick=${event => { if (event.button === 1) { event.preventDefault(); services.openUrl(item.url, true); } }}>
                <div class="au-item-media"><${ShortcutIcon} item=${item} services=${services}/><//>
                <${ItemContent}>
                  <${ItemTitle}>${item.label || item.title || safeHost(item.url)}<//>
                  <${ItemDescription}>${safeHost(item.url)}<//>
                <//>
              </button>
              ${services.personal.shortcuts.length && html`<${Button} variant="ghost" size="xs" iconOnly icon="close" title="Quitar" onClick=${() => remove(item.id)} />`}
            </div>
          `)}
          ${!quickLinks.length && html`
            <${Empty} className="col-span-full">
              <${EmptyHeader}>
                <${EmptyMedia} icon="bookmark" />
                <${EmptyTitle}>Sin accesos todavía<//>
              <//>
              <${Button} variant="outline" size="sm" icon="plus" onClick=${() => setAdding(true)}>Añadir primer acceso<//>
            <//>
          `}
        </div>
      <//>

      ${favorites.length > 0 && html`
        <${Card} size="sm">
          <${CardHeader}>
            <${CardTitle}>Favoritos<//>
            <${CardDescription}>Guardados aparte de tus accesos rápidos<//>
          <//>
          <div class="grid gap-2" style="grid-template-columns:repeat(auto-fill,minmax(160px,1fr));">
            ${favorites.map(item => html`
              <div key=${item.id} class="au-item au-item-outline">
                <button type="button" class="flex-1 min-w-0 flex items-center gap-2.5 border-0 bg-transparent text-left cursor-pointer" onClick=${() => services.openUrl(item.url, false)} onAuxClick=${event => { if (event.button === 1) { event.preventDefault(); services.openUrl(item.url, true); } }}>
                  <div class="au-item-media"><${ShortcutIcon} item=${item} services=${services}/><//>
                  <${ItemContent}>
                    <${ItemTitle}>${item.label || safeHost(item.url)}<//>
                    <${ItemDescription}>${safeHost(item.url)}<//>
                  <//>
                </button>
                <${Button} variant="ghost" size="xs" iconOnly icon="close" title="Quitar de favoritos" onClick=${() => toggleFavorite(item)} />
              </div>
            `)}
          </div>
        <//>
      `}

      ${bookmarks.length > 0 && html`
        <${Card} size="sm">
          <${CardHeader}>
            <${CardTitle}>Bookmarks<//>
            <${CardDescription}>Del navegador<//>
          <//>
          <${ButtonGroup} ariaLabel="Bookmarks del navegador">
            ${bookmarks.map(node => html`<${BookmarkBarItem} key=${node.id} node=${node} services=${services}/>`)}
          <//>
        <//>
      `}

      <div class="grid gap-6" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr));">
        <${Card} size="sm">
          <${CardHeader}>
            <${CardTitle}>Aurora<//>
            <${CardDescription}>Herramientas frecuentes<//>
          <//>
          <div class="flex flex-col gap-1">
            ${QUICK_ACTIONS.slice(0, 6).map(action => html`
              <button type="button" key=${action.tab} class="au-item text-left w-full border-0 bg-transparent cursor-pointer" onClick=${() => services.setTopLevelTab(action.tab)}>
                <${ItemMedia} icon=${action.icon} />
                <${ItemContent}>
                  <${ItemTitle}>${action.label}<//>
                  <${ItemDescription}>${action.desc}<//>
                <//>
              </button>
            `)}
          </div>
        <//>
        <${Card} size="sm">
          <${CardHeader}>
            <${CardTitle}>Recientes<//>
            <${CardDescription}>Pestañas abiertas<//>
            <${CardAction}>
              <div class="flex items-center gap-1">
                ${splitSource && html`<${Button} variant="ghost" size="sm" onClick=${() => setSplitSource(null)}>Cancelar<//>`}
                ${services.extension && html`
                  <${Button} variant="ghost" size="sm" icon="refresh" disabled=${services.browserRefreshing} onClick=${() => services.refreshBrowser()} title="Volver a consultar las pestañas del navegador">
                    ${services.browserRefreshing ? 'Actualizando…' : 'Actualizar'}
                  <//>
                `}
              </div>
            <//>
          <//>
          ${splitSource && html`
            <div class="au-item au-item-outline flex-col items-stretch gap-2">
              <div class="flex items-center gap-1.5 text-[12px]" style="color:var(--aurora-text-muted);"><${Icon} name="split" size=${13}/> Dividir “${splitSource.title || safeHost(splitSource.url)}”<//>
              <div class="flex items-center gap-2">
                <${Button} variant="outline" size="sm" icon="plus" onClick=${() => { services.splitBrowserTab?.(splitSource.id, 'new'); setSplitSource(null); }}>Con pestaña nueva<//>
                <${NativeSelect} aria-label="Pestaña existente" onChange=${event => { const id = Number(event.currentTarget.value); if (id) { services.splitBrowserTab?.(splitSource.id, 'existing', id); setSplitSource(null); } }}>
                  <option value="">Con pestaña existente…</option>
                  ${recent.filter(item => item.id !== splitSource.id).map(item => html`<option value=${item.id}>${item.title || safeHost(item.url)}</option>`)}
                <//>
              </div>
            </div>
          `}
          <div class="flex flex-col gap-1 max-h-[300px] overflow-y-auto">
            ${recent.map(item => html`
              <div key=${item.id} class="au-item">
                <button type="button" class="flex-1 min-w-0 flex items-center gap-2.5 border-0 bg-transparent text-left cursor-pointer" onClick=${() => services.focusBrowserTab(item.id)} title="Ir a esta pestaña">
                  <div class="au-item-media"><${BrowserTabIcon} item=${item}/><//>
                  <${ItemContent}>
                    <${ItemTitle}>${item.title || safeHost(item.url)}<//>
                    <${ItemDescription}>${safeHost(item.url)}${Number.isInteger(item.splitViewId) && item.splitViewId >= 0 ? ` · Split ${recent.find(peer => peer.id !== item.id && peer.splitViewId === item.splitViewId)?.title || 'pareja detectada'}` : ''}<//>
                  <//>
                </button>
                <${ItemActions}>
                  <${Button} variant="ghost" size="xs" iconOnly icon="copy" title="Copiar URL" onClick=${() => { copiarTexto(item.url); services.setNotice('URL copiada'); }} />
                  <${Button} variant="ghost" size="xs" iconOnly icon="duplicateTab" title="Duplicar pestaña" onClick=${() => services.duplicateBrowserTab(item.id)} />
                  <${Button} variant="ghost" size="xs" iconOnly icon="split" title="Abrir opciones de Split View" onClick=${() => setSplitSource(item)} />
                  ${Number.isInteger(item.splitViewId) && item.splitViewId >= 0 && html`<${Button} variant="ghost" size="xs" iconOnly active icon="split" title="Unsplit tabs (separar Split View)" onClick=${() => services.unsplitBrowserTab?.(item.id)} />`}
                  <${Button} variant="ghost" size="xs" iconOnly active=${!!favoriteEntry(item.url)} icon="spark" title=${favoriteEntry(item.url) ? 'Quitar de favoritos' : 'Añadir a favoritos'} onClick=${() => toggleFavorite(item)} />
                  <${Button} variant="ghost" size="xs" iconOnly active=${!!bookmarkEntry(item.url)} icon="bookmark" title=${bookmarkEntry(item.url) ? 'Quitar bookmark' : 'Añadir a bookmarks'} onClick=${() => toggleBookmark(item)} />
                  <${Button} variant="ghost" size="xs" iconOnly icon="close" title="Cerrar pestaña" onClick=${() => services.closeBrowserTab(item.id)} />
                <//>
              </div>
            `)}
            ${!recent.length && html`
              <${Empty}>
                <${EmptyHeader}>
                  <${EmptyMedia} icon="globe" />
                  <${EmptyTitle}>Sin pestañas recientes<//>
                <//>
              <//>
            `}
          </div>
        <//>
      </div>
    </div>
  `;
}
