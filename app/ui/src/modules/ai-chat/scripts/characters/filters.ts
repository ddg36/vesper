// The character list: what a search finds, the order it shows, the tag
// filter (each tag: show only, hide, or off) and tags as folders (open: its
// cards show too; closed: only inside it). Pure, no UI.
import { textTokens } from '../chat/tank.ts';
import type { CardData } from './card.ts';

export type Sort = 'name_asc' | 'name_desc' | 'newest' | 'oldest' | 'recent' | 'most_chats' | 'least_chats' | 'most_tokens' | 'least_tokens' | 'favorites' | 'random';
export const SORTS: Sort[] = ['name_asc', 'name_desc', 'newest', 'oldest', 'recent', 'most_chats', 'least_chats', 'most_tokens', 'least_tokens', 'favorites', 'random'];
export type TagState = 'include' | 'exclude';

export interface Tag { id: string; name: string; color: string; folder: 'none' | 'open' | 'closed'; position: number }

/** A row of the list: a character or a group. */
export interface Entity {
  kind: 'character' | 'group';
  id: string;
  name: string;
  favorite: boolean;
  avatar: string | null;
  data: any;
  tags: string[];
  uses: number;
  created_at: number;
  last_used_at: number | null;
}

/** What a card always costs (name, description, personality, scenario) and with its greeting and examples. */
export function cardTokens(name: string, d: CardData): { permanent: number; total: number } {
  const permanent = textTokens([name, d.description, d.personality, d.scenario].filter(Boolean).join('\n'));
  return { permanent, total: permanent + textTokens([d.first_mes, d.mes_example].filter(Boolean).join('\n')) };
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The search finds the name, a tag's name, the creator or the card's words. */
export function found(e: Entity, query: string, tagNames: Map<string, string>): boolean {
  const q = fold(query.trim());
  if (!q) return true;
  const hay = [e.name, ...e.tags.map(t => tagNames.get(t) ?? ''), e.data?.creator, e.data?.creator_notes, e.data?.description, e.data?.personality].filter(Boolean).join('\n');
  return q.split(/\s+/).every(word => fold(hay).includes(word));
}

/** Off → show only these → hide these → off. */
export const nextTagState = (s?: TagState): TagState | undefined => (s === undefined ? 'include' : s === 'include' ? 'exclude' : undefined);

export function tagged(e: Entity, filter: Record<string, TagState>): boolean {
  return Object.entries(filter).every(([tag, state]) => (state === 'include' ? e.tags.includes(tag) : !e.tags.includes(tag)));
}

/** A stable shuffle: the same seed, the same order. */
function seeded(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

export function sorted(list: Entity[], sort: Sort, seed = 1): Entity[] {
  const byName = (a: Entity, b: Entity) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  const tokens = (e: Entity) => (e.kind === 'character' ? cardTokens(e.name, e.data ?? {}).total : 0);
  const out = [...list];
  switch (sort) {
    case 'name_desc': return out.sort((a, b) => byName(b, a));
    case 'newest': return out.sort((a, b) => b.created_at - a.created_at || byName(a, b));
    case 'oldest': return out.sort((a, b) => a.created_at - b.created_at || byName(a, b));
    case 'recent': return out.sort((a, b) => (b.last_used_at ?? 0) - (a.last_used_at ?? 0) || byName(a, b));
    case 'most_chats': return out.sort((a, b) => b.uses - a.uses || byName(a, b));
    case 'least_chats': return out.sort((a, b) => a.uses - b.uses || byName(a, b));
    case 'most_tokens': return out.sort((a, b) => tokens(b) - tokens(a) || byName(a, b));
    case 'least_tokens': return out.sort((a, b) => tokens(a) - tokens(b) || byName(a, b));
    case 'favorites': return out.sort((a, b) => Number(b.favorite) - Number(a.favorite) || byName(a, b));
    case 'random': {
      const r = seeded(seed);
      return out.map(e => [r(), e] as const).sort((a, b) => a[0] - b[0]).map(([, e]) => e);
    }
    default: return out.sort(byName);
  }
}

export interface ListOptions {
  query: string;
  sort: Sort;
  seed?: number;
  favoritesOnly?: boolean;
  groupsOnly?: boolean;
  tags: Record<string, TagState>;
  /** The folder open now (a tag id), or null for the top of the list. */
  folder: string | null;
}

/** What the list shows: the folders (at the top level) and the rows. */
export function listView(all: Entity[], tags: Tag[], o: ListOptions): { folders: (Tag & { count: number })[]; rows: Entity[] } {
  const names = new Map(tags.map(t => [t.id, t.name]));
  const folderTags = tags.filter(t => t.folder !== 'none');
  const closed = new Set(folderTags.filter(t => t.folder === 'closed').map(t => t.id));
  const shown = all.filter(e =>
    (!o.favoritesOnly || e.favorite) && (!o.groupsOnly || e.kind === 'group') && tagged(e, o.tags) && found(e, o.query, names)
    && (o.folder ? e.tags.includes(o.folder) : !e.tags.some(t => closed.has(t))));
  const folders = o.folder ? [] : folderTags.map(t => ({ ...t, count: all.filter(e => e.tags.includes(t.id)).length }));
  return { folders, rows: sorted(shown, o.sort, o.seed) };
}
