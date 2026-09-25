import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from './Resizable.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Stack gap={6}>
      <ResizablePanelGroup className="vesper-resizable-demo">
        <ResizablePanel>
          <Row gap={0} justify="center" className="vesper-resizable-demo-pane">One</Row>
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel slot="last">
          <Row gap={0} justify="center" className="vesper-resizable-demo-pane">Two</Row>
        </ResizablePanel>
      </ResizablePanelGroup>

      <ResizablePanelGroup direction="vertical" className="vesper-resizable-demo vesper-resizable-demo-vertical">
        <ResizablePanel>
          <Row gap={0} justify="center" className="vesper-resizable-demo-pane">Top</Row>
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel slot="last">
          <Row gap={0} justify="center" className="vesper-resizable-demo-pane">Bottom</Row>
        </ResizablePanel>
      </ResizablePanelGroup>
    </Stack>;
}
