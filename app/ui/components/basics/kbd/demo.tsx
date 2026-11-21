import { Kbd, KbdGroup } from './Kbd.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Stack gap={4}>
      <Row>
        <Kbd>⌘</Kbd>
        <Kbd>K</Kbd>
        <span style="color:var(--vesper-text-dim);font-size:12.5px;">Open the command palette</span>
      </Row>
      <Row>
        <KbdGroup>
          <Kbd>Ctrl</Kbd>
          <Kbd>Shift</Kbd>
          <Kbd>P</Kbd>
        </KbdGroup>
        <span style="color:var(--vesper-text-dim);font-size:12.5px;">Commands</span>
      </Row>
    </Stack>;
}
