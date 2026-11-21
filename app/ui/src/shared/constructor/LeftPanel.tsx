// The Constructor's left panel: the palette (vesper's basics, found by
// themselves like the gallery's demos) and the layers in drawing order.
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../i18n.ts';
import { METAS } from '/ui/components/demo_constructor/registry.ts';
import { type Block, type ConstructorState, type Order } from './constructor.ts';

// Every basic, by folder name (not loaded: only the names are needed).
const ALL = Object.keys(import.meta.glob('../../../../../components/basics/*/demo.tsx'))
  .map(path => path.split('/').slice(-2)[0])
  .filter(name => !name.startsWith('_'))
  .sort();
const CURATED_NAMES = Object.keys(METAS);

const ORDERS: { order: Order; icon: string }[] = [
  { order: 'front', icon: 'toTop' }, { order: 'forward', icon: 'arrowUp' },
  { order: 'backward', icon: 'arrowDown' }, { order: 'back', icon: 'toBottom' },
];

function PaletteItem({ type, onAdd, curated }: { type: string; onAdd: (type: string) => void; curated: boolean }) {
  return (
    <Item onClick={() => onAdd(type)} title={t('studio.c.drag_hint')} draggable onDragStart={e => e.dataTransfer?.setData('text/vesper-block', type)}>
      <ItemMedia icon={curated ? 'layers' : 'package'} />
      <ItemContent><ItemTitle>{type}</ItemTitle></ItemContent>
    </Item>
  );
}

export function LeftPanel({ state, onAdd }: { state: ConstructorState; onAdd: (type: string) => void }) {
  const [tab, setTab] = useState('components');
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const others = ALL.filter(n => !CURATED_NAMES.includes(n) && n.includes(q));
  const curated = CURATED_NAMES.filter(n => n.includes(q));
  // Front first; what sits inside a container comes right under it, indented.
  const layers: { b: Block; depth: number }[] = [];
  const walk = (list: Block[], depth: number) => list.forEach(b => { layers.push({ b, depth }); if (b.children) walk(b.children, depth + 1); });
  walk([...state.blocks].reverse(), 0);
  return (
    <Stack gap={0} w={230} className="vesper-constructor-left">
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="components">{t('studio.c.components')}</TabsTrigger>
          <TabsTrigger value="layers">{t('studio.c.layers')}</TabsTrigger>
        </TabsList>
        <TabsContent value="components">
          <Stack gap={2} className="vesper-constructor-panel">
            <Input value={query} placeholder={t('studio.c.search')} onInput={(e: any) => setQuery(e.currentTarget.value)} />
            <TypographyMuted>{t('studio.c.curated')}</TypographyMuted>
            <ItemGroup label={t('studio.c.curated')}>
              {curated.map(type => <PaletteItem key={type} type={type} curated onAdd={onAdd} />)}
              <PaletteItem type="frame" curated onAdd={onAdd} />
            </ItemGroup>
            <TypographyMuted>{t('studio.c.all', { n: others.length })}</TypographyMuted>
            <ItemGroup label={t('studio.c.all', { n: others.length })}>
              {others.map(type => <PaletteItem key={type} type={type} curated={false} onAdd={onAdd} />)}
            </ItemGroup>
          </Stack>
        </TabsContent>
        <TabsContent value="layers">
          <Stack gap={2} className="vesper-constructor-panel">
            <Row gap={1}>
              {ORDERS.map(({ order, icon }) => (
                <Button key={order} iconOnly size="sm" variant="ghost" icon={icon} title={t(`studio.c.order.${order}`)}
                  disabled={!state.selected.length} onClick={() => state.reorder(state.selected, order)} />
              ))}
            </Row>
            {!layers.length && <TypographyMuted>{t('studio.c.empty')}</TypographyMuted>}
            <ItemGroup label={t('studio.c.layers')}>
              {layers.map(({ b, depth }) => (
                <Item key={b.id} active={state.selected.includes(b.id)} title={t('studio.c.multi_hint')}
                  className={depth ? `vesper-constructor-depth-${Math.min(depth, 4)}` : undefined}
                  onClick={() => state.select(b.id, false)}>
                  <ItemMedia icon={b.kind === 'frame' ? 'frame' : 'layers'} />
                  <ItemContent>
                    <ItemTitle>{b.kind === 'frame' ? String(b.props.label) : b.type}</ItemTitle>
                    {!depth && <ItemDescription>{Math.round(b.x)}, {Math.round(b.y)}</ItemDescription>}
                  </ItemContent>
                  <ItemActions>
                    <Button iconOnly size="sm" variant="ghost" icon="plus" title={t('studio.c.add_to_selection')}
                      onClick={(e: Event) => { e.stopPropagation(); state.select(b.id, true); }} />
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          </Stack>
        </TabsContent>
      </Tabs>
    </Stack>
  );
}
