// Each character chat's last mood (a dot of its colour in the chat list),
// kept by the visual novel with the chat; heard again when a chat changes.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../../api';
import { onEvent } from '../../../../events';

export function useMoods() {
  const [moods, setMoods] = useState<Record<string, string>>({});
  useEffect(() => {
    const load = () => api<Record<string, string>>('/ai-chat/moods').then(setMoods, () => {});
    load();
    return onEvent(e => { if (e.type === 'chat_character_changed' || e.type === 'open') load(); });
  }, []);
  return moods;
}
