// A character's sprites: a picture per emotion (SillyTavern's expressions,
// Chub's expression packs, a CharX's / RisuAI's `emotion` assets, a sprite
// pack.zip of `joy.png`, `anger.png`…), and the emotion of a reply, read
// from its words (English and Spanish), to show the right one.

/** SillyTavern's 28 expressions (the labels Chub's packs use too). */
export const LABELS = [
 'admiration', 'amusement', 'anger', 'annoyance', 'approval', 'caring', 'confusion', 'curiosity', 'desire', 'disappointment',
 'disapproval', 'disgust', 'embarrassment', 'excitement', 'fear', 'gratitude', 'grief', 'joy', 'love', 'nervousness',
 'neutral', 'optimism', 'pride', 'realization', 'relief', 'remorse', 'sadness', 'surprise',
] as const;

/** Other names packs give the same emotion (RisuAI's are free). */
const ALIASES: Record<string, string> = {
 happy: 'joy', smile: 'joy', smiling: 'joy', laugh: 'joy', laughing: 'joy', glad: 'joy', cheerful: 'joy', feliz: 'joy', alegre: 'joy', sonrisa: 'joy',
 angry: 'anger', mad: 'anger', rage: 'anger', furious: 'anger', enojo: 'anger', enfado: 'anger', ira: 'anger',
 sad: 'sadness', cry: 'sadness', crying: 'sadness', tears: 'sadness', triste: 'sadness',
 surprised: 'surprise', shock: 'surprise', shocked: 'surprise', sorpresa: 'surprise',
 scared: 'fear', afraid: 'fear', terrified: 'fear', miedo: 'fear',
 blush: 'embarrassment', blushing: 'embarrassment', shy: 'embarrassment', embarrassed: 'embarrassment', sonrojo: 'embarrassment',
 loving: 'love', heart: 'love', amor: 'love',
 lust: 'desire', aroused: 'desire', horny: 'desire', seductive: 'desire', deseo: 'desire',
 disgusted: 'disgust', gross: 'disgust', asco: 'disgust',
 confused: 'confusion', puzzled: 'confusion',
 default: 'neutral', normal: 'neutral', idle: 'neutral', calm: 'neutral', base: 'neutral', neutro: 'neutral',
 smirk: 'amusement', teasing: 'amusement', playful: 'amusement',
 annoyed: 'annoyance', irritated: 'annoyance', pout: 'annoyance',
 nervous: 'nervousness', anxious: 'nervousness', worried: 'nervousness',
 excited: 'excitement', proud: 'pride', smug: 'pride', gentle: 'caring', kind: 'caring',
 curious: 'curiosity', thinking: 'curiosity', think: 'curiosity', sorry: 'remorse', grateful: 'gratitude',
};

export const canonical = (label: string) => ((LABELS as readonly string[]).includes(label)? label : ALIASES[label]?? label);

// Word starts (any script), stems open at the end.
const W = (s: string) => new RegExp(`(?<!\\p{L})(?:${s})`, 'giu');
const LEXICON: Record<string, RegExp> = {
 joy: W('smil|grin|beam|laugh|giggl|chuckl|happ|joy|delight|cheer|glee|sonr[ií]|r[ií]e(?!\\p{L})|re[ií]r|feliz|alegr|carcaj'),
 amusement: W('amus|teas|playful|smirk|snicker|mischiev|juguet|burl|traviesa|divertid'),
 anger: W('angr|anger|rage|furi|snarl|glar|shout|yell|growl|seeth|enfad|enoj|ira(?!\\p{L})|rabia|gru[ñn]|grit'),
 annoyance: W('annoy|irritat|huff|scoff|pout|tsk|molest|fastidi|irrit|bufa|resopl|puchero'),
 sadness: W('sad|sorrow|tear|cry|cries|crying|sob|weep|melanchol|tragic|heartbr|trist|tr[aá]gic|l[aá]grim|llor|sollo|apenad|coraz[oó]n roto'),
 grief: W('grie|mourn|despair|devastat|duelo|luto|desesper|desconsol'),
 fear: W('fear|afraid|scared|terrif|trembl|shiver|shudder|panic|horrif|miedo|asust|aterr|tembl|p[aá]nic|espant'),
 nervousness: W('nervous|anxious|fidget|stammer|stutter|hesitat|uneas|nervios|ansios|tartamud|vacil|inquiet'),
 surprise: W('surpris|gasp|shock|startl|astonish|wide-eyed|eyes widen|sorpre|jade|asombr|sobresalt|boquiabiert|ojos como platos'),
 embarrassment: W('blush|embarrass|flust|sheepish|bashful|sonroj|ruboriz|avergonz|verg[uü]enz|colorad'),
 love: W('love|lovin|ador|tender|affection|cherish|amor(?!\\p{L})|te quiero|cari[ñn]|ternura|enamor'),
 desire: W('desir|lust|crav|hunger|hungri|seduct|sultr|lick|moan|arous|deseo|lujuri|sedu|gemid|gimi'),
 curiosity: W('curious|wonder|intrigu|inquisit|curios|intrig|ladea'),
 confusion: W('confus|puzzl|bewilder|baffl|perplex|confund|desconcert|perplej|extra[ñn]ad'),
 disgust: W('disgust|grimac|revolt|repuls|nause|asco|repugn|asquea|mueca'),
 pride: W('proud|pride|smug|boast|triumph|haught|orgull|presum|jact|altiv|triunf'),
 caring: W('car(?:e|es|ing)(?!\\p{L})|gentl|sooth|comfort|reassur|heal|nurtur|cuid|consuel|reconfort|tranquiliz'),
 approval: W('nod|approv|agree|asient|aprueb|de acuerdo'),
 disapproval: W('disapprov|shak(?:e|es|ing) (?:her|his|their) head|reproach|desaprueb|niega con la cabeza|reproch'),
 excitement: W('excit|thrill|eager|bounc|squeal|ecstat|emocion|entusias|euf[oó]ri'),
 gratitude: W('thank|grateful|gratitud|gracias|agradec'),
 relief: W('relie|alivi'),
 realization: W('realiz|dawn(?:s|ed) on|epiphan|se da cuenta|cae en la cuenta'),
 remorse: W('sorry|regret|apolog|remorse|guilt|lo siento|arrepent|perd[oó]n'),
 disappointment: W('disappoint|let down|crestfallen|decepcion|desilusi|defraud'),
 optimism: W('hope|optimis|bright side|esperanz|confiad'),
 admiration: W('admir|awe(?!\\p{L})|impress|marvel|impresion|maravill'),
};

/** Each emotion's weight in a reply: what it does (*between asterisks*) counts double. */
export function emotions(text: string): Map<string, number> {
 const acts = [...text.matchAll(/\*([^*]+)\*/g)].map(m => m[1]).join(' ');
 const score = new Map<string, number>();
 for (const [label, re] of Object.entries(LEXICON)) {
 const n = (text.match(re)?.length?? 0) + (acts.match(re)?.length?? 0);
 if (n) score.set(label, n);
 }
 return score;
}

/** The emotion of a reply ('neutral' when its words say none). */
export function emotionOf(text: string): string {
 return [...emotions(text)].sort((a, b) => b[1] - a[1])[0]?.[0]?? 'neutral';
}

/** An expression's emotion: "joy#2" is joy's second picture (a variation drawn for it), "joy@kimono" joy in an outfit. */
export const baseLabel = (label: string) => canonical(label.toLowerCase().replace(/@.*$/, '').replace(/#\d+$/, ''));
/** The outfit an expression is drawn in ("joy#2@kimono" → "kimono"; none: the card's own clothes). */
export const outfitOf = (label: string) => (label.includes('@') ? label.slice(label.indexOf('@') + 1) : '');

/** A named outfit of a card: its portrait in it, what the editor was asked, the places that call for it, intimate (NSFW only). */
export interface Outfit { cover?: string; change?: string; when?: string; nsfw?: boolean }
/** The outfit a character wears in a chat: the chat's pick ("default": its own clothes), else the
 *  first whose `when` words the scene names (a beach, the night); an intimate one only with NSFW on. */
export function wornOutfit(outfits: Record<string, Outfit> | undefined, picked: string | undefined, scene: string, nsfw: boolean): string {
  const all = outfits ?? {};
  const allowed = (name: string) => Boolean(all[name]) && (!all[name].nsfw || nsfw);
  if (picked) return picked !== 'default' && allowed(picked) ? picked : '';
  const text = scene.toLowerCase();
  return Object.keys(all).find(n => allowed(n) && (all[n].when ?? '').split(',').map(w => w.trim().toLowerCase()).filter(Boolean).some(w => text.includes(w))) ?? '';
}

/** A pack's emotions, by SillyTavern's names (what a model is asked to choose from). */
export const packLabels = (expressions: Record<string, string> | undefined) => [...new Set(Object.keys(expressions ?? {}).map(baseLabel))];

/** One of an emotion's pictures for a turn: the same all through it (no flicker), another the next. */
function variant(ids: string[], turn: string | number): string | undefined {
  return ids[[...String(turn)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % ids.length];
}

/** The sprite for an emotion a model named: that one (one of its variations, by turn), else the pack's
 *  neutral; in an outfit, its own pictures first (its neutral before the other clothes' emotion). */
export function spriteFor(expressions: Record<string, string> | undefined, emotion: string, turn: string | number = '', outfit = ''): string | undefined {
  const all = Object.entries(expressions ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const of = (e: string, o: string) => all.filter(([label]) => baseLabel(label) === e && outfitOf(label) === o).map(([, id]) => id);
  const e = canonical(emotion);
  const ids = [of(e, outfit), outfit ? of('neutral', outfit) : [], of(e, ''), of('neutral', '')].find(l => l.length) ?? [];
  return ids.length ? variant(ids, turn) : undefined;
}

/** How a sprite moves when it comes in, by emotion. */
const MOTIONS: Record<string, string[]> = {
  jump: ['surprise', 'realization', 'excitement'],
  shake: ['anger', 'annoyance', 'disgust', 'disapproval'],
  droop: ['sadness', 'grief', 'remorse', 'disappointment'],
  tremble: ['fear', 'nervousness'],
  bounce: ['joy', 'amusement', 'gratitude', 'optimism', 'pride', 'admiration', 'approval', 'relief'],
  sway: ['love', 'desire', 'caring', 'embarrassment'],
  tilt: ['curiosity', 'confusion'],
};
export const motionOf = (emotion: string) => Object.keys(MOTIONS).find(m => MOTIONS[m].includes(canonical(emotion))) ?? 'fade';

/** The little sign an anime face gets over its head. */
const EMOTES: Record<string, string> = {
  anger: '💢', annoyance: '💢', disgust: '💢', disapproval: '💢', surprise: '❗', realization: '💡', excitement: '✨', pride: '✨', admiration: '✨',
  joy: '♪', amusement: '♪', optimism: '♪', relief: '♪', love: '♥', desire: '♥', gratitude: '♥', caring: '♥', embarrassment: '///',
  fear: '💦', nervousness: '💦', sadness: '💧', grief: '💧', remorse: '💧', disappointment: '💧', confusion: '?', curiosity: '?',
};
export const emoteOf = (emotion: string) => EMOTES[canonical(emotion)] ?? '';

/** An emotion as the assistant's avatar moods (Presence). */
const MOODS: Record<string, string[]> = {
  happy: ['joy', 'amusement', 'excitement', 'love', 'gratitude', 'optimism', 'pride', 'relief', 'admiration', 'approval', 'caring', 'desire'],
  sad: ['sadness', 'grief', 'remorse', 'disappointment', 'embarrassment'],
  surprised: ['surprise', 'realization', 'fear', 'nervousness'],
  annoyed: ['anger', 'annoyance', 'disgust', 'disapproval'],
  curious: ['curiosity', 'confusion'],
};
export const moodOf = (emotion: string) => (Object.keys(MOODS).find(m => MOODS[m].includes(canonical(emotion))) ?? 'neutral') as 'neutral' | 'happy' | 'sad' | 'surprised' | 'annoyed' | 'curious';

/** A Chub character's expression packs: its default one and the others it offers. */
export function chubPacks(chub: any): { name: string; emotions: SpriteLink[] }[] {
  const packs = [chub?.expressions, ...Object.values(chub?.alt_expressions ?? {})].filter((p: any) => p?.expressions);
  return packs.map((p: any, i) => ({ name: String(p.version || (i ? `pack ${i + 1}` : 'default')), emotions: spriteLinks({ extensions: { chub: { expressions: p } } }).emotions }));
}

/** The sprite (a file id) for a reply: its strongest emotion the pack has, else the pack's neutral; none: the portrait. */
export function spriteOf(expressions: Record<string, string> | undefined, text: string, turn: string | number = '', outfit = ''): { emotion: string; id?: string } {
 const pack = new Set(Object.keys(expressions?? {}).map(baseLabel));
 if (!pack.size) return { emotion: emotionOf(text) };
 const ranked = [...emotions(text)].sort((a, b) => b[1] - a[1]).map(([label]) => label);
 const emotion = ranked.find(label => pack.has(label))?? 'neutral';
 return { emotion, id: spriteFor(expressions, emotion, turn, outfit) };
}

export type SpriteSrc = { url: string } | { zip: string } | { b64: string };
export interface SpriteLink { label: string; src: SpriteSrc }

export const labelOf = (name: string) => name.trim().toLowerCase().replace(/^.*\//, '').replace(/\.[a-z0-9]+$/, '').slice(0, 40);

/** Where a card says its sprites are: V3 / CharX assets, RisuAI's, Chub's pack; and its background. */
export function spriteLinks(raw: any, texts: Record<string, string> = {}): { emotions: SpriteLink[]; background?: SpriteSrc } {
 const found = new Map<string, SpriteSrc>();
 let background: SpriteSrc | undefined;
 const src = (uri: unknown): SpriteSrc | undefined => {
 if (typeof uri!== 'string' ||!uri) return undefined;
 if (/^https?:\/\//i.test(uri)) return { url: uri };
 if (/^embedd?ed:\/\//.test(uri)) return { zip: uri.replace(/^embedd?ed:\/\//, '') };
 const n = /^__asset:(\d+)$/.exec(uri);
 const b64 = n? texts[`chara-ext-asset_:${n[1]}`]?? texts[`chara-ext-asset_${n[1]}`] : undefined;
 return b64? { b64 } : undefined;
 };
 const add = (name: unknown, uri: unknown) => {
 const s = src(uri);
 if (!s || typeof name!== 'string') return;
 const lbl = labelOf(name);
 if (!lbl || found.has(lbl)) return;
 found.set(lbl, s);
 };

 // Collect assets from every possible nesting (Chub full API puts assets at top level, cards put them in data.assets)
 const candidates: any[] = [];
 const push = (v: any) => { if (Array.isArray(v)) candidates.push(...v); };
 push(raw?.assets);
 push(raw?.data?.assets);
 push(raw?.definition?.assets);
 push(raw?.data?.definition?.assets);
 push(raw?.node?.definition?.assets);
 for (const a of candidates) {
 if (!a) continue;
 // `icon` is the card's own picture, never an emotion.
 if (a?.type === 'emotion' || a?.type?.includes?.('emotion')) {
 add(a.name?? a.label?? a.id, a.uri?? a.url);
 }
 if ((a?.type === 'background' || a?.type === 'bg') &&!background) {
 background = src(a.uri?? a.url);
 }
 }

 // RisuAI
 const risuSources = [raw?.extensions?.risuai?.emotions, raw?.data?.extensions?.risuai?.emotions, raw?.data?.data?.extensions?.risuai?.emotions];
 for (const list of risuSources) {
 if (!Array.isArray(list)) continue;
 for (const e of list) if (Array.isArray(e)) add(e[0], e[1]);
 }

 // Chub extensions
 const chubSources = [raw?.extensions?.chub, raw?.data?.extensions?.chub, raw?.data?.data?.extensions?.chub, raw?.extensions?.chub?.data?.extensions?.chub];
 let chub: any = undefined;
 for (const c of chubSources) if (c) { chub = c; break; }
 if (chub) {
 // A pack is { version, compressed, is_default, expressions: { joy: url… } }; a bare map is taken as is.
 const pack = chub?.expressions;
 const exprMap = pack?.expressions?? (pack && !('compressed' in pack) && !('version' in pack)? pack : {});
 if (exprMap && typeof exprMap === 'object' &&!Array.isArray(exprMap)) {
 for (const [name, url] of Object.entries(exprMap)) {
 if (typeof url === 'string') add(name, url);
 else if (url && typeof url === 'object' && 'url' in (url as any)) add(name, (url as any).url);
 }
 }
 background??= src(chub?.background_image);
 }

 // Wyvern: its sprite set(s) (the site shows their pictures to a signed-in person) and its scene.
 for (const set of [raw?.sprite_set, ...(Array.isArray(raw?.sprite_sets) ? raw.sprite_sets : [])]) {
  for (const sp of Array.isArray(set?.sprites) ? set.sprites : []) add(sp?.emotion ?? sp?.name ?? sp?.label ?? sp?.expression, sp?.url ?? sp?.imageURL ?? sp?.image_url ?? sp?.src);
 }
 background ??= src(raw?.backgroundURL);
 return { emotions: [...found].map(([label, s]) => ({ label, src: s })), background };
}

/** A sprite pack's pictures (`joy.png`, `sprites/anger.webp`…) by label; the first of a name wins. */
export function spritesInZip(names: string[]): SpriteLink[] {
 const seen = new Set<string>();
 return names.flatMap(name => {
 const label = labelOf(name);
 if (!/\.(png|webp|gif|jpe?g|avif)$/i.test(name) || name.includes('__MACOSX') || /(^|\/)\./.test(name) ||!label || seen.has(label)) return [];
 seen.add(label);
 return [{ label, src: { zip: name } }];
 });
}

/** `creator/name` of a Chub character link. */
export function chubPath(url: string): string | null {
 return /(?:chub\.ai|characterhub\.org)\/characters\/([^/?#]+\/[^/?#]+)/i.exec(url)?.[1]?? null;
}

/** The sky of a reply, from its words (a local model's director says it better). */
const SKIES: [string, RegExp][] = [
  ['storm', W('storm|thunder|lightning|tormenta|trueno|rel[aá]mpag')],
  ['rain', W('rain|drizzl|downpour|lluvia|llueve|llov|llovizn|aguacero')],
  ['snow', W('snow|blizzard|nieve|niev|ventisca')],
  ['petals', W('petal|blossom|sakura|cherry tree|p[eé]talo|cerezo|flores caen')],
  ['sparks', W('spark|ember|firework|magic glow|chispa|brasa|fuegos artificiales|destell')],
  ['fog', W('fog|mist|haze|niebla|bruma')],
];
export const weatherOf = (text: string) => SKIES.find(([, re]) => text.match(re))?.[0] ?? 'none';

/** A jump ahead in time ("the next morning", "horas después"…): a new chapter. */
export const timeSkip = (text: string) => W('next (?:morning|day|night)|the following (?:day|morning)|hours later|days later|weeks later|later that (?:night|day)|a la mañana siguiente|al día siguiente|horas después|días después|semanas después|esa misma noche|más tarde').test(text);

/** How an emotion sits: -1 (hostile, hurt) … 1 (warm). */
const WARM = ['love', 'joy', 'gratitude', 'admiration', 'caring', 'excitement', 'amusement', 'optimism', 'approval', 'desire', 'relief', 'pride'];
const COLD = ['anger', 'annoyance', 'disgust', 'disapproval', 'disappointment', 'sadness', 'grief', 'fear', 'remorse', 'nervousness'];
export const valence = (emotion: string) => {
  const e = canonical(emotion);
  return WARM.includes(e) ? (['love', 'gratitude', 'admiration', 'caring'].includes(e) ? 1 : 0.6) : COLD.includes(e) ? (['anger', 'disgust', 'grief'].includes(e) ? -1 : -0.6) : 0;
};

/** The bond with a character from what it felt, 0-100 (50: strangers): recent feelings weigh more. */
export function affinity(felt: string[]): number {
  let score = 50;
  felt.forEach(e => { score += valence(e) * 6; score = Math.max(0, Math.min(100, score)); });
  return Math.round(score);
}

/** A moment worth keeping (a memory, a jolt of the screen). */
export const isStrong = (emotion: string) => ['love', 'surprise', 'anger', 'grief', 'fear', 'excitement', 'embarrassment', 'desire', 'realization'].includes(canonical(emotion));
export const isJolt = (emotion: string) => ['anger', 'surprise', 'fear', 'excitement'].includes(canonical(emotion));

/** An emotion's colour (the chat list's dot, the timeline). */
const HUES: Record<string, number> = { joy: 48, amusement: 40, excitement: 30, love: 340, desire: 320, caring: 150, gratitude: 160, admiration: 190, optimism: 90, pride: 280, approval: 120, relief: 170, surprise: 200, realization: 210, curiosity: 230, confusion: 260, embarrassment: 350, nervousness: 60, fear: 270, sadness: 220, grief: 240, remorse: 250, disappointment: 245, anger: 0, annoyance: 15, disgust: 95, disapproval: 10 };
export const emotionColor = (emotion: string) => (canonical(emotion) in HUES ? `hsl(${HUES[canonical(emotion)]} 80% 60%)` : 'hsl(0 0% 60%)');

/** A voice's pitch for its blips, the same for a name every time. */
export const pitchOf = (name: string) => 220 + ([...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 300);

/** The scene's music for an emotion (when no director said it). */
export function musicOf(emotion: string): string {
  const e = canonical(emotion);
  if (['love', 'desire', 'caring'].includes(e)) return 'romantic';
  if (['anger', 'fear', 'nervousness', 'disgust'].includes(e)) return 'tense';
  if (['sadness', 'grief', 'remorse', 'disappointment'].includes(e)) return 'sad';
  if (['curiosity', 'confusion', 'realization'].includes(e)) return 'mystery';
  if (['excitement', 'pride', 'surprise'].includes(e)) return 'epic';
  return valence(e) > 0 ? 'happy' : 'calm';
}
