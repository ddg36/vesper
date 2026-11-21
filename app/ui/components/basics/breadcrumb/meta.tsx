import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from './Breadcrumb.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { items: 'Home, Docs, Components' },
  fields: [{ key: 'items', kind: 'text' }],
  render: p => {
    const items = listOf(p.items);
    return (
      <Breadcrumb>
        <BreadcrumbList>
          {items.flatMap((name, i) => [
            ...(i ? [<BreadcrumbSeparator key={`s${i}`} />] : []),
            <BreadcrumbItem key={name}>{i === items.length - 1 ? <BreadcrumbPage>{name}</BreadcrumbPage> : <BreadcrumbLink>{name}</BreadcrumbLink>}</BreadcrumbItem>,
          ])}
        </BreadcrumbList>
      </Breadcrumb>
    );
  },
};
