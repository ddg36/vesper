// Parse LoRA Manager's copied <lora:name:strength> syntax using installed ComfyUI filenames.
// Never guess an ambiguous filename; the backend must receive an actual model path.
export type ActiveLora = { name: string; strength: number; clipStrength?: number };

function resolveLoraName(raw: string, installed: readonly string[]): string {
  const normalized = (name: string) => name.replace(/\\/g, '/')
    .replace(/\.(safetensors|ckpt|pt)$/i, '').toLowerCase();
  const name = normalized(raw);
  const exact = installed.find(item => normalized(item) === name);
  if (exact) return exact;
  const basename = name.split('/').pop();
  const matches = installed.filter(item => normalized(item).split('/').pop() === basename);
  return matches.length === 1 ? matches[0] : '';
}

export function parseManagerLoraCode(code: string, installed: readonly string[]): ActiveLora[] {
  const result: ActiveLora[] = [];
  for (const match of code.matchAll(/<lora:([^>]+)>/gi)) {
    const parts = match[1].split(':');
    if (parts.length < 2) continue;
    const last = Number(parts[parts.length - 1]);
    if (!Number.isFinite(last)) continue;
    const dualStrength = parts.length > 2 && Number.isFinite(Number(parts[parts.length - 2]));
    const strength = dualStrength ? Number(parts[parts.length - 2]) : last;
    const clipStrength = dualStrength ? last : 1;
    const name = resolveLoraName(parts.slice(0, dualStrength ? -2 : -1).join(':'), installed);
    if (!name || result.some(item => item.name === name)) continue;
    result.push({ name,
      strength: Math.max(-1, Math.min(2, strength)),
      clipStrength: Math.max(-1, Math.min(2, clipStrength)),
    });
  }
  return result;
}
