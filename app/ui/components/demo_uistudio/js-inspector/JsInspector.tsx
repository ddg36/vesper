// Hand-made JavaScript behavior inspector. Host supplies event descriptions
// and optional runtime traces; this component never calls application APIs.
import { h } from 'preact';
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import './js-inspector.css';

export interface JsEventInfo {
  id: string;
  label: string;
  target: string;
  event: string;
  handler: string;
  file: string;
  line: number;
  steps: string[];
  /** Resolved source definition, if a matching function exists. */
  handlerFile?: string;
  handlerLine?: number;
  handlerSnippet?: string;
}

/** Source-level event relationships, suitable for pasting into a chat.
 * Calling this function does not imply that these functions have run. */
export type JsSourceKind = 'demo' | 'canvas' | 'workspace';
export function jsEventMarkdown(event: JsEventInfo, executions?: number, output?: string, sourceKind: JsSourceKind = 'demo', workspaceRoot?: string): string {
  const path = event.file.replace(/\\/g, '/');
  const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) + '/' : '(not provided)';
  const root = workspaceRoot?.trim().replace(/\\/g, '/').replace(/\/$/, '');
  const absolute = root ? (/^(?:\/|[a-zA-Z]:\/)/.test(path) ? path : root + '/' + path) : null;
  const provenance = sourceKind === 'demo' ? [
    '- **Workspace root:** Vesper repository',
    '- **Component folder:** `ui/components/demo_uistudio/js-inspector/`',
    '- **Demo data defined in:** `ui/components/demo_uistudio/js-inspector/demo.tsx`',
    '- **Example script location (simulated):** `' + path + ':' + event.line + '`',
  ] : sourceKind === 'workspace' ? [
    '- **Environment:** UI Studio / Workspace / Code',
    '- **Repository root:** ' + (root ? '`' + root + '`' : 'not reported by the dev server'),
    '- **Source folder:** `' + folder + '`',
    '- **Source file:** `' + path + '`',
    '- **Absolute file:** ' + (absolute ? '`' + absolute + '`' : 'not available'),
    '- **Exact location:** `' + (absolute ?? path) + ':' + event.line + '`',
  ] : [
    '- **Environment:** Chat Canvas or UI Studio Canvas',
    '- **Canvas project folder:** `' + folder + '`',
    '- **File (workspace-relative):** `' + path + '`',
    '- **Exact location:** `' + path + ':' + event.line + '`',
  ];
  const body = [
    '## ' + event.label,
    '',
    '### Where to find it',
    ...provenance,
    '- **Inspector implementation:** `ui/components/demo_uistudio/js-inspector/JsInspector.tsx`',
    '- **Source analysis:** `ui/components/demo_uistudio/js-inspector/analyze.ts`',
    '',
    '### Element and behavior',
    '- **Element:** `' + event.target + '`',
    '- **Event:** `' + event.event + '`',
    '- **Handler:** `' + event.handler + '`',
    '- **Definition:** ' + (event.handlerFile && event.handlerLine ? String.fromCharCode(96) + event.handlerFile + ':' + event.handlerLine + String.fromCharCode(96) : 'not resolved in available sources'),
    '- **Association:** source-level; confirm dynamic bindings at runtime',
    '',
    '**Behavior tree:**',
    '```text',
    event.target + ' [' + event.event + ']',
    '└── ' + event.handler + ' (' + (event.handlerFile ?? event.file) + ':' + (event.handlerLine ?? event.line) + ')',
    ...event.steps.map((step, i) => (i === event.steps.length - 1 ? '    └── ' : '    ├── ') + step),
    '```',
  ];
  if (event.handlerSnippet) body.push('', '**Handler source excerpt:**', '```js', event.handlerSnippet, '```');
  if (executions !== undefined) body.push('', '- **Simulated demo executions:** ' + executions);
  if (output) body.push('- **Reported output:** ' + output.replace(/\n/g, ' '));
  return body.join('\n');
}

export function JsInspector({ events, selectedId, onSelect, onTest, onReset, onAsk, onCopyMarkdown, sourceKind = 'demo', workspaceRoot, compact = false, executions = 0, output = '' }: {
  events: JsEventInfo[];
  selectedId: string;
  onSelect: (id: string) => void;
  onTest?: (id: string) => void;
  onReset?: () => void;
  onAsk?: (message: string) => void;
  onCopyMarkdown?: (markdown: string) => void | Promise<void>;
  sourceKind?: JsSourceKind;
  workspaceRoot?: string;
  compact?: boolean;
  executions?: number;
  output?: string;
}) {
  const chosen = events.find(e => e.id === selectedId) ?? events[0];
  const [copied, setCopied] = useState(false);
  const copyMarkdown = async () => {
    if (!chosen) return;
    try {
      const md = jsEventMarkdown(chosen, onTest ? executions : undefined, output, sourceKind, workspaceRoot);
      if (onCopyMarkdown) await onCopyMarkdown(md);
      else await navigator.clipboard.writeText(md);
      setCopied(true);
    } catch { setCopied(false); }
  };
  return <Stack gap={compact ? 2 : 3} className={'vesper-handmade-js-inspector' + (compact ? ' is-compact' : '')}>
    <Row gap={2} align="center"><Icon name="fileJs" size={17} /><strong>JS Inspector</strong>{!compact && <span className="vesper-handmade-js-muted">Behavior explorer</span>}</Row>
    <div className="vesper-handmade-js-list" role="group" aria-label="Detected events">
      {events.map(event => <button key={event.id} type="button"
        className={'vesper-handmade-js-event' + (event.id === chosen?.id ? ' is-selected' : '')}
        aria-pressed={event.id === chosen?.id} title={'Inspect ' + event.target}
        onClick={() => { onSelect(event.id); setCopied(false); }}>
        <Icon name="pointer" size={14}/><span><strong>{event.event}</strong><small>{event.target}</small></span>
      </button>)}
    </div>
    {chosen ? <>
      <section className="vesper-handmade-js-target"><strong>{chosen.label}</strong><code>{chosen.file}:{chosen.line}</code></section>
      <div className="vesper-handmade-js-flow" aria-label="Event relationship tree">
        <div className="vesper-handmade-js-step"><Icon name="pointer" size={14}/><span>Event: <strong>{chosen.event}</strong><small>{chosen.target}</small></span></div>
        <div className="vesper-handmade-js-connector" aria-hidden="true"/>
        <div className="vesper-handmade-js-step"><Icon name="code" size={14}/><span>Handler: <strong>{chosen.handler}</strong><small>{chosen.handlerFile ?? chosen.file}:{chosen.handlerLine ?? chosen.line}</small></span></div>
        {chosen.steps.map((step, i) => <div key={i}>
          <div className="vesper-handmade-js-connector" aria-hidden="true"/>
          <div className="vesper-handmade-js-step"><Icon name="refresh" size={14}/><span>{step}</span></div>
        </div>)}
      </div>
      <Row gap={1} align="center" className="vesper-handmade-js-actions">
        {onTest && <Button size="sm" icon="play" title="Test event" onClick={() => onTest(chosen.id)}>{compact ? null : 'Test'}</Button>}
        {onReset && <Button size="sm" variant="outline" icon="refresh" title="Reset events" onClick={onReset}>{compact ? null : 'Reset'}</Button>}
        {onAsk && <Button size="sm" variant="ghost" icon="spark" title="Ask AI" onClick={() => onAsk('Explain or improve ' + chosen.handler + ' in ' + chosen.file + ':' + chosen.line + ' without modifying unrelated behavior.')}>{compact ? null : 'Ask AI'}</Button>}
        <Button size="sm" variant="ghost" icon={copied ? 'check' : 'copy'} title="Copy event tree as Markdown" onClick={copyMarkdown}>{compact ? 'MD' : copied ? 'Copied MD' : 'Copy MD'}</Button>
      </Row>
      {onTest && <>
        <div className="vesper-handmade-js-status"><span>Simulated executions</span><strong>{executions}</strong></div>
        <div className="vesper-handmade-js-log" role="status">{output || 'No simulated events yet.'}</div>
      </>}
    </> : <p className="vesper-handmade-js-muted">No source-level event bindings were detected.</p>}
    {!compact && <p className="vesper-handmade-js-muted">Associations are source-level; the demo simulates events. A host may supply real traces.</p>}
  </Stack>;
}
