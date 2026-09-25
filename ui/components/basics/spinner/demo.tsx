import { Spinner } from './Spinner.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Row gap={4} style="color:var(--vesper-accent);">
      <Spinner size={14}  />
      <Spinner size={20}  />
      <Spinner size={28}  />
      <Row as="span" className="vesper-spinner-demo-row">
        <Spinner size={14}  />
        <span style="color:var(--vesper-text);font-size:13px;">Loading...</span>
      </Row>
    </Row>;
}
