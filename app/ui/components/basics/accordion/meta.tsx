import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './Accordion.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { items: 'Notifications, Privacy, Billing', text: 'What this section is about.', multiple: false },
  fields: [{ key: 'items', kind: 'text' }, { key: 'text', kind: 'text' }, { key: 'multiple', kind: 'bool' }],
  render: p => (
    <Accordion multiple={!!p.multiple} defaultValue={listOf(p.items)[0]}>
      {listOf(p.items).map(v => <AccordionItem key={v} value={v}><AccordionTrigger>{v}</AccordionTrigger><AccordionContent>{p.text}</AccordionContent></AccordionItem>)}
    </Accordion>
  ),
};
