import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { Separator } from '/ui/components/basics/separator/Separator.tsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '/ui/components/basics/table/Table.tsx';
import { TypographyBlockquote, TypographyH1, TypographyH2, TypographyH3, TypographyH4, TypographyInlineCode, TypographyLink, TypographyList, TypographyP } from '/ui/components/basics/typography/Typography.tsx';
import { type Block, type Inline, parse } from './parse.ts';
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
export function CodeView({ lang, text, diff = lang === 'diff', actions, className = '' }: { lang: string; text: string; diff?: boolean; actions?: ComponentChildren; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div class={['vesper-md-code', className].filter(Boolean).join(' ')}>
      <div class="vesper-md-code-bar">
        <span>{lang}</span>
        <span class="vesper-md-code-actions">
          {actions}
          <Button size="sm" variant="ghost" icon={copied ? 'check' : 'copy'} aria-label="Copy" title="Copy"
            onClick={() => navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); })} />
        </span>
      </div>
      <pre><code>{diff ? text.split('\n').map((line, i) => (
        <span key={i} class={/^\s*\d*\s*\+/.test(line) ? 'is-add' : /^\s*\d*\s*-/.test(line) ? 'is-del' : undefined}>{line}{'\n'}</span>
      )) : text}</code></pre>
    </div>
  );
}

function Blocks({ blocks, code }: { blocks: Block[]; code?: CodeRenderer }) {
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.t) {
          case 'heading': { const H = HEADINGS[Math.min(b.level, 4) - 1]; return <H key={i}><Inlines nodes={b.children} /></H>; }
          case 'paragraph': return <TypographyP key={i}><Inlines nodes={b.children} /></TypographyP>;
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
    </>
  );
}

/** Markdown drawn with vesper's basics. Never HTML: raw tags stay text and
 *  only http(s) links are links. */
export function Markdown({ text, code, className = '' }: { text: string; code?: CodeRenderer; className?: string }) {
  return <div class={['vesper-md', className].filter(Boolean).join(' ')}><Blocks blocks={parse(text)} code={code} /></div>;
}
