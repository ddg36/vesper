import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from './Pagination.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { page: 1, pages: 5 },
  fields: [{ key: 'page', kind: 'number' }, { key: 'pages', kind: 'number' }],
  render: p => {
    const total = Math.min(20, Math.max(1, Number(p.pages)));
    return (
      <Pagination>
        <PaginationContent>
          <PaginationItem><PaginationPrevious disabled={Number(p.page) <= 1} /></PaginationItem>
          {Array.from({ length: total }, (_, i) => <PaginationItem key={i}><PaginationLink active={i + 1 === Number(p.page)}>{i + 1}</PaginationLink></PaginationItem>)}
          <PaginationItem><PaginationNext disabled={Number(p.page) >= total} /></PaginationItem>
        </PaginationContent>
      </Pagination>
    );
  },
};
