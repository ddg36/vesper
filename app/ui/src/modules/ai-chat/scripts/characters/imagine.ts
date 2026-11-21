// Pictures in a chat (crate characters/images.rs draws them): a mode's prompt
// written from the chat, drawn by the person's engine, shown in the chat as a
// picture message (its swipes: the same prompt drawn again); a request in the
// person's words ("send me a picture of…", "mándame una foto tuya") answered
// with a picture (SillyTavern's interactive mode); a picture described; the
// pictures the chat makes as it goes on; a character's album, day by day.
export type Mode = 'you' | 'face' | 'me' | 'scene' | 'last' | 'raw_last' | 'background' | 'free';
export const MODES: Mode[] = ['you', 'face', 'me', 'scene', 'last', 'raw_last', 'background', 'free'];

export interface Prompt { mode: Mode; prompt: string; negative: string; width: number; height: number; seed?: number; rating?: string; sources?: PromptSource[] }
/** Where a prompt's words came from (crate images.rs `sources`): a style, the person's prefix, the card, the writer. */
export interface PromptSource { from: 'style' | 'prefix' | 'card' | 'writer'; name?: string | null; words: string }

/** A chat's own picture settings over the person's (crate images.rs `for_chat`): a "safe" ceiling is NSFW off there. */
export function forChat<S extends Record<string, any>>(s: S | undefined, own: object | undefined): S | undefined {
  if (!s) return s;
  const merged: Record<string, any> = { ...s };
  for (const [k, v] of Object.entries(own ?? {})) if (v != null && v !== '') merged[k] = v;
  if (merged.nsfw_ceiling === 'safe') merged.nsfw = false;
  return merged as S;
}

export interface Family { family: string; prefix: string; negative: string; explicit?: string; suggestive?: string }
/** A checkpoint's family by its file name, the words it draws best with, and its own rating words (a style to add). */
const FAMILIES: (Family & { test: RegExp })[] = [
  { family: 'Pony', test: /pony/i, prefix: 'score_9, score_8_up, score_7_up, source_anime', negative: 'score_6, score_5, score_4, source_pony, source_furry', explicit: 'rating_explicit', suggestive: 'rating_questionable' },
  { family: 'Illustrious', test: /illustrious|noob|wai|nova/i, prefix: 'masterpiece, best quality, amazing quality, very aesthetic', negative: 'worst quality, low quality, bad anatomy, watermark', explicit: 'nsfw, explicit', suggestive: 'sensitive' },
  { family: 'Flux', test: /flux/i, prefix: '', negative: '' },
  { family: 'SDXL', test: /sdxl|xl/i, prefix: 'high quality, detailed', negative: 'low quality, blurry' },
];
export function familyOf(model: string): Family | null {
  const f = FAMILIES.find(x => x.test.test(model));
  if (!f) return null;
  const { test: _, ...family } = f;
  return family;
}

/** Why the last reply got (or did not get) a picture on its own: its key, read by the 📸 chip. */
let autoWhy = '';
const whyReaders = new Set<(why: string) => void>();
export const setAutoWhy = (why: string) => { autoWhy = why; whyReaders.forEach(r => r(why)); };
export const onAutoWhy = (read: (why: string) => void) => { whyReaders.add(read); read(autoWhy); return () => { whyReaders.delete(read); }; };

/** A scene as the pictures see it: a new one is another place, chapter, or a strong feeling. */
export const sceneKey = (place: string, chapter: string | number | null | undefined, strongFeeling: string) => `${place.trim().toLowerCase()}|${chapter ?? ''}|${strongFeeling}`;

/** Words a prompt and its negative both have (a setting fighting another): shown with the picture. */
export function bothWays(prompt: string, negative: string): string[] {
  const words = (text: string) => new Set(text.toLowerCase().split(',').map(w => w.replace(/[()]|:\d+(\.\d+)?/g, '').trim()).filter(Boolean));
  const out = words(negative);
  return [...words(prompt)].filter(w => out.has(w));
}
export interface Drawn { file: string; seed: number; prompt: string; negative: string }

const VERB = 'send|mail|imagine|generate|make|create|draw|paint|render|show|take|manda|mandame|mándame|envía|envia|enviame|envíame|dibuja|dibújame|dibujame|genera|haz|hazme|crea|pinta|píntame|pintame|muéstrame|muestrame|enséñame|ensename|saca|sácate|sacate';
const NOUN = 'pic|pics|picture|image|drawing|painting|photo|photograph|selfie|foto|fotito|imagen|dibujo|pintura|retrato';

/** A request for a picture in the person's words, and what it should show: a mode, or free with a subject.
 *  A tool's name (send_picture) or code in backticks is not one. */
export function wantsPicture(text: string): { mode: Mode; subject: string } | null {
  const m = new RegExp(`(?<![\\p{L}_\`])(?:${VERB})(?![\\p{L}_])[^.!?\\n\`]{0,12}?(?<![\\p{L}_])(?:${NOUN})(?![\\p{L}_\`])(?:\\s+(?:of|de|del|con)\\s+(?:a|an|the|this|un|una|el|la|los|las|este|esta)?\\s*)?([^.!?\\n]*)`, 'iu').exec(text);
  if (!m) return null;
  const subject = m[1].trim().replace(/[,;:]+$/, '');
  const s = subject.toLowerCase();
  if (/^(your face|your portrait|your selfie|tu cara|tu rostro|tu selfie)/.test(s) || /selfie/i.test(m[0])) return { mode: 'face', subject: '' };
  if (/^(you|yourself|ti|tí|ti misma|ti mismo|vos|tuya|tuyo)\b/.test(s) || (!s && /tuy[ao]|yourself/i.test(m[0]))) return { mode: 'you', subject: '' };
  if (/^(me|myself|mí|mi|yo)\b/.test(s)) return { mode: 'me', subject: '' };
  if (/^(the story|story|scenario|whole story|la historia|historia|lo que pasa)/.test(s)) return { mode: 'scene', subject: '' };
  if (/^(last message|el último mensaje|el ultimo mensaje)/.test(s)) return { mode: 'last', subject: '' };
  if (/^(background|scene background|scenery|surroundings|environment|scene|el fondo|fondo|el lugar|lugar|el escenario|escenario|la escena|escena|aquí|aqui)/.test(s)) return { mode: 'background', subject: '' };
  return subject ? { mode: 'free', subject } : { mode: 'you', subject: '' };
}

/** The last lines of the chat as "Name: text" (for the story, the last message, the background). */
export function linesOf(messages: { name: string; text: string }[], max = 12): string {
  return messages.slice(-max).map(l => `${l.name}: ${l.text.replace(/\s+/g, ' ').trim()}`).join('\n');
}

/** A caption as the template says ({{caption}}, {{user}}, {{char}}). */
export const captionLine = (template: string, text: string, user: string, char: string) =>
  (template || '[{{user}} sends {{char}} a picture that contains: {{caption}}]').replace(/\{\{caption\}\}/g, text).replace(/\{\{user\}\}/g, user).replace(/\{\{char\}\}/g, char || 'you');

export const PICTURE = 'vesper-image';

/** The characters' replies since the last picture in the chat (all of them when there is none). */
export function repliesSincePicture(messages: { role?: string; customType?: string }[]): number {
  let n = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.customType === PICTURE) break;
    if (m.role === 'assistant') n++;
  }
  return n;
}

/** What the chat draws now on its own, if anything: a selfie on a strong moment, else one every N replies.
 *  Mode `auto`: the director's reading picks it — a new place its background (unless the place is painted
 *  on its own already), a strong feeling the face, else the scene. */
export function autoPicture(s: { auto_every?: number; auto_mode?: Mode | 'auto'; auto_selfie?: boolean; auto_scene?: boolean }, replies: number, strong: boolean, newPlace = false): Mode | null {
  if (s.auto_selfie && strong && replies >= 1) return 'face';
  if (!((s.auto_every ?? 0) > 0 && replies >= (s.auto_every ?? 0))) return null;
  if (s.auto_mode !== 'auto') return s.auto_mode ?? 'last';
  return newPlace && !s.auto_scene ? 'background' : strong ? 'face' : 'scene';
}

/** The times pictures were drawn on their own (this app's run): the hourly budget counts them. */
const drawnOnItsOwn: number[] = [];
// ponytail: kept in memory, a reload starts the hour again; in the settings if that ever matters.
/** Room for one more picture on its own this hour (0: no budget). */
export function withinBudget(perHour: number, now = Date.now(), drawn = drawnOnItsOwn): boolean {
  return !(perHour > 0) || drawn.filter(at => now - at < 3_600_000).length < perHour;
}
export const drewOnItsOwn = (now = Date.now()) => { drawnOnItsOwn.push(now); };

export interface AlbumItem { file: string; page: { chat?: string | null; mode?: string | null; mood?: string | null; prompt: string; at: number } | null }

/** A gallery as an album: newest first, by day (pictures with no page — imported, older — last, as "earlier"). */
export function albumDays(gallery: string[], album: Record<string, AlbumItem['page']> = {}, day = (at: number) => new Date(at).toDateString()): { day: string | null; items: AlbumItem[] }[] {
  const items = gallery.map(file => ({ file, page: album[file] ?? null }));
  const dated = items.filter(i => i.page).sort((a, b) => b.page!.at - a.page!.at);
  const days: { day: string | null; items: AlbumItem[] }[] = [];
  for (const i of dated) {
    const d = day(i.page!.at);
    if (days.at(-1)?.day === d) days.at(-1)!.items.push(i);
    else days.push({ day: d, items: [i] });
  }
  const earlier = items.filter(i => !i.page).reverse();
  return earlier.length ? [...days, { day: null, items: earlier }] : days;
}
