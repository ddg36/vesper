// Chat modes: how much Pi may do without asking (backend: core/permissions,
// 0013). The person's default, kept live across devices on `chats_changed`;
// a chat's own mode comes with the chat list.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../../api';
import { onEvent } from '../../../../events';

export const MODES = ['manual', 'edit', 'auto', 'bypass'] as const;
export type Mode = (typeof MODES)[number];

export const MODE_ICONS: Record<Mode, string> = { manual: 'lock', edit: 'code', auto: 'sparkles', bypass: 'unlock' };

export function useDefaultMode() {
  const [mode, setMode] = useState<Mode>('manual');
  useEffect(() => {
    const load = () => api<{ mode: Mode }>('/ai-chat/mode').then(r => setMode(r.mode), () => {});
    load();
    return onEvent(event => { if (event.type === 'chats_changed' || event.type === 'open') load(); });
  }, []);
  return {
    mode,
    set: (next: Mode) => api<{ mode: Mode }>('/ai-chat/mode', { mode: next }, 'PUT').then(r => setMode(r.mode)),
  };
}
