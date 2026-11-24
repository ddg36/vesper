import { useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '/ui/components/basics/table/Table.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../i18n';
import type { Decision } from '../scripts/rules';
import type { RuleChoice } from './Rules';

export type ToolPermission = {
  name: string;
  confirmation?: 'always' | 'high' | 'conditional' | 'protected_click' | null;
  confirmationLabel?: string;
  decision: RuleChoice;
  inheritLabel: string;
};

const choices: readonly Decision[] = ['allow', 'ask', 'deny'];

export function ToolPermissionsTable({ tools, disabled, save }: {
  tools: ToolPermission[];
  disabled?: boolean;
  save: (names: string[], decision: RuleChoice) => Promise<unknown>;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(0);
  const [error, setError] = useState('');
  const visible = tools.filter(tool => tool.name.toLowerCase().includes(query.trim().toLowerCase()));
  const chosen = visible.filter(tool => selected.has(tool.name)).map(tool => tool.name);
  const all = chosen.length > 0 && chosen.length === visible.length;
  const blocked = disabled || busy;

  const apply = async (names: string[], decision: RuleChoice) => {
    if (blocked || !names.length) return;
    setBusy(true);
    setSaved(0);
    setError('');
    try {
      await save(names, decision);
      setSaved(names.length);
    } catch (reason: any) {
      setError(errorText(reason?.code ?? reason));
    } finally {
      setBusy(false);
    }
  };

  return <Stack gap={2} className="vesper-settings-tool-permission-list">
    <Input value={query} disabled={busy} aria-label={t('settings.mcp_search')}
      placeholder={t('settings.mcp_search')} onInput={(event: any) => {
        setQuery(event.currentTarget.value);
        setSelected(new Set());
      }} />
    {error && <Alert tone="err" icon="warning" onDismiss={() => setError('')}>{error}</Alert>}
    {saved > 0 && <TypographyMuted role="status">{t('rules.selection_saved', { count: saved })}</TypographyMuted>}
    <Table className="vesper-settings-tool-permissions">
      <TableHeader>
        <TableRow>
          <TableHead>
            <Checkbox checked={all ? true : chosen.length ? 'indeterminate' : false}
              aria-label={t('rules.select_all_tools', { count: visible.length })} disabled={blocked || !visible.length}
              onCheckedChange={() => setSelected(new Set(all ? [] : visible.map(tool => tool.name)))} />
          </TableHead>
          <TableHead>
            <Row gap={2} wrap align="center">
              <span>{t('rules.tools_selected', { selected: chosen.length, total: visible.length })}</span>
              {choices.map(decision => <Button key={decision} size="sm"
                variant={decision === 'allow' ? 'primary' : 'outline'} disabled={blocked || !chosen.length}
                onClick={() => apply(chosen, decision)}>{t('rules.decision_' + decision)}</Button>)}
            </Row>
          </TableHead>
          <TableHead>{t('rules.decision')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {visible.map(tool => <TableRow key={tool.name} selected={selected.has(tool.name)}>
          <TableCell>
            <Checkbox checked={selected.has(tool.name)} disabled={blocked}
              aria-label={t('rules.select_tool', { name: tool.name })}
              onCheckedChange={(checked: boolean) => setSelected(previous => {
                const next = new Set(previous);
                if (checked) next.add(tool.name);
                else next.delete(tool.name);
                return next;
              })} />
          </TableCell>
          <TableCell>
            <Row gap={2} wrap align="center">
              {tool.name}
              {tool.confirmation && <Badge variant="outline">{tool.confirmationLabel ?? t('rules.confirm_' + tool.confirmation)}</Badge>}
            </Row>
          </TableCell>
          <TableCell>
            <NativeSelect aria-label={t('rules.decision_for', { name: tool.name })} value={tool.decision}
              disabled={blocked} onChange={(event: any) => apply([tool.name], event.currentTarget.value)}>
              <option value="inherit">{tool.inheritLabel}</option>
              {choices.map(decision => <option key={decision} value={decision}>{t('rules.decision_' + decision)}</option>)}
            </NativeSelect>
          </TableCell>
        </TableRow>)}
      </TableBody>
    </Table>
    {!visible.length && <TypographyMuted>{t('settings.mcp_empty')}</TypographyMuted>}
  </Stack>;
}
