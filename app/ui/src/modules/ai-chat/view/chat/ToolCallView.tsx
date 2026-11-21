// One tool call in the transcript: a one-line summary that opens to a view
// made for that tool (a terminal for the shell and file tools, each family
// its own — toolConsole.ts; results for web search, a link to the note for
// notes.*), JSON for anything else; the
// images a tool returned (canvas look, read of a picture) under any of them.
// FIX: real running animation, elapsed timer, pulsating border, no flicker
import { useEffect, useState } from 'preact/hooks';
import { ImageViewer, SimpleImage } from '/ui/components/basics/image/Image.tsx';
import '/ui/components/basics/image/image.css';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { Console } from '/ui/components/basics/console/Console.tsx';
import { CollapsibleLine } from '/ui/components/basics/collapsible/Collapsible.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { toolIconName } from '/ui/components/basics/icon/toolIcon.ts';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyLink, TypographyList, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import { navigate } from '../../../../navigate';
import { toolConsole, type ToolConsole } from '../../scripts/chat/toolConsole';
import { formatElapsed } from '../../scripts/chat/piStatus';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export interface CallView { name: string; args: any; status: 'running' | 'done' | 'error' | 'cancelled'; output: string; images?: string[]; details?: any; startedAt?: number; endedAt?: number }

const short = (text: unknown, max = 80) => {
 const s = String(text?? '').replace(/\s+/g, ' ').trim();
 return s.length > max? `${s.slice(0, max - 1)}…` : s;
};

/** What the call is about, shown next to its name (Aurora's tool line):
 * `$ command`, `path:line +count`, `path · 1,234 chars`, `path · 2 changes`. */
function summary({ name, args }: CallView): string {
 const a = args && typeof args === 'object'? args : {};
 const path = a.path?? a.file_path;
 switch (name) {
 case 'bash': return short(`$ ${a.command?? ''}`, 160);
 case 'read': return short(`${path?? '.'}${a.offset? `:${a.offset}` : ''}${a.limit? ` +${a.limit}` : ''}`, 160);
 case 'write': return short(typeof a.content === 'string'? `${path?? ''} · ${t('chat.tool_chars', { count: a.content.length.toLocaleString() })}` : path?? '', 160);
 case 'edit': {
 const count = Array.isArray(a.edits)? a.edits.length : a.oldText!== undefined? 1 : 0;
 return short(count? `${path?? ''} · ${t('chat.tool_changes', { count })}` : path?? '', 160);
 }
 case 'ls': return short(path?? '.', 160);
 case 'grep': case 'find': return short([a.pattern, path].filter(Boolean).join(' · '), 160);
 case 'vesper_web_search': return short(a.query, 160);
 case 'vesper_web_fetch': return short(a.url, 160);
 default: return Object.keys(a).length? short(JSON.stringify(a), 160) : '';
 }
}

/** A call's terminal; a shell command also opens in the Terminal tab (typed there, not run). */
export function ToolTerminal({ terminal, shell }: { terminal: ToolConsole; shell: boolean }) {
 return <Console {...terminal} copyLabel={t('chat.code_copy')} copiedLabel={t('chat.code_copied')} runningLabel={t('chat.activity_running')}
 actions={shell && <Button iconOnly size="sm" variant="ghost" icon="terminal" title={t('chat.open_in_terminal')} onClick={() => navigate({ view: 'terminal', input: terminal.command })} />} />;
}

function Body({ call }: { call: CallView }) {
 const { name, args, output, details } = call;
 const terminal = toolConsole(call);
 if (terminal) return <ToolTerminal terminal={terminal} shell={name === 'bash'} />;
 switch (name) {
 case 'edit':
 return <CodeView lang="json" text={JSON.stringify(args?.edits?? args, null, 2)} />;
 case 'vesper_web_search':
 return (
 <TypographyList>
 {(details?.results?? []).map((r: any, i: number) => (
 <li key={i}><TypographyLink href={r.url}>{r.title || r.url}</TypographyLink>{r.snippet && <TypographyMuted>{r.snippet}</TypographyMuted>}</li>
 ))}
 </TypographyList>
 );
 case 'vesper_web_fetch':
 return (
 <>
 {details?.url && <TypographyLink href={details.url}>{details.title || details.url}</TypographyLink>}
 <CodeView lang="text" text={short(details?.text?? output, 1500)} />
 </>
 );
 default:
 if (name.startsWith('vesper_notes_') && (details?.note_id || args?.note_id)) {
 const id = details?.note_id?? args.note_id;
 return (
 <>
 <Button size="sm" variant="ghost" icon="note" onClick={() => navigate({ view: 'scratchpad', id })}>{t('chat.open_note')}</Button>
 {output && <CodeView lang="text" text={short(output, 1500)} />}
 </>
 );
 }
 return <><CodeView lang="json" text={JSON.stringify(args, null, 2)} />{output && <CodeView lang="output" text={output} />}</>;
 }
}

const TONE = { running: 'running', done: 'success', error: 'error', cancelled: 'error' } as const;

/** The tests of an edited file, run after the edit (crate …/chat/ghost.rs). */
export type Ghost = { status: 'running' } | { status: 'pass' | 'fail' | 'timeout' | 'error'; test?: string; output?: string; duration_ms?: number };
const GHOST_BADGE = { running: 'secondary', pass: 'green', fail: 'destructive', timeout: 'outline', error: 'outline' } as const;

function GhostResult({ ghost, onFix }: { ghost: Ghost; onFix?: (text: string) => void }) {
 if (ghost.status === 'running') return null;
 const secs = ghost.duration_ms? ` · ${(ghost.duration_ms / 1000).toFixed(1)}s` : '';
 return (
 <Stack gap={2} className={`vesper-ghost is-${ghost.status}`}>
 <TypographyMuted>{t(`chat.tests_${ghost.status}`)}{ghost.test && ` — ${ghost.test}`}{secs}</TypographyMuted>
 {ghost.status!== 'pass' && ghost.output && <CodeView lang="output" text={ghost.output} />}
 {ghost.status === 'fail' && onFix && (
 <Button size="sm" variant="outline" icon="send" onClick={() => onFix(t('chat.tests_fix_prompt', { test: ghost.test?? '', output: ghost.output?? '' }))}>{t('chat.tests_fix')}</Button>
 )}
 </Stack>
 );
}

/** Elapsed timer for running tool */
function Elapsed({ startedAt }: { startedAt?: number }) {
 const [now, setNow] = useState(Date.now());
 useEffect(() => {
 if (!startedAt) return;
 const id = setInterval(() => setNow(Date.now()), 1000);
 return () => clearInterval(id);
 }, [startedAt]);
 if (!startedAt) return null;
 const ms = now - startedAt;
 return <span class="vesper-tool-elapsed" title={t('chat.tool_time_title')}>{formatElapsed(ms)}</span>;
}

/** A tool call is the basic Collapsible's line: what it is about, its own view inside. */
export function ToolCallView({ call, open, onOpenChange, onRevert, ghost, onFix }: {
 call: CallView; open?: boolean; onOpenChange?: (open: boolean) => void; onRevert?: () => void; ghost?: Ghost; onFix?: (text: string) => void;
}) {
 const failed = call.status === 'error'? t('chat.tool_failed') : call.status === 'cancelled'? t('chat.tool_cancelled') : undefined;
 const badge = failed?? (ghost && t(`chat.tests_badge_${ghost.status}`));
 const tone = ghost?.status === 'fail' && call.status === 'done'? 'error' : TONE[call.status];
 const isRunning = call.status === 'running';
 const [toolViewer, setToolViewer] = useState<{ open: boolean; index: number }>({ open: false, index: 0 });
 const toolImages = call.images ?? [];

 return (
 <CollapsibleLine label={call.name.replace(/^vesper_/, '')} about={summary(call)} tone={tone} badge={badge} badgeVariant={failed? 'destructive' : ghost && GHOST_BADGE[ghost.status]} defaultOpen={open} onOpenChange={onOpenChange}
 className={isRunning? 'is-running' : ''}
 toolIcon={toolIconName(call.name)}
 endContent={
 isRunning? <Row gap={1}><Elapsed startedAt={call.startedAt} /><Spinner size={11} /></Row> : undefined
 }
 >
 <Body call={call} />
 {ghost && <GhostResult ghost={ghost} onFix={onFix} />}
 {onRevert && <Button size="sm" variant="ghost" icon="undo" onClick={onRevert}>{t('chat.revert_change')}</Button>}
 {toolImages.map((src, i) => (
   <button key={i} type="button" class="vesper-tool-image-button" onClick={() => setToolViewer({ open: true, index: i })}>
     <SimpleImage src={src} alt="" className="vesper-tool-image" radius="md" expandable={false} />
   </button>
 ))}
 {toolViewer.open && toolImages.length > 0 && (
   <ImageViewer
     open
     onOpenChange={(o: boolean) => setToolViewer(v => ({ ...v, open: o }))}
     items={toolImages.map((src: string, i: number) => ({ src, title: `${i + 1}/${toolImages.length}`, subtitle: call.name, meta: { status: call.status, output: (call.output ?? '').slice(0, 240) } }))}
     index={Math.min(toolViewer.index, toolImages.length - 1)}
     onIndexChange={(i: number) => setToolViewer(v => ({ ...v, index: i }))}
     checker={false}
     status={isRunning ? 'drawing-image' : call.status === 'error' || call.status === 'cancelled' ? 'error' : undefined}
     statusText={isRunning ? t('chat.tool_running') : call.status === 'error' ? t('chat.tool_failed') : call.status === 'cancelled' ? t('chat.tool_cancelled') : undefined}
   />
 )}
 {isRunning && <div class="vesper-tool-running-bar"><div class="vesper-tool-running-bar-fill" /></div>}
 </CollapsibleLine>
 );
}
