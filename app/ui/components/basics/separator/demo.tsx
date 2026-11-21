import { Stack as DemoStack } from '/ui/components/basics/layout/Layout.tsx';
import { Icon as DemoIcon } from '/ui/components/basics/icon/Icon.tsx';
import { Separator } from './Separator.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

function Plain() {
  return <Stack gap={6} style="max-width:320px;">
      <div>
        <div style="font-size:13px;font-weight:600;color:var(--vesper-text);">vesper</div>
        <p style="margin:2px 0 0;font-size:12px;color:var(--vesper-text-dim);">A local-first assistant.</p>
      </div>
      <Separator />
      <Row gap={3} style="height:20px;">
        <span style="font-size:12.5px;color:var(--vesper-text);">Blog</span>
        <Separator orientation="vertical"  />
        <span style="font-size:12.5px;color:var(--vesper-text);">Docs</span>
        <Separator orientation="vertical"  />
        <span style="font-size:12.5px;color:var(--vesper-text);">Source</span>
      </Row>
    </Stack>;
}

export function Demo() {
  return (
    <DemoStack gap={4}>
      <Plain />
      {/* label: a mark in a flow, like a chat that went on through a compaction. */}
      <Separator label={<><DemoIcon name="layers" size={13} />Continued through a compaction (45k tokens)</>} />
    </DemoStack>
  );
}
