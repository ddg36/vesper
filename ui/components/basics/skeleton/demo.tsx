import { Skeleton } from './Skeleton.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Row gap={3}>
      <Skeleton className="vesper-skeleton-avatar"  />
      <Stack>
        <Skeleton style="width:180px;height:12px;"  />
        <Skeleton style="width:130px;height:12px;"  />
      </Stack>
    </Row>;
}
