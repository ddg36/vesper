import { useEffect, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { SimpleImage } from '/ui/components/basics/image/Image.tsx';
import '/ui/components/basics/image/image.css';
import { t } from '../../../../i18n';
import { type Kind, type Lines, linesLabel, type Mode, nameOf, QUICK } from '../../scripts/canvas/files';
import type { Picked } from './Preview';

export const MODE_ICON: Record<Mode, string> = { edit: 'edit', suggest: 'bulb', variants: 'copy' };

export interface Prompt { title: string; text: string }

export interface Instruction {
 path: string;
 lines: Lines | null;
 message: string;
 mode: Mode;
 locked?: boolean;
 think?: boolean;
 pick?: Picked | null;
 sketch?: number[][] | null;
 attachment?: string | null;
 edited?: string[];
 image?: string | null;
}

export function AskBar({ path, kind, anchor, pick, sketch, attachment, edited = [], prompts = [], prefill = null, onClearAnchor, onClearPick, onClearSketch, onClearAttachment, onSend }: {
 path: string; kind: Kind; anchor: Lines | null; pick: Picked | null; sketch: number[][]; attachment: string | null; edited?: string[]; prompts?: Prompt[];
 prefill?: { text: string; n: number } | null;
 onClearAnchor: () => void; onClearPick: () => void; onClearSketch: () => void; onClearAttachment: () => void;
 onSend: (instruction: Instruction) => void;
}) {
 const [message, setMessage] = useState('');
 const [mode, setMode] = useState<Mode>('edit');
 const [think, setThink] = useState(false);
 const [locked, setLocked] = useState(true);
 const [menu, setMenu] = useState(false);
 useEffect(() => { if (prefill) setMessage(prefill.text); }, [prefill?.n]);
 const pointed = anchor?? (pick? { from: pick.line, to: pick.line } : null);
 const send = () => {
 if (!message.trim()) return;
 onSend({ path, lines: anchor, message: message.trim(), mode, think, locked: Boolean(anchor) && locked, pick, sketch: sketch.length? sketch : null, attachment, edited });
 setMessage('');
 };
 return (
 <Stack gap={2} className="vesper-canvas-ask">
 <Row gap={1} wrap>
 <Badge variant="outline" className={`vesper-canvas-anchor${pointed? ' is-anchored' : ''}`} onRemove={anchor? onClearAnchor : undefined} removeLabel={t('canvas.clear_anchor')}>
 <Icon name="crosshair" size={12} />
 {nameOf(path)} · {anchor? t('canvas.lines', { lines: linesLabel(anchor) }) : t('canvas.whole_file')}
 {anchor && (
 <button type="button" class="vesper-canvas-lock" aria-pressed={locked? 'true' : 'false'} title={t(locked? 'canvas.locked' : 'canvas.unlocked')} onClick={() => setLocked(l =>!l)}>
 <Icon name={locked? 'lock' : 'unlock'} size={12} />
 </button>
 )}
 </Badge>
 {pick && (
 <Badge variant="outline" className="vesper-canvas-anchor is-anchored" onRemove={onClearPick} removeLabel={t('canvas.clear_pick')}>
 <Icon name="pointer" size={12} />&lt;{pick.tag}&gt; {pick.text && <span class="vesper-canvas-pick-text">{pick.text}</span>}
 </Badge>
 )}
 {sketch.length > 0 && (
 <Badge variant="outline" className="vesper-canvas-anchor is-anchored" onRemove={onClearSketch} removeLabel={t('canvas.clear_sketch')}>
 <Icon name="brush" size={12} />{t('canvas.sketch_strokes', { n: sketch.length })}
 </Badge>
 )}
 {attachment && (
 <Badge variant="outline" className="vesper-canvas-anchor is-anchored" onRemove={onClearAttachment} removeLabel={t('canvas.clear_attachment')}>
 <SimpleImage src={attachment} alt="" size={20} radius="sm" expandable={true} className="vesper-canvas-thumb vesper-image is-thumb" />{t('canvas.attachment')}
 </Badge>
 )}
 {edited.length > 0 && (
 <Badge variant="outline" className="vesper-canvas-edited" title={t('canvas.edited_title')}>
 <Icon name="pencil" size={12} />{t('canvas.edited', { files: edited.map(nameOf).join(', ') })}
 </Badge>
 )}
 <Spacer />
 {QUICK[kind].map(id => (
 <Button key={id} size="sm" variant="ghost" icon="wand" title={t(`canvas.quick.${id}_ask`)} onClick={() => setMessage(t(`canvas.quick.${id}_ask`))}><span>{t(`canvas.quick.${id}`)}</span></Button>
 ))}
 {prompts.length > 0 && (
 <DropdownMenu open={menu} onOpenChange={setMenu}>
 <DropdownMenuTrigger><Button size="sm" variant="ghost" icon="prompt"><span>{t('canvas.my_prompts')}</span></Button></DropdownMenuTrigger>
 <DropdownMenuContent align="end">
 <DropdownMenuLabel>{t('canvas.my_prompts')}</DropdownMenuLabel>
 {prompts.map(p => <DropdownMenuItem key={p.title} icon="prompt" onClick={() => setMessage(p.text)}>{p.title}</DropdownMenuItem>)}
 </DropdownMenuContent>
 </DropdownMenu>
 )}
 </Row>
 <Row gap={2} align="end">
 <Textarea autoGrow maxRows={5} rows={1} className="vesper-canvas-input" value={message} placeholder={t('canvas.ask_placeholder')} aria-label={t('canvas.ask_placeholder')} onInput={(e: Event) => setMessage((e.currentTarget as HTMLTextAreaElement).value)} onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter' &&!e.shiftKey) { e.preventDefault(); send(); } }} />
 <Toggle pressed={think} onPressedChange={setThink} title={t(think? 'canvas.think_on' : 'canvas.think_off')} className="vesper-canvas-think"><Icon name="brain" size={15} /><span>{t('canvas.think')}</span></Toggle>
 <ToggleGroup value={mode} onValueChange={(v: Mode) => v && setMode(v)} className="vesper-canvas-modes">
 {(['edit', 'suggest', 'variants'] as Mode[]).map(m => (<ToggleGroupItem key={m} value={m} icon={MODE_ICON[m]} title={t(`canvas.mode.${m}_title`)}><span>{t(`canvas.mode.${m}`)}</span></ToggleGroupItem>))}
 </ToggleGroup>
 <Button icon="send" disabled={!message.trim()} onClick={send}>{t('canvas.send')}</Button>
 </Row>
 </Stack>
 );
}
