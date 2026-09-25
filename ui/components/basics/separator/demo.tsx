import { Separator } from './Separator.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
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
