import { Fragment } from 'preact';
import { useState } from 'preact/hooks';
import { Pagination, PaginationContent, PaginationItem, PaginationLink, PaginationPrevious, PaginationNext, PaginationEllipsis } from './Pagination.tsx';

function buildPages(current, total) {
  const pages = new Set([1, total, current, current - 1, current + 1]);
  return [...pages].filter(p => p >= 1 && p <= total).sort((a, b) => a - b);
}

export function Demo() {
  const [page, setPage] = useState(4);
  const total = 10;
  const pages = buildPages(page, total);

  return <Pagination>
      <PaginationContent>
        <PaginationItem>
          <PaginationPrevious onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} />
        </PaginationItem>
        {pages.map((p, i) => (
          <Fragment key={p}>
            {i > 0 && p - pages[i - 1] > 1 && <PaginationItem><PaginationEllipsis /></PaginationItem>}
            <PaginationItem>
              <PaginationLink active={p === page} onClick={() => setPage(p)}>{p}</PaginationLink>
            </PaginationItem>
          </Fragment>
        ))}
        <PaginationItem>
          <PaginationNext onClick={() => setPage(p => Math.min(total, p + 1))} disabled={page === total} />
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  ;
}
