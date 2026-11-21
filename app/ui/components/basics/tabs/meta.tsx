import { Tabs, TabsContent, TabsList, TabsTrigger } from './Tabs.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { tabs: 'Account, Password, Team', active: 'Account', text: 'What this tab holds.' },
  fields: [{ key: 'tabs', kind: 'text' }, { key: 'active', kind: 'text' }, { key: 'text', kind: 'text' }],
  render: p => (
    <Tabs key={String(p.active)} defaultValue={p.active}>
      <TabsList>{listOf(p.tabs).map(t => <TabsTrigger key={t} value={t}>{t}</TabsTrigger>)}</TabsList>
      {listOf(p.tabs).map(t => <TabsContent key={t} value={t}>{p.text}</TabsContent>)}
    </Tabs>
  ),
};
