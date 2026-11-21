// The person's characters, groups, personas, lorebooks, tags and defaults
// (/api/ai-chat/…): kept on the server, changed here first so typing never
// waits, reloaded when another device changes them (characters_changed).
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, upload } from '../../../../api';
import { onEvent } from '../../../../events';
import type { CardData, EntryData } from './card.ts';
import type { Tag } from './filters.ts';

export type Kind = 'character' | 'group' | 'persona' | 'world';
export const BASE: Record<Kind, string> = { character: 'characters', group: 'groups', persona: 'personas', world: 'worlds' };

export interface Rec<D = any> {
  id: string;
  name: string;
  favorite: boolean;
  avatar: string | null;
  data: D;
  created_at: number;
  updated_at: number;
  last_used_at: number | null;
  /** Chats with it; a world: its entries. */
  uses: number;
  tags: string[];
}

export interface GroupData {
  members?: { id: string; muted: boolean }[];
  strategy?: 'manual' | 'natural' | 'list' | 'pooled';
  card_mode?: 'swap' | 'join_include_muted' | 'join_exclude_muted';
  join_prefix?: string; join_suffix?: string;
  allow_self?: boolean; auto_mode?: boolean; auto_delay?: number;
  description?: string; world?: string;
  /** Each member its own Pi (separate minds). */
  minds?: boolean;
}
export interface PersonaData {
  /** Shown in the list, never in the prompt. */
  title?: string;
  description?: string; position?: 'in_prompt' | 'top_an' | 'bottom_an' | 'at_depth' | 'none'; depth?: number; role?: string;
  /** Characters and groups it is locked to. */
  links?: string[];
}
export interface WorldData { description?: string; scan_depth?: number; budget?: number; recursive?: boolean }
export interface Entry { id: string; position: number; data: EntryData; created_at: number; updated_at: number }
export type World = Rec<WorldData> & { entries?: Entry[] };

export interface Note { text: string; position: 'after_scenario' | 'in_chat'; depth: number; frequency: number; role: string }
export interface Settings {
  main_prompt: string; post_history: string; group_nudge: string; note: Note;
  bank: { chunk_size: number; overlap: number; retrieve: number; query_messages: number; template: string; position: 'in_prompt' | 'in_chat'; depth: number; boundary: string };
  tags_import: 'ask' | 'all' | 'existing' | 'none'; hotswap: boolean;
  /** 'auto': the language the person writes in; 'off': nothing said; else a language's name. */
  language: string;
  persona_multi: boolean; persona_autolock: boolean;
  /** reader: how a sprite's emotion is read (the reply's words, or a local model). */
  vn: { style: 'off' | 'stage' | 'classic'; focus: boolean; letterbox: boolean; reader: 'words' | 'model'; blips: boolean; music: boolean; choices: boolean };
  /** Pictures (crate characters/images.rs). */
  images: ImageSettings;
}

/** A character's routine: at `at` (HH:MM), vesper tells it `text`; `last` the day it last ran. */
export interface Routine { at: string; text: string; last?: string; off?: boolean }

export interface Binding {
  chat_id: string; character_id: string | null; group_id: string | null; persona_id: string | null; world_id: string | null;
  data: {
    scenario?: string; greeting?: number; note?: Partial<Note>; language?: string;
    /** The visual novel's memory: each reply's feeling (entry id → emotion), the latest, where it is, its chapter, kept moments, painted places. */
    felt?: Record<string, string>; mood?: string; place?: string; chapter?: number; chapter_at?: string;
    memories?: Record<string, Memory>; scenes?: Record<string, string>;
    /** Separate minds: member → its own chat. */
    minds?: Record<string, string>;
    /** Episodes watched (the minds on their own). */
    episode?: number;
    /** What a one-character chat's character is after (life mode), read in its prompt. */
    goal?: string;
    /** Work mode: the character keeps Pi's tools in this chat. */
    work?: boolean;
    /** Its pictures' own settings (how far they go, who writes them, its checkpoint and style). */
    images?: ChatImages;
    /** The outfit each character wears here (character → outfit name; "default": its own clothes). */
    outfits?: Record<string, string>;
    /** The sprite profile each character uses in this chat (character -> profile id). */
    profiles?: Record<string, string>;
    /** The scene as the director last read it: the time of day, what each one wears (character → words). */
    time?: string;
    wearing?: Record<string, string>;
    /** Its routines here: id → what to do at what hour (this machine's time), once a day. */
    routines?: Record<string, Routine>;
  };
  updated_at: number;
}

export interface ImageStyle { name: string; prefix: string; negative: string; explicit?: string; suggestive?: string }
/** A chat's own picture settings (crate fields.rs CHAT_IMAGES), over the person's. */
export interface ChatImages { nsfw_ceiling?: 'safe' | 'suggestive' | 'explicit' | null; writer?: 'writer' | 'tool' | 'character' | null; comfy_model?: string | null; style?: string | null }
export interface ImageSettings {
  engine: 'comfyui' | 'workflow' | 'a1111' | 'pollinations'; comfy_model: string; workflow: string; workflows?: Partial<Record<string, string>>; models?: Partial<Record<string, string>>; art_models?: Partial<Record<'anime' | 'photo', string>>; profiles?: Record<string, Partial<ImageSettings>>; check_likeness?: boolean; samples?: Record<string, string>; nsfw_ceiling?: string; custom: { find: string; replace: string }[];
  a1111_url: string; pollinations_key?: string; prefix: string; negative: string; styles: ImageStyle[]; style: string;
  steps: number; cfg: number; sampler: string; scheduler: string; seed: number; width?: number; height?: number;
  in_prompt: 'text' | 'hidden'; edit_before: boolean; interactive: boolean; auto_scene: boolean; extend_free?: boolean;
  auto_every: number; auto_mode: 'last' | 'scene' | 'you' | 'face' | 'background' | 'auto'; auto_selfie: boolean;
  /** Pictures on their own, at most this many an hour (0: no budget): ComfyUI leaves the model its memory. */
  auto_per_hour?: number; writer?: 'writer' | 'tool' | 'character'; auto_on_change?: boolean; likeness?: boolean;
  /** Sexual pictures, of adults only (the studio, and the chat's modes): off until turned on. */
  nsfw?: boolean;
  /** Sprites: after a picture is drawn or edited, run a local matte (rembg) and keep it as a transparent PNG. */
  transparent_sprites?: boolean;
  /** The matte's model and provider. CPU + isnet-anime is the safe default: it does not fight llama.cpp for VRAM. */
  bg_removal_model?: string;
  bg_removal_provider?: 'CPU' | 'CUDA' | 'ROCM' | 'DirectML' | 'OpenVINO' | 'CoreML' | 'Tensorrt' | 'Azure';
  caption: { prompt: string; template: string; auto: boolean; edit: boolean; replace: boolean; model: string };
}

export interface Memory { emotion: string; character: string; name: string; line: string; sprite: string | null; at: number }

export const fileUrl = (id?: string | null) => (id ? `/api/scratchpad/files/${id}` : '');
export const uploadPicture = (blob: Blob) => upload<{ id: string }>('/ai-chat/avatar/files', blob).then(f => f.id);
export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('') || '?';

export function useLibrary() {
  const [characters, setCharacters] = useState<Rec<CardData>[] | null>(null);
  const [groups, setGroups] = useState<Rec<GroupData>[]>([]);
  const [personas, setPersonas] = useState<Rec<PersonaData>[]>([]);
  const [worlds, setWorlds] = useState<World[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [settings, setSettingsState] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fail = (e: any) => { setError(e?.code ?? String(e)); throw e; };
  const setters: Record<Kind, (f: (l: any[]) => any[]) => void> = { character: setCharacters as any, group: setGroups as any, persona: setPersonas as any, world: setWorlds as any };

  const load = (kind: Kind) => api<Rec[]>(`/ai-chat/${BASE[kind]}`).then(list => setters[kind](() => list));
  const reload = () => Promise.all([
    load('character'), load('group'), load('persona'), load('world'),
    api<Tag[]>('/ai-chat/tags').then(setTags), api<Settings>('/ai-chat/roleplay').then(setSettingsState),
  ]).then(() => setError(null), e => setError(e?.code ?? String(e)));
  // Several changes in a row (an import with its lorebook) reload once.
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    reload();
    const off = onEvent(e => {
      if (e.type !== 'characters_changed' && e.type !== 'open') return;
      clearTimeout(timer.current);
      timer.current = setTimeout(reload, 250);
    });
    return () => { off(); clearTimeout(timer.current); };
  }, []);

  const put = (kind: Kind, rec: Rec) => setters[kind](l => (l.some(x => x.id === rec.id) ? l.map(x => (x.id === rec.id ? { ...x, ...rec } : x)) : [rec, ...l]));

  return {
    characters, groups, personas, worlds, tags, settings, error, reload,
    byId: (kind: Kind, id: string | null | undefined) => (id ? ({ character: characters ?? [], group: groups, persona: personas, world: worlds }[kind] as Rec[]).find(r => r.id === id) : undefined),
    create: async <D>(kind: Kind, body: { name: string; favorite?: boolean; avatar?: string | null; data?: D }) => {
      const rec = await api<Rec<D>>(`/ai-chat/${BASE[kind]}`, body).catch(fail);
      put(kind, rec);
      return rec;
    },
    /** `data` merges (null removes a field). */
    save: (kind: Kind, id: string, patch: { name?: string; favorite?: boolean; avatar?: string | null; data?: Record<string, unknown> }) => {
      setters[kind](l => l.map(x => (x.id === id ? { ...x, ...patch, data: patch.data ? { ...x.data, ...patch.data } : x.data } : x)));
      if (kind === 'persona' && patch.favorite) setPersonas(l => l.map(p => ({ ...p, favorite: p.id === id })));
      return api<Rec>(`/ai-chat/${BASE[kind]}/${id}`, patch, 'PATCH').then(rec => { put(kind, rec); setError(null); return rec; }, e => { load(kind); return fail(e); });
    },
    remove: (kind: Kind, id: string) => api(`/ai-chat/${BASE[kind]}/${id}`, undefined, 'DELETE').then(() => setters[kind](l => l.filter(x => x.id !== id)), fail),
    duplicate: (kind: Kind, id: string) => api<Rec>(`/ai-chat/${BASE[kind]}/${id}/duplicate`, {}).then(rec => { put(kind, rec); return rec; }, fail),
    /** A new chat with a character or a group (the chat list hears chats_changed). */
    startChat: (kind: 'character' | 'group', id: string) => api<{ id: string }>(`/ai-chat/${BASE[kind]}/${id}/chat`, {}).catch(fail),
    world: (id: string) => api<World>(`/ai-chat/worlds/${id}`),
    addEntries: (worldId: string, entries: EntryData[]) => api<Entry[]>(`/ai-chat/worlds/${worldId}/entries`, { entries }).catch(fail),
    saveEntry: (worldId: string, entryId: string, data: Partial<EntryData>) => api(`/ai-chat/worlds/${worldId}/entries/${entryId}`, { data }, 'PATCH').catch(fail),
    removeEntry: (worldId: string, entryId: string) => api(`/ai-chat/worlds/${worldId}/entries/${entryId}`, undefined, 'DELETE').catch(fail),
    orderEntries: (worldId: string, ids: string[]) => api(`/ai-chat/worlds/${worldId}/order`, { ids }, 'PUT').catch(fail),
    /** The tag by that name (found or made). */
    tag: (name: string, color = '', folder: Tag['folder'] = 'none') => api<Tag>('/ai-chat/tags', { name, color, folder }).then(t => { setTags(l => (l.some(x => x.id === t.id) ? l : [...l, t])); return t; }, fail),
    saveTag: (id: string, patch: Partial<Pick<Tag, 'name' | 'color' | 'folder'>>) => {
      setTags(l => l.map(t => (t.id === id ? { ...t, ...patch } : t)));
      return api<Tag>(`/ai-chat/tags/${id}`, patch, 'PATCH').catch(e => { reload(); return fail(e); });
    },
    removeTag: (id: string) => api(`/ai-chat/tags/${id}`, undefined, 'DELETE').then(() => setTags(l => l.filter(t => t.id !== id)), fail),
    orderTags: (ids: string[]) => {
      setTags(l => ids.map((id, i) => ({ ...l.find(t => t.id === id)!, position: i })).filter(t => t.id));
      return api('/ai-chat/tag-order', { ids }, 'PUT').catch(fail);
    },
    /** Bulk tagging: add / remove these tags on these, or clear every tag off them. */
    link: (action: 'add' | 'remove' | 'clear', tags: string[], characters: string[], groups: string[] = []) =>
      api('/ai-chat/tag-links', { action, tags, characters, groups }).then(() => Promise.all([load('character'), load('group')]), fail),
    restoreTags: (backup: { tags: unknown[]; links: unknown[] }) => api<Tag[]>('/ai-chat/tag-restore', backup).then(t => { setTags(t); return Promise.all([load('character'), load('group')]); }, fail),
    setSettings: (patch: Record<string, unknown>) => api<Settings>('/ai-chat/roleplay', patch, 'PUT').then(s => { setSettingsState(s); return s; }, fail),
  };
}

export type Library = ReturnType<typeof useLibrary>;
