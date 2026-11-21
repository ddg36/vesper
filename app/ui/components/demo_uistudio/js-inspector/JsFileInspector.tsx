// Compact Canvas adapter for the shared Hand-made JS behavior inspector.
import { h } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { JsInspector, jsEventMarkdown, type JsSourceKind } from './JsInspector.tsx';
import { jsEventSummaries } from './analyze.ts';
import { resolveJsRelationships, type ReadSource } from './relationships.ts';
import type { JsEventInfo } from './JsInspector.tsx';
import '../inspector-file.css';

export function JsFileInspector({ source, path, sourceKind = 'canvas', workspaceRoot, readSource, onAsk, onOpenPage }: {
  source: string; path: string;
  sourceKind?: JsSourceKind;
  workspaceRoot?: string;
  readSource?: ReadSource;
  onAsk?: (prompt: string, context?: { line: number; code: string }) => void;
  onOpenPage?: () => void;
}) {
  const baseEvents = useMemo(() => jsEventSummaries(source, path), [source, path]);
  const [resolved, setResolved] = useState<JsEventInfo[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setResolved(null);
    resolveJsRelationships(baseEvents, source, path, readSource)
      .then(result => { if (!cancelled) setResolved(result); }, () => { if (!cancelled) setResolved(baseEvents); });
    return () => { cancelled = true; };
  }, [baseEvents, source, path, readSource]);
  const events = resolved ?? baseEvents;
  const selected = events.find(e => e.id === selectedId) ?? events[0];
  const askSelected = (message: string) => {
    if (!selected) return;
    const lines = source.split(/\r?\n/);
    const start = Math.max(0, selected.line - 2);
    const snippet = lines.slice(start, selected.line + 14).join('\n');
    onAsk?.(message + '\n\n' + jsEventMarkdown(selected, undefined, undefined, sourceKind, workspaceRoot),
      { line: selected.line, code: snippet });
  };
  return <div className="vesper-js-file-inspector">
    <div className="vesper-file-inspector-bar">
      <span className="vesper-file-inspector-label">JS · Source events</span>
      <span className="vesper-file-inspector-count">{events.length} detected</span>
      {onOpenPage && <Button iconOnly size="sm" variant="ghost" icon="eye" title="Open running HTML page" onClick={onOpenPage}/>}
    </div>
    <JsInspector compact sourceKind={sourceKind} workspaceRoot={workspaceRoot} events={events}
      selectedId={selectedId ?? events[0]?.id ?? ''} onSelect={setSelectedId} onAsk={onAsk ? askSelected : undefined}/>
    <p className="vesper-file-inspector-hint">Static analysis: dynamic event bindings and runtime effects may be missing. Copy MD to provide the selected relationship to the AI.</p>
  </div>;
}
