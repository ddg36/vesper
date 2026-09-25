// vesper UI shell: login gate, frame (navbar) and the tabs. Tabs live in
// ui/src/modules/<tab>/ and mirror crate/src/features/<tab>/ (map:
// docs/ARCHITECTURE.md § Tabs). A tab mounts the first time it is opened
// and then stays mounted (hidden), so chats and terminals keep their state.
import { useEffect, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';
import { api } from './api';
import { setLocale } from './i18n';
import { onEvent } from './events';
import { AppearancePainter } from './appearance';
import { onNavigate } from './navigate';
import { AiChat } from './modules/ai-chat/view/AiChat';
import { Home } from './modules/home/view/Home';
import { ProfileLogin } from './modules/home/view/ProfileLogin';
import { Approvals } from './modules/navbar/view/Approvals';
import { Navbar } from './modules/navbar/view/Navbar';
import { Footer } from './modules/footer/view/Footer';
import { CommandPalette } from './modules/navbar/view/CommandPalette';
import { Scratchpad } from './modules/scratchpad/view/Scratchpad';
import { Settings } from './modules/settings/view/Settings';
import { Stats } from './modules/stats/view/Stats';
import { DetectiveTokens } from './modules/detective-tokens/view/DetectiveTokens';
import { Productivity } from './modules/productivity/view/Productivity';
import { TerminalTab } from './modules/terminal/view/TerminalTab';
import { UiStudio } from './modules/ui-studio/view/UiStudio';
import { Wiki } from './modules/wiki/view/Wiki';
import { Editor } from './modules/editor/view/Editor';
import { ComfyUi } from './modules/comfyui/view/ComfyUi';
import { Pdf } from './modules/pdf/view/Pdf';
import { Toolkit } from './modules/toolkit/view/Toolkit';
import { Music } from './modules/music/view/Music';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

interface Caller { user_id: number; user_name: string; locale: string }

const TABS: Record<string, ComponentType> = { home: Home, 'ai-chat': AiChat, scratchpad: Scratchpad, wiki: Wiki, editor: Editor, productivity: Productivity, comfyui: ComfyUi, pdf: Pdf, toolkit: Toolkit, music: Music, terminal: TerminalTab, 'ui-studio': UiStudio, stats: Stats, 'detective-tokens': DetectiveTokens, settings: Settings };

export default function App() {
  const [caller, setCaller] = useState<Caller | null | undefined>(undefined);
  const [active, setActive] = useState('ai-chat');
  const [opened, setOpened] = useState<string[]>(['ai-chat']);
  const [palette, setPalette] = useState(false);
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
  useEffect(() => onNavigate(link => {
    if (!TABS[link.view]) return;
    setActive(link.view);
    setOpened(list => (list.includes(link.view) ? list : [...list, link.view]));
  }), []);

  if (caller === undefined) return null;
  if (caller === null) return <ProfileLogin onLoggedIn={loadSession} />;

  const select = (tab: string) => {
    setActive(tab);
    setOpened(list => (list.includes(tab) ? list : [...list, tab]));
  };
  return (
    <Stack gap={0} className="vesper-app">
      <AppearancePainter />
      <Navbar tabs={Object.keys(TABS)} active={active} onSelect={select} userName={caller.user_name} onPalette={() => setPalette(true)} />
      {palette && <CommandPalette tabs={Object.keys(TABS)} onClose={() => setPalette(false)} />}
      <Approvals />
      <main class="vesper-app-tabs">
        {opened.map(tab => {
          const Tab = TABS[tab];
          return <section key={tab} class="vesper-app-tab" style={{ display: tab === active ? 'block' : 'none' }}><Tab /></section>;
        })}
      </main>
      <Footer />
    </Stack>
  );
}
