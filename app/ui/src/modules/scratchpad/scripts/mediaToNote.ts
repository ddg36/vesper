// Persist chat images as note-owned files rather than transient data URLs.
import { api, upload, ApiError } from '../../../api.ts';

export interface NoteMedia { src: string; alt?: string; prompt?: string; tags?: string[]; generator?: string }

export async function appendMediaToNote(noteId: string, media: readonly NoteMedia[], chatId: string, entryId?: string): Promise<void> {
  const blocks: { type: 'image'; text: string; data: Record<string, unknown> }[] = [];
  for (const item of media) {
    const response = await fetch(item.src);
    if (!response.ok) throw new ApiError('scratchpad.media_unavailable');
    const blob = await response.blob();
    if (blob.size > 10 * 1024 * 1024) throw new ApiError('scratchpad.media_too_large');
    if (!/^image\/(png|jpeg|gif|webp)$/i.test(blob.type)) throw new ApiError('scratchpad.media_unsupported');
    const file = await upload<{ id: string }>(`/scratchpad/notes/${noteId}/files`, blob);
    blocks.push({
      type: 'image', text: item.alt ?? '',
      data: { file_id: file.id, source_chat_id: chatId,
        ...(entryId ? { source_entry_id: entryId } : {}),
        ...(item.prompt ? { prompt: item.prompt } : {}),
        ...(item.tags?.length ? { tags: item.tags } : {}),
        ...(item.generator ? { generator: item.generator } : {}) },
    });
  }
  if (blocks.length) await api(`/scratchpad/notes/${noteId}/blocks`, { blocks, source_chat_id: chatId, source_entry_id: entryId });
}
