// A chat played with characters, seen from the chat: who is in it (a group's
// members: speak now, mute, answer my next message), auto mode, the greeting
// before the first message, and the chat's own settings (who plays, as which
// persona, the Author's Note, the scenario, its lorebook and data bank).
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Field, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Message as Bubble, MessageHeader } from '/ui/components/basics/message/Message.tsx';
import { Markdown } from '/ui/components/basics/markdown/Markdown.tsx';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '/ui/components/basics/sheet/Sheet.tsx';
import { Card, CardContent, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../../i18n';
import type { Cast } from '../../scripts/characters/useCast.ts';
import { resolveMacros } from '../../scripts/characters/card.ts';
import { personaFor } from '../../scripts/characters/group.ts';
import { spriteFor } from '../../scripts/characters/sprites.ts';
import { Bond, Heartbeat, MemoriesButton, paintPlace, takePhoto } from './VnExtras.tsx';
import { useEffect, useState } from 'preact/hooks';
import { DiaryDialog } from './Diary.tsx';
import { RoutinesDialog } from './Routines.tsx';
import { onAutoWhy } from '../../scripts/characters/imagine.ts';
import { fileUrl, useLibrary, type Settings } from '../../scripts/characters/useLibrary.ts';
import { api } from '../../../../api';
import type { CastView } from '../chat/TranscriptView.tsx';
import { BankPanel } from './BankPanel.tsx';
import { LanguageSelect, NoteFields } from './DefaultsPanel.tsx';
import { LongField, Portrait } from './parts.tsx';
import { linkPersona } from './PersonasPanel.tsx';
import './characters.css';

export function castView(cast: Cast): CastView | undefined {
  if (!cast.active) return undefined;
  const all = [...(cast.character ? [cast.character] : []), ...cast.members];
  return {
    solo: cast.character ? { id: cast.character.id, name: cast.character.name } : null,
    avatars: Object.fromEntries(all.filter(c => c.avatar).map(c => [c.id, fileUrl(c.avatar)])),
    you: cast.you || undefined,
    youAvatar: cast.youAvatar,
    // Each reply's face: the sprite of what it felt (a model's reading kept with the chat, else its words).
    faceOf: (id, message) => {
      const c = all.find(x => x.id === id);
      const exprs = c ? cast.spriteExpressionsFor?.(c) ?? c.data.expressions : undefined;
      const sprite = exprs && spriteFor(exprs, cast.emotionAt(message), message.entryId ?? '', cast.outfitOf(c));
      return sprite ? fileUrl(sprite) : undefined;
    },
  };
}

export function CastBar({ cast, onSettings, busy, onError, topic = '', onTopicUsed }: { cast: Cast; onSettings: () => void; busy: boolean; onError: (text: string) => void; topic?: string; onTopicUsed?: () => void }) {
  const [painting, setPainting] = useState(false);
  const [routinesOpen, setRoutinesOpen] = useState(false);
  const [diaryOpen, setDiaryOpen] = useState(false);
  const [why, setWhy] = useState('');
  useEffect(() => onAutoWhy(setWhy), []);
  const working = Boolean(cast.binding?.data.work);
  if (!cast.active) return null;
  const fail = (e: any) => onError(errorText(e?.code ?? String(e)));
  const manual = cast.group?.data.strategy === 'manual';
  return (
    <Row gap={2} wrap className="vesper-cast" aria-label={t('chars.cast')}>
      {cast.character && (
        <Row gap={2}>
          <Portrait name={cast.character.name} avatar={cast.character.avatar} size="sm" shape="circle" />
          <strong>{cast.character.name}</strong>
        </Row>
      )}
      {cast.group && (
        <Row gap={1} wrap>
          <Badge variant="secondary"><Icon name="layers" size={11} /> {cast.group.name}</Badge>
          {cast.minds && <Badge variant="outline" title={t('chars.minds_help')}>🧠 {t('chars.minds_n', { n: cast.members.length })}</Badge>}
          {cast.roster.map(m => {
            const rec = cast.members.find(x => x.id === m.id)!;
            return (
              <DropdownMenu key={m.id}>
                <DropdownMenuTrigger>
                  <Button variant="ghost" size="sm" title={cast.minds ? t('chars.mind_of', { name: m.name }) : m.name} className={['vesper-cast-member', m.muted && 'is-muted', cast.chosen === m.id && 'is-chosen', cast.live?.speaker === m.id && 'is-writing'].filter(Boolean).join(' ')}>
                    <Portrait name={m.name} avatar={rec.avatar} size="sm" shape="circle" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuLabel>{m.name}</DropdownMenuLabel>
                  {cast.minds && <DropdownMenuLabel>{cast.binding?.data.minds?.[m.id] ? t('chars.mind_session', { id: cast.binding.data.minds[m.id].slice(0, 8) }) : t('chars.mind_new')}</DropdownMenuLabel>}
                  <DropdownMenuItem icon="send" disabled={busy} onClick={() => cast.nudge(m.id).catch(fail)}>{t('chars.speak_now')}</DropdownMenuItem>
                  {manual && <DropdownMenuItem icon="pointer" onClick={() => cast.choose(cast.chosen === m.id ? null : m.id)}>{t(cast.chosen === m.id ? 'chars.answer_random' : 'chars.answer_next')}</DropdownMenuItem>}
                  <DropdownMenuItem icon={m.muted ? 'volume' : 'volumeOff'} onClick={() => cast.mute(m.id, !m.muted)}>{t(m.muted ? 'chars.unmute' : 'chars.mute')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            );
          })}
        </Row>
      )}
      {cast.vn.style !== 'off' && (cast.character ? [cast.character] : cast.members).map(c => <Bond key={c.id} value={cast.bonds[c.id] ?? 50} name={c.name} />)}
      {cast.vn.style !== 'off' && <Heartbeat cast={cast} />}
      {cast.persona && (
        <Badge variant="outline" title={t(cast.locked ? 'chars.persona_locked_chat' : 'chars.persona_follows')}>
          <Portrait name={cast.persona.name} avatar={cast.persona.avatar} size="xs" shape="circle" /> {t('chars.as_persona', { name: cast.persona.name })}
          {cast.locked && <Icon name="lock" size={11} />}
        </Badge>
      )}
      <Spacer />
      {/* A group watched: each member its own mind, or one chat whoever comes next speaks on in. */}
      {(cast.minds || (cast.group && !cast.empty)) && (
        <DropdownMenu>
          <DropdownMenuTrigger><Button size="sm" variant={cast.spectate ? 'outline' : 'ghost'} title={t('chars.watch_help')}>🎬 {t('chars.watch')}</Button></DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuLabel>{topic.trim() ? t('chars.watch_topic', { topic: topic.trim().slice(0, 40) }) : t('chars.watch_topic_hint')}</DropdownMenuLabel>
            {[6, 12, 30].map(n => (
              <DropdownMenuItem key={n} icon="play" disabled={Boolean(cast.spectate)} onClick={() => { cast.watch(n, topic).catch(fail); onTopicUsed?.(); }}>{t('chars.watch_turns', { n })}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {/* On, a picture follows every reply: seen here, one click turns it off (the pictures menu turns it on). */}
      {cast.settings?.images?.auto_every === 1 && (
        <Button size="sm" variant="outline" title={why ? `${t(why)}\n${t('pics.auto_on_help')}` : t('pics.auto_on_help')} onClick={() => api<Settings>('/ai-chat/roleplay', { images: { auto_every: 0 } }, 'PUT').then(cast.setSettingsNow, () => {})}>📸 {t('pics.auto_on')}</Button>
      )}
      {/* Work mode: this chat's character keeps Pi's tools, in character (the card stays as it is). */}
      {cast.character && (
        <Button size="sm" variant={working ? 'outline' : 'ghost'} active={working} title={t(working ? 'chars.work_on' : 'chars.work_help')} onClick={() => { cast.saveBinding({ data: { work: !working } }).catch(fail); }}>🛠 {t('chars.work')}</Button>
      )}
      {cast.character && (
        <DropdownMenu>
          <DropdownMenuTrigger><Button size="sm" variant={cast.spectate ? 'outline' : 'ghost'} disabled={cast.empty} title={t('chars.life_help')}>🌱 {t('chars.life')}</Button></DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuLabel>{topic.trim() ? t('chars.life_goal', { goal: topic.trim().slice(0, 50) }) : cast.binding?.data.goal ? t('chars.life_goal', { goal: cast.binding.data.goal.slice(0, 50) }) : t('chars.life_goal_hint')}</DropdownMenuLabel>
            {[6, 12, 30].map(n => (
              <DropdownMenuItem key={n} icon="play" disabled={Boolean(cast.spectate) || busy} onClick={() => { cast.watch(n, topic).catch(fail); onTopicUsed?.(); }}>{t('chars.life_steps', { n })}</DropdownMenuItem>
            ))}
            <DropdownMenuCheckboxItem checked={cast.timeJumps} onCheckedChange={(on: boolean) => cast.setTimeJumps(on)}>⏳ {t('chars.life_time_jumps')}</DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon="clock" onClick={() => setRoutinesOpen(true)}>⏰ {t('chars.routines')}</DropdownMenuItem>
            <DropdownMenuItem icon="book" onClick={() => setDiaryOpen(true)}>📔 {t('chars.diary')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {routinesOpen && <RoutinesDialog cast={cast} onClose={() => setRoutinesOpen(false)} />}
      {diaryOpen && <DiaryDialog cast={cast} onClose={() => setDiaryOpen(false)} />}
      {cast.group && (
        <Toggle pressed={cast.auto} onPressedChange={cast.setAuto} title={t('chars.auto_mode_help')} aria-label={t('chars.auto_mode')}>
          <Icon name="repeat" size={14} /> {t('chars.auto')}
        </Toggle>
      )}
      <Button iconOnly size="sm" variant="ghost" icon="skipForward" disabled={busy} title={t('chars.nudge')} onClick={() => cast.nudge().catch(fail)} />
      <DropdownMenu>
        <DropdownMenuTrigger><Button iconOnly size="sm" variant={cast.vn.style === 'off' ? 'ghost' : 'outline'} icon="image" title={t('chars.vn')} /></DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>{t('chars.vn')}</DropdownMenuLabel>
          {(['off', 'stage', 'classic'] as const).map(style => (
            <DropdownMenuRadioItem key={style} checked={cast.vn.style === style} onClick={() => cast.setVn({ style }).catch(fail)}>{t(`chars.vn_${style}`)}</DropdownMenuRadioItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem checked={cast.vn.focus} onCheckedChange={(on: boolean) => cast.setVn({ focus: on }).catch(fail)}>{t('chars.vn_focus')}</DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={cast.vn.letterbox} onCheckedChange={(on: boolean) => cast.setVn({ letterbox: on }).catch(fail)}>{t('chars.vn_letterbox')}</DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={cast.vn.reader === 'model'} onCheckedChange={(on: boolean) => cast.setVn({ reader: on ? 'model' : 'words' }).catch(fail)}>{t('chars.vn_reader_model')}</DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={cast.vn.blips} onCheckedChange={(on: boolean) => cast.setVn({ blips: on }).catch(fail)}>{t('chars.vn_blips')}</DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={cast.vn.music} onCheckedChange={(on: boolean) => cast.setVn({ music: on }).catch(fail)}>{t('chars.vn_music')}</DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={cast.vn.choices} onCheckedChange={(on: boolean) => cast.setVn({ choices: on }).catch(fail)}>{t('chars.vn_choices')}</DropdownMenuCheckboxItem>
          {/* What each one wears here: by the place (its outfits' places), its own clothes, or an outfit picked. */}
          {(cast.character ? [cast.character] : cast.members).filter(c => Object.keys(c.data.outfits ?? {}).length).map(c => {
            const picked = cast.binding?.data.outfits?.[c.id] ?? null;
            const wear = (v: string | null) => cast.saveBinding({ data: { outfits: { [c.id]: v } } }).catch(fail);
            return [
              <DropdownMenuSeparator key={`${c.id}-sep`} />,
              <DropdownMenuLabel key={`${c.id}-label`}>{t('chars.wears', { name: c.name, outfit: cast.outfitOf(c) || t('chars.outfit_own') })}</DropdownMenuLabel>,
              <DropdownMenuRadioItem key={`${c.id}-auto`} checked={picked === null} onClick={() => wear(null)}>{t('chars.outfit_by_place')}</DropdownMenuRadioItem>,
              <DropdownMenuRadioItem key={`${c.id}-own`} checked={picked === 'default'} onClick={() => wear('default')}>{t('chars.outfit_own')}</DropdownMenuRadioItem>,
              ...Object.entries(c.data.outfits ?? {}).map(([n, o]) => (
                <DropdownMenuRadioItem key={`${c.id}-${n}`} checked={picked === n} onClick={() => wear(n)}>{o.nsfw ? '🔞 ' : ''}{n}</DropdownMenuRadioItem>
              )),
            ];
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem icon="image" disabled={cast.vn.style === 'off' || cast.empty} onClick={() => takePhoto(cast).catch(fail)}>{t('chars.vn_photo')}</DropdownMenuItem>
          {(cast.character ? [cast.character] : cast.members).filter((c: any) => (((c.data as any).sprite_profiles ?? []) as any[]).length > 1).map((c: any) => {
            const list = ((c.data as any).sprite_profiles ?? []) as any[];
            const picked = cast.profileOverrideIdFor?.(c) ?? '';
            const currentProfile = list.find((p: any) => p.id === picked);
            return [
              <DropdownMenuSeparator key={`${c.id}-profile-sep`} />,
              <DropdownMenuLabel key={`${c.id}-profile-label`}>{t('chars.sprites_profile_chat', { name: c.name, profile: currentProfile?.name ?? t('chars.sprites_profile_auto') })}</DropdownMenuLabel>,
              <DropdownMenuRadioItem key={`${c.id}-profile-auto`} checked={!picked} onClick={() => { void cast.setProfileFor?.(c, '')?.catch(fail); }}>{t('chars.sprites_profile_auto')}</DropdownMenuRadioItem>,
              ...list.map((p: any) => <DropdownMenuRadioItem key={p.id} checked={picked === p.id} onClick={() => { void cast.setProfileFor?.(c, p.id)?.catch(fail); }}>{p.name}</DropdownMenuRadioItem>),
            ];
          })}
          <DropdownMenuItem icon="brush" disabled={cast.vn.style === 'off' || painting} onClick={() => { setPainting(true); onError(t('chars.vn_painting')); paintPlace(cast, cast.binding!.chat_id).then(place => onError(t('chars.vn_painted', { place })), fail).finally(() => setPainting(false)); }}>{t('chars.vn_paint')}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t('chars.chat_export')}</DropdownMenuLabel>
          <DropdownMenuItem icon="download" disabled={cast.empty} onClick={() => cast.exportChat('st')}>{t('chars.chat_export_st')}</DropdownMenuItem>
          <DropdownMenuItem icon="download" disabled={cast.empty} onClick={() => cast.exportChat('txt')}>{t('chars.chat_export_txt')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {cast.vn.style !== 'off' && cast.binding && <MemoriesButton cast={cast} chatId={cast.binding.chat_id} />}
      <Button iconOnly size="sm" variant="ghost" icon="settings" title={t('chars.chat_settings')} onClick={onSettings} />
    </Row>
  );
}

/** Several personas locked to this character: the first message goes as the one chosen here (locked to the chat). */
function PersonaPick({ cast, onError }: { cast: Cast; onError: (text: string) => void }) {
  if (cast.locked || cast.linked.length < 2) return null;
  return (
    <Stack gap={1}>
      <TypographyMuted>{t('chars.persona_pick')}</TypographyMuted>
      <Row gap={1} wrap>
        {cast.linked.map(p => (
          <Button key={p.id} size="sm" variant={cast.persona?.id === p.id ? 'outline' : 'ghost'} onClick={() => cast.saveBinding({ persona_id: p.id }).catch(e => onError(errorText(e?.code ?? String(e))))}>
            <Portrait name={p.name} avatar={p.avatar} size="xs" shape="circle" /> {p.name}
          </Button>
        ))}
      </Row>
    </Stack>
  );
}

/** The greeting(s) before the first message: swipe for another one; the first send writes it. */
export function GreetingCard({ cast, onError }: { cast: Cast; onError: (text: string) => void }) {
  const you = cast.you || t('chat.you');
  const pick = <PersonaPick cast={cast} onError={onError} />;
  if (cast.character) {
    const c = cast.character;
    const text = cast.greetings[cast.greeting];
    if (!text) return <Stack gap={2}>{pick}<TypographyMuted>{t('chars.no_greeting', { name: c.name })}</TypographyMuted></Stack>;
    return (
      <Stack gap={1}>
        {pick}
        <Bubble tone="assistant">
          <MessageHeader icon={<Portrait name={c.name} avatar={c.avatar} size="xs" shape="circle" />} who={c.name}
            end={cast.greetings.length > 1 && (
              <Row gap={0}>
                <Button iconOnly size="sm" variant="ghost" icon="chevronLeft" title={t('chars.greeting_prev')} onClick={() => cast.swipe(-1)} />
                <TypographyMuted>{cast.greeting + 1}/{cast.greetings.length}</TypographyMuted>
                <Button iconOnly size="sm" variant="ghost" icon="chevronRight" title={t('chars.greeting_next')} onClick={() => cast.swipe(1)} />
              </Row>
            )} />
          <Markdown text={resolveMacros(text, c.name, you)} />
        </Bubble>
        <TypographyMuted>{t('chars.greeting_hint')}</TypographyMuted>
      </Stack>
    );
  }
  const awake = cast.members.filter(m => !cast.roster.find(r => r.id === m.id)?.muted);
  return (
    <Stack gap={2}>
      {pick}
      {awake.map(m => {
        const text = m.data.group_greetings?.[0] || m.data.first_mes;
        return text ? (
          <Bubble key={m.id} tone="assistant">
            <MessageHeader icon={<Portrait name={m.name} avatar={m.avatar} size="xs" shape="circle" />} who={m.name} />
            <Markdown text={resolveMacros(text, m.name, you)} />
          </Bubble>
        ) : null;
      })}
      <TypographyMuted>{t('chars.group_hint')}</TypographyMuted>
    </Stack>
  );
}

/** The chat's own: who plays it, as which persona, its note, scenario, lorebook and data bank. */
export function CastSheet({ cast, chatId, onClose, onError }: { cast: Cast; chatId: string; onClose: () => void; onError: (text: string) => void }) {
  const lib = useLibrary();
  const fail = (e: any) => onError(errorText(e?.code ?? String(e)));
  const b = cast.binding;
  const note = { ...(lib.settings?.note ?? { text: '', position: 'in_chat' as const, depth: 4, frequency: 1, role: 'system' }), ...(b?.data.note ?? {}) };
  const who = b?.group_id ? `group:${b.group_id}` : b?.character_id ? `character:${b.character_id}` : '';
  const save = (body: Record<string, unknown>) => cast.saveBinding(body).catch(fail);
  return (
    <Sheet open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <SheetContent open onOpenChange={(o: boolean) => { if (!o) onClose(); }} side="right">
        <SheetHeader>
          <SheetTitle>{t('chars.chat_settings')}</SheetTitle>
          <SheetDescription>{t('chars.chat_settings_help')}</SheetDescription>
        </SheetHeader>
        <Stack gap={4} overflow="scroll-y" grow>
          <Field orientation="vertical">
            <FieldLabel>{t('chars.who_plays')}</FieldLabel>
            <NativeSelect value={who} aria-label={t('chars.who_plays')} onChange={(e: any) => {
              const [kind, id] = String(e.currentTarget.value).split(':');
              save(kind === 'group' ? { group_id: id } : kind === 'character' ? { character_id: id } : { character_id: null, group_id: null });
            }}>
              <option value="">{t('chars.nobody')}</option>
              <optgroup label={t('chars.characters')}>{(lib.characters ?? []).map(c => <option key={c.id} value={`character:${c.id}`}>{c.name}</option>)}</optgroup>
              <optgroup label={t('chars.groups')}>{lib.groups.map(g => <option key={g.id} value={`group:${g.id}`}>{g.name}</option>)}</optgroup>
            </NativeSelect>
          </Field>
          {cast.active && (
            <>
              <Field orientation="vertical">
                <FieldLabel>{t('chars.persona')}</FieldLabel>
                <NativeSelect value={b?.persona_id ?? ''} aria-label={t('chars.persona')} onChange={(e: any) => save({ persona_id: e.currentTarget.value || null })}>
                  <option value="">{t('chars.persona_auto', { name: personaFor(lib.personas, null, b?.group_id ?? b?.character_id)?.name ?? cast.you })}</option>
                  {lib.personas.map(p => <option key={p.id} value={p.id}>{p.name}{p.data.title ? ` · ${p.data.title}` : ''}</option>)}
                </NativeSelect>
                {cast.persona && (
                  <Row gap={1} wrap>
                    <Toggle size="sm" pressed={cast.locked} onPressedChange={(on: boolean) => save({ persona_id: on ? cast.persona!.id : null })} title={t('chars.persona_lock_chat_help')}>
                      <Icon name={cast.locked ? 'lock' : 'unlock'} size={12} /> {t('chars.persona_lock_chat')}
                    </Toggle>
                    <Toggle size="sm" pressed={cast.linked.some(p => p.id === cast.persona!.id)} onPressedChange={(on: boolean) => linkPersona(lib, cast.persona!.id, (cast.group ?? cast.character)!.id, on).catch(fail)}
                      title={t('chars.persona_lock_character_help', { name: cast.character?.name ?? cast.group?.name ?? '' })}>
                      <Icon name="link" size={12} /> {t('chars.persona_lock_character', { name: cast.character?.name ?? cast.group?.name ?? '' })}
                    </Toggle>
                    <Toggle size="sm" pressed={cast.persona.favorite} disabled={cast.persona.favorite} onPressedChange={() => lib.save('persona', cast.persona!.id, { favorite: true }).catch(fail)} title={t('chars.persona_default_help')}>
                      <Icon name="star" size={12} /> {t('chars.persona_default')}
                    </Toggle>
                  </Row>
                )}
              </Field>
              <LanguageSelect inherit value={b?.data.language ?? ''} onChange={v => save({ data: { language: v } })} />
              <Card size="sm">
                <CardTitle>{t('chars.note')}</CardTitle>
                <CardContent><NoteFields note={note} onSave={patch => save({ data: { note: patch } })} /></CardContent>
              </Card>
              <LongField label={t('chars.scenario_override')} help={t('chars.scenario_override_help')} value={b?.data.scenario ?? ''} rows={3} onSave={v => save({ data: { scenario: v } })} />
              <Field orientation="vertical">
                <FieldLabel>{t('chars.chat_lore')}</FieldLabel>
                <NativeSelect value={b?.world_id ?? ''} aria-label={t('chars.chat_lore')} onChange={(e: any) => save({ world_id: e.currentTarget.value || null })}>
                  <option value="">{t('chars.lore_none')}</option>
                  {lib.worlds.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </NativeSelect>
              </Field>
              <Stack gap={2}>
                <FieldLabel>{t('chars.chat_bank')}</FieldLabel>
                <BankPanel place={{ scope: 'chat', chat_id: chatId }} onNotice={onError} />
              </Stack>
            </>
          )}
        </Stack>
      </SheetContent>
    </Sheet>
  );
}
