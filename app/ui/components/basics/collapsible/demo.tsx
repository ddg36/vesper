import { useState } from 'preact/hooks';
import { Collapsible, CollapsibleBlock, CollapsibleTrigger, CollapsibleContent, CollapsibleLine } from './Collapsible.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { CodeEditor } from '/ui/components/basics/code-editor/CodeEditor.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { ImageInline } from '/ui/components/basics/image/Image.tsx';
import '/ui/components/basics/image/image.css';

const REPOS = ['@vesper/ui-core', '@vesper/labs-studio', '@vesper/musica', '@vesper/voz-engine', '@vesper/scratchpad'];

function Blocks() {
  const [text, setText] = useState('A block keeps its rows: each one has its number.\nShift+Tab, Tab, Ctrl+/ and Ctrl+Z work inside it.');
  const [list, setList] = useState('Rows of one list\nstay in one block\n  and indent with Tab');
  const [tasks, setTasks] = useState('Read the design contract\nPort the rows\nCompare both looks');
  const [done, setDone] = useState([true, false, false]);
  const [code, setCode] = useState('print("rows, not blocks")');
  const [title, setTitle] = useState('');
  const tools = <><Button iconOnly size="sm" variant="ghost" icon="arrowUp" title="Move up" /><Button iconOnly size="sm" variant="ghost" icon="copy" title="Duplicate" /><Button iconOnly size="sm" variant="ghost" icon="close" title="Delete" /></>;
  return (
    <Stack gap={2}>
      <CollapsibleBlock number={1} type="Heading 1" icon="type" actions={tools}>
        <CodeEditor variant="prose" size="h1" value="Aurora's blocks, as a variant" label="Heading" />
      </CollapsibleBlock>
      <CollapsibleBlock number={2} type="Text" icon="type" title={title} onTitle={setTitle} titlePlaceholder="Block title" actions={tools}>
        <CodeEditor variant="prose" value={text} onChange={setText} label="Text" />
      </CollapsibleBlock>
      <CollapsibleBlock number={3} type="List" icon="menu" tone="list" actions={tools}>
        <CodeEditor variant="prose" marker="bullet" value={list} onChange={setList} label="List" />
      </CollapsibleBlock>
      <CollapsibleBlock number={4} type="Tasks" icon="check" tone="list" actions={tools}>
        <CodeEditor variant="prose" marker="check" value={tasks} onChange={setTasks} label="Tasks" checked={done}
          onCheck={(i, on) => setDone(d => { const n = [...d]; n[i] = on; return n; })}
          rowAction={i => <Button iconOnly size="sm" variant="ghost" icon="note" title={`A note for task ${i + 1}`} />} />
      </CollapsibleBlock>
      <CollapsibleBlock number={5} type="Code" icon="code" tone="media" drop="after" actions={tools}>
        <Stack h={90}><CodeEditor value={code} onChange={setCode} lang="ts" label="Code" /></Stack>
      </CollapsibleBlock>
      <CollapsibleBlock number={6} type="Table" icon="grid" tone="view" defaultOpen={false} peek="Name · Status · Tag — 3 rows" actions={tools}>
        <p class="vesper-collapsible-demo-text">Folded, a block keeps one line of what it holds.</p>
      </CollapsibleBlock>

      {/* Inline image chips inside a text block — prueba: clic abre lightbox, texto seleccionable */}
      <CollapsibleBlock number={7} type="Text" icon="type" title="Con imágenes inline (prueba clic)" actions={tools}>
        <div class="vesper-collapsible-demo-text" style={{ lineHeight: '2' }}>
          lorem ipsum{' '}
          <ImageInline src="data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'%3E%3Ccircle cx='16' cy='16' r='12' fill='%233b82f6'/%3E%3C/svg%3E" name="image1" tokens={128} expandable={true} />
          {' '}lorem{' '}
          <ImageInline src="data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'%3E%3Crect x='4' y='4' width='24' height='24' rx='4' fill='%238b5cf6'/%3E%3C/svg%3E" name="image2" tokens={96} expandable={true} />
          {' '}dolor sit amet
        </div>
      </CollapsibleBlock>
      <p class="vesper-collapsible-demo-text">variant="quiet": a document. Only the rail; the head floats in on hover or focus.</p>
      <CollapsibleBlock variant="quiet" number={1} type="Heading 1" icon="type" actions={tools}>
        <CodeEditor variant="prose" size="h1" value="A page, not a stack of cards" label="Heading" />
      </CollapsibleBlock>
      <CollapsibleBlock variant="quiet" number={2} type="Text" icon="type" title="Why" onTitle={() => {}} titlePlaceholder="Block title" actions={tools}>
        <CodeEditor variant="prose" value={text} onChange={setText} label="Text" />
      </CollapsibleBlock>
      <CollapsibleBlock variant="quiet" number={3} type="Tasks" icon="check" tone="list" actions={tools}>
        <CodeEditor variant="prose" marker="check" value={tasks} onChange={setTasks} label="Tasks" checked={done}
          onCheck={(i, on) => setDone(d => { const n = [...d]; n[i] = on; return n; })} />
      </CollapsibleBlock>

      <p class="vesper-collapsible-demo-text">variant="overlay": animated inline head. Actions slide in on hover — never floats, never covers content. Use for drawing/canvas.</p>
      <CollapsibleBlock variant="overlay" number={1} type="Drawing" icon="pen" tone="media" actions={tools}>
        <div style={{height: 120, background: 'var(--vesper-surface-hover)', borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
          <span style={{color: 'var(--vesper-text-dim)'}}>🎨 Drawing canvas area — hover to see actions slide in</span>
        </div>
      </CollapsibleBlock>
      <CollapsibleBlock variant="overlay" number={2} type="Sketch" icon="pen" title="My sketch" onTitle={() => {}} titlePlaceholder="Block title" actions={tools}>
        <div style={{height: 80, background: 'var(--vesper-surface-hover)', borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
          <span style={{color: 'var(--vesper-text-dim)'}}>Another canvas — actions appear smoothly, no floating</span>
        </div>
      </CollapsibleBlock>
      <CollapsibleBlock variant="overlay" number={3} type="Image" icon="image" tone="media" actions={tools}>
        <div style={{height: 80, background: 'var(--vesper-surface-hover)', borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
          <span style={{color: 'var(--vesper-text-dim)'}}>Image block — overlay variant keeps actions inline</span>
        </div>
      </CollapsibleBlock>
      <CollapsibleBlock variant="overlay" number={4} type="Text" icon="type" title="Overlay con imágenes inline (prueba clic)" actions={tools}>
        <div class="vesper-collapsible-demo-text" style={{ lineHeight: '2' }}>
          lorem ipsum{' '}
          <ImageInline src="data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'%3E%3Ccircle cx='16' cy='16' r='12' fill='%233b82f6'/%3E%3C/svg%3E" name="image1" tokens={128} expandable={true} />
          {' '}lorem{' '}
          <ImageInline src="data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'%3E%3Crect x='4' y='4' width='24' height='24' rx='4' fill='%238b5cf6'/%3E%3C/svg%3E" name="image2" tokens={96} expandable={true} />
          {' '}dolor sit amet
        </div>
      </CollapsibleBlock>
    </Stack>
  );
}

export function Demo() {
  const [open, setOpen] = useState(false);

  return (
    <Stack gap={6}>
      <Collapsible open={open} onOpenChange={setOpen} className="vesper-collapsible-demo">
        <Row gap={0} justify="between" className="vesper-collapsible-demo-header">
          <span>@vesper has <strong>{REPOS.length}</strong> repos</span>
          <CollapsibleTrigger>{open ? 'Hide' : 'Show all'}</CollapsibleTrigger>
        </Row>
        <CollapsibleContent>
          <Stack gap={0}>
            {REPOS.map(r => <div class="vesper-collapsible-demo-item" key={r}>{r}</div>)}
          </Stack>
        </CollapsibleContent>
      </Collapsible>

      <Collapsible className="vesper-collapsible-demo vesper-collapsible-faq">
        <CollapsibleTrigger>What is vesper?</CollapsibleTrigger>
        <CollapsibleContent>
          <p class="vesper-collapsible-demo-text">A local-first assistant built with Preact and TSX on a Rust backend.</p>
        </CollapsibleContent>
      </Collapsible>

      {/* The line variant: steps of work, one inside another. */}
      <Stack gap={1}>
        <CollapsibleLine label="bash" about="$ git status --short" tone="success">
          <p class="vesper-collapsible-demo-text">M ui/src/App.tsx</p>
        </CollapsibleLine>
        <CollapsibleLine label="read" about="ui/src/App.tsx:40 +20" tone="running" />
        <CollapsibleLine label="plan" about="three steps, one inside another" tone="success" defaultOpen>
          <CollapsibleLine label="edit" about="Layout.tsx · 2 changes" tone="success" />
          <CollapsibleLine label="write" about="docs/notes.md · 1,234 chars" tone="error" badge="failed" />
          <CollapsibleLine label="note" about="a step with no state yet" />
        </CollapsibleLine>
        <CollapsibleLine kind="aside" icon="brain" label="Thinking">
          {'The person wants to know what uses the memory.\nA sorted process list answers it: ps with --sort=-%mem, the first ten lines.'}
        </CollapsibleLine>
        <CollapsibleLine kind="aside" label="Thinking" tone="running" />
      </Stack>

      {/* The block variant: a note's blocks, Aurora's look. */}
      <Blocks />
    </Stack>
  );
}
