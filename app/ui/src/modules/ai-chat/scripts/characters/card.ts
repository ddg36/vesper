// Character cards in and out, the formats SillyTavern, Chub, JanitorAI and
// RisuAI share: a PNG with the card in a text chunk (`chara`: V2 JSON, `ccv3`:
// V3 JSON, both base64), the JSON alone (V1 flat, V2, V3), a CharX (a zip with
// card.json and its pictures). A card's lorebook (character_book) and
// SillyTavern's lorebook files map to vesper's worlds. Pure, no UI.
import type { Outfit } from './sprites.ts';

export type Role = 'system' | 'user' | 'assistant';

export interface AlbumPage { chat?: string | null; mode?: string | null; mood?: string | null; prompt: string; negative?: string; width?: number; height?: number; seed?: number; at: number }

/** A saved edit of the character's base picture (outfit, hair, lighting, etc.). */
export interface BaseVariation { file: string; prompt: string; parent?: string; transparent?: boolean; created_at: number; label?: string }
/** Where a sprite came from: base, prompt, seed, matte, custom instruction. */
export interface SpriteMeta { mode: string; base?: string; prompt?: string; set_prompt?: string; custom_prompt?: string; negative_prompt?: string; seed?: number; transparent?: boolean; parent?: string; outfit?: string; created_at: number }
/** Sprite studio settings: a general prompt inherited by expressions/base, the selected base variation, etc. */
export interface SpriteSettings { set_prompt?: string; apply_set_prompt_to?: 'base' | 'expressions' | 'both'; base_variation?: string; negative_prompt?: string; default_profile?: string }

export interface SpriteProfile { id: string; name: string; outfit?: string; base_variation?: string; set_prompt?: string; negative_prompt?: string; apply_set_prompt_to?: 'base' | 'expressions' | 'both'; expressions?: Record<string, string>; sprite_meta?: Record<string, SpriteMeta>; sprite_favorites?: Record<string, string[]>; base_variations?: Record<string, BaseVariation>; background?: string | null; created_at: number }

export interface CardData {
  description?: string; personality?: string; scenario?: string; first_mes?: string; mes_example?: string;
  alternate_greetings?: string[]; group_greetings?: string[];
  system_prompt?: string; post_history_instructions?: string;
  creator?: string; creator_notes?: string; character_version?: string; tags?: string[];
  depth_prompt?: { prompt: string; depth: number; role: Role };
  talkativeness?: number; tools?: boolean; tool_names?: string[]; world?: string; gallery?: string[];
  /** A page per picture drawn here (crate images.rs): where and how it was drawn. */
  album?: Record<string, AlbumPage>; source_url?: string;
  /** Sprites by emotion (file ids) and the scene behind them. */
  expressions?: Record<string, string>; background?: string;
  /** Picture prefixes of its own (SillyTavern's character-specific prompt prefix). */
  image_prompt?: { positive?: string; negative?: string };
  /** How its pictures are drawn: its art (none: its tags decide), its own checkpoint and workflow. */
  art?: 'anime' | 'photo' | 'none'; image_model?: string; workflow?: string;
  /** Named outfits (kimono, beach…): its portrait in each, the places that call for it, its own expressions ("joy@kimono"). */
  outfits?: Record<string, Outfit>;
  /** Sprite studio: general prompt inherited by expressions/base, saved base variations, per-sprite provenance, favorite candidates and saved prompt presets. */
  sprite_settings?: SpriteSettings; base_variations?: Record<string, BaseVariation>; sprite_meta?: Record<string, SpriteMeta>; sprite_favorites?: Record<string, string[]>; sprite_presets?: { name: string; prompt: string }[]; sprite_profiles?: SpriteProfile[];
  /** How much it thinks before it answers (Pi's level); a chat's own wins. */
  thinking?: string;
  sampling?: Partial<Record<'temperature' | 'top_p' | 'top_k' | 'min_p' | 'repeat_penalty' | 'presence_penalty' | 'frequency_penalty' | 'max_tokens', number>>;
  extensions?: Record<string, unknown>;
}

export interface EntryData {
  keys?: string[]; secondary_keys?: string[]; logic?: 'and_any' | 'and_all' | 'not_any' | 'not_all';
  content?: string; comment?: string; constant?: boolean; enabled?: boolean; case_sensitive?: boolean; whole_words?: boolean;
  position?: string; depth?: number; role?: Role; order?: number; probability?: number;
}

export interface Book { name: string; description?: string; scan_depth?: number; budget?: number; recursive?: boolean; entries: EntryData[] }

/** A card as vesper keeps it: its name, its data, its lorebook if it carries one. */
export interface Imported { name: string; data: CardData; favorite?: boolean; book?: Book }

// ── PNG text chunks ──────────────────────────────────────────────────────────
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export const isPng = (b: Uint8Array) => SIGNATURE.every((x, i) => b[i] === x);

type Chunk = { type: string; data: Uint8Array };

function chunksOf(png: Uint8Array): Chunk[] {
  if (!isPng(png)) throw new Error('card.not_png');
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const out: Chunk[] = [];
  for (let at = 8; at + 12 <= png.length;) {
    const size = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    out.push({ type, data: png.subarray(at + 8, at + 8 + size) });
    at += 12 + size;
    if (type === 'IEND') break;
  }
  return out;
}

const latin1 = (b: Uint8Array) => Array.from(b, c => String.fromCharCode(c)).join('');

/** The PNG's tEXt (and uncompressed iTXt) chunks: keyword → text. */
export function pngTexts(png: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { type, data } of chunksOf(png)) {
    const zero = data.indexOf(0);
    if (zero < 0) continue;
    const key = latin1(data.subarray(0, zero));
    if (type === 'tEXt') out[key] = latin1(data.subarray(zero + 1));
    else if (type === 'iTXt' && data[zero + 1] === 0) {
      // keyword \0 compressed method \0 language \0 translated \0 text (UTF-8)
      let at = zero + 3;
      for (let skip = 0; skip < 2; skip++) at = data.indexOf(0, at) + 1;
      out[key] = new TextDecoder().decode(data.subarray(at));
    }
  }
  return out;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** The PNG with these tEXt chunks (any old ones by the same keywords go), before IEND. */
export function withPngTexts(png: Uint8Array, texts: Record<string, string>): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array(SIGNATURE)];
  for (const c of chunksOf(png)) {
    if (c.type === 'IEND') {
      for (const [key, text] of Object.entries(texts)) parts.push(chunk('tEXt', Uint8Array.from(`${key}\0${text}`, ch => ch.charCodeAt(0) & 0xff)));
    }
    if ((c.type === 'tEXt' || c.type === 'iTXt') && Object.keys(texts).includes(latin1(c.data.subarray(0, c.data.indexOf(0))))) continue;
    parts.push(chunk(c.type, c.data));
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromBase64(b64: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(b64.trim()), c => c.charCodeAt(0)));
}

// ── Card JSON (V1 / V2 / V3) ─────────────────────────────────────────────────
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const strs = (v: unknown) => (Array.isArray(v) ? v.filter(x => typeof x === 'string') as string[] : []);
const ROLES: Role[] = ['system', 'user', 'assistant'];
const POSITIONS = ['before_char', 'after_char', 'before_an', 'after_an', 'at_depth', 'before_examples', 'after_examples'];
const LOGICS = ['and_any', 'not_all', 'not_any', 'and_all'] as const;
/** Fields of a card vesper reads itself; the rest stays in `extensions`. */
const KNOWN = ['name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example', 'alternate_greetings', 'group_only_greetings', 'system_prompt',
  'post_history_instructions', 'creator', 'creator_notes', 'character_version', 'tags', 'extensions', 'character_book', 'avatar', 'spec', 'spec_version', 'data'];
const OWN_EXTENSIONS = ['talkativeness', 'fav', 'world', 'depth_prompt'];

const clampNum = (v: unknown, lo: number, hi: number, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

/** One lorebook entry of a card (V2 spec + SillyTavern's extensions) or of a
 *  SillyTavern lorebook file (`key`, `keysecondary`, `order`, numeric position). */
export function entryFrom(e: any): EntryData {
  const x = e?.extensions ?? {};
  const pos = x.position ?? e?.position;
  const position = typeof pos === 'number' ? POSITIONS[pos] ?? 'after_char' : POSITIONS.includes(pos) ? pos : 'after_char';
  const logic = e?.selectiveLogic ?? x.selectiveLogic;
  const role = x.role ?? e?.role;
  const useProbability = x.useProbability ?? e?.useProbability;
  return {
    keys: strs(e?.keys ?? e?.key),
    secondary_keys: strs(e?.secondary_keys ?? e?.keysecondary),
    logic: typeof logic === 'number' ? LOGICS[logic] ?? 'and_any' : 'and_any',
    content: str(e?.content),
    comment: str(e?.comment ?? e?.name).slice(0, 500),
    constant: Boolean(e?.constant),
    enabled: e?.disable !== undefined ? !e.disable : e?.enabled !== false,
    case_sensitive: Boolean(e?.case_sensitive ?? x.case_sensitive ?? e?.caseSensitive),
    whole_words: (x.match_whole_words ?? e?.matchWholeWords) !== false,
    position,
    depth: clampNum(x.depth ?? e?.depth, 0, 999, 4),
    role: typeof role === 'number' ? ROLES[role] ?? 'system' : ROLES.includes(role) ? role : 'system',
    order: clampNum(e?.insertion_order ?? e?.order, -100000, 100000, 100),
    probability: useProbability === false ? 100 : clampNum(x.probability ?? e?.probability, 0, 100, 100),
  };
}

/** A card's lorebook, or a SillyTavern lorebook file ({entries: {0: …}} or a list). */
export function bookFrom(b: any, fallbackName: string): Book | undefined {
  if (!b || typeof b !== 'object' || !b.entries) return undefined;
  const list = Array.isArray(b.entries) ? b.entries : Object.values(b.entries);
  return {
    name: str(b.name) || fallbackName,
    description: str(b.description),
    scan_depth: b.scan_depth !== undefined ? clampNum(b.scan_depth, 0, 100, 4) : undefined,
    budget: b.token_budget !== undefined ? clampNum(Number(b.token_budget) * 4, 0, 400000, 8000) : undefined,
    recursive: b.recursive_scanning !== undefined ? Boolean(b.recursive_scanning) : undefined,
    entries: list.map(entryFrom).filter((e: EntryData) => e.content || e.keys?.length),
  };
}

/** Any card JSON (V1 flat, V2, V3) as vesper keeps it. */
export function cardFrom(json: any): Imported {
  const isSpec = json?.spec === 'chara_card_v2' || json?.spec === 'chara_card_v3';
  const d = isSpec && json.data ? json.data : json;
  const name = str(d?.name || json?.name).trim();
  if (!name) throw new Error('card.no_name');
  const x = { ...(d?.extensions ?? {}) } as Record<string, any>;
  const dp = x.depth_prompt;
  const extras = Object.fromEntries(Object.entries(d ?? {}).filter(([k]) => !KNOWN.includes(k)));
  const extensions = { ...Object.fromEntries(Object.entries(x).filter(([k]) => !OWN_EXTENSIONS.includes(k))), ...(Object.keys(extras).length ? { card_extras: extras } : {}) };
  const data: CardData = {
    description: str(d.description), personality: str(d.personality), scenario: str(d.scenario),
    first_mes: str(d.first_mes), mes_example: str(d.mes_example),
    alternate_greetings: strs(d.alternate_greetings), group_greetings: strs(d.group_only_greetings),
    system_prompt: str(d.system_prompt), post_history_instructions: str(d.post_history_instructions),
    creator: str(d.creator), creator_notes: str(d.creator_notes || json?.creatorcomment), character_version: str(d.character_version),
    tags: strs(d.tags).map(t => t.trim()).filter(Boolean).slice(0, 100),
    talkativeness: clampNum(x.talkativeness ?? json?.talkativeness, 0, 1, 0.5),
    extensions,
  };
  if (dp?.prompt) data.depth_prompt = { prompt: str(dp.prompt), depth: clampNum(dp.depth, 0, 999, 4), role: ROLES.includes(dp.role) ? dp.role : 'system' };
  const book = bookFrom(d.character_book, `${name}'s lore`);
  return { name, data, favorite: Boolean(x.fav ?? json?.fav), ...(book && book.entries.length ? { book } : {}) };
}

/** What a JSON file holds: a card, a lorebook, or neither. */
export function jsonKind(json: any): 'card' | 'book' | null {
  if (json?.spec === 'chara_card_v2' || json?.spec === 'chara_card_v3') return 'card';
  if (json && typeof json === 'object' && typeof json.name === 'string' && ('first_mes' in json || 'description' in json || 'char_persona' in json)) return 'card';
  if (json?.entries && typeof json.entries === 'object') return 'book';
  return null;
}

/** The card a PNG carries (V3 preferred), or null for a plain picture. */
export function cardFromPng(png: Uint8Array): Imported | null {
  const texts = pngTexts(png);
  const raw = texts.ccv3 ?? texts.chara;
  if (!raw) return null;
  return cardFrom(JSON.parse(fromBase64(raw)));
}

/** A lorebook as a card carries it (V2 spec, with SillyTavern's extensions). */
export function characterBook(book: Book) {
  return {
    name: book.name, description: book.description ?? '', scan_depth: book.scan_depth ?? 4, token_budget: Math.round((book.budget ?? 8000) / 4),
    recursive_scanning: Boolean(book.recursive), extensions: {},
    entries: book.entries.map((e, i) => ({
      id: i, keys: e.keys ?? [], secondary_keys: e.secondary_keys ?? [], comment: e.comment ?? '', content: e.content ?? '',
      constant: Boolean(e.constant), selective: (e.secondary_keys ?? []).length > 0, insertion_order: e.order ?? 100, enabled: e.enabled !== false,
      position: e.position === 'before_char' ? 'before_char' : 'after_char', case_sensitive: Boolean(e.case_sensitive),
      extensions: {
        position: Math.max(0, POSITIONS.indexOf(e.position ?? 'after_char')), depth: e.depth ?? 4, role: Math.max(0, ROLES.indexOf(e.role ?? 'system')),
        probability: e.probability ?? 100, useProbability: true, selectiveLogic: Math.max(0, LOGICS.indexOf((e.logic ?? 'and_any') as any)),
        match_whole_words: e.whole_words !== false, case_sensitive: Boolean(e.case_sensitive),
      },
    })),
  };
}

/** A lorebook as a SillyTavern lorebook file. */
export function worldFile(book: Book) {
  return {
    name: book.name,
    entries: Object.fromEntries(book.entries.map((e, i) => [i, {
      uid: i, key: e.keys ?? [], keysecondary: e.secondary_keys ?? [], comment: e.comment ?? '', content: e.content ?? '',
      constant: Boolean(e.constant), selective: (e.secondary_keys ?? []).length > 0, selectiveLogic: Math.max(0, LOGICS.indexOf((e.logic ?? 'and_any') as any)),
      order: e.order ?? 100, position: Math.max(0, POSITIONS.indexOf(e.position ?? 'after_char')), disable: e.enabled === false,
      probability: e.probability ?? 100, useProbability: true, depth: e.depth ?? 4, role: Math.max(0, ROLES.indexOf(e.role ?? 'system')),
      caseSensitive: Boolean(e.case_sensitive), matchWholeWords: e.whole_words !== false,
    }])),
  };
}

/** The card as a V2 JSON (what every site reads), with its lorebook. */
export function cardV2(name: string, data: CardData, favorite = false, book?: Book) {
  const { card_extras, ...extensions } = (data.extensions ?? {}) as Record<string, any>;
  const body = {
    name, description: data.description ?? '', personality: data.personality ?? '', scenario: data.scenario ?? '',
    first_mes: data.first_mes ?? '', mes_example: data.mes_example ?? '', creator_notes: data.creator_notes ?? '',
    system_prompt: data.system_prompt ?? '', post_history_instructions: data.post_history_instructions ?? '',
    alternate_greetings: data.alternate_greetings ?? [], tags: data.tags ?? [], creator: data.creator ?? '', character_version: data.character_version ?? '',
    extensions: { ...extensions, talkativeness: String(data.talkativeness ?? 0.5), fav: favorite, ...(data.depth_prompt ? { depth_prompt: data.depth_prompt } : {}) },
    ...(book && book.entries.length ? { character_book: characterBook(book) } : {}),
  };
  // SillyTavern's own export repeats the V1 fields at the top for old readers.
  return { ...pick(body, ['name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example']), spec: 'chara_card_v2', spec_version: '2.0', data: body };
}

/** The card as a V3 JSON (adds group-only greetings and what V3 carried in). */
export function cardV3(name: string, data: CardData, favorite = false, book?: Book) {
  const v2 = cardV2(name, data, favorite, book).data;
  const extras = ((data.extensions ?? {}) as any).card_extras ?? {};
  return { spec: 'chara_card_v3', spec_version: '3.0', data: { ...extras, ...v2, group_only_greetings: data.group_greetings ?? [] } };
}

function pick<T extends object>(o: T, keys: (keyof T)[]) {
  return Object.fromEntries(keys.map(k => [k, o[k]]));
}

/** The picture with the card inside (both V2 and V3 chunks). */
export function cardPng(png: Uint8Array, name: string, data: CardData, favorite = false, book?: Book): Uint8Array {
  return withPngTexts(png, { chara: toBase64(JSON.stringify(cardV2(name, data, favorite, book))), ccv3: toBase64(JSON.stringify(cardV3(name, data, favorite, book))) });
}

// ── CharX (a zip) ────────────────────────────────────────────────────────────
/** The files of a zip, by name, unpacked on demand (stored or deflate). The zip
 *  may come after other bytes (RisuRealm's CharX is a JPEG with the zip behind it). */
export function zipEntries(zip: Uint8Array): Map<string, () => Promise<Uint8Array>> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('card.bad_zip');
  const count = view.getUint16(end + 10, true);
  const base = Math.max(0, end - view.getUint32(end + 12, true) - view.getUint32(end + 16, true));
  let at = base + view.getUint32(end + 16, true);
  const files = new Map<string, () => Promise<Uint8Array>>();
  for (let i = 0; i < count && view.getUint32(at, true) === 0x02014b50; i++) {
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true), extraLen = view.getUint16(at + 30, true), commentLen = view.getUint16(at + 32, true);
    const local = base + view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLen));
    files.set(name, async () => {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const raw = zip.subarray(start, start + size);
      if (method === 0) return raw;
      const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

/** A CharX: its card and its main picture (the `icon` asset), if any. */
export async function cardFromCharx(zip: Uint8Array): Promise<{ card: Imported; picture: Uint8Array | null; raw: any; files: Map<string, () => Promise<Uint8Array>> }> {
  const files = zipEntries(zip);
  const json = files.get('card.json');
  if (!json) throw new Error('card.bad_charx');
  const raw = JSON.parse(new TextDecoder().decode(await json()));
  const card = cardFrom(raw);
  const assets: any[] = raw?.data?.assets ?? [];
  const icon = assets.find(a => a?.type === 'icon' && a?.name === 'main') ?? assets.find(a => a?.type === 'icon');
  const path = typeof icon?.uri === 'string' && icon.uri.startsWith('embeded://') ? icon.uri.slice('embeded://'.length) : null;
  const read = path ? files.get(path) : undefined;
  return { card, picture: read ? await read() : null, raw, files };
}

/** A card site's page link → the link of the card itself. */
export function cardUrl(url: string): string {
 const u = url.trim();
 const chub = /(?:chub\.ai|characterhub\.org)\/characters\/([^/?#]+\/[^/?#]+)/i.exec(u);
 if (chub) return `https://avatars.charhub.io/avatars/${chub[1]}/chara_card_v2.png`;
 const risu = /realm\.risuai\.net\/character\/([\w-]+)/i.exec(u);
 if (risu) return `https://realm.risuai.net/api/v1/download/png-v3/${risu[1]}?non_commercial=true`;
 const tavern = /character-tavern\.com\/character\/([^/?#]+\/[^/?#]+)/i.exec(u);
 if (tavern) return `https://cards.character-tavern.com/${tavern[1]}.png?action=download`;
 const pyg = /pygmalion\.chat\/character\/([\w-]+)/i.exec(u);
 if (pyg) return `https://server.pygmalion.chat/api/export/character/${pyg[1]}/v2`;
 const wyvern = /wyvern\.chat\/characters\/([\w-]+)/i.exec(u);
 if (wyvern) return `https://api.wyvern.chat/characters/${wyvern[1]}`;
 return u;
}


/** {{char}} / {{user}} (and the old <BOT> / <USER> / <CHAR>) as the reader will see them. */
export function resolveMacros(text: string, char: string, user: string): string {
  return text.replace(/\{\{\s*char\s*\}\}|<bot>|<char>/gi, char).replace(/\{\{\s*user\s*\}\}|<user>/gi, user);
}

/** Embedded tags the person already has (by name, any case) and the new ones. */
export function splitTags(embedded: string[], existing: { name: string }[]) {
  const known = new Map(existing.map(t => [t.name.toLowerCase(), t.name]));
  const unique = [...new Set(embedded.map(t => t.trim()).filter(Boolean))];
  return { existing: unique.filter(t => known.has(t.toLowerCase())).map(t => known.get(t.toLowerCase())!), fresh: unique.filter(t => !known.has(t.toLowerCase())) };
}

/** A chat as SillyTavern's .jsonl: its header, then one line per message. */
export function chatToSt(lines: { name: string; isUser: boolean; text: string; at?: number }[], user: string, character: string, now = Date.now()): string {
  const date = (ms?: number) => new Date(ms ?? now).toISOString();
  return [
    { user_name: user, character_name: character, create_date: date(lines[0]?.at), chat_metadata: {} },
    ...lines.map(l => ({ name: l.name, is_user: l.isUser, is_system: false, send_date: date(l.at), mes: l.text, extra: {} })),
  ].map(x => JSON.stringify(x)).join('\n') + '\n';
}

export const chatToText = (lines: { name: string; text: string }[]) => lines.map(l => `${l.name}: ${l.text}`).join('\n\n') + '\n';

/** A character's text as a persona's: {{char}} and {{user}} trade places (the card spoke of itself as {{char}}). */
export const swapSides = (text: string) => text.replace(/\{\{\s*(char|user)\s*\}\}/gi, (_, who: string) => (who.toLowerCase() === 'char' ? '{{user}}' : '{{char}}'));
