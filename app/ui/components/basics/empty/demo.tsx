import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription, EmptyContent } from './Empty.tsx';

export function Demo() {
  return <Empty>
      <EmptyHeader>
        <EmptyMedia icon="bookmark"  />
        <EmptyTitle>Nothing saved yet</EmptyTitle>
        <EmptyDescription>Items you save will show up here.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" size="sm">Explore</Button>
      </EmptyContent>
    </Empty>;
}
