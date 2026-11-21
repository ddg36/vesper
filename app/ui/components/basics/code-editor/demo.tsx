import { useState } from 'preact/hooks';
import { CodeEditor } from './CodeEditor.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';

const TSX = `import { useState } from 'preact/hooks';

/* A counter: Tab indents, Ctrl+/ comments,
   Alt+↑ / ↓ moves a line, Ctrl+Z undoes it all. */
export function Counter({ start = 0 }: { start?: number }) {
  const [n, setN] = useState(start);
  return <button class="counter" onClick={() => setN(n + 1)}>{\`clicked \${n} times\`}</button>;
}
`;
const CSS = `.counter {
  padding: 8px 12px;
  color: var(--vesper-accent);
}
@media (max-width: 640px) { .counter { width: 100%; } }
`;

export function Demo() {
  const [code, setCode] = useState(TSX);
  const [css, setCss] = useState(CSS);
  const [wrap, setWrap] = useState(false);
  const [at, setAt] = useState({ line: 1, col: 1 });
  const [prose, setProse] = useState('');
  const [bullets, setBullets] = useState('first\nsecond, long enough to wrap onto a second visual line when the column is narrow\nthird');
  const [todo, setTodo] = useState('done\nnot yet');
  const [done, setDone] = useState([true, false]);
  return (
    <Stack gap={2}>
      <Row gap={2}>
        <Toggle size="sm" variant="outline" pressed={wrap} onPressedChange={() => setWrap(w => !w)}>Wrap</Toggle>
        <TypographyMuted>Ln {at.line}, Col {at.col}</TypographyMuted>
      </Row>
      <Stack h={220}><CodeEditor value={code} onChange={setCode} lang="tsx" wrap={wrap} onCursor={setAt} label="TSX example" /></Stack>
      <Stack h={140}><CodeEditor value={css} onChange={setCss} lang="css" wrap={wrap} error={{ line: 3, message: 'marked' }} label="CSS example" /></Stack>
      <TypographyMuted>Prose: rows with a number, a bullet or a checkbox</TypographyMuted>
      <CodeEditor variant="prose" value={prose} onChange={setProse} placeholder="Write something…" label="Prose" />
      <CodeEditor variant="prose" marker="bullet" value={bullets} onChange={setBullets} label="Bullets" />
      <CodeEditor variant="prose" marker="check" value={todo} onChange={setTodo} checked={done} label="Tasks"
        onCheck={(i, on) => setDone(d => { const n = [...d]; n[i] = on; return n; })} />
    </Stack>
  );
}
