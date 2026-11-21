// Vesper native response pages. This data tree cannot inject HTML, CSS or JS.
// The same validated primitives can be rendered in Chat, Hand-made or elsewhere.
export type PageAction =
  | { type: 'anchor'; target: string }
  | { type: 'copy'; value: string }
  | { type: 'link'; url: string };
export type PageNode = {
  type: 'nav' | 'hero' | 'section' | 'card' | 'grid' | 'row' | 'text' |
        'badge' | 'button' | 'stat' | 'tabs' | 'faq' | 'code' | 'divider';
  id?: string; brand?: string; label?: string; title?: string; eyebrow?: string;
  accent?: string; description?: string; text?: string; icon?: string;
  value?: string; note?: string; lang?: string;
  variant?: string; align?: 'left' | 'center'; columns?: 2 | 3 | 4;
  action?: PageAction; links?: { label: string; target: string }[];
  actions?: PageNode[]; aside?: PageNode[]; children?: PageNode[];
  tabs?: { label: string; children: PageNode[] }[];
  items?: { question: string; answer: string }[];
};
export type NativePage = {
  version: 2; title?: string; description?: string;
  theme: 'neutral' | 'forest' | 'violet' | 'ocean' | 'amber';
  components: PageNode[];
};
const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const txt = (v: unknown, max: number): v is string => typeof v === 'string' && !!v.trim() && v.length <= max;
const opt = (v: unknown, max: number) => v === undefined ? undefined : txt(v, max) ? v.trim() : null;
const anchor = (v: unknown) => v === undefined ? undefined : typeof v === 'string' && /^[a-zA-Z][\w-]{0,49}$/.test(v) ? v : null;
const icons = new Set(['spark','code','grid','chart','workflow','globe','book','brain','puzzle','palette','eye','check','copy','settings','link','layers','terminal','bulb','arrowRight','externalLink','user','lock','camera','bookmark','edit','folder']);
const ico = (v: unknown) => v === undefined ? undefined : typeof v === 'string' && icons.has(v) ? v : null;
type State = { count: number; anchors: Set<string>; targets: string[] };

function getAction(v: unknown, state: State): PageAction | null {
  if (!rec(v)) return null;
  if (v.type === 'anchor') {
    const target = anchor(v.target);
    if (!target) return null;
    state.targets.push(target);
    return { type: 'anchor', target };
  }
  if (v.type === 'copy' && txt(v.value, 4000)) return { type: 'copy', value: v.value };
  if (v.type === 'link' && txt(v.url, 1500)) {
    try {
      const u = new URL(v.url);
      if (u.protocol === 'https:' || u.protocol === 'http:') return { type: 'link', url: u.href };
    } catch { /* Only valid http(s) links */ }
  }
  return null;
}
function array(v: unknown, state: State, depth: number, max = 12): PageNode[] | null {
  if (!Array.isArray(v) || v.length > max || depth > 6) return null;
  const result: PageNode[] = [];
  for (const entry of v) {
    const node = getNode(entry, state, depth);
    if (!node) return null;
    result.push(node);
  }
  return result;
}
function getNode(v: unknown, state: State, depth: number): PageNode | null {
  if (!rec(v) || ++state.count > 80 || depth > 6) return null;
  const t = v.type;
  if (t === 'divider') return { type: 'divider' };
  if (t === 'button') {
    const action = getAction(v.action, state);
    if (!txt(v.label, 90) || !action || (v.variant !== undefined && !['primary','secondary','ghost'].includes(String(v.variant)))) return null;
    return { type: 'button', label: v.label.trim(), variant: (v.variant as string) ?? 'secondary', action };
  }
  if (t === 'text') {
    if (!txt(v.text, 2000) || (v.variant !== undefined && !['body','lead','muted','caption','heading','title'].includes(String(v.variant))) ||
      (v.align !== undefined && !['left','center'].includes(String(v.align)))) return null;
    return { type: 'text', text: v.text, variant: (v.variant as string) ?? 'body', align: (v.align as PageNode['align']) ?? 'left' };
  }
  if (t === 'badge') {
    const icon = ico(v.icon);
    return txt(v.text, 90) && icon !== null ? { type: 'badge', text: v.text.trim(), ...(icon && { icon }) } : null;
  }
  if (t === 'stat') {
    const note = opt(v.note, 140);
    return txt(v.value, 70) && txt(v.label, 120) && note !== null ?
      { type: 'stat', value: v.value.trim(), label: v.label.trim(), ...(note && { note }) } : null;
  }
  if (t === 'code') {
    return txt(v.lang, 20) && /^[a-zA-Z0-9+#-]+$/.test(v.lang) && txt(v.text, 4000) ?
      { type: 'code', lang: v.lang.toLowerCase(), text: v.text } : null;
  }
  if (t === 'faq') {
    const title = opt(v.title, 160);
    if (title === null || !Array.isArray(v.items) || !v.items.length || v.items.length > 12) return null;
    const items: { question: string; answer: string }[] = [];
    for (const item of v.items) {
      if (!rec(item) || !txt(item.question, 180) || !txt(item.answer, 1500)) return null;
      items.push({ question: item.question.trim(), answer: item.answer.trim() });
    }
    return { type: 'faq', ...(title && { title }), items };
  }
  if (t === 'tabs') {
    const title = opt(v.title, 160);
    if (title === null || !Array.isArray(v.tabs) || v.tabs.length < 2 || v.tabs.length > 6) return null;
    const tabs: { label: string; children: PageNode[] }[] = [];
    for (const tab of v.tabs) {
      if (!rec(tab) || !txt(tab.label, 70)) return null;
      const children = array(tab.children, state, depth + 1);
      if (!children) return null;
      tabs.push({ label: tab.label.trim(), children });
    }
    return { type: 'tabs', ...(title && { title }), tabs };
  }
  if (t === 'nav') {
    if (!txt(v.brand, 90) || !Array.isArray(v.links) || v.links.length > 6) return null;
    const links: { label: string; target: string }[] = [];
    for (const link of v.links) {
      if (!rec(link) || !txt(link.label, 70)) return null;
      const target = anchor(link.target);
      if (!target) return null;
      state.targets.push(target);
      links.push({ label: link.label.trim(), target });
    }
    const action = v.action === undefined ? undefined : getNode(v.action, state, depth + 1);
    if (action && action.type !== 'button') return null;
    if (v.action !== undefined && !action) return null;
    return { type: 'nav', brand: v.brand.trim(), links, ...(action && { actions: [action] }) };
  }
  if (t === 'hero' || t === 'section' || t === 'grid' || t === 'row' || t === 'card') {
    const id = anchor(v.id), eyebrow = opt(v.eyebrow, 80), title = opt(v.title, 180),
      accent = opt(v.accent, 160), description = opt(v.description, 950), icon = ico(v.icon);
    if (id === null || eyebrow === null || title === null || accent === null || description === null || icon === null ||
      (t === 'hero' && !title) ||
      (t === 'grid' && ![2,3,4].includes(Number(v.columns ?? 2)))) return null;
    if (id) { if (state.anchors.has(id)) return null; state.anchors.add(id); }
    const children = t === 'hero'
      ? (v.aside === undefined ? [] : array(v.aside, state, depth + 1))
      : array(v.children, state, depth + 1);
    if (!children) return null;
    const actions = t === 'hero' ? (v.actions === undefined ? [] : array(v.actions, state, depth + 1, 3)) : [];
    if (!actions || (t === 'hero' && actions.some(a => a.type !== 'button'))) return null;
    return { type: t, ...(id && { id }), ...(eyebrow && { eyebrow }), ...(title && { title }),
      ...(accent && { accent }), ...(description && { description }), ...(icon && { icon }),
      ...(t === 'grid' && { columns: (v.columns ?? 2) as 2 | 3 | 4 }),
      ...(t === 'hero' ? { aside: children, actions } : { children }) };
  }
  return null;
}
/** Validated native response. Unsupported nodes fall back to source code. */
export function parseNativePage(raw: unknown): NativePage | null {
  if (!rec(raw) || raw.version !== 2) return null;
  const title = opt(raw.title, 130), description = opt(raw.description, 260);
  const theme = raw.theme ?? 'neutral';
  if (title === null || description === null || !['neutral','forest','violet','ocean','amber'].includes(String(theme)) ||
    !Array.isArray(raw.components) || !raw.components.length || raw.components.length > 16) return null;
  const state: State = { count: 0, anchors: new Set(), targets: [] };
  const components = array(raw.components, state, 0, 16);
  return components && state.targets.every(target => state.anchors.has(target)) ?
    { version: 2, ...(title && { title }), ...(description && { description }),
      theme: theme as NativePage['theme'], components } : null;
}
