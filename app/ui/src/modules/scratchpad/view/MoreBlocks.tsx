// Blocks whose content lives in `data`: toggle (summary + folded body),
// mini kanban, form field, bookmark (the drawing block is shared: ../../../shared/DrawingBlock). Each gets its data and hands
// the next one back; NoteEditor decides when it is saved.
import { useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardAction, CardContent, CardHeader } from '/ui/components/basics/card/Card.tsx';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '/ui/components/basics/collapsible/Collapsible.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { TypographyLink, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../i18n';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
// ponytail: the board is UI Studio's; move it to ui/components/complex when a third place wants it.

type Data = Record<string, any>;
const typed = (onInput: (value: string) => void) => (e: any) => onInput(e.currentTarget.value);

export function ToggleBlock({ summary, body, fieldId, onSummary, onBody }: {
  summary: string; body: string; fieldId: string; onSummary: (text: string) => void; onBody: (body: string) => void;
}) {
  return (
    <Collapsible defaultOpen>
      <Row gap={1} align="start">
        <CollapsibleTrigger aria-label={t('scratchpad.toggle_fold')} />
        <Textarea id={fieldId} rows={1} value={summary} placeholder={t('scratchpad.toggle_summary')} onInput={typed(onSummary)} />
      </Row>
      <CollapsibleContent>
        <Stack className="vesper-toggle-body">
          <Textarea rows={1} value={body} placeholder={t('scratchpad.toggle_body')} onInput={typed(onBody)} />
        </Stack>
      </CollapsibleContent>
    </Collapsible>
  );
}

interface Column { title: string; cards: string[] }
export const emptyBoard = (first = ''): Data => ({ columns: [{ title: first, cards: [''] }, { title: '', cards: [] }] });

export function KanbanBlock({ data, onChange }: { data: Data; onChange: (data: Data) => void }) {
  const columns: Column[] = data.columns ?? [];
  const set = (next: Column[]) => onChange({ columns: next });
  const setColumn = (c: number, column: Column) => set(columns.map((v, i) => (i === c ? column : v)));
  const moveCard = (c: number, k: number, to: number) => {
    const card = columns[c].cards[k];
    set(columns.map((col, i) => ({
      ...col,
      cards: i === c ? col.cards.filter((_, j) => j !== k) : i === to ? [...col.cards, card] : col.cards,
    })));
  };
  return (
    <Row align="start" scroll>
      {columns.map((column, c) => (
        <Stack key={c} w={200}>
          <Card size="sm">
            <CardHeader>
              <Input variant="ghost" value={column.title} placeholder={t('scratchpad.kanban_column')}
                onInput={typed(title => setColumn(c, { ...column, title }))} />
              {!column.cards.length && (
                <CardAction><Button iconOnly size="sm" variant="ghost" icon="trash" title={t('scratchpad.kanban_remove_column')} aria-label={t('scratchpad.kanban_remove_column')}
                  onClick={() => set(columns.filter((_, i) => i !== c))} /></CardAction>
              )}
            </CardHeader>
            <CardContent>
              <Stack gap={1}>
                {column.cards.map((card, k) => (
                  <Card key={k} size="sm">
                    <Textarea variant="ghost" rows={1} value={card} placeholder={t('scratchpad.kanban_card')}
                      onInput={typed(text => setColumn(c, { ...column, cards: column.cards.map((v, j) => (j === k ? text : v)) }))} />
                    <Row gap={0} justify="end">
                      {c > 0 && <Button iconOnly size="sm" variant="ghost" icon="chevronLeft" aria-label={t('scratchpad.kanban_move_left')} onClick={() => moveCard(c, k, c - 1)} />}
                      {c < columns.length - 1 && <Button iconOnly size="sm" variant="ghost" icon="chevronRight" aria-label={t('scratchpad.kanban_move_right')} onClick={() => moveCard(c, k, c + 1)} />}
                      <Button iconOnly size="sm" variant="ghost" icon="close" aria-label={t('scratchpad.kanban_delete_card')}
                        onClick={() => setColumn(c, { ...column, cards: column.cards.filter((_, j) => j !== k) })} />
                    </Row>
                  </Card>
                ))}
                <Button size="sm" variant="ghost" icon="plus" onClick={() => setColumn(c, { ...column, cards: [...column.cards, ''] })}>{t('scratchpad.kanban_add_card')}</Button>
              </Stack>
            </CardContent>
          </Card>
        </Stack>
      ))}
      <Button size="sm" variant="ghost" icon="plus" onClick={() => set([...columns, { title: '', cards: [] }])}>{t('scratchpad.kanban_add_column')}</Button>
    </Row>
  );
}

const FIELDS = ['text', 'number', 'date', 'checkbox', 'keys'];

export function FormFieldBlock({ label, data, fieldId, onLabel, onData }: {
  label: string; data: Data; fieldId: string; onLabel: (text: string) => void; onData: (data: Data) => void;
}) {
  const field = FIELDS.includes(data.field) ? data.field : 'text';
  const options: string[] = data.options ?? [];
  return (
    <Stack gap={1} maxW={420}>
      <Row>
        <Textarea id={fieldId} rows={1} value={label} placeholder={t('scratchpad.field_label')} onInput={typed(onLabel)} />
        <NativeSelect value={field} aria-label={t('scratchpad.field_kind')} onChange={(e: any) => onData({ ...data, field: e.currentTarget.value, value: null })}>
          {FIELDS.map(f => <option key={f} value={f}>{t(`scratchpad.field_${f}`)}</option>)}
        </NativeSelect>
      </Row>
      {field === 'checkbox' ? <Checkbox checked={!!data.value} onCheckedChange={(value: boolean) => onData({ ...data, value })} />
      : field === 'keys' ? (
        <Row>
          <NativeSelect value={data.value ?? ''} aria-label={label} onChange={(e: any) => onData({ ...data, value: e.currentTarget.value })}>
            <option value="">—</option>
            {options.map(o => <option key={o} value={o}>{o}</option>)}
          </NativeSelect>
          <Input value={options.join(', ')} placeholder={t('scratchpad.field_options')}
            onInput={typed(text => onData({ ...data, options: text.split(',').map(o => o.trim()).filter(Boolean) }))} />
        </Row>
      ) : (
        <Input type={field} value={data.value ?? ''} aria-label={label} onInput={typed(value => onData({ ...data, value }))} />
      )}
    </Stack>
  );
}

export function BookmarkBlock({ title, data, onUrl }: { title: string; data: Data; onUrl: (url: string) => Promise<unknown> }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  if (!data.url) {
    return (
      <Row as="form" onSubmit={async e => { e.preventDefault(); setBusy(true); await onUrl(url.trim()); setBusy(false); }}>
        <Input type="url" value={url} placeholder="https://…" aria-label={t('scratchpad.bookmark_url')} onInput={typed(setUrl)} />
        <Button type="submit" icon="link" disabled={busy || !/^https?:\/\//i.test(url.trim())}>{t('scratchpad.bookmark_save')}</Button>
      </Row>
    );
  }
  return (
    <Stack maxW={520}>
      <Card size="sm">
        <CardContent>
          <TypographyLink href={data.url}>{title || data.url}</TypographyLink>
          {data.description && <TypographyMuted>{data.description}</TypographyMuted>}
        </CardContent>
      </Card>
    </Stack>
  );
}
