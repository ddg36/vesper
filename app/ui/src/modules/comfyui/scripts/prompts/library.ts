import original from '../../view/prompts/prompt_library_seed.json';

export const WORKFLOWS = {
  atelier: ['t2i', 'i2i', 'inpaint', 'outpaint'],
  cinema: ['t2v', 'i2v', 'v2v', 'video-inpaint'],
  music: ['t2a', 'a2a', 'lyrics'],
  general: ['text'],
} as const;
export type Domain = keyof typeof WORKFLOWS;
export type Workflow = (typeof WORKFLOWS)[Domain][number];
export const CATEGORIES = ['general', 'style', 'lighting', 'camera', 'character', 'motion', 'composition', 'editing', 'sound', 'lyrics', 'atmosphere'] as const;
export type Category = typeof CATEGORIES[number];

export type LibraryPrompt = {
  id: string; title: string; text: string; kind: 'image' | 'video' | 'audio' | 'text';
  domain: Domain; workflow: Workflow; category: string; negative_text: string;
  trigger: string; parameters: Record<string, unknown>; tags: string[];
  favorite: boolean; uses: number; updated_at?: number; builtin?: boolean;
};
export const kindFor = (domain: Domain): LibraryPrompt['kind'] =>
  domain === 'atelier' ? 'image' : domain === 'cinema' ? 'video' : domain === 'music' ? 'audio' : 'text';
export const firstWorkflow = (domain: Domain): Workflow => WORKFLOWS[domain][0];
export const validWorkflow = (domain: Domain, workflow: string): workflow is Workflow =>
  (WORKFLOWS[domain] as readonly string[]).includes(workflow);
export const categoryFor = (value: string): Category =>
  (CATEGORIES as readonly string[]).includes(value) ? value as Category : 'general';

// The repository's existing base prompts are immutable presets, not silently
// inserted into users' libraries. Importing one creates a personal copy.
const existing: LibraryPrompt[] = original.map(p => ({
  id: 'base:' + p.id, title: p.title, text: p.content,
  kind: kindFor(p.domain as Domain), domain: p.domain as Domain,
  workflow: p.domain === 'cinema' ? 'i2v' : 't2i',
  category: p.category, negative_text: p.negativeContent ?? '',
  trigger: p.trigger ?? '', parameters: p.parameters ?? {},
  tags: [], favorite: false, uses: 0, builtin: true,
}));

const suggestions: Array<[string, Domain, Workflow, Category, string]> = [
  ['Product studio', 'atelier', 't2i', 'lighting', 'Studio product photograph, softbox lighting, clean backdrop, realistic materials, precise reflections.'],
  ['Photo correction', 'atelier', 'i2i', 'editing', 'Preserve identity and composition; correct exposure, restore detail and maintain natural colors.'],
  ['Selective inpainting', 'atelier', 'inpaint', 'editing', 'Replace only the masked object, match lighting and perspective, preserve everything outside the mask.'],
  ['Expand scene', 'atelier', 'outpaint', 'composition', 'Extend the scene naturally beyond the original frame with consistent perspective and color.'],
  ['Establishing shot', 'cinema', 't2v', 'camera', 'Wide establishing shot, slow cinematic dolly, realistic motion, stable scene continuity.'],
  ['Animate still', 'cinema', 'i2v', 'motion', 'Animate subtle environmental motion, gentle camera push-in, maintain character identity and image composition.'],
  ['Video restyle', 'cinema', 'v2v', 'style', 'Keep the action, timing and framing of the source video, apply a coherent cinematic color grade.'],
  ['Video object edit', 'cinema', 'video-inpaint', 'editing', 'Change only the tracked subject, preserve the motion, background and temporal consistency.'],
  ['Ambient soundtrack', 'music', 't2a', 'atmosphere', 'Warm evolving pads, airy texture, sparse piano, subtle reverb, no vocals, seamless transitions.'],
  ['Music arrangement', 'music', 'a2a', 'sound', 'Keep the source melody and tempo, add soft drums, bass and spacious atmospheric layers.'],
  ['Song structure', 'music', 'lyrics', 'lyrics', '[intro]\n[verse: introduce the story]\n[chorus: memorable hook]\n[bridge: new perspective]\n[final chorus]\n[outro]'],
];
export const BUILTIN_PROMPTS: LibraryPrompt[] = [
  ...existing,
  ...suggestions.map(([title, domain, workflow, category, text], index) => ({
    id: 'starter:' + index, title, text, domain, workflow, category,
    kind: kindFor(domain), negative_text: '', trigger: '', parameters: {},
    tags: [], favorite: false, uses: 0, builtin: true,
  })),
];
export function matchesPrompt(p: LibraryPrompt, query: string) {
  const words = query.trim().toLocaleLowerCase();
  return !words || [p.title, p.text, p.negative_text, p.trigger, p.category, p.workflow, ...p.tags]
    .join(' ').toLocaleLowerCase().includes(words);
}
export function draftOf(p: LibraryPrompt) {
  return { title: p.title, text: p.text, kind: p.kind, domain: p.domain,
    workflow: p.workflow, category: p.category, negative_text: p.negative_text,
    trigger: p.trigger, parameters: p.parameters, tags: p.tags };
}
