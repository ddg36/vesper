import { api, ApiError } from '../../../../api';
import type { VisualReference } from './visualReferences.ts';

export interface SharedVisualState {
  revision: number;
  refs: VisualReference[];
}

const path = (chatId: string) => `/ai-chat/chats/${encodeURIComponent(chatId)}/visual-references`;

/** A missing route on an older running backend must fall back immediately,
 *  instead of triggering the shared API's long GET retry for network outages. */
export async function loadSharedVisualReferences(chatId: string): Promise<SharedVisualState> {
  const response = await fetch(`/api${path(chatId)}`).catch(() => { throw new ApiError('backend.unreachable'); });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(data?.error ?? (response.status === 404
    ? 'visual.route_unavailable' : 'backend.unreachable'), data?.detail);
  if (response.headers.get('content-type')?.includes('text/html'))
    throw new ApiError('visual.route_unavailable');
  if (!data || !Array.isArray(data.refs) || !Number.isSafeInteger(data.revision))
    throw new ApiError('visual.bad_response');
  return data as SharedVisualState;
}

export const storeSharedVisualReferences = (chatId: string, revision: number, refs: VisualReference[]) =>
  api<{ revision: number }>(path(chatId), { revision, refs }, 'PUT');
