import { Calendar } from './Calendar.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: {},
  fields: [],
  render: () => <Calendar value={new Date()} onChange={() => {}} />,
};
