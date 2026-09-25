import { useState } from 'preact/hooks';
import { Ornament } from './Ornament.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Grid, Row } from '/ui/components/basics/layout/Layout.tsx';

// The demo finds every ornament; the component only draws the one it is given.
const files = import.meta.glob<string>('./*/*.svg', { eager: true, query: '?url', import: 'default' });
const ornaments = Object.entries(files).map(([path, src]) => ({ name: path.split('/')[1], src }));
// Drawn to be tiled in a row, not seen alone.
const REPEATED = new Set(['chain']);
const importLine = (name: string) => `import ${name.replace(/-(\w)/g, (_, c) => c.toUpperCase())} from '/ui/components/complex/ornaments/${name}/${name}.svg';`;

export function Demo() {
  const [copied, setCopied] = useState('');
  return (
    <Stack gap={3}>
      <p>{ornaments.length} ornaments · click one to copy its import, then {'<Ornament src={…} />'} (or a skin's CSS url)</p>
      <Grid min="120px" gap={2}>
        {ornaments.map(({ name, src }) => (
          <button key={name} type="button" class="vesper-ornament-demo-cell" title={importLine(name)}
            onClick={() => navigator.clipboard?.writeText(importLine(name)).then(() => setCopied(name))}>
            <Row as="span" gap={0} className="vesper-ornament-demo-art">{REPEATED.has(name) ? <Ornament src={src} width={96} height={12} repeat /> : <Ornament src={src} width={72} height={40} />}</Row>
            <span>{copied === name ? 'import copied' : name}</span>
          </button>
        ))}
      </Grid>
    </Stack>
  );
}
