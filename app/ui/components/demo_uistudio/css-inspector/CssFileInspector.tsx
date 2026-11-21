// Compact Canvas adapter for the same Hand-made CSS inspector as UI Studio.
import { h } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '/ui/components/basics/collapsible/Collapsible.tsx';
import { cssRuntimeMarkdown, type CssRuntimeSnapshot } from './runtime.ts';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '/ui/components/basics/select/Select.tsx';
import { CssInspector, type CssVisualStyle } from './CssInspector.tsx';
import { cssRuleSummaries, patchCssRule } from './analyze.ts';
import '../inspector-file.css';

export function CssFileInspector({ source, path, runtime, workspaceRoot, onEdit, onAsk, onOpenPage }: {
  source: string; path: string; runtime?: CssRuntimeSnapshot | null; workspaceRoot?: string;
  onEdit?: (nextSource: string) => void;
  onAsk?: (prompt: string, context?: { line: number; code: string }) => void;
  onOpenPage?: () => void;
}) {
  const rules = useMemo(() => cssRuleSummaries(source, path), [source, path]);
  const [ruleId, setRuleId] = useState<string | null>(null);
  const active = rules.find(r => r.id === ruleId) ?? rules[0];
  const [draft, setDraft] = useState<CssVisualStyle | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { setDraft(null); setCopied(false); }, [source, path, active?.id]);
  const value = draft ?? active?.value;
  const changed = Boolean(active && draft && (Object.keys(active.value) as (keyof CssVisualStyle)[]).some(key => draft[key] !== active.value[key]));
  const fileMarkdown = () => [
    '## CSS rule · ' + (active?.selector ?? path),
    ...(workspaceRoot ? ['- **Repository root:** ' + workspaceRoot, '- **Absolute file:** ' + workspaceRoot.replace(/\\/g, '/').replace(/\/$/, '') + '/' + path] : []),
    '- **File:** \`' + path + '\`',
    ...(active ? ['- **Line:** ' + active.line, '', '\`\`\`css', source.slice(active.from, active.to), '\`\`\`'] : []),
    ...(runtime ? ['', cssRuntimeMarkdown(runtime)] : []),
  ].join('\n');
  const copyMarkdown = async () => {
    try { await navigator.clipboard.writeText(fileMarkdown()); setCopied(true); }
    catch { setCopied(false); }
  };
  return <div className="vesper-css-file-inspector">
    <div className="vesper-file-inspector-bar">
      <span className="vesper-file-inspector-label">CSS · Source rules</span>
      {active && <Select value={active.id} onValueChange={setRuleId}>
        <SelectTrigger className="vesper-file-inspector-select"><SelectValue placeholder="Choose selector"/></SelectTrigger>
        <SelectContent>{rules.map(r => <SelectItem key={r.id} value={r.id}>{r.selector}</SelectItem>)}</SelectContent>
      </Select>}
      {onOpenPage && <Button iconOnly size="sm" variant="ghost" icon="eye" title="Open running HTML page" onClick={onOpenPage}/>}
      <Button iconOnly size="sm" variant="ghost" icon={copied ? 'check' : 'copy'} title="Copy CSS rule and preview context as Markdown" onClick={copyMarkdown}/>
    </div>
    {runtime && <Collapsible className="vesper-file-inspector-runtime">
      <CollapsibleTrigger chevron="end">
        <span title={runtime.element}>Live: {runtime.element}</span>
        <span className="vesper-file-inspector-count">{runtime.matchedRules.length} rules</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="vesper-file-inspector-runtime-props">
          {['display', 'color', 'background-color', 'font-size', 'padding', 'margin', 'border-radius', 'gap'].map(key =>
            <div key={key}><span>{key}</span><code>{runtime.computed[key] || '—'}</code></div>)}
        </div>
        <small>Computed by the preview browser. Rules include accessible CSSOM matches; they are not ranked by cascade.</small>
      </CollapsibleContent>
    </Collapsible>}
    {active && value ? <>
      <CssInspector compact target={{ selector: active.selector, file: path, lines: String(active.line) }}
        value={value} onChange={setDraft} onReset={() => setDraft(null)}
        onAsk={message => onAsk?.(message + '\n' + fileMarkdown(),
          { line: active.line, code: source.slice(active.from, active.to) })}/>
      <div className="vesper-file-inspector-swatch" aria-label="Sample of selected CSS properties">
        <span style={{ background: value.background, color: value.color, padding: value.padding,
          borderRadius: value.radius, fontSize: value.fontSize }}>Style sample</span>
      </div>
      <div className="vesper-file-inspector-bottom">
        <span title="Unresolved CSS values use sample defaults; the browser cascade is not evaluated">Sample values · Apply to Blueprint</span>
        <Button size="sm" icon="check" disabled={!changed || !onEdit} title="Write changed declarations to this CSS rule"
          onClick={() => changed && onEdit?.(patchCssRule(source, active, active.value, value))}>Apply</Button>
      </div>
    </> : <div className="vesper-file-inspector-empty">No simple CSS rules detected. Inspect nested or custom CSS in Code.</div>}
  </div>;
}
