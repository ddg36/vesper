import { useState } from 'preact/hooks';
import { Field, FieldLabel, FieldContent, FieldDescription } from '/ui/components/basics/field/Field.tsx';
import { Checkbox } from './Checkbox.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

const TABLE_ROWS = [
  { id: 'r1', name: 'Invoice #204', amount: '$120.00' },
  { id: 'r2', name: 'Invoice #205', amount: '$88.50' },
  { id: 'r3', name: 'Invoice #206', amount: '$310.00' },
];

function TableDemo() {
  const [selected, setSelected] = useState(() => new Set());
  const allState = selected.size === 0 ? false : selected.size === TABLE_ROWS.length ? true : 'indeterminate';

  function toggleRow(id) {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(prev => (prev.size === TABLE_ROWS.length ? new Set() : new Set(TABLE_ROWS.map(r => r.id))));
  }

  return <table class="vesper-checkbox-demo-table">
      <thead>
        <tr>
          <th><Checkbox checked={allState} onCheckedChange={toggleAll}  /></th>
          <th>Invoice</th>
          <th>Amount</th>
        </tr>
      </thead>
      <tbody>
        {TABLE_ROWS.map(row => (
          <tr key={row.id} class={selected.has(row.id) ? 'is-selected' : ''}>
            <td><Checkbox checked={selected.has(row.id)} onCheckedChange={() => toggleRow(row.id)} /></td>
            <td>{row.name}</td>
            <td>{row.amount}</td>
          </tr>
        ))}
      </tbody>
    </table>
  ;
}

function SelectAllDemo() {
  const items = ['Email notifications', 'Push notifications', 'Weekly digest'];
  const [checkedSet, setCheckedSet] = useState(() => new Set(items));

  function toggleOne(item) {
    setCheckedSet(prev => {
      const next = new Set(prev);
      next.has(item) ? next.delete(item) : next.add(item);
      return next;
    });
  }

  function toggleAll() {
    setCheckedSet(prev => (prev.size === items.length ? new Set() : new Set(items)));
  }

  const allState = checkedSet.size === 0 ? false : checkedSet.size === items.length ? true : 'indeterminate';

  return <Stack gap={3}>
      <label class="vesper-checkbox-row vesper-checkbox-row-strong">
        <Checkbox checked={allState} onCheckedChange={toggleAll}  />
        <span>Select all</span>
      </label>
      {items.map(item => (
        <label class="vesper-checkbox-row vesper-checkbox-row-indent" key={item}>
          <Checkbox checked={checkedSet.has(item)} onCheckedChange={() => toggleOne(item)} />
          <span>{item}</span>
        </label>
      ))}
    </Stack>;
}

export function Demo() {
  const [basic, setBasic] = useState(true);
  const [terms, setTerms] = useState(false);
  const [invalidChecked, setInvalidChecked] = useState(false);

  return <Stack gap={6}>
      <Stack>
        <p class="vesper-checkbox-demo-label">Basic</p>
        <Field>
          <Checkbox checked={basic} onCheckedChange={setBasic} id="vesper-checkbox-demo-basic"  />
          <FieldLabel htmlFor="vesper-checkbox-demo-basic">Accept terms and conditions</FieldLabel>
        </Field>
      </Stack>

      <Stack>
        <p class="vesper-checkbox-demo-label">With description</p>
        <Field>
          <Checkbox checked={terms} onCheckedChange={setTerms} id="vesper-checkbox-demo-desc"  />
          <FieldContent>
            <FieldLabel htmlFor="vesper-checkbox-demo-desc">Use these settings for future projects</FieldLabel>
            <FieldDescription>Saves these preferences as the default next time you create a project.</FieldDescription>
          </FieldContent>
        </Field>
      </Stack>

      <Stack>
        <p class="vesper-checkbox-demo-label">Invalid</p>
        <Field invalid={!invalidChecked}>
          <Checkbox checked={invalidChecked} onCheckedChange={setInvalidChecked} invalid={!invalidChecked} id="vesper-checkbox-demo-invalid"  />
          <FieldContent>
            <FieldLabel htmlFor="vesper-checkbox-demo-invalid">You must accept to continue</FieldLabel>
            <FieldDescription>{invalidChecked ? 'Done.' : 'This field is required.'}</FieldDescription>
          </FieldContent>
        </Field>
      </Stack>

      <Stack>
        <p class="vesper-checkbox-demo-label">Disabled</p>
        <Field disabled>
          <Checkbox checked={true} disabled id="vesper-checkbox-demo-disabled"  />
          <FieldLabel htmlFor="vesper-checkbox-demo-disabled">Cannot be changed</FieldLabel>
        </Field>
      </Stack>

      <Stack>
        <p class="vesper-checkbox-demo-label">Group (with an indeterminate "select all")</p>
        <SelectAllDemo />
      </Stack>

      <Stack>
        <p class="vesper-checkbox-demo-label">Table</p>
        <TableDemo />
      </Stack>
    </Stack>;
}
