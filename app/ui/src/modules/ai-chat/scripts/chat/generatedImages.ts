// Generated image results belong beneath assistant text, not solely in a
// collapsed technical tool call. Pi's saved transcript is left untouched.
import { blocks, resultImages, type Message, type ToolRun } from './transcript.ts';

export const isGeneratedImageTool = (name: string): boolean =>
  name === 'codex_image_generate' || name === 'codex.image_generate' ||
  name === 'vesper_codex_image_generate';

export function generatedReplyImages(
  assistant: Message,
  results: ReadonlyMap<string, Message>,
  tools: Readonly<Record<string, ToolRun>>,
): string[] {
  if (assistant.role !== 'assistant') return [];
  const images: string[] = [];
  const seen = new Set<string>();
  for (const block of blocks(assistant)) {
    if (block.type !== 'toolCall' || !isGeneratedImageTool(block.name)) continue;
    const result = results.get(block.id);
    const run = tools[block.id];
    if (result?.isError || (!result && run?.status === 'error')) continue;
    const sources = resultImages(result);
    if (!sources.length) sources.push(...(run?.images ?? []));
    for (const src of sources) {
      if (!src.startsWith('data:image/') || seen.has(src)) continue;
      seen.add(src);
      images.push(src);
    }
  }
  return images;
}
