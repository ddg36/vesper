// ```mermaid blocks in assistant messages drawn as diagrams. mermaid is
// loaded on first use; `strict` keeps what a model writes from running
// scripts or loading anything. A diagram that does not parse (or is still
// streaming) shows as code.
import { useEffect, useState } from 'preact/hooks';
import { CodeView, type CodeRenderer } from '/ui/components/basics/markdown/Markdown.tsx';

let loaded: Promise<any> | null = null;
const mermaid = () => (loaded ??= import('mermaid').then(m => {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  m.default.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'neutral' });
  return m.default;
}));

let seq = 0;

function Diagram({ text }: { text: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    mermaid()
      .then(m => m.render(`vesper-mermaid-${++seq}`, text))
      .then(({ svg }) => live && setSvg(svg), () => live && setSvg(null));
    return () => { live = false; };
  }, [text]);
  return svg ? <div class="vesper-chat-mermaid" dangerouslySetInnerHTML={{ __html: svg }} /> : <CodeView lang="mermaid" text={text} />;
}

export const mermaidBlocks: CodeRenderer = (lang, text) => (lang === 'mermaid' ? <Diagram text={text} /> : null);
