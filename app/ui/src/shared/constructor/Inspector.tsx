// The Constructor's right panel: what is selected — its position and size,
// its props (the fields its basic has), duplicate and delete; several
// selected: what can be done to them together; nothing: the shortcuts.
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Field, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Kbd } from '/ui/components/basics/kbd/Kbd.tsx';
import { Grid, Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Separator } from '/ui/components/basics/separator/Separator.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { TypographyLarge, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { METAS, startingProps } from '/ui/components/demo_constructor/registry.ts';
import { t } from '../../i18n.ts';
import { type AlignEdge, type Block, type ConstructorState, findBlock, newBlock, parentOf } from './constructor.ts';

const SHORTCUTS = [['Ctrl+Z', 'undo'], ['Ctrl+Y', 'redo'], ['Ctrl+D', 'duplicate'], ['Delete', 'delete'], ['Shift+click', 'multi']];

function NumberField({ label, value, placeholder, onChange }: { label: string; value?: number; placeholder?: string; onChange: (v: number | undefined) => void }) {
  return (
    <Field orientation="vertical">
      <FieldLabel>{label}</FieldLabel>
      <Input type="number" value={value ?? ''} placeholder={placeholder}
        onChange={(e: any) => { const v = e.currentTarget.value; onChange(v === '' ? undefined : Number(v)); }} />
    </Field>
  );
}

function Props({ block, state }: { block: Block; state: ConstructorState }) {
  const fields = block.kind === 'frame' ? [{ key: 'label', kind: 'text' as const }] : METAS[block.type]?.fields ?? [];
  if (!fields.length) return <TypographyMuted>{t('studio.c.no_props', { type: block.type })}</TypographyMuted>;
  return (
    <Stack gap={2}>
      {fields.map(f => {
        const value = block.props[f.key];
        const set = (v: Block['props'][string]) => state.setProp(block.id, f.key, v);
        if (f.kind === 'bool') return <Row key={f.key} gap={2}><Switch checked={!!value} onCheckedChange={set} />{t(`studio.c.prop.${f.key}`)}</Row>;
        return (
          <Field key={f.key} orientation="vertical">
            <FieldLabel>{t(`studio.c.prop.${f.key}`)}</FieldLabel>
            {f.kind === 'select'
              ? <NativeSelect value={String(value)} onChange={(e: any) => set(e.currentTarget.value)}>{f.options!.map(o => <option key={o} value={o}>{o}</option>)}</NativeSelect>
              : <Input type={f.kind === 'number' ? 'number' : 'text'} value={String(value ?? '')}
                  onChange={(e: any) => set(f.kind === 'number' ? Number(e.currentTarget.value) : e.currentTarget.value)} />}
          </Field>
        );
      })}
    </Stack>
  );
}

/** What a container holds: its blocks in order, and a way to put another inside. */
function Children({ block, state }: { block: Block; state: ConstructorState }) {
  const [type, setType] = useState('button');
  const kids = block.children ?? [];
  const label = (b: Block) => `${b.type}${b.props.text ?? b.props.label ?? b.props.title ? ` · ${String(b.props.text ?? b.props.label ?? b.props.title).slice(0, 18)}` : ''}`;
  return (
    <Stack gap={2}>
      <TypographyMuted>{t('studio.c.children')}</TypographyMuted>
      {!kids.length && <TypographyMuted>{t('studio.c.no_children')}</TypographyMuted>}
      {kids.map((c, i) => (
        <Row key={c.id} gap={1}>
          <Button size="sm" variant={state.selected.includes(c.id) ? 'secondary' : 'ghost'} onClick={() => state.select(c.id)}>{label(c)}</Button>
          <Button iconOnly size="sm" variant="ghost" icon="arrowUp" title={t('studio.c.child_up')} disabled={!i} onClick={() => state.moveChild(c.id, -1)} />
          <Button iconOnly size="sm" variant="ghost" icon="arrowDown" title={t('studio.c.child_down')} disabled={i === kids.length - 1} onClick={() => state.moveChild(c.id, 1)} />
          <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('studio.c.delete')} onClick={() => state.remove([c.id])} />
        </Row>
      ))}
      <Row gap={1}>
        <NativeSelect value={type} onChange={(e: any) => setType(e.currentTarget.value)}>
          {Object.keys(METAS).map(k => <option key={k} value={k}>{k}</option>)}
        </NativeSelect>
        <Button size="sm" icon="plus" onClick={() => state.addChild(block.id, newBlock(type, 0, 0, startingProps(type)))}>{t('studio.c.add_child')}</Button>
      </Row>
    </Stack>
  );
}

export function Inspector({ state, onAlign }: { state: ConstructorState; onAlign: (edge: AlignEdge) => void }) {
  const picked = state.selected.map(id => findBlock(state.blocks, id)).filter((b): b is Block => !!b);
  const one = picked.length === 1 ? picked[0] : null;
  const inside = one ? parentOf(state.blocks, one.id) : undefined;
  return (
    <Stack scroll gap={3} w={260} className="vesper-constructor-right">
      <TypographyLarge>{t('studio.c.inspector')}</TypographyLarge>
      {!picked.length && (
        <>
          <TypographyMuted>{t('studio.c.pick_one')}</TypographyMuted>
          <Separator />
          <TypographyMuted>{t('studio.c.shortcuts')}</TypographyMuted>
          <Stack gap={1}>
            {SHORTCUTS.map(([keys, what]) => <Row key={what} gap={2}><Kbd>{keys}</Kbd><TypographyMuted>{t(`studio.c.keys.${what}`)}</TypographyMuted></Row>)}
          </Stack>
        </>
      )}
      {picked.length > 1 && (
        <>
          <TypographyMuted>{t('studio.c.multi', { n: picked.length })}</TypographyMuted>
          <Grid min="90px" gap={1}>
            {(['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom'] as AlignEdge[]).map(edge => (
              <Button key={edge} size="sm" onClick={() => onAlign(edge)}>{t(`studio.c.align.${edge}`)}</Button>
            ))}
          </Grid>
          <Row gap={1}>
            <Button size="sm" icon="copy" onClick={() => state.duplicate(state.selected)}>{t('studio.c.duplicate')}</Button>
            <Button size="sm" variant="destructive" icon="trash" onClick={() => state.remove(state.selected)}>{t('studio.c.delete')}</Button>
            <Button size="sm" variant="ghost" onClick={() => state.select(null)}>{t('studio.c.deselect')}</Button>
          </Row>
        </>
      )}
      {one && (
        <>
          <TypographyMuted>{one.kind === 'frame' ? t('studio.c.frame_ref') : one.type}</TypographyMuted>
          {inside && (
            <Row gap={1}>
              <TypographyMuted>{t('studio.c.inside', { type: inside.type })}</TypographyMuted>
              <Button size="sm" variant="ghost" onClick={() => state.select(inside.id)}>{t('studio.c.select_parent')}</Button>
            </Row>
          )}
          {!inside && <TypographyMuted>{t('studio.c.position')}</TypographyMuted>}
          {!inside && <Grid min="90px" gap={2}>
            <NumberField label="X" value={one.x} onChange={v => state.patch({ [one.id]: { x: v ?? 0 } })} />
            <NumberField label="Y" value={one.y} onChange={v => state.patch({ [one.id]: { y: v ?? 0 } })} />
            <NumberField label={t('studio.c.width')} value={one.w} placeholder={t('studio.c.auto')} onChange={v => state.patch({ [one.id]: { w: v } })} />
            <NumberField label={t('studio.c.height')} value={one.h} placeholder={t('studio.c.auto')} onChange={v => state.patch({ [one.id]: { h: v } })} />
          </Grid>}
          {one.kind === 'block' && !inside && (
            <Row gap={2}>
              <Switch checked={one.w === undefined && one.h === undefined} onCheckedChange={(auto: boolean) => auto && state.patch({ [one.id]: { w: undefined, h: undefined } })} />
              {t('studio.c.auto_size')}
            </Row>
          )}
          <Separator />
          <TypographyMuted>{t('studio.c.props')}</TypographyMuted>
          <Props block={one} state={state} />
          {METAS[one.type]?.container && <><Separator /><Children block={one} state={state} /></>}
          <Separator />
          <Row gap={1}>
            <Button size="sm" icon="copy" onClick={() => state.duplicate([one.id])}>{t('studio.c.duplicate')}</Button>
            <Button size="sm" variant="destructive" icon="trash" onClick={() => state.remove([one.id])}>{t('studio.c.delete')}</Button>
          </Row>
        </>
      )}
    </Stack>
  );
}
