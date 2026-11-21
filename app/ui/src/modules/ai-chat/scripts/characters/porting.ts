// Cards and lorebooks in and out of the library: a file (PNG, JSON, CharX,
// a lorebook), a link (vesper fetches it: the browser cannot read other
// sites), and the way back out (PNG with the card inside, JSON, a lorebook
// file). The browser does the formats (card.ts); the server keeps the result.
import { api, ApiError } from '../../../../api';
import { recall, remember } from '../../../../place';
import { bookFrom, cardFrom, cardFromCharx, cardFromPng, cardPng, cardUrl, cardV2, fromBase64, isPng, jsonKind, pngTexts, worldFile, zipEntries, type Book, type CardData, type Imported } from './card.ts';
import { chubPath, spriteLinks, spritesInZip, type SpriteLink, type SpriteSrc } from './sprites.ts';
import { fileUrl, initials, uploadPicture, type Library, type Rec, type World } from './useLibrary.ts';

const ZIP = [0x50, 0x4b, 0x03, 0x04];

/** A sprite to bring in: its emotion and how to get the picture. */
export interface Sprite { label: string; load: () => Promise<Blob> }
export interface Read { card?: Imported; book?: Book; picture?: Blob; sprites?: Sprite[]; backdrop?: Sprite }

type Files = Map<string, () => Promise<Uint8Array>>;
const loader = (src: SpriteSrc, files?: Files) => async (): Promise<Blob> => {
  if ('url' in src) return fetchVia(src.url);
  if ('b64' in src) return new Blob([Uint8Array.from(atob(src.b64), c => c.charCodeAt(0)) as BlobPart]);
  const read = files?.get(src.zip);
  if (!read) throw new Error('card.bad_zip');
  return new Blob([(await read()) as BlobPart]);
};
const spritesOf = (links: { emotions: SpriteLink[]; background?: SpriteSrc }, files?: Files): Pick<Read, 'sprites' | 'backdrop'> => ({
  sprites: links.emotions.map(l => ({ label: l.label, load: loader(l.src, files) })),
  backdrop: links.background && { label: 'background', load: loader(links.background, files) },
});

/** What a file holds: a card (with its picture), or a lorebook. */
export async function readFile(file: Blob, name = ''): Promise<Read> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isPng(bytes)) {
    const card = cardFromPng(bytes);
    if (!card) throw new Error('card.no_card');
    const texts = pngTexts(bytes);
    return { card, picture: file, ...spritesOf(spriteLinks(JSON.parse(fromBase64(texts.ccv3 ?? texts.chara)), texts)) };
  }
  const jpegZip = bytes[0] === 0xff && bytes[1] === 0xd8; // RisuRealm's CharX: a JPEG with the zip behind it
  if (ZIP.every((b, i) => bytes[i] === b) || jpegZip) {
    const { card, picture, raw, files } = await cardFromCharx(bytes);
    return { card, picture: picture ? new Blob([picture as BlobPart]) : undefined, ...spritesOf(spriteLinks(raw), files) };
  }
  let json: any;
  try { json = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Error('card.unreadable'); }
  if (json?.character?.spec) json = json.character; // Pygmalion's export
  const kind = jsonKind(json);
  if (kind === 'card') {
    const avatar = (json.data ?? json).avatar;
    const picture = typeof avatar === 'string' && /^https?:\/\//.test(avatar) ? await fetchVia(avatar).catch(() => undefined) : undefined;
    return { card: cardFrom(json), picture, ...spritesOf(spriteLinks(json)) };
  }
  if (kind === 'book') return { book: bookFrom(json, name.replace(/\.json$/i, '') || 'Lorebook') };
  throw new Error('card.unreadable');
}

/** A card from a link, through vesper (public addresses only). RisuRealm lets
 *  most cards out as CharX only (403 for the PNG). */
export async function fetchCard(url: string): Promise<Blob> {
  const card = cardUrl(url);
  if (!/realm\.risuai\.net\/api\/v1\/download\/png-v3\//.test(card)) return fetchVia(card);
  return fetchVia(card).catch(() => fetchVia(card.replace('/png-v3/', '/charx-v3/')));
}

/** Another site's file, through vesper (the browser cannot read other sites). */
export async function fetchVia(url: string): Promise<Blob> {
  const res = await fetch(`/api/ai-chat/fetch?url=${encodeURIComponent(url)}`);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(body?.error ?? 'backend.unreachable', body?.detail);
  }
  return res.blob();
}

async function makeWorld(lib: Library, book: Book): Promise<World> {
  const world = await lib.create('world', { name: book.name, data: { description: book.description ?? '', scan_depth: book.scan_depth ?? 4, budget: book.budget ?? 8000, recursive: Boolean(book.recursive) } });
  if (book.entries.length) await lib.addEntries(world.id, book.entries);
  return world as World;
}

/** Into the library: the lorebook first (the card points at it), the picture, the card. */
export async function keep(lib: Library, read: Read, source_url = ''): Promise<{ character?: Rec<CardData>; world?: World; sprites?: number }> {
  if (!read.card) return read.book ? { world: await makeWorld(lib, read.book) } : {};
  const world = read.card.book ? await makeWorld(lib, read.card.book) : undefined;
  const avatar = read.picture ? await uploadPicture(read.picture) : null;
  const effectiveUrl = source_url || inferChubUrl(read);
  const character = await lib.create<CardData>('character', {
    name: read.card.name, favorite: Boolean(read.card.favorite), avatar,
    data: { ...read.card.data, ...(world && { world: world.id }), ...(effectiveUrl && { source_url: effectiveUrl }) },
  });
  // A Chub card's picture may lack its pack: Chub's page has it. For file imports effectiveUrl is inferred from full_path.
  const more: Pick<Read, 'sprites' | 'backdrop'> = read.sprites?.length ? read : await chubSprites(effectiveUrl).catch(() => ({}));
  const backdrop = more.backdrop ?? read.backdrop ?? await siteScene(effectiveUrl);
  const sprites = await attachSprites(lib, character, more.sprites ?? [], backdrop).catch(() => 0);
  return { character, world, sprites };
}

/** A Wyvern or Pygmalion character's scene (its chat background), asked of the site. */
async function siteScene(url: string): Promise<Sprite | undefined> {
  if (!/wyvern\.chat\/characters\/|pygmalion\.chat\/character\//.test(url)) return undefined;
  const found = await api<{ images: { url: string; name: string }[] }>(`/ai-chat/gallery?url=${encodeURIComponent(url)}`).catch(() => null);
  const scene = found?.images.find(i => i.name === 'background');
  return scene && { label: 'background', load: () => fetchVia(scene.url) };
}

/** A Chub character's expression pack and background, from Chub's page of it.
 *  In Peru api.chub.ai is blocked by many ISPs (DNS or IP block) but avatars.charhub.io is reachable.
 *  So try api first, then fallback to the PNG card which contains the same expressions/assets.
 */
export async function chubSprites(url = ''): Promise<Pick<Read, 'sprites' | 'backdrop'>> {
  const path = chubPath(url);
  if (!path) return {};
  // 1) Try api.chub.ai (works outside PE, fast)
  try {
    const blob = await fetchVia(`https://api.chub.ai/api/characters/${path}?full=true`);
    const txt = await blob.text();
    const page = JSON.parse(txt);
    const def = (page as any)?.node?.definition ?? (page as any)?.definition ?? page;
    if (def) {
      const got = spritesOf(spriteLinks(def as any));
      if ((got.sprites?.length ?? 0) > 0 || got.backdrop) return got;
    }
  } catch {}
  // 2) Fallback: avatars.charhub.io chara_card_v2.png - not blocked, contains embedded CCv3 JSON
  try {
    const blob = await fetchVia(`https://avatars.charhub.io/avatars/${path}/chara_card_v2.png`);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (isPng(bytes)) {
      const texts = pngTexts(bytes);
      const b64 = (texts as any).ccv3 ?? (texts as any).chara;
      if (b64) {
        const json = JSON.parse(fromBase64(b64));
        return spritesOf(spriteLinks(json as any, texts as any));
      }
    }
  } catch {}
  return {};
}

function inferChubUrl(read: Read): string {
  const data: any = (read.card as any)?.data ?? {};
  const ext: any = data.extensions ?? {};
  const chub: any = ext.chub ?? {};
  // most Chub cards carry full_path like "creator/char-name"
  const fp = chub.full_path || chub.fullPath || chub.fullpath || data.full_path;
  if (fp) return `https://chub.ai/characters/${fp}`;
  // source_url is sometimes stored directly
  return data.source_url || '';
}

/** Sprites from where a card says they are (links on the web). */
export const fromLinks = (links: SpriteLink[]): Sprite[] => links.map(l => ({ label: l.label, load: loader(l.src) }));

/** A sprite pack (.zip of `joy.png`, `anger.png`…). */
export async function spritePack(zip: Blob): Promise<Sprite[]> {
  const files = zipEntries(new Uint8Array(await zip.arrayBuffer()));
  return spritesInZip([...files.keys()]).map(l => ({ label: l.label, load: loader(l.src, files) }));
}

/** The sprites into the person's files and onto the character (over the ones it has); how many came in. */
export async function attachSprites(lib: Library, rec: Rec<CardData>, sprites: Sprite[], backdrop?: Sprite): Promise<number> {
  const expressions: Record<string, string> = { ...(rec.data.expressions ?? {}) };
  const queue = [...sprites];
  let added = 0;
  // ponytail: 4 at a time, a pack is ~28 pictures; a failed one is skipped, the rest still come in.
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const id = await s.load().then(uploadPicture).catch(() => null);
      if (id) { expressions[s.label] = id; added++; }
    }
  }));
  const background = backdrop ? await backdrop.load().then(uploadPicture).catch(() => undefined) : undefined;
  if (added || background) await lib.save('character', rec.id, { data: { expressions, ...(background && { background }) } });
  return added;
}

/** A card's new version over the one kept (its chats and tags stay). */
export async function replace(lib: Library, rec: Rec<CardData>, read: Read) {
  if (!read.card) throw new Error('card.no_card');
  const world = read.card.book ? await makeWorld(lib, read.card.book) : undefined;
  const avatar = read.picture ? await uploadPicture(read.picture) : undefined;
  const data: Record<string, unknown> = { ...read.card.data, ...(world && { world: world.id }) };
  if (!data.depth_prompt) data.depth_prompt = null;
  return lib.save('character', rec.id, { name: read.card.name, ...(avatar && { avatar }), data });
}

export async function bookOf(lib: Library, worldId?: string): Promise<Book | undefined> {
  if (!worldId) return undefined;
  const w = await lib.world(worldId).catch(() => null);
  if (!w) return undefined;
  return { name: w.name, description: w.data.description, scan_depth: w.data.scan_depth, budget: w.data.budget, recursive: w.data.recursive, entries: (w.entries ?? []).map(e => e.data) };
}

export function download(blob: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name.replace(/[\\/:*?"<>|]+/g, '_');
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

async function toPngBytes(source: CanvasImageSource, w: number, h: number): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(source, 0, 0, w, h);
  const blob = await new Promise<Blob>((done, fail) => canvas.toBlob(b => (b ? done(b) : fail(new Error('card.no_picture'))), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

/** The card's picture as PNG bytes: its own, converted if need be, or a drawn one. */
async function pictureBytes(rec: Rec): Promise<Uint8Array> {
  if (rec.avatar) {
    const blob = await fetch(fileUrl(rec.avatar)).then(r => (r.ok ? r.blob() : null)).catch(() => null);
    if (blob) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (isPng(bytes)) return bytes;
      const bitmap = await createImageBitmap(blob);
      return toPngBytes(bitmap, bitmap.width, bitmap.height);
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 600;
  const g = canvas.getContext('2d')!;
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--vesper-accent').trim() || '#c2182a';
  g.fillStyle = accent;
  g.fillRect(0, 0, 400, 600);
  g.fillStyle = '#ffffff';
  g.font = 'bold 160px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(initials(rec.name), 200, 300);
  return toPngBytes(canvas, 400, 600);
}

export async function exportPng(lib: Library, rec: Rec<CardData>) {
  const png = cardPng(await pictureBytes(rec), rec.name, rec.data, rec.favorite, await bookOf(lib, rec.data.world));
  download(new Blob([png as BlobPart], { type: 'image/png' }), `${rec.name}.png`);
}

export async function exportJson(lib: Library, rec: Rec<CardData>) {
  const card = cardV2(rec.name, rec.data, rec.favorite, await bookOf(lib, rec.data.world));
  download(new Blob([JSON.stringify(card, null, 2)], { type: 'application/json' }), `${rec.name}.json`);
}

export async function exportWorld(lib: Library, worldId: string) {
  const book = await bookOf(lib, worldId);
  if (book) download(new Blob([JSON.stringify(worldFile(book), null, 2)], { type: 'application/json' }), `${book.name}.json`);
}

/** The Persona Hub that kept its personas in this browser only: what it had, as cards. */
export function legacyPersonas(): Imported[] {
  const list = recall<any[]>('personas.list', [], v => Array.isArray(v));
  return list.filter(p => p && typeof p.persona_name === 'string' && p.persona_name.trim()).map(p => ({
    name: p.persona_name.trim(),
    data: {
      description: [p.core_role && `Role: ${p.core_role}`, Array.isArray(p.capabilities) && p.capabilities.length && `Good at: ${p.capabilities.join(', ')}`].filter(Boolean).join('\n'),
      personality: Array.isArray(p.traits) ? p.traits.join(', ') : '',
      system_prompt: typeof p.system_prompt === 'string' ? `{{original}}\n\n${p.system_prompt}` : '',
      tools: true,
      tags: [...(p.traits ?? []), ...(p.capabilities ?? [])].filter((t: unknown) => typeof t === 'string'),
    },
    favorite: Boolean(p.pinned),
  }));
}

export const forgetLegacyPersonas = () => remember('personas.list', []);
