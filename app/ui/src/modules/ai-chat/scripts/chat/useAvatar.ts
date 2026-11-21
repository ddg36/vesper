// The person's avatar choice (/api/ai-chat/avatar), shared by every chat on
// the page: one load, and a change shows everywhere at once.
import { useEffect, useState } from 'preact/hooks';
import { api, upload } from '../../../../api';
import type { AvatarConfig } from './avatar';

let shared: AvatarConfig | null = null;
const listeners = new Set<(c: AvatarConfig) => void>();
let loading: Promise<void> | null = null;
const publish = (c: AvatarConfig) => { shared = c; listeners.forEach(l => l(c)); };

export function useAvatar() {
  const [config, setConfig] = useState<AvatarConfig | null>(shared);
  useEffect(() => {
    listeners.add(setConfig);
    if (!shared && !loading) loading = api<AvatarConfig>('/ai-chat/avatar').then(publish, () => publish({ name: '', images: {} }));
    return () => { listeners.delete(setConfig); };
  }, []);
  return {
    config,
    save: (next: AvatarConfig) => api<AvatarConfig>('/ai-chat/avatar', next, 'PUT').then(publish),
    upload: (file: Blob) => upload<{ id: string }>('/ai-chat/avatar/files', file).then(f => f.id),
  };
}
