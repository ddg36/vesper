// vesper UI shell: login gate, frame (navbar) and the tabs. Tabs live in
// ui/src/modules/<tab>/ and mirror crate/src/features/<tab>/ (map:
// docs/ARCHITECTURE.md § Tabs). A tab mounts the first time it is opened
// and then stays mounted (hidden), so chats and terminals keep their state.
import { TabActive } from './activity';
import { startTransition } from 'preact/compat';
import { useEffect, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';
import { api } from './api';
import { errorText, setLocale, t } from './i18n';
import { onEvent } from './events';
import { AppearancePainter, paint, type Appearance } from './appearance';
import { navigate, onNavigate } from './navigate';
import { AppMenu, useMenu } from './menu';
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { SKINS } from '/ui/components/complex/skins/skins.ts';
import { recall, remember } from './place';
import { ProfileLogin } from './modules/home/view/ProfileLogin';
import { Approvals } from './modules/navbar/view/Approvals';
import { NavRail, Navbar } from './modules/navbar/view/Navbar';
import { MobileNav } from './modules/navbar/view/MobileNav';
import { Footer } from './modules/footer/view/Footer';
import { CommandPalette } from './modules/navbar/view/CommandPalette';
import { ParkIdea } from './modules/focus/view/ParkIdea';
import { Row, Screen, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Toaster, toast } from '/ui/components/basics/sonner/Sonner.tsx';
import { useNavPlace } from './navigation';
import { useMediaQuery } from '/ui/components/basics/_shared/useMediaQuery.tsx';

interface Caller { user_id: number; user_name: string; locale: string }

declare global {
  interface Window { vesperTrayActions?: string[] }
}

/** Most tabs load on first open. Music also mounts in the background to own
 *  the persistent audio transport shared with the Notifications widget. */
const TABS: Record<string, () => Promise<ComponentType>> = {
  home: () => import('./modules/home/view/Home').then(m => m.Home),
  'ai-chat': () => import('./modules/ai-chat/view/AiChat').then(m => m.AiChat),
  scratchpad: () => import('./modules/scratchpad/view/Scratchpad').then(m => m.Scratchpad),
  files: () => import('./modules/files/view/Files').then(m => m.Files),
  wiki: () => import('./modules/wiki/view/Wiki').then(m => m.Wiki),
  editor: () => import('./modules/editor/view/Editor').then(m => m.Editor),
  productivity: () => import('./modules/productivity/view/Productivity').then(m => m.Productivity),
  // Provisional (ADHD, "TDAH" for now): one thing now, ideas parked, sprints.
  focus: () => import('./modules/focus/view/Focus').then(m => m.Focus),
  comfyui: () => import('./modules/comfyui/view/comfyui/ComfyUi').then(m => m.ComfyUi),
  pdf: () => import('./modules/pdf/view/Pdf').then(m => m.Pdf),
  toolkit: () => import('./modules/toolkit/view/Toolkit').then(m => m.Toolkit),
  music: () => import('./modules/music/view/Music').then(m => m.Music),
  terminal: () => import('./modules/terminal/view/TerminalTab').then(m => m.TerminalTab),
  'ui-studio': () => import('./modules/ui-studio/view/UiStudio').then(m => m.UiStudio),
  stats: () => import('./modules/stats/view/Stats').then(m => m.Stats),
  'detective-tokens': () => import('./modules/detective-tokens/view/DetectiveTokens').then(m => m.DetectiveTokens),
  settings: () => import('./modules/settings/view/Settings').then(m => m.Settings),
};

/** A tab once its code has arrived. */
function LazyTab({ load }: { load: () => Promise<ComponentType> }) {
  const [Tab, setTab] = useState<ComponentType | null>(null);
  useEffect(() => { load().then(loaded => setTab(() => loaded)); }, []);
  return Tab ? <Tab /> : <Stack grow align="center" justify="center"><Spinner size={20} /></Stack>;
}

/** The tab in the address (`#settings`): a direct link, and what a UI
 *  Studio preview opens. */
const tabInUrl = () => { const tab = decodeURIComponent(location.hash.slice(1)); return TABS[tab] ? tab : null; };
// Else the tab this window was on (each window and side panel its own:
// place.ts), else the chat.
const firstTab = () => tabInUrl() ?? recall<string | null>('tab', null, v => typeof v === 'string' && !!TABS[v]) ?? 'ai-chat';

export default function App() {
  const [caller, setCaller] = useState<Caller | null | undefined>(undefined);
  const [active, setActive] = useState(firstTab);
  // Keep Music's original transport mounted in the background so other tabs
  // can start playback without navigating away or creating a second player.
  const [opened, setOpened] = useState<string[]>(() => { const f = firstTab(); return f === 'music' ? [f] : [f, 'music']; });
  const [palette, setPalette] = useState(false);
  const nav = useNavPlace();
  const mobile = useMediaQuery('(max-width: 700px)');
  // Right-click anywhere that has no menu of its own: the app's general menu.
  // Day / night and the skin are saved on the person's appearance, as Settings does.
  useMenu('app', () => {
    const root = document.documentElement;
    const light = root.dataset.themeMode === 'light';
    const skin = root.dataset.skin ?? 'default';
    const set = (change: Partial<Appearance>) => api<Appearance>('/appearance', change, 'PUT').then(paint, () => {});
    return (
      <>
        <DropdownMenuItem icon="search" onClick={() => setPalette(true)}>{t('palette.open')}</DropdownMenuItem>
        <DropdownMenuItem icon={light ? 'moon' : 'sun'} onClick={() => set({ mode: light ? 'dark' : 'light' })}>{t(light ? 'menu.night' : 'menu.day')}</DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger icon="palette">{t('menu.skin')}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {SKINS.map(s => <DropdownMenuRadioItem key={s.id} checked={skin === s.id} onClick={() => set({ skin: s.id })}>{t(`skins.${s.id}`, {}, s.label)}</DropdownMenuRadioItem>)}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem icon="settings" onClick={() => navigate({ view: 'settings' })}>{t('tabs.settings')}</DropdownMenuItem>
        <DropdownMenuItem icon="refresh" onClick={() => location.reload()}>{t('menu.reload')}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t('menu.native_hint')}</DropdownMenuLabel>
      </>
    );
  });
  // Ctrl+K / ⌘K anywhere opens the command palette.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(open => !open); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const loadSession = () => api<Caller>('/auth/me').then(me => { setLocale(me.locale); setCaller(me); }, () => setCaller(null));
  useEffect(() => { loadSession(); }, []);
  // The language changed on any device: every string is drawn again.
  useEffect(() => onEvent(event => { if (event.type === 'locale_changed') loadSession(); }), []);
  const show = (tab: string) => {
    setActive(tab);
    startTransition(() => {
      setOpened(list => (list.includes(tab) ? list : [...list, tab]));
    });
    if (tabInUrl() !== tab) history.replaceState(null, '', `${location.pathname}${location.search}#${tab}`);
    remember('tab', tab);
    window.dispatchEvent(new CustomEvent('vesper:tab', { detail: tab }));
  };
  useEffect(() => { if (!tabInUrl()) history.replaceState(null, '', `${location.pathname}${location.search}#${active}`); }, []);
  useEffect(() => onNavigate(link => { if (TABS[link.view]) show(link.view); }), []);
  useEffect(() => {
    if (!caller) return;
    let active = true;
    let pending = Promise.resolve();
    const drain = () => {
      for (const action of window.vesperTrayActions?.splice(0) ?? []) {
        pending = pending.then(async () => {
          if (!active) return;
          if (action === 'scratchpad') {
            navigate({ view: 'scratchpad' });
          } else if (action === 'new-chat') {
            const { createChat } = await import('./modules/ai-chat/scripts/chat/useChats');
            if (!active) return;
            const chat = await createChat();
            if (active) navigate({ view: 'ai-chat', id: chat.id });
          }
        }).catch(error => {
          if (active) toast.error(t('tray.chat_error'), { description: errorText(error) });
        });
      }
    };
    window.addEventListener('vesper:tray', drain);
    drain();
    return () => {
      active = false;
      window.removeEventListener('vesper:tray', drain);
    };
  }, [caller?.user_id]);
  useEffect(() => {
    const onHash = () => { const tab = tabInUrl(); if (tab) show(tab); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    return onEvent((event: any) => {
      if (event.type === 'forge_job_done') {
        const title = event.title || 'Track';
        const ws = event.workspace;
        const desc = ws ? t('suno.saved_in_ws', { workspace: ws }) : t('suno.saved_in_forge');
        toast.success(t('suno.track_generated', { title }), {
          description: desc,
          duration: 9000,
          action: {
            label: t('suno.view_track'),
            onClick: () => {
              navigate({
                view: 'comfyui',
                id: 'music',
                data: { workspace: event.workspace, path: event.path },
              });
            },
          },
        });
      } else if (event.type === 'forge_job_error') {
        toast.error(t('suno.track_failed', { title: event.title || 'Track' }), {
          description: event.error || undefined,
          duration: 7000,
          action: {
            label: t('suno.view_ai'),
            onClick: () => {
              navigate({ view: 'comfyui', id: 'music' });
            },
          },
        });
      }
    });
  }, []);

  if (caller === undefined) return null;
  if (caller === null) return <ProfileLogin onLoggedIn={loadSession} />;

  const select = show;
  const rail = !mobile && nav.place === 'side' ? <NavRail key="rail" tabs={Object.keys(TABS)} active={active} onSelect={select} side={nav.side} /> : null;
  const bare = window.self !== window.top && new URLSearchParams(location.search).has('bare');
  return (
    <Screen className="vesper-app" data-menu="app">
      <AppearancePainter />
      {!bare && <Navbar tabs={Object.keys(TABS)} active={active} onSelect={select} userName={caller.user_name} onPalette={() => setPalette(true)} />}
      {palette && <CommandPalette tabs={Object.keys(TABS)} onClose={() => setPalette(false)} />}
      <Approvals />
      <Toaster position="bottom-right" />
      {/* The tabs' rail, when the person put them at one side, sits beside the
          tabs. The main is keyed: switching places moves it, never remounts
          a chat or a terminal. */}
      <Row gap={0} h="fill" align="stretch" className="vesper-app-body">
        {nav.side === 'left' && rail}
        <Stack as="main" key="main" gap={0} w="fill" h="fill" className="vesper-app-tabs">
          {opened.map(tab => (
            // The one in front fills the room between the bars; one taller than
            // that scrolls itself, never the app. The others stay mounted, hidden.
            <Stack as="section" key={tab} gap={0} h="fill" overflow="scroll-y" className="vesper-app-tab" style={tab === active ? undefined : { display: 'none', contentVisibility: 'hidden' } as any}><TabActive.Provider value={tab === active}><LazyTab load={TABS[tab]} /></TabActive.Provider></Stack>
          ))}
        </Stack>
        {nav.side === 'right' && rail}
      </Row>
      {!bare && mobile && <MobileNav tabs={Object.keys(TABS)} active={active} onSelect={select} />}
      {!bare && <Footer />}
      <AppMenu />
      <ParkIdea />
    </Screen>
  );
}
