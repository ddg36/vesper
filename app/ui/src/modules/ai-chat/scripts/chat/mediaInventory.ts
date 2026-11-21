// A conversation-wide, ordered media inventory. No source bytes are copied;
// references point at the original Pi content and generated tool images.
import { blocks, type Block, type Message } from './transcript.ts';
import { kindOfMedia, type MediaItem } from '/ui/components/basics/lightbox/gallery.ts';

export function mediaSource(block: any): string {
  if (!block) return '';
  if (typeof block.src === 'string') return block.src;
  if (typeof block.url === 'string') return block.url;
  if (typeof block.data === 'string' && block.data.length) {
    return block.data.startsWith('data:')
      ? block.data
      : `data:${block.mimeType || (block.type === 'video' ? 'video/mp4' : block.type === 'audio' ? 'audio/mpeg' : 'image/png')};base64,${block.data}`;
  }
  return '';
}

export function conversationMedia(messages: readonly Message[], generatedByReply: readonly string[][]): MediaItem[] {
  const items: MediaItem[] = [];
  let lastPrompt = '';
  for (const [i, message] of messages.entries()) {
    const content = blocks(message);
    if (message.role === 'user') lastPrompt = content.filter(b => b.type === 'text').map(b => b.text).join('\n');
    const generatorCall = content.find((b): b is Extract<Block, { type: 'toolCall' }> => b.type === 'toolCall' && /(?:codex[_\.]image_generate|vesper_codex_image_generate)/.test(b.name));
    const args: any = generatorCall?.arguments ?? {};
    const prompt = typeof args.prompt === 'string' ? args.prompt : lastPrompt;
    const tags = Array.isArray(args.tags) ? args.tags.filter((t: unknown) => typeof t === 'string') : typeof args.tags === 'string' ? args.tags.split(',').map((s: string) => s.trim()).filter(Boolean) : undefined;
    const meta = { prompt, tags, generator: generatorCall?.name, entryId: message.entryId };
    for (const block of content) {
      if (!['image', 'video', 'audio'].includes(block.type)) continue;
      const src = mediaSource(block);
      if (!src) continue;
      items.push({ src, alt: typeof block.alt === 'string' ? block.alt : undefined, kind: kindOfMedia(src, block.mimeType), ...meta });
    }
    for (const src of generatedByReply[i] || []) {
      if (typeof src === 'string' && src) items.push({ src, kind: kindOfMedia(src), ...meta });
    }
  }
  return items;
}
