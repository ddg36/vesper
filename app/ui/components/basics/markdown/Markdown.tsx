import type { ComponentChildren } from 'preact';
import { memo } from 'preact/compat';
import { useMemo, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { Separator } from '/ui/components/basics/separator/Separator.tsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '/ui/components/basics/table/Table.tsx';
import { TypographyBlockquote, TypographyH1, TypographyH2, TypographyH3, TypographyH4, TypographyInlineCode, TypographyLink, TypographyList, TypographyP } from '/ui/components/basics/typography/Typography.tsx';
import { type Block, type Inline, parse, StreamingMarkdownParser } from './parse.ts';
import { highlight } from './highlight.ts';
import { previewDoc } from './preview.ts';
import './markdown.css';

/** A fenced code block the caller wants to draw itself (e.g. mermaid);
 *  null = the default code view. */
export type CodeRenderer = (lang: string, text: string) => any;

const HEADINGS = [TypographyH1, TypographyH2, TypographyH3, TypographyH4];

function Lines({ text }: { text: string }) {
  const parts = text.split('\n');
  return <>{parts.map((p, i) => (i ? [<br key={i} />, p] : p))}</>;
}

function Inlines({ nodes }: { nodes: Inline[] }) {
  return (
    <>
      {nodes.map((n, i) => {
        switch (n.t) {
          case 'text': return <Lines key={i} text={n.text} />;
          case 'code': return <TypographyInlineCode key={i}>{n.text}</TypographyInlineCode>;
          case 'strong': return <strong key={i}><Inlines nodes={n.children} /></strong>;
          case 'em': return <em key={i}><Inlines nodes={n.children} /></em>;
          case 'del': return <del key={i}><Inlines nodes={n.children} /></del>;
          case 'link': return <TypographyLink key={i} href={n.href}><Inlines nodes={n.children} /></TypographyLink>;
        }
      })}
    </>
  );
}

/** `diff` (or lang "diff") colors added / removed lines. `actions`: more
 *  icon buttons for the bar, before copy (e.g. open in a canvas, run). */
export function CodeView({ lang, text, diff = lang === 'diff', tone, actions, copyLabel = 'Copy', copiedLabel = 'Copied', className = '' }: { lang: string; text: string; diff?: boolean; tone?: 'error'; actions?: ComponentChildren; copyLabel?: string; copiedLabel?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div class={['vesper-md-code', tone === 'error' && 'is-error', className].filter(Boolean).join(' ')}>
      <div class="vesper-md-code-bar">
        <span>{lang}</span>
        <span class="vesper-md-code-actions">
          {actions}
          <Button size="sm" variant="ghost" icon={copied ? 'check' : 'copy'} title={copyLabel}
            onClick={() => navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); })}><span class="vesper-md-code-label">{copied ? copiedLabel : copyLabel}</span></Button>
        </span>
      </div>
      <pre><code>{diff ? <DiffLines text={text} /> : <Colored text={text} lang={lang} />}</code></pre>
    </div>
  );
}

/** A diff's lines, added / removed ones marked (`is-add` / `is-del`); a line
 *  may start with its number. */
export function DiffLines({ text }: { text: string }) {
  return <>{text.split('\n').map((line, i) => (
    <span key={i} class={/^\s*\d*\s*\+/.test(line) ? 'is-add' : /^\s*\d*\s*-/.test(line) ? 'is-del' : undefined}>{line}{'\n'}</span>
  ))}</>;
}

/** A page or an SVG a model wrote, drawn in a sandboxed frame: it runs its
 *  own scripts, with no origin and no network (preview.ts). */
export function CodePreview({ lang, text, title = 'Preview', className = '' }: { lang: string; text: string; title?: string; className?: string }) {
  return <iframe class={['vesper-md-preview', className].filter(Boolean).join(' ')} sandbox="allow-scripts" srcdoc={previewDoc(lang, text)} title={title} />;
}

/** A button for a code block's bar (`CodeView actions`): an icon and a word
 *  saying what it does; on a narrow block, the icon only. */
export function CodeViewAction({ icon, label, title = label, onClick }: { icon: string; label: string; title?: string; onClick: () => void }) {
  return <Button size="sm" variant="ghost" icon={icon} title={title} onClick={onClick}><span class="vesper-md-code-label">{label}</span></Button>;
}

/** The code in its syntax colors (highlight.ts): each piece a span. */
export function Colored({ text, lang }: { text: string; lang: string }) {
  const pieces = useMemo(() => highlight(text, lang), [text, lang]);
  return <>{pieces.map((p, i) => (p.kind ? <span key={i} class={`vesper-hl-${p.kind}`}>{p.text}</span> : p.text))}</>;
}

function Blocks({ blocks, code, caret = false }: { blocks: Block[]; code?: CodeRenderer; caret?: boolean }) {
  const CARET = <span class="vesper-md-caret" aria-hidden="true" />;
  const lastIsText = blocks.length > 0 && blocks[blocks.length - 1].t === 'paragraph';
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.t) {
          case 'heading': { const H = HEADINGS[Math.min(b.level, 4) - 1]; return <H key={i}><Inlines nodes={b.children} /></H>; }
          case 'paragraph': return <TypographyP key={i}><Inlines nodes={b.children} />{caret && i === blocks.length - 1 && CARET}</TypographyP>;
          case 'code': return <div key={i}>{code?.(b.lang, b.text) ?? <CodeView lang={b.lang} text={b.text} />}</div>;
          case 'quote': return <TypographyBlockquote key={i}><Blocks blocks={b.children} code={code} /></TypographyBlockquote>;
          case 'rule': return <Separator key={i} />;
          case 'list':
            return (
              <TypographyList key={i} ordered={b.ordered} start={b.start}>
                {b.items.map((item, j) => (
                  <li key={j} class={item.task === null ? '' : 'vesper-md-task'}>
                    {item.task !== null && <Checkbox checked={item.task} disabled />}
                    <div><Blocks blocks={item.children} code={code} /></div>
                  </li>
                ))}
              </TypographyList>
            );
          case 'table':
            return (
              <Table key={i}>
                <TableHeader><TableRow>{b.head.map((c, j) => <TableHead key={j}><Inlines nodes={c} /></TableHead>)}</TableRow></TableHeader>
                <TableBody>
                  {b.rows.map((row, r) => <TableRow key={r}>{row.map((c, j) => <TableCell key={j}><Inlines nodes={c} /></TableCell>)}</TableRow>)}
                </TableBody>
              </Table>
            );
        }
      })}
      {caret && !lastIsText && CARET}
    </>
  );
}

/** Markdown drawn with vesper's basics. Never HTML: raw tags stay text and
 *  only http(s) links are links. */
/** caret: the text is still being written -- a cursor blinks after its last word. */
const StableBlocks = memo(Blocks);

/** Live answers reuse parsed/painted blocks; completed replies remain unchanged. */
export function Markdown({ text, code, caret = false, className = '' }: { text: string; code?: CodeRenderer; caret?: boolean; className?: string }) {
  const stream = useRef(new StreamingMarkdownParser());
  const complete = useMemo(() => caret ? stream.current.update(text) : null, [text, caret]);
  const staticBlocks = useMemo(() => caret ? [] : parse(text), [text, caret]);
  return (
    <div class={['vesper-md', className].filter(Boolean).join(' ')}>
      {complete
        ? <>
            {complete.complete.map((blocks, index) => <StableBlocks key={index} blocks={blocks} code={code} />)}
            <Blocks blocks={complete.tail} code={code} caret />
          </>
        : <Blocks blocks={staticBlocks} code={code} />}
    </div>
  );
}
