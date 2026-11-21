import type { ComponentChildren } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Colored, DiffLines } from '/ui/components/basics/markdown/Markdown.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { ansi, plain } from './ansi.ts';
import './console.css';
import './console.gothic.css';
import './console.circuit.css';
import './console.corners.css';
import './console.luna.css';
import './console.nebula.css';
import './console.pulse-rings.css';
import './console.scanlines.css';

// A command and what it wrote, as a terminal shows them: one block, the
// prompt and the command (breathing a little: the input), stdout then stderr
// (their ANSI colors kept), and how it ended.

/** block: `$` and the command. window: a terminal window's title bar.
 *  powerline: the context as prompt segments. zsh: a two-line prompt, the
 *  context above. retro: a phosphor CRT, one color. */
export type ConsoleVariant = 'block' | 'window' | 'powerline' | 'zsh' | 'retro';

const elapsed = (ms: number) => (ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);

function Copy({ text, label, copiedLabel }: { text: string; label: string; copiedLabel: string }) {
  const [copied, setCopied] = useState(false);
  return <Button iconOnly size="sm" variant="ghost" icon={copied ? 'check' : 'copy'} title={copied ? copiedLabel : label}
    onClick={() => navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); })} />;
}

function Styled({ text }: { text: string }) {
  const runs = useMemo(() => ansi(text), [text]);
  return <>{runs.map((r, i) => {
    const cls = [r.bold && 'is-bold', r.dim && 'is-dim', r.italic && 'is-italic', r.underline && 'is-underline', r.color !== undefined && `is-c${r.color}`].filter(Boolean).join(' ');
    return cls ? <span key={i} class={cls}>{r.text}</span> : r.text;
  })}</>;
}

/** What it wrote: code in its colors (`lang`, a diff's lines marked), or a
 *  terminal's text with its ANSI escapes. */
function Out({ text, lang }: { text: string; lang?: string }) {
  if (lang === 'diff') return <DiffLines text={text} />;
  if (lang) return <Colored text={text} lang={lang} />;
  return <Styled text={text} />;
}

function Prompt({ variant, context }: { variant: ConsoleVariant; context: string[] }) {
  if (variant === 'powerline') return (
    <span class="vesper-console-prompt vesper-console-segs">
      {context.map((c, i) => <span key={i} class="vesper-console-seg">{c}</span>)}
      <span class="vesper-console-arrow" aria-hidden="true">❯</span>
    </span>
  );
  return <span class="vesper-console-prompt" aria-hidden="true">{variant === 'zsh' ? '╰─❯' : '$'}</span>;
}

/** No `command`: only what was written (a log, a run whose code is shown
 *  elsewhere). `running`: still going (a blinking cursor, a spinner in place
 *  of the exit code; skins animate it). `lang`: how the command is colored; `outputLang`:
 *  the output is code (a file, `diff`), not a terminal's text. `context`: where
 *  it runs (folder, branch…), drawn by the variant; `title`: the window's.
 *  `tint`: a color for the variant's chrome (retro's phosphor, powerline's
 *  segments, window's bar). `actions`: more buttons beside the command's copy. */
export function Console({ command, output = '', stderr = '', exitCode, duration, running = false, lang = 'sh', outputLang, variant = 'block', title, context = [], tint, actions,
  copyLabel = 'Copy', copiedLabel = 'Copied', runningLabel = 'Running', className = '' }: {
  command?: string; output?: string; stderr?: string; exitCode?: number; duration?: number; running?: boolean; lang?: string; outputLang?: string;
  variant?: ConsoleVariant; title?: string; context?: string[]; tint?: string; actions?: ComponentChildren;
  copyLabel?: string; copiedLabel?: string; runningLabel?: string; className?: string;
}) {
  const ended = exitCode !== undefined || duration !== undefined;
  return (
    <div class={['vesper-console', `is-${variant}`, running && 'is-running', exitCode && 'is-failed', tint && 'has-tint', className].filter(Boolean).join(' ')}
      style={tint ? { '--vesper-console-tint': tint } : undefined}>
      <div class="vesper-console-body" data-theme-mode="dark">
        {variant === 'window' && (
          <div class="vesper-console-titlebar">
            <span class="vesper-console-dots" aria-hidden="true"><i /><i /><i /></span>
            <span class="vesper-console-title">{title ?? (context.join(' · ') || 'bash')}</span>
          </div>
        )}
        {command !== undefined && (
          <div class="vesper-console-cmd">
            {variant === 'zsh' && <span class="vesper-console-ctx">╭─ {context.join(' · ') || '~'}</span>}
            <Prompt variant={variant} context={context} />
            <pre><code><Colored text={command} lang={lang} /></code></pre>
            <span class="vesper-console-tools">{actions}<Copy text={command} label={copyLabel} copiedLabel={copiedLabel} /></span>
          </div>
        )}
        {(output || stderr || running) && (
          <div class="vesper-console-out">
            <pre>
              <Out text={output} lang={outputLang} />
              {output && stderr && !output.endsWith('\n') && '\n'}
              {stderr && <span class="is-error"><Styled text={stderr} /></span>}
              {running && <span class="vesper-console-cursor" aria-hidden="true" />}
            </pre>
            {(output || stderr) && <span class="vesper-console-tools"><Copy text={(outputLang ? output : plain(output)) + plain(stderr)} label={copyLabel} copiedLabel={copiedLabel} /></span>}
          </div>
        )}
        {(running || ended) && (
          <div class="vesper-console-status">
            {running ? <Spinner size={12} label={runningLabel} /> : <>
              {duration !== undefined && <span>{elapsed(duration)}</span>}
              {exitCode !== undefined && <Badge variant={exitCode ? 'red' : 'green'}>exit {exitCode}</Badge>}
            </>}
          </div>
        )}
      </div>
    </div>
  );
}
