// The Constructor's saved designs, kept by the dev server in ui/components/demo_constructor/<name>/ (dev/layouts.ts).
import type { Block } from './constructor.ts';

async function post(path: string, body: unknown = {}) {
  const res = await fetch(`/__constructor/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message ?? `HTTP ${res.status}`);
  return data;
}

export const listDesigns = (): Promise<string[]> => post('list').then(d => d.names);
export const openDesign = (name: string): Promise<Block[]> => post(`get/${encodeURIComponent(name)}`).then(d => d.blocks);
export const saveDesign = (name: string, blocks: Block[]) => post(`save/${encodeURIComponent(name)}`, { v: 1, blocks });
