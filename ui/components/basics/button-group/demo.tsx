import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { ButtonGroup, ButtonGroupSeparator, ButtonGroupText } from './ButtonGroup.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  const [align, setAlign] = useState('left');
  return <Stack gap={3}>
      <ButtonGroup>
        <Button>One</Button>
        <Button>Two</Button>
        <Button>Three</Button>
      </ButtonGroup>
      <ButtonGroup>
        <Button active={align === 'left'} onClick={() => setAlign('left')} icon="chevronLeft" iconOnly title="Left" />
        <Button active={align === 'center'} onClick={() => setAlign('center')} icon="check" iconOnly title="Center" />
        <Button active={align === 'right'} onClick={() => setAlign('right')} icon="chevronRight" iconOnly title="Right" />
      </ButtonGroup>
      <Row gap={4} align="start">
        <ButtonGroup orientation="vertical">
          <Button>Top</Button>
          <Button>Middle</Button>
          <Button>Bottom</Button>
        </ButtonGroup>
        <ButtonGroup>
          <Button variant="outline">Save</Button>
          <ButtonGroupSeparator />
          <Button variant="outline">Cancel</Button>
        </ButtonGroup>
        <ButtonGroup>
          <ButtonGroupText>Filter</ButtonGroupText>
          <Button variant="outline">Apply</Button>
        </ButtonGroup>
      </Row>
      <ButtonGroup ariaLabel="Nested groups with space between them">
        <ButtonGroup>
          <Button size="sm">A</Button>
          <Button size="sm">B</Button>
        </ButtonGroup>
        <ButtonGroup>
          <Button size="sm">C</Button>
          <Button size="sm">D</Button>
        </ButtonGroup>
      </ButtonGroup>
      <p style="color:var(--vesper-text-dim);font-size:12px;margin:0;">Horizontal scroll (narrow container, many buttons -- they scroll instead of shrinking):</p>
      <div style="max-width:280px;">
        <ButtonGroup>
          {Array.from({ length: 12 }, (_, i) => <Button key={i} size="sm">Option {i + 1}</Button>)}
        </ButtonGroup>
      </div>
    </Stack>
  ;
}
