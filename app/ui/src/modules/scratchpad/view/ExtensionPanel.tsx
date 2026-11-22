// Vesper Scratchpad, mounted in Aurora's extension-owned side panel.
// The editor and state are the same components used by the desktop tab.
import { render } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Stack, Spacer } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { FontsProvider } from '/ui/components/basics/fonts/FontsProvider.tsx';
import { ApiError, api, setApiTransport } from '../../../api';
import { errorText, setLocale, t } from '../../../i18n';
import { type Note, useNotes } from '../scripts/notes';
import { NoteEditor } from './NoteEditor';
import '/ui/components/ui.css';
import './scratchpad.css';
import './extension-panel.css';

// This UI also compiles outside Vite, inside Chromium's extension origin.
// Keep the tiny Chrome API contract local rather than changing Vesper's tsconfig.
declare const chrome: {
  runtime: { sendMessage: (message: Record<string, unknown>) => Promise<any> };
  tabs: { create: (options: { url: string }) => Promise<unknown> };
  storage: {
    onChanged: {
      addListener: (listener: (changes: Record<string, { newValue?: unknown }>, area: string) => void) => void;
      removeListener: (listener: (changes: Record<string, { newValue?: unknown }>, area: string) => void) => void;
    };
  };
};

type Reply = { ok: boolean; data?: unknown; error?: string; status?: number };

setApiTransport(async <T,>(path: string, init: RequestInit): Promise<T> => {
  const raw = init.body;
  let body: string | null = null;
  let bytes: number[] | undefined;
  if (typeof raw === 'string') body = raw;
  else if (raw instanceof Blob) {
    // Chromium extension messages are JSON-serialized. Keep uploads bounded.
    if (raw.size > 8 * 1024 * 1024) throw new ApiError('request.too_large');
    bytes = [...new Uint8Array(await raw.arrayBuffer())];
  } else if (raw != null) throw new ApiError('request.unsupported_body');
  let reply: Reply;
  try {
    reply = await chrome.runtime.sendMessage({
      type: 'AURORA_VESPER_SCRATCHPAD_API',
      path, method: init.method || 'GET', body, bytes,
    });
  } catch {
    throw new ApiError('backend.unreachable');
  }
  if (!reply?.ok) throw new ApiError(reply?.error || 'backend.unreachable', undefined, reply?.status);
  return reply.data as T;
});

// Before login, the extension uses its own page language. After login, the
// user's Vesper locale takes precedence.
setLocale(document.documentElement.lang || navigator.language.slice(0, 2));

function ScratchpadPanel() {
  const [session, setSession] = useState<'loading' | 'ready' | 'unpaired' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState('');
  const [query, setQuery] = useState('');
  const notes = useNotes();
  const current = notes.notes.find(note => note.id === notes.current);
  const filtered = useMemo(() => notes.notes.filter(n => (n.title || t('scratchpad.untitled'))
    .toLocaleLowerCase().includes(query.toLocaleLowerCase().trim())), [notes.notes, query]);

  const verify = () => api<{ locale: string }>('/auth/me')
    .then(me => { setLocale(me.locale); setSession('ready'); setMessage(''); },
      (err: unknown) => {
        const apiError = err as ApiError;
        const unpaired = apiError.code === 'vesper.not_paired' || apiError.status === 401;
        setSession(unpaired ? 'unpaired' : 'error');
        setMessage(unpaired ? t('scratchpad.quick_unpaired') : errorText(err));
      });
  useEffect(() => {
    void verify();
    // Pairing can happen in the legacy extension popup as well. Refresh the
    // editor automatically when either pairing UI changes the session.
    const changed = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'local' && changes.vesperUnifiedSessionToken) location.reload();
    };
    chrome.storage.onChanged.addListener(changed);
    return () => chrome.storage.onChanged.removeListener(changed);
  }, []);

  const pair = async () => {
    if (pairing || !pairCode.trim()) return;
    setPairing(true);
    setPairError('');
    try {
      const response: { ok?: boolean; error?: string } = await chrome.runtime.sendMessage({
        type: 'AURORA_VESPER_SCRATCHPAD_PAIR', code: pairCode.trim(),
      });
      if (!response?.ok) {
        const message = response?.error === 'vesper.invalid_pair_code'
          ? t('scratchpad.quick_pair_invalid')
          : response?.error === 'vesper.pair_rate_limited'
            ? t('scratchpad.quick_pair_rate_limited')
          : response?.error === 'vesper.incorrect_pair_client'
            ? t('scratchpad.quick_pair_client')
            : errorText(response?.error || 'backend.unreachable');
        throw new Error(message);
      }
      setPairCode('');
      location.reload();
    } catch (error) {
      setPairError(errorText(error));
    } finally {
      setPairing(false);
    }
  };

  const create = () => notes.create().catch((e: unknown) => setMessage(errorText(e)));
  const rename = (id: string, title: string) => notes.rename(id, title).catch((e: unknown) => setMessage(errorText(e)));
  const archive = (id: string) => notes.archive(id).catch((e: unknown) => setMessage(errorText(e)));

  return (
    <FontsProvider>
      <Stack className="vesper-quick-notes" gap={0} h="fill">
        <Row className="vesper-quick-header" gap={2} align="center">
          <TypographyMuted>{t('tabs.scratchpad')}</TypographyMuted>
          <Spacer />
          <Button size="sm" iconOnly variant="ghost" icon="refresh" title={t('scratchpad.quick_refresh')} onClick={() => location.reload()} />
          <Button size="sm" iconOnly variant="ghost" icon="externalLink" title={t('scratchpad.quick_open')}
            onClick={() => chrome.runtime.sendMessage({ type: 'AURORA_VESPER_SCRATCHPAD_WINDOW' })} />
        </Row>
        {session !== 'ready' ? (
          <Stack gap={3} className="vesper-quick-status" align="stretch" grow>
            {session === 'loading' ? <Spinner /> : <TypographyMuted>{message || t('error.backend.unreachable')}</TypographyMuted>}
            {session === 'unpaired' && (
              <Stack gap={2} w="fill">
                <Button variant="outline" icon="externalLink"
                  onClick={() => chrome.runtime.sendMessage({ type: 'vesper-base-url-get' })
                    .then((res: { url?: string } | undefined) => {
                      if (!res?.url) throw new Error('backend.unreachable');
                      return chrome.tabs.create({ url: res.url + '/#settings' });
                    })
                    .catch(() => setMessage(t('error.backend.unreachable')))}>
                  {t('scratchpad.quick_open_devices')}
                </Button>
                <Row gap={2} align="center" className="vesper-quick-pair-row">
                  <Input className="vesper-quick-code" value={pairCode} autocomplete="one-time-code"
                    aria-label={t('scratchpad.quick_code')} placeholder={t('scratchpad.quick_code')}
                    onInput={(e: Event) => { setPairCode((e.currentTarget as HTMLInputElement).value); setPairError(''); }}
                    onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') void pair(); }} />
                  <Button variant="primary" disabled={!pairCode.trim() || pairing} onClick={() => void pair()}>
                    {pairing ? t('scratchpad.quick_pairing') : t('scratchpad.quick_connect')}
                  </Button>
                </Row>
                {pairError && <TypographyMuted>{pairError}</TypographyMuted>}
              </Stack>
            )}
            {session === 'error' && <Button variant="outline" onClick={() => void verify()}>{t('scratchpad.quick_retry')}</Button>}
          </Stack>
        ) : (
          <>
            <Row className="vesper-quick-picker" gap={2} align="center">
              <Input size="sm" value={query} placeholder={t('scratchpad.quick_search')}
                onInput={(e: Event) => setQuery((e.currentTarget as HTMLInputElement).value)} />
              <Button size="sm" variant="outline" icon="plus" onClick={create} title={t('scratchpad.new')} />
            </Row>
            <Stack className="vesper-quick-list" gap={0}>
              <Row gap={1} scroll>
                {filtered.map((note: Note) => (
                  <Button key={note.id} size="sm" variant={note.id === notes.current ? 'secondary' : 'ghost'}
                    onClick={() => notes.open(note.id)} title={note.title || t('scratchpad.untitled')}>
                    {note.icon || ''} {(note.title || t('scratchpad.untitled')).slice(0, 36)}
                  </Button>
                ))}
                {!filtered.length && <TypographyMuted>{t('scratchpad.none')}</TypographyMuted>}
              </Row>
            </Stack>
            {message && <Row className="vesper-quick-error"><TypographyMuted>{message}</TypographyMuted></Row>}
            <Stack className="vesper-quick-editor" grow overflow="scroll-y" gap={0}>
              {current
                ? <NoteEditor key={current.id} note={current} onRename={title => rename(current.id, title)}
                    onIcon={icon => notes.setIcon(current.id, icon).catch((e: unknown) => setMessage(errorText(e)))}
                    onNew={create} onArchive={() => archive(current.id)} />
                : <Stack grow align="center" justify="center"><Button icon="plus" onClick={create}>{t('scratchpad.new')}</Button></Stack>}
            </Stack>
          </>
        )}
      </Stack>
    </FontsProvider>
  );
}
render(<ScratchpadPanel />, document.getElementById('app')!);
