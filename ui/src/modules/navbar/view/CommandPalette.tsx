// The command palette (Ctrl+K / ⌘K): go to any tab, a few actions, and
// Home's search over chats, Pi sessions, notes and the wiki — all by keyboard.
import { useState } from 'preact/hooks';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '/ui/components/basics/command/Command.tsx';
import { DialogContent } from '/ui/components/basics/dialog/Dialog.tsx';
import { api } from '../../../api';
import { useAppearance } from '../../../appearance';
import { t } from '../../../i18n';
import { navigate } from '../../../navigate';
import { useSearch } from '../../home/scripts/home';

const TAB_ICONS: Record<string, string> = { home: 'home', 'ai-chat': 'bot', scratchpad: 'note', wiki: 'book', terminal: 'terminal', 'ui-studio': 'palette', stats: 'chart', settings: 'settings' };

export function CommandPalette({ tabs, onClose }: { tabs: string[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const found = useSearch(query);
  const { appearance, change } = useAppearance();
  const go = (value: string) => {
    const [kind, ...rest] = value.split(':');
    const id = rest.join(':');
    if (kind === 'tab') navigate({ view: id });
    else if (kind === 'chat') navigate({ view: 'ai-chat', id });
    else if (kind === 'session') api<{ id: string }>('/ai-chat/pi-sessions/open', { file: id }).then(chat => navigate({ view: 'ai-chat', id: chat.id }));
    else if (kind === 'note') navigate({ view: 'scratchpad', id });
    else if (kind === 'wiki') navigate({ view: 'wiki', id });
    else if (value === 'act:mode') change({ mode: appearance?.mode === 'dark' ? 'light' : 'dark' });
    else if (value === 'act:logout') api('/auth/logout', undefined, 'POST').then(() => location.reload());
    onClose();
  };
  return (
    <DialogContent open onOpenChange={onClose} className="vesper-palette">
      <Command onSelect={go} onQueryChange={setQuery}>
        <CommandInput placeholder={t('palette.placeholder')} />
        <CommandList>
          <CommandEmpty>{t('palette.empty')}</CommandEmpty>
          <CommandGroup heading={t('palette.tabs')}>
            {tabs.map(tab => <CommandItem key={tab} value={`tab:${tab}`} keywords={`${tab} ${t(`tabs.${tab}`)}`} icon={TAB_ICONS[tab] ?? 'layers'}>{t(`tabs.${tab}`)}</CommandItem>)}
          </CommandGroup>
          <CommandGroup heading={t('palette.actions')}>
            <CommandItem value="act:mode" keywords="day night dark light theme" icon={appearance?.mode === 'dark' ? 'sun' : 'moon'}>{t('palette.toggle_mode')}</CommandItem>
            <CommandItem value="act:logout" keywords="logout sign out" icon="user">{t('login.logout')}</CommandItem>
          </CommandGroup>
          {found && found.chats.length + found.sessions.length > 0 && (
            <CommandGroup heading={t('home.found_chats')}>
              {found.chats.map(c => <CommandItem always key={c.id} value={`chat:${c.id}`} icon="bot">{c.title}</CommandItem>)}
              {found.sessions.map((s, i) => <CommandItem always key={`${s.file}${i}`} value={`session:${s.file}`} icon="history">{s.snippet}<CommandShortcut>{s.cwd.split(/[\\/]/).pop()}</CommandShortcut></CommandItem>)}
            </CommandGroup>
          )}
          {found && found.notes.length > 0 && (
            <CommandGroup heading={t('home.found_notes')}>
              {found.notes.map((n, i) => <CommandItem always key={i} value={`note:${n.note_id}`} icon="note">{n.note_title || t('scratchpad.untitled')}<CommandShortcut>{n.snippet}</CommandShortcut></CommandItem>)}
            </CommandGroup>
          )}
          {found && found.wiki.length > 0 && (
            <CommandGroup heading={t('home.found_wiki')}>
              {[...new Set(found.wiki.map(w => w.path))].map(path => <CommandItem always key={path} value={`wiki:${path}`} icon="book">{path}</CommandItem>)}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </DialogContent>
  );
}
