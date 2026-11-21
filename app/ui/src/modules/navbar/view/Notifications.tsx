// Frame: the bell. What needs you (Pi waiting in a chat) or went wrong (Pi
// stopped), on every tab. A click opens where it happened. Music widget
// appears only when music is active, using only basics.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../i18n';
import { navigate } from '../../../navigate';
import { type Notification, useNotifications } from '../scripts/notifications';

type MusicNow = { path: string; title: string; now: number; total: number; playing: boolean; repeat: 'off' | 'all' | 'one'; folderOnly: boolean; shuffle: boolean } | null;

function MusicMiniWidget() {
 const [now, setNow] = useState<MusicNow>(null);
 useEffect(() => {
 const handler = (e: Event) => {
 const ce = e as CustomEvent<MusicNow>;
 (window as any).__vesper_last_music = ce.detail;
 setNow(ce.detail);
 };
 window.addEventListener('vesper:music_now', handler as EventListener);
 const last = (window as any).__vesper_last_music as MusicNow | undefined;
 if (last) setNow(last);
 return () => window.removeEventListener('vesper:music_now', handler as EventListener);
 }, []);
 if (!now ||!now.path) return null;
 const repeatLabel = now.repeat === 'off'? t('music.repeat_off') : now.repeat === 'all'? t('music.repeat_all') : t('music.repeat_one');
 return (
 <Stack gap={2} className="vesper-notif-music">
 <Row gap={2} className="vesper-notif-music-head">
 <Icon name="music" size={14} />
 <Stack as="strong" gap={0} grow className="vesper-notif-music-title" title={now.path}>{now.title}</Stack>
 </Row>
 <div class="vesper-notif-music-slider">
 <Slider value={[now.now]} min={0} max={Math.max(1, now.total || 100)} step={1} label={t('music.position')}
 format={(v: number) => `${Math.floor(v/60)}:${String(Math.floor(v%60)).padStart(2,'0')}`}
 onValueChange={([v]: number[]) => window.dispatchEvent(new CustomEvent('vesper:music_seek', { detail: { value: v } }))} />
 </div>
 <Row gap={1} justify="center" wrap className="vesper-notif-music-controls">
 <Toggle size="sm" pressed={now.shuffle} onPressedChange={() => window.dispatchEvent(new CustomEvent('vesper:music_shuffle'))}
 title={t('music.shuffle')} aria-label={t('music.shuffle')}><Icon name="shuffle" size={12} /></Toggle>
 <Button iconOnly size="sm" variant="ghost" icon="skip-back" title={t('music.previous')} aria-label={t('music.previous')} onClick={() => window.dispatchEvent(new CustomEvent('vesper:music_prev'))} />
 <Button iconOnly size="sm" variant="ghost" icon="square" title={t('music.stop')} aria-label={t('music.stop')} onClick={() => window.dispatchEvent(new CustomEvent('vesper:music_stop'))} />
 <Button iconOnly variant="primary" icon={now.playing? 'pause' : 'play'} title={t(now.playing? 'music.pause' : 'music.play')} aria-label={t(now.playing? 'music.pause' : 'music.play')} onClick={() => window.dispatchEvent(new CustomEvent('vesper:music_toggle'))} />
 <Button iconOnly size="sm" variant="ghost" icon="skip-forward" title={t('music.next')} aria-label={t('music.next')} onClick={() => window.dispatchEvent(new CustomEvent('vesper:music_next'))} />
 <Toggle size="sm" pressed={now.repeat!== 'off'} onPressedChange={() => window.dispatchEvent(new CustomEvent('vesper:music_repeat'))}
 title={repeatLabel} aria-label={repeatLabel} className={now.repeat!== 'off'? 'vesper-music-on' : ''}><Row gap={1}><Icon name="repeat" size={12} />{now.repeat === 'one'? '1' : ''}</Row></Toggle>
 <Toggle size="sm" pressed={now.folderOnly} onPressedChange={() => window.dispatchEvent(new CustomEvent('vesper:music_folder'))}
 title={t('music.folder_only')} aria-label={t('music.folder_only')} className={now.folderOnly? 'vesper-music-on' : ''}><Icon name="folder" size={12} /></Toggle>
 </Row>
 <TypographyMuted>{now.playing? t('music.playing') : t('music.paused')} · {repeatLabel}{now.folderOnly? ' · folder' : ''}</TypographyMuted>
 </Stack>
 );
}

const LEVEL_ICON: Record<string, string> = { action: 'bell', problem: 'warning', info: 'info' };

function text(n: Notification) {
 const key = `notification.${n.message_key}`;
 const params = Object.fromEntries(Object.entries(n.params).map(([k, v]) => [k, v?? t('rules.untitled_chat')]));
 const rendered = t(key, params);
 return rendered === key? n.fallback_text : rendered;
}

export function Notifications() {
 const { list, loaded, error, reload, unread, read, dismiss } = useNotifications();
 const [open, setOpen] = useState(false);
 const [ringCycle, setRingCycle] = useState(0);
 const previous = useRef<Map<string, { occurrences: number; updated_at: number }> | null>(null);
 useEffect(() => {
   // The initial fetch is a baseline, not a new notification. A repeated
   // deduplicated notification also rings when its occurrence count grows.
   if (!loaded) return;
   const next = new Map(list.map(n => [n.id, { occurrences: n.occurrences, updated_at: n.updated_at }]));
   if (previous.current && list.some(n => {
     if (n.read_at) return false;
     const old = previous.current!.get(n.id);
     return !old || n.occurrences > old.occurrences;
   })) setRingCycle(cycle => cycle + 1);
   previous.current = next;
 }, [loaded, list]);
 const go = (n: Notification) => {
 read(n.id);
 if (n.link) navigate(n.link);
 setOpen(false);
 };
 return (
 <Popover open={open} onOpenChange={next => { setOpen(next); if (next) void reload(); }} className="vesper-notifications">
 <PopoverTrigger>
 <Button iconOnly variant="ghost" className={ringCycle ? 'vesper-notifications-bell is-ringing' : 'vesper-notifications-bell'} title={t('notifications.title')} aria-label={t('notifications.title')}>
  <Icon key={ringCycle} name="bell" size={16} />
 </Button>
 {unread > 0 && <Badge variant="red" className="vesper-notifications-count">{unread}</Badge>}
 </PopoverTrigger>
 <PopoverContent align="end" className="vesper-notifications-panel"><Stack gap={2}>
 <MusicMiniWidget />
 {error && <Alert tone="err">{t('notifications.unavailable')} <Button size="xs" variant="outline" icon="refresh" onClick={() => void reload()}>{t('notifications.retry')}</Button></Alert>}
 {!loaded ? <TypographyMuted>{t('notifications.loading')}</TypographyMuted> : list.length === 0 && !error ? (
 <Empty><EmptyTitle>{t('notifications.none')}</EmptyTitle></Empty>
 ) : (
 <Stack gap={1}>
 {list.map(n => (
 <Item key={n.id} active={!n.read_at} onClick={() => go(n)} title={text(n)}>
 <ItemMedia icon={LEVEL_ICON[n.level]?? 'bell'} />
 <ItemContent>
 <ItemTitle>{text(n)}{n.occurrences > 1 && ` ×${n.occurrences}`}</ItemTitle>
 <ItemDescription>{new Date(n.updated_at).toLocaleTimeString()}</ItemDescription>
 </ItemContent>
 <ItemActions>
 {n.link && (
 <Button size="xs" variant="ghost" icon="arrowRight" title={t('notifications.open')}
 onClick={(e: Event) => { e.stopPropagation(); go(n); }}>
 {t('notifications.open')}
 </Button>
 )}
 <Button iconOnly variant="ghost" icon="close" title={t('notifications.dismiss')} aria-label={t('notifications.dismiss')}
 onClick={(e: Event) => { e.stopPropagation(); dismiss(n.id); }} />
 </ItemActions>
 </Item>
 ))}
 </Stack>
 )}
 </Stack></PopoverContent>
 </Popover>
 );
}
