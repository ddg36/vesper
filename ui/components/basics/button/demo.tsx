import { useState } from 'preact/hooks';
import { Button } from './Button.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  const [pressed, setPressed] = useState(false);
  const [mode, setMode] = useState('grid');

  return <Stack gap={3}>
      <Row wrap>
        <Button active={pressed} onClick={() => setPressed(p => !p)} icon={pressed ? 'check' : undefined}>
          {pressed ? 'On' : 'Press to turn on'}
        </Button>
      </Row>
      <Row gap={1} wrap>
        <Button size="sm" active={mode === 'grid'} onClick={() => setMode('grid')}>Grid</Button>
        <Button size="sm" active={mode === 'list'} onClick={() => setMode('list')}>List</Button>
        <Button size="sm" active={mode === 'map'} onClick={() => setMode('map')}>Map</Button>
      </Row>
      <div style="padding:10px 12px;border:1px dashed var(--vesper-border);border-radius:var(--vesper-radius-sm);color:var(--vesper-text-dim);font-size:12.5px;">
        Vista actual: <strong style="color:var(--vesper-accent)">{mode === 'grid' ? '▦ Grid' : mode === 'list' ? '☰ List' : '📍 Map'}</strong>
      </div>
      <Row wrap>
        <Stack gap={1} align="center">
          <span class="demo-label">default</span>
          <Button>Default</Button>
        </Stack>
        <Stack gap={1} align="center">
          <span class="demo-label">primary</span>
          <Button variant="primary">Primary</Button>
        </Stack>
        <Stack gap={1} align="center">
          <span class="demo-label">secondary</span>
          <Button variant="secondary">Secondary</Button>
        </Stack>
        <Stack gap={1} align="center">
          <span class="demo-label">outline</span>
          <Button variant="outline">Outline</Button>
        </Stack>
        <Stack gap={1} align="center">
          <span class="demo-label">ghost</span>
          <Button variant="ghost">Ghost</Button>
        </Stack>
        <Stack gap={1} align="center">
          <span class="demo-label">danger</span>
          <Button variant="danger">Danger</Button>
        </Stack>
        <Stack gap={1} align="center">
          <span class="demo-label">link</span>
          <Button variant="link">Link</Button>
        </Stack>
        <Stack gap={1} align="center">
          <span class="demo-label">disabled</span>
          <Button disabled>Disabled</Button>
        </Stack>
      </Row>
      <Row wrap>
        <Stack gap={1} align="center">
          <span class="demo-label">xs</span>
          <Button size="xs">Xs</Button>
        </Stack>
        <Stack gap={1} align="center">
          <span class="demo-label">sm</span>
          <Button size="sm">Small</Button>
        </Stack>
        <Stack gap={1} align="center">
          <span class="demo-label">default</span>
          <Button>Default</Button>
        </Stack>
        <Stack gap={1} align="center">
          <span class="demo-label">lg</span>
          <Button size="lg">Large</Button>
        </Stack>
      </Row>
      <Row wrap>
        <Stack gap={1} align="center">
          <span class="demo-label">icon</span>
          <Button icon="check">With icon</Button>
        </Stack>
        <Stack gap={1} align="center">
          <span class="demo-label">iconOnly</span>
          <Button iconOnly icon="check" title="Icon only" />
        </Stack>
      </Row>
      <Row wrap>
        <Stack gap={1} align="center">
          <span class="demo-label">special</span>
          <Button variant="special">Special</Button>
        </Stack>
        <Stack gap={1} align="center">
          <span class="demo-label">special + lg</span>
          <Button variant="special" size="lg">Get started</Button>
        </Stack>
      </Row>
    </Stack>;
}
