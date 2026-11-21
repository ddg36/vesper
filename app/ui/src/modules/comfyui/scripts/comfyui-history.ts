/** Read image outputs from the currently connected ComfyUI's /history payload. */
export interface ComfyHistoryImage {
  url: string;
  id: string;
  prompt: string;
  at: number;
}

type RecordMap = Record<string, unknown>;
const asRecord = (value: unknown): RecordMap | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as RecordMap : null;

function imagePrompt(entry: RecordMap): string {
  const promptTuple = entry.prompt;
  const graph = Array.isArray(promptTuple) ? asRecord(promptTuple[2]) : null;
  if (!graph) return '';
  const textNodes = Object.values(graph)
    .map(asRecord)
    .filter((node): node is RecordMap => !!node &&
      typeof node.class_type === 'string' &&
      /(?:TextEncode|CLIPTextEncode|Prompt)/i.test(node.class_type));
  for (const node of textNodes) {
    const inputs = asRecord(node.inputs);
    const text = inputs?.text ?? inputs?.prompt ?? inputs?.positive;
    if (typeof text === 'string' && text.trim()) return text;
  }
  return '';
}

function entryTime(entry: RecordMap): number {
  const status = asRecord(entry.status);
  const messages = status?.messages;
  if (Array.isArray(messages)) {
    for (const item of messages) {
      if (!Array.isArray(item) || !/execution_(?:start|success)/.test(String(item[0]))) continue;
      const time = asRecord(item[1])?.timestamp;
      if (typeof time === 'number' && Number.isFinite(time)) return time;
    }
  }
  return 0;
}

export function imagesFromComfyHistory(value: unknown): ComfyHistoryImage[] {
  const histories = asRecord(value);
  if (!histories) throw new Error('Invalid ComfyUI history response');
  const entries = Object.entries(histories).map(([key, value]) => {
    const entry = asRecord(value);
    const prompt = entry?.prompt;
    const order = Array.isArray(prompt) && typeof prompt[0] === 'number' ? prompt[0] : 0;
    return { key, entry, order, time: entry ? entryTime(entry) : 0 };
  }).sort((a, b) => a.order - b.order || a.time - b.time || a.key.localeCompare(b.key));

  const images: ComfyHistoryImage[] = [];
  const seen = new Set<string>();
  for (const { key, entry, time } of entries) {
    if (!entry) continue;
    const outputs = asRecord(entry.outputs);
    if (!outputs) continue;
    const prompt = imagePrompt(entry);
    for (const output of Object.values(outputs)) {
      const files = asRecord(output)?.images;
      if (!Array.isArray(files)) continue;
      for (const fileValue of files) {
        const file = asRecord(fileValue);
        if (typeof file?.filename !== 'string' || !file.filename) continue;
        const folder = typeof file.subfolder === 'string' ? file.subfolder : '';
        const kind = typeof file.type === 'string' ? file.type : 'output';
        if (kind !== 'output') continue;
        const url = '/api/comfyui/view?' + new URLSearchParams({
          filename: file.filename, subfolder: folder, type: kind,
        }).toString();
        if (seen.has(url)) continue;
        seen.add(url);
        images.push({ id: key + ':' + images.length, url, prompt, at: time });
      }
    }
  }
  return images;
}
