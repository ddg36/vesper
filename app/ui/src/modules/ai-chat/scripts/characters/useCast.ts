// A chat played with a character or a group (chat_characters): who is in
// it, the greeting it opens with (swiped before the first message), who
// answers each message in a group, auto mode, and who said what. Pi hears
// it through vesper's extension (pi-extension/characters.ts): `character-greet`
// writes the greeting, `character-turn` says who speaks (and with `trigger`
// starts that reply without a message of the person). A one-character chat
// lives on its own instead: each step, llama.cpp goes on from the character's
// own last words (`message-continue` with `live`), toward the chat's goal.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../../../../api';
import { currentLang } from '../../../../i18n';
import { onEvent } from '../../../../events';
import type { Chat } from '../chat/useChat';
import { chatToSt, chatToText, resolveMacros, type CardData } from './card.ts';
import { attribute, catchUp, chatLines, isSaid, personaFor, roleOf, speakers, spokenSinceUser, textOf, type Member } from './group.ts';
import { download } from './porting.ts';
import { affinity, emotionOf, isStrong, LABELS, musicOf, packLabels, spriteFor, timeSkip, weatherOf, wornOutfit } from './sprites.ts';
import { forChat } from './imagine.ts';
import { fileUrl, type Binding, type GroupData, type PersonaData, type Rec, type Settings } from './useLibrary.ts';

/** Emotions a model already read, by character and reply (shared by every open chat). */
const read = new Map<string, string | null>();
const reading = new Set<string>();
/** Reply options already offered, by the reply they answer. */
const offered = new Map<string, string[]>();

/** What the director read in a reply. */
export interface Scene { emotion: string | null; weather?: string | null; place?: string | null; time_skip?: boolean; music?: string | null; time?: string | null; wearing?: string | null }

const typed = (m: any) => m.role === 'user' || m.role === 'assistant' || isSaid(m) || (m.role === 'custom' && m.customType === 'vesper-greeting');

/** Neutral jumps in time for life mode, written as the story's own words. */
const TIME_JUMPS: Record<'en' | 'es', string[]> = {
  en: ['Hours later.', 'The next day.', 'Three days later.', 'A week went by.'],
  es: ['Horas después.', 'Al día siguiente.', 'Tres días después.', 'Pasó una semana.'],
};

export function useCast(chatId: string, chat: Chat, draft: string) {
  const [binding, setBinding] = useState<Binding | null>(null);
  const [character, setCharacter] = useState<Rec<CardData> | null>(null);
  const [group, setGroup] = useState<Rec<GroupData> | null>(null);
  const [members, setMembers] = useState<Rec<CardData>[]>([]);
  const [personas, setPersonas] = useState<Rec<PersonaData>[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  /** Manual groups: who answers the next message (null: one at random). */
  const [chosen, setChosen] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);
  /** The person's profile name: {{user}} when no persona is chosen (as the prompt has it). */
  const [me, setMe] = useState('');
  const queue = useRef<string[]>([]);
  /** What a model read in each character's last reply (visual novel, reader `model`). */
  const [felt, setFelt] = useState<Record<string, { text: string; emotion: string | null }>>({});
  const [busyReading, setBusyReading] = useState<string[]>([]);
  const [scene, setScene] = useState<(Scene & { text: string }) | null>(null);
  /** Separate minds: the member whose own Pi is writing now (live text), and a round on its way. */
  const [live, setLive] = useState<{ speaker: string; text: string; thinking: string } | null>(null);
  const [rounding, setRounding] = useState(false);
  const waiters = useRef(new Map<string, (e: any) => void>());
  const pending = useRef<any[]>([]);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const asked = useRef(new Set<string>());
  useEffect(() => onEvent((e: any) => {
    if (e.chat_id !== chatId) return;
    if (e.type === 'mind_live') setLive({ speaker: e.speaker, text: e.text ?? '', thinking: e.thinking ?? '' });
    if (e.type === 'mind_done' || e.type === 'mind_failed') {
      setLive(null);
      waiters.current.get(e.speaker)?.(e);
      waiters.current.delete(e.speaker);
    }
  }), [chatId]);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const autoTimer = useRef<ReturnType<typeof setTimeout>>();

  const load = async () => {
    const b = await api<Binding | null>(`/ai-chat/chats/${chatId}/character`).catch(() => null);
    setBinding(b);
    const get = <T,>(path: string) => api<Rec<T>>(path).catch(() => null);
    setCharacter(b?.character_id ? await get<CardData>(`/ai-chat/characters/${b.character_id}`) : null);
    const g = b?.group_id ? await get<GroupData>(`/ai-chat/groups/${b.group_id}`) : null;
    setGroup(g);
    setMembers(g ? (await Promise.all((g.data.members ?? []).map(m => get<CardData>(`/ai-chat/characters/${m.id}`)))).filter(Boolean) as Rec<CardData>[] : []);
    setPersonas(await api<Rec<PersonaData>[]>('/ai-chat/personas').catch(() => []));
    setSettings(await api<Settings>('/ai-chat/roleplay').catch(() => null));
    if (g) setAuto(Boolean(g.data.auto_mode));
  };
  useEffect(() => {
    load();
    api<{ user_name: string }>('/auth/me').then(m => setMe(m.user_name), () => {});
    return onEvent(e => {
      if ((e.type === 'chat_character_changed' && e.chat_id === chatId) || e.type === 'characters_changed' || e.type === 'open') load();
    });
  }, [chatId]);

  const active = Boolean(character || group);
  const muted = new Set((group?.data.members ?? []).filter(m => m.muted).map(m => m.id));
  const roster: Member[] = members.map(m => ({ id: m.id, name: m.name, muted: muted.has(m.id), talkativeness: m.data.talkativeness ?? 0.5 }));
  const messages = chat.transcript.messages;
  const empty = !messages.some(typed);
  const greetings = character ? [character.data.first_mes, ...(character.data.alternate_greetings ?? [])].filter((g): g is string => Boolean(g?.trim())) : [];
  const greeting = Math.min(binding?.data.greeting ?? 0, Math.max(0, greetings.length - 1));
  const who = active ? attribute(messages as any, character ? { id: character.id, name: character.name } : null) : [];
  const target = binding?.group_id ?? binding?.character_id ?? null;
  const persona = personaFor(personas, binding?.persona_id, target) ?? null;
  /** Personas locked to this character / group: with several, a new chat asks which. */
  const linked = target ? personas.filter(p => p.data.links?.includes(target)) : [];
  const you = persona?.name || me;
  /** What each character said last (its sprite follows it), and that reply's entry. */
  const lastWords: Record<string, string> = {};
  const lastEntry: Record<string, string | undefined> = {};
  if (active) messages.forEach((m: any, i) => { const w = who[i]; if (w?.id) { lastWords[w.id] = textOf(m); lastEntry[w.id] = m.entryId; } });
  if (live?.text) lastWords[live.speaker] = live.text;
  const minds = Boolean(group?.data.minds);
  /** Something is being written (the chat's Pi, or a member's own). */
  const busy = chat.transcript.busy || rounding || Boolean(live);
  const vn: Settings['vn'] = { style: 'off', focus: true, letterbox: false, reader: 'model', blips: true, music: false, choices: true, ...settings?.vn };
  const on = active && vn.style !== 'off';
  const kept = binding?.data.felt ?? {};
  const people = character ? [character] : members;
  const byId = (id: string | null | undefined) => people.find(c => c.id === id);
  /** A reply's emotion: the one a model read (kept with the chat), else its words'. */
  const emotionAt = (m: any) => (m?.entryId && kept[m.entryId]) || emotionOf(textOf(m));

  // The latest reply and the scene around it: the director's reading when there is one, else the words'.
  let lastIndex = -1;
  if (active) messages.forEach((m: any, i) => { if (roleOf(m) === 'assistant' && who[i]?.id) lastIndex = i; });
  const lastReply: any = lastIndex >= 0 ? messages[lastIndex] : null;
  const speakerId = lastIndex >= 0 ? who[lastIndex]?.id ?? null : null;
  const lastText = lastReply ? textOf(lastReply) : '';
  const director = scene && scene.text === lastText.trim() ? scene : null;
  const current = {
    id: speakerId,
    entryId: lastReply?.entryId as string | undefined,
    emotion: director?.emotion ?? (lastReply ? emotionAt(lastReply) : 'neutral'),
    weather: director?.weather ?? weatherOf(lastText),
    place: director?.place ?? binding?.data.place ?? '',
    timeSkip: director ? director.time_skip : timeSkip(lastText),
    music: director?.music ?? musicOf(lastReply ? emotionAt(lastReply) : 'neutral'),
  };
  // What each character wears here: the chat's pick, else what its place calls for (an intimate outfit only with NSFW on).
  const nsfwHere = Boolean(forChat(settings?.images, binding?.data.images)?.nsfw);
  const outfitOf = (c: Rec<any>) => wornOutfit(c.data.outfits, binding?.data.outfits?.[c.id], `${current.place} ${lastWords[c.id] ?? ''}`, nsfwHere);
  /** Its face in what it wears: the outfit's portrait, else its own. */
  const profileBaseFor = (c: Rec<any> | null | undefined) => {
    if (!c) return null;
    const id = binding?.data.profiles?.[c.id] ?? c.data.sprite_settings?.default_profile ?? '';
    const p = id ? (Array.isArray(c.data.sprite_profiles) ? c.data.sprite_profiles : []).find((x: any) => x.id === id) : null;
    const key = String(p?.base_variation ?? '');
    return p?.base_variations?.[key]?.file ?? null;
  };
  const portraitOf = (c: Rec<any>) => c.data.outfits?.[outfitOf(c)]?.cover ?? profileBaseFor(c) ?? c.avatar;
  /** The sprite profile override for this chat, if any. */
  const profileOverrideIdFor = (c: Rec<any>) => binding?.data.profiles?.[c.id] ?? '';
  /** The sprite profile this character uses in this chat (override, else the card default). */
  const profileIdFor = (c: Rec<any>) => profileOverrideIdFor(c) || c.data.sprite_settings?.default_profile || '';
  const profileFor = (c: Rec<any>) => {
    const id = profileIdFor(c);
    const list = Array.isArray(c.data.sprite_profiles) ? c.data.sprite_profiles : [];
    return id ? list.find((p: any) => p.id === id) ?? null : null;
  };
  /** The expressions the stage should use: the active profile set, else the card current set. */
  const spriteExpressionsFor = (c: Rec<any>) => profileFor(c)?.expressions ?? c.data.expressions;
  const profileBackgroundFor = (c: Rec<any> | null | undefined) => {
    if (!c) return null;
    const p = profileFor(c);
    return p ? (p.background ?? null) : (c.data.background ?? null);
  };
  const setProfileBackground = (c: Rec<any>, file: string | null) => {
    const id = profileIdFor(c);
    const list = Array.isArray(c.data.sprite_profiles) ? c.data.sprite_profiles : [];
    const idx = list.findIndex((p: any) => p.id === id);
    const patch: Record<string, unknown> = { background: file };
    if (id && idx >= 0) patch.sprite_profiles = list.map((p: any, i: number) => i === idx ? { ...p, background: file } : p);
    setCharacter((prev: any) => (prev && prev.id === c.id ? { ...prev, data: { ...prev.data, ...patch } } : prev));
    return api(`/ai-chat/characters/${c.id}`, { data: patch }, 'PATCH');
  };

  // A reply ended: the director (a local model) reads it, once; what it read stays with the chat.
  useEffect(() => {
    if (!on || busy || vn.reader !== 'model' || !speakerId || !lastText.trim()) return;
    const c = byId(speakerId);
    if (!c) return;
    const text = lastText.trim();
    const key = `${c.id}:${text}`;
    const known = current.entryId && kept[current.entryId];
    if (known) {
      if (felt[c.id]?.text !== text) setFelt(f => ({ ...f, [c.id]: { text, emotion: known } }));
      return;
    }
    if (read.has(key)) {
      if (felt[c.id]?.text !== text) setFelt(f => ({ ...f, [c.id]: { text, emotion: read.get(key)! } }));
      return;
    }
    if (reading.has(key)) return;
    reading.add(key);
    setBusyReading(r => [...r, c.id]);
    const pack = packLabels(spriteExpressionsFor(c));
    api<Scene>('/ai-chat/scene', { text, labels: pack.length >= 2 ? pack : [...LABELS] })
      .then(r => {
        read.set(key, r.emotion);
        setFelt(f => ({ ...f, [c.id]: { text, emotion: r.emotion } }));
        setScene({ ...r, text });
      }, () => read.set(key, null))
      .finally(() => { reading.delete(key); setBusyReading(r => r.filter(x => x !== c.id)); });
  }, [on, busy, vn.reader, messages.length, speakerId, lastText.length]);

  // What happened stays with the chat: each reply's feeling, the mood (the chat list's dot),
  // a new place or a jump in time (a chapter), and the strong moments (memories).
  const [chapter, setChapter] = useState<{ n: number; title: string; at: number; kind?: 'chapter' | 'episode' | 'end' } | null>(null);
  useEffect(() => {
    if (!on || busy || !binding || !current.entryId || !speakerId) return;
    if (vn.reader === 'model' && !director && !kept[current.entryId] && reading.size) return;
    const data: Record<string, unknown> = {};
    if (director?.emotion && kept[current.entryId] !== director.emotion) data.felt = { [current.entryId]: director.emotion };
    if (binding.data.mood !== current.emotion) data.mood = current.emotion;
    const c = byId(speakerId);
    if (c && isStrong(current.emotion) && !binding.data.memories?.[current.entryId]) {
      data.memories = { [current.entryId]: {
        emotion: current.emotion, character: c.id, name: c.name, at: Date.now(),
        line: lastText.replace(/\s+/g, ' ').trim().slice(0, 220),
        sprite: spriteFor(spriteExpressionsFor(c), current.emotion, current.entryId, outfitOf(c)) ?? portraitOf(c) ?? null,
      } };
    }
    const newPlace = Boolean(current.place && current.place !== (binding.data.place ?? '') && binding.data.place !== undefined);
    if (current.place && current.place !== binding.data.place) data.place = current.place;
    // The scene kept with the chat: pictures read it, not the model's memory.
    if (director?.time && binding.data.time !== director.time) data.time = director.time;
    if (c && director?.wearing && binding.data.wearing?.[c.id] !== director.wearing) data.wearing = { [c.id]: director.wearing };
    if ((newPlace || current.timeSkip) && binding.data.chapter_at !== current.entryId) {
      const n = (binding.data.chapter ?? 1) + 1;
      data.chapter = n;
      data.chapter_at = current.entryId;
      setChapter({ n, title: current.place || '', at: Date.now() });
    }
    if (!Object.keys(data).length) return;
    api<Binding>(`/ai-chat/chats/${chatId}/character`, { data }, 'PUT').then(setBinding, () => {});
  }, [on, busy, current.entryId, current.emotion, current.place, director?.text]);

  // Three replies to choose from, after each of theirs.
  const [choices, setChoices] = useState<{ entryId: string; list: string[] } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const askChoices = () => {
    if (!current.entryId || !lastText.trim()) return Promise.resolve();
    const entryId = current.entryId;
    setChoosing(true);
    return api<{ choices: string[] }>('/ai-chat/choices', { text: lastText, name: byId(speakerId)?.name ?? '', user: you })
      .then(r => { offered.set(entryId, r.choices); setChoices({ entryId, list: r.choices }); }, () => {})
      .finally(() => setChoosing(false));
  };
  useEffect(() => {
    if (!on || !vn.choices || busy || !current.entryId || choices?.entryId === current.entryId || choosing) return;
    const known = offered.get(current.entryId);
    if (known) setChoices({ entryId: current.entryId, list: known });
    else askChoices();
  }, [on, vn.choices, busy, current.entryId]);

  /** Each character's bond (0-100) and the chat's feelings in order (the timeline). */
  const timeline = useMemo(() => active ? messages.flatMap((m: any, i) => {
    const w = who[i];
    return roleOf(m) === 'assistant' && w?.id ? [{ entryId: m.entryId as string | undefined, id: w.id, name: w.name, emotion: emotionAt(m) }] : [];
  }) : [], [active, messages.length, lastText.length, binding?.updated_at]);
  const bonds = useMemo(() => Object.fromEntries(people.map(c => [c.id, affinity(timeline.filter(p => p.id === c.id).map(p => p.emotion))])), [timeline, people.length]);
  /** The model's thinking while a reply is on its way (a thought cloud). */
  const thought = live ? (live.text ? '' : live.thinking) : chat.transcript.busy && lastReply ? (Array.isArray(lastReply.content) ? lastReply.content.filter((b: any) => b?.type === 'thinking').map((b: any) => b.thinking ?? b.text ?? '').join(' ') : '') : '';

  const saveBinding = (body: Record<string, unknown>) =>
    api<Binding>(`/ai-chat/chats/${chatId}/character`, body, 'PUT').then(b => { setBinding(b); load(); return b; });
  /** Choose which sprite profile this character uses in this chat. */
  const setProfileFor = (c: Rec<any>, id: string) => {
    const next = { ...(binding?.data.profiles ?? {}) } as Record<string, string>;
    if (id) next[c.id] = id; else delete next[c.id];
    return saveBinding({ data: { profiles: next } });
  };
  const nameOf = (id: string) => members.find(m => m.id === id)?.name ?? character?.name ?? '';
  const turn = (id: string, trigger: boolean) => chat.run({ type: 'character-turn', speaker: id, name: nameOf(id), trigger });

  /** The members who answer a message (or, auto mode, the last reply). */
  const round = (text: string, lastSpeaker: string | null, empty = false): string[] => {
    if (!group) return [];
    const d = group.data;
    if ((d.strategy ?? 'natural') === 'manual' && !empty) return chosen && !muted.has(chosen) ? [chosen] : speakers({ strategy: 'manual', members: roster, text, lastSpeaker, allowSelf: false, spoken: [], rand: Math.random, empty: true });
    return speakers({ strategy: d.strategy ?? 'natural', members: roster, text, lastSpeaker, allowSelf: Boolean(d.allow_self), spoken: spokenSinceUser(messages as any), rand: Math.random, empty });
  };

  // Separate minds: each member answers with its own Pi; the lines go on this chat (the stage).
  const msgs = useRef(messages);
  msgs.current = messages;
  const autoRef = useRef(auto);
  autoRef.current = auto;
  /** The stage as it is now: its lines, and the ones just said that have not come back yet. */
  const stage = () => {
    const seen = new Set(msgs.current.filter(isSaid).map(m => textOf(m).trim()));
    return [...msgs.current, ...pending.current.filter(l => !seen.has(textOf(l).trim()))];
  };
  const sayLine = async (line: { role: 'user' | 'assistant' | 'narrator'; id?: string; name: string; text: string }) => {
    await api(`/ai-chat/chats/${chatId}/minds/say`, line);
    pending.current.push({ role: 'custom', customType: 'vesper-said', details: { id: line.id ?? null, name: line.name, role: line.role }, content: line.text });
  };
  const mindTurn = async (id: string) => {
    const m = members.find(x => x.id === id);
    if (!m) return;
    const fresh = !binding?.data.minds?.[id] && !asked.current.has(id);
    const prompt = catchUp(stage() as any, { id, name: m.name }, you, textOf, fresh);
    asked.current.add(id);
    const done = new Promise<any>(res => waiters.current.set(id, res));
    setLive({ speaker: id, text: '', thinking: '' });
    try {
      await api(`/ai-chat/chats/${chatId}/minds/turn`, { speaker: id, prompt });
    } catch (e) {
      setLive(null);
      waiters.current.delete(id);
      throw e;
    }
    const e = await done;
    if (e.type === 'mind_done' && e.text) pending.current.push({ role: 'custom', customType: 'vesper-said', details: { id, name: m.name, role: 'assistant' }, content: e.text });
  };
  /** One round (after the person's line, or none): one at a time, each waiting for the one before. */
  const mindsRound = (text: string, only?: string) => (chain.current = chain.current.catch(() => {}).then(async () => {
    setRounding(true);
    try {
      if (!stage().some(typed)) {
        for (const m of members.filter(x => !muted.has(x.id))) {
          const hello = resolveMacros(m.data.group_greetings?.[0] || m.data.first_mes || '', m.name, you).trim();
          if (hello) await sayLine({ role: 'assistant', id: m.id, name: m.name, text: hello });
        }
      }
      if (text.trim()) await sayLine({ role: 'user', name: you, text: text.trim() });
      const all = stage();
      const lastSpeaker = [...attribute(all as any, null)].reverse().find(w => w?.id)?.id ?? null;
      const next = only ? [only] : round(text || textOf(all[all.length - 1]), lastSpeaker, !text.trim());
      for (const id of next) await mindTurn(id);
    } finally {
      setRounding(false);
    }
    if (autoRef.current && group) autoTimer.current = setTimeout(() => { if (!draftRef.current.trim()) mindsRound('').catch(() => {}); }, (group.data.auto_delay ?? 5) * 1000);
  }));

  // The minds talking on their own, the person watching: an episode of so many turns, one speaker at a
  // time (who was named last, else the talkative), a narrator's line to start it, paused by typing.
  const [spectate, setSpectate] = useState<{ done: number; total: number; paused: boolean } | null>(null);
  const spectating = useRef(spectate);
  spectating.current = spectate;
  const pickNext = () => {
    const all = stage();
    const who = attribute(all as any, null);
    const last = [...who].reverse().find(w => w?.id)?.id ?? null;
    const awake = roster.filter(m => !m.muted && m.id !== last);
    const named = speakers({ strategy: 'natural', members: awake, text: textOf(all[all.length - 1]), lastSpeaker: last, allowSelf: false, spoken: [], rand: Math.random, empty: true });
    return named[0] ?? awake[Math.floor(Math.random() * awake.length)]?.id;
  };
  const busyNow = useRef(false);
  busyNow.current = chat.transcript.busy;
  /** A turn asked for from here: until it ends (it may take a moment to begin). */
  const settled = async () => {
    // ponytail: polls the transcript's busy flag; an event at a turn's end if this ever lags.
    for (let i = 0; i < 25 && !busyNow.current; i++) await new Promise(r => setTimeout(r, 200));
    while (busyNow.current) await new Promise(r => setTimeout(r, 300));
  };
  /** One step of the character's life: it goes on from its own last words, no message, no order;
   *  `marker` opens it with a jump in time ("*Three days later.*"). */
  const liveStep = async (marker?: string) => {
    await chat.run({ type: 'message-continue', live: true, speaker: character?.id ?? null, ...(marker && { marker }) });
    await settled();
  };
  // Life mode's time jumps (every few steps, a neutral marker in the person's language) and its goal,
  // checked now and then: reached, the local model gives the next one (kept with the chat).
  const [timeJumps, setTimeJumps] = useState(() => { try { return localStorage.getItem('vesper.life.jumps') === '1'; } catch { return false; } });
  const keepTimeJumps = (on: boolean) => { setTimeJumps(on); try { localStorage.setItem('vesper.life.jumps', on ? '1' : '0'); } catch { /* not kept */ } };
  const checkGoal = async () => {
    if (!binding?.data.goal || !character) return;
    const lines = messages.slice(-8).map(m => `${roleOf(m) === 'user' ? you : character.name}: ${textOf(m)}`).join('\n');
    const r = await api<{ achieved: boolean; goal: string }>(`/ai-chat/chats/${chatId}/goal-check`, { text: lines }).catch(() => null);
    if (!r?.achieved) return;
    setChapter({ n: binding?.data.episode ?? 1, title: `🎯 ${r.goal}`, at: Date.now(), kind: 'chapter' });
    api<Binding>(`/ai-chat/chats/${chatId}/character`).then(setBinding, () => {});
  };
  const run = async () => {
    while (spectating.current && !spectating.current.paused && spectating.current.done < spectating.current.total) {
      const step = spectating.current.done + 1;
      if (minds) {
        const next = pickNext();
        if (!next) break;
        await mindsRound('', next);
      } else if (group) {
        // A group without minds of its own: the same chat, whoever comes next speaks on.
        const next = pickNext();
        if (!next) break;
        await nudge(next);
        await settled();
      } else {
        const jump = timeJumps && step % 5 === 0 ? TIME_JUMPS[currentLang() === 'es' ? 'es' : 'en'][Math.floor(Math.random() * 4)] : undefined;
        await liveStep(jump).catch(e => { spectating.current = null; setSpectate(null); throw e; });
        if (step % 3 === 0) await checkGoal();
      }
      setSpectate(s => (s ? { ...s, done: s.done + 1 } : s));
      spectating.current = spectating.current && { ...spectating.current, done: spectating.current.done + 1 };
      await new Promise(r => setTimeout(r, (group?.data.auto_delay ?? 3) * 1000));
    }
    const s = spectating.current;
    if (s && s.done >= s.total) {
      setChapter({ n: binding?.data.episode ?? 1, title: '', at: Date.now(), kind: 'end' });
      setSpectate(null);
    }
  };
  const watch = async (turns: number, topic = '') => {
    if (!active || !(minds || group || (character && !empty))) return;
    setAuto(false);
    clearTimeout(autoTimer.current);
    const n = (binding?.data.episode ?? 0) + 1;
    // A life's words typed first are what the character is after (kept with the chat, read in its prompt).
    const goal = !minds && topic.trim() ? { goal: topic.trim() } : {};
    await api<Binding>(`/ai-chat/chats/${chatId}/character`, { data: { episode: n, ...goal } }, 'PUT').then(setBinding, () => {});
    setChapter({ n, title: topic.trim(), at: Date.now(), kind: 'episode' });
    spectating.current = { done: 0, total: turns, paused: false };
    setSpectate(spectating.current);
    if (minds && topic.trim()) await (chain.current = chain.current.catch(() => {}).then(() => sayLine({ role: 'narrator', name: 'Narrator', text: topic.trim() })));
    await run();
  };
  // Writing pauses the episode (the turn on its way still ends).
  useEffect(() => {
    if (draft.trim() && spectating.current && !spectating.current.paused) setSpectate(s => (s ? { ...s, paused: true } : s));
  }, [draft]);
  useEffect(() => { if (spectate?.paused && spectating.current) spectating.current = { ...spectating.current, paused: true }; }, [spectate?.paused]);

  /** Before a message of the person goes: the greeting(s) on a new chat, and who answers. */
  const prepare = async (text: string) => {
    if (!active) return;
    clearTimeout(autoTimer.current);
    if (minds) return mindsRound(text);
    if (empty) {
      // Written with the names in: the model reads them as they are.
      const list = character
        ? (greetings[greeting] ? [{ id: character.id, name: character.name, text: resolveMacros(greetings[greeting], character.name, you) }] : [])
        : members.filter(m => !muted.has(m.id)).map(m => ({ id: m.id, name: m.name, text: resolveMacros(m.data.group_greetings?.[0] || m.data.first_mes || '', m.name, you) })).filter(g => g.text.trim());
      if (list.length) await chat.run({ type: 'character-greet', greetings: list });
    }
    if (group) {
      const next = round(text, null);
      queue.current = next.slice(1);
      if (next[0]) await turn(next[0], false);
    }
  };

  /** A reply with no message of the person: the next in line, or (`id`) that member, even muted. */
  const nudge = async (id?: string) => {
    if (minds) return active ? mindsRound('', id) : undefined;
    if (!active || chat.transcript.busy) return;
    // A new chat: the greeting goes in with the first message; an empty send has nothing to answer yet.
    if (empty && !id) return;
    if (empty) await prepare('');
    const last = [...messages].reverse().find(m => m.role === 'assistant' || m.role === 'user') as any;
    // One character after its own reply: it goes on from its words (a new turn would answer the person's line again).
    if (character && !id && last?.role === 'assistant') return chat.run({ type: 'message-continue', live: true, speaker: character.id }).then(() => {});
    const lastSpeaker = [...who].reverse().find(w => w)?.id ?? null;
    const next = id ? [id] : group ? round(textOf(last), lastSpeaker, true) : character ? [character.id] : [];
    queue.current = id ? [] : next.slice(1);
    if (next[0]) await turn(next[0], true);
  };

  // A turn ended: the next in this round speaks; then, in auto mode, a new round after a pause.
  const wasBusy = useRef(false);
  useEffect(() => {
    const ended = wasBusy.current && !chat.transcript.busy;
    wasBusy.current = chat.transcript.busy;
    if (!ended || !group) return;
    const next = queue.current.shift();
    if (next) {
      turn(next, true).catch(() => {});
      return;
    }
    if (!auto) return;
    autoTimer.current = setTimeout(() => {
      if (draftRef.current.trim()) return;
      nudge().catch(() => {});
    }, (group.data.auto_delay ?? 5) * 1000);
  }, [chat.transcript.busy]);
  // Writing stops auto mode (what is already queued still answers).
  useEffect(() => {
    if (draft.trim() && auto) {
      setAuto(false);
      clearTimeout(autoTimer.current);
    }
  }, [draft]);
  useEffect(() => () => clearTimeout(autoTimer.current), []);

  return {
    active, binding, character, group, members, roster, persona, personas, linked, you, who, lastWords, lastEntry, felt, reading: busyReading, empty, chosen, vn,
    current, chapter, timeline, bonds, thought, emotionAt, outfitOf, portraitOf, profileOverrideIdFor, profileIdFor, profileFor, spriteExpressionsFor, profileBackgroundFor, setProfileBackground, setProfileFor,
    settings, setSettingsNow: setSettings,
    minds, live, busy, spectate, watch, timeJumps, setTimeJumps: keepTimeJumps,
    pauseWatch: () => setSpectate(s => (s ? { ...s, paused: true } : s)),
    resumeWatch: () => { if (!spectating.current) return; spectating.current = { ...spectating.current, paused: false }; setSpectate(spectating.current); run(); },
    stopWatch: () => { spectating.current = null; setSpectate(null); },
    moreWatch: (n: number) => { if (!spectating.current) return; spectating.current = { ...spectating.current, total: spectating.current.total + n }; setSpectate(spectating.current); },
    talking: minds ? Boolean(live) : chat.transcript.busy && lastReply != null && lastIndex === messages.length - 1,
    /** The person spoke last (their persona steps forward). */
    youLast: !live && roleOf([...messages].reverse().find(typed) ?? { role: '' }) === 'user',
    choices: choices && choices.entryId === current.entryId ? choices.list : [], choosing, askChoices,
    youAvatar: persona?.avatar ? fileUrl(persona.avatar) : undefined,
    /** Locked to the chat (else it follows the character's lock, then the default). */
    locked: Boolean(binding?.persona_id),
    setVn: (patch: Partial<typeof vn>) => {
      const next = { ...vn, ...patch };
      setSettings(s => (s ? { ...s, vn: next } : s));
      return api<Settings>('/ai-chat/roleplay', { vn: next }, 'PUT').then(setSettings);
    },
    exportChat: (format: 'st' | 'txt') => {
      const lines = chatLines(messages as any, character ? { id: character.id, name: character.name } : null, you, textOf);
      const name = character?.name ?? group?.name ?? 'chat';
      const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
      download(new Blob([format === 'st' ? chatToSt(lines, you, name) : chatToText(lines)], { type: format === 'st' ? 'application/jsonl' : 'text/plain' }), `${name} - ${stamp}.${format === 'st' ? 'jsonl' : 'txt'}`);
    },
    greetings, greeting,
    /** Another greeting, before the first message. */
    swipe: (by: number) => greetings.length > 1 && saveBinding({ data: { greeting: (greeting + by + greetings.length) % greetings.length } }),
    prepare, nudge, saveBinding,
    choose: (id: string | null) => setChosen(id),
    auto,
    setAuto: (on: boolean) => {
      setAuto(on);
      clearTimeout(autoTimer.current);
      if (on && !busy) nudge().catch(() => {});
    },
    mute: (id: string, on: boolean) => {
      if (!group) return Promise.resolve();
      const list = (group.data.members ?? []).map(m => (m.id === id ? { ...m, muted: on } : m));
      setGroup({ ...group, data: { ...group.data, members: list } });
      return api(`/ai-chat/groups/${group.id}`, { data: { members: list } }, 'PATCH').catch(() => load());
    },
  };
}

export type Cast = ReturnType<typeof useCast>;
