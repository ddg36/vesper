// "Where was I?": ended sessions (Aurora's Recall panel), newest first.
// Reopening starts a new shell with the same title, mission, next action
// and directory; interrupted ones are flagged.
import { useEffect, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogDescription, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { t } from '../../../i18n';
import type { TermRecord, Terminals } from '../scripts/terminals';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

const STATUS_BADGE: Record<TermRecord['status'], string> = { exited: 'secondary', closed: 'outline', interrupted: 'destructive' };

export function HistoryDialog({ terminals, onClose }: { terminals: Terminals; onClose: () => void }) {
  const [records, setRecords] = useState<TermRecord[] | null>(null);
  useEffect(() => { terminals.history().then(setRecords, () => setRecords([])); }, []);

  const reopen = async (record: TermRecord) => {
    await terminals.restore(record.id);
    onClose();
  };

  return (
    <DialogContent open onOpenChange={onClose} className="vesper-terminal-history">
      <DialogHeader>
        <DialogTitle>{t('terminal.history')}</DialogTitle>
        <DialogDescription>{t('terminal.history_hint')}</DialogDescription>
      </DialogHeader>
      {!records ? <Spinner /> : !records.length ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia icon="history" />
            <EmptyTitle>{t('terminal.history_empty')}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <Stack className="vesper-terminal-history-list">
          {records.map(record => (
            <Item key={record.id} variant="outline">
              <ItemContent>
                <ItemTitle>
                  {record.title}{' '}
                  <Badge variant={STATUS_BADGE[record.status]}>
                    {t(`terminal.status_${record.status}`, { code: record.exit_code ?? '?' })}
                  </Badge>
                </ItemTitle>
                {record.mission && <ItemDescription>{record.mission}</ItemDescription>}
                {record.next_action && <ItemDescription>→ {record.next_action}</ItemDescription>}
                <ItemDescription>{record.cwd} · {new Date(record.ended_at ?? record.created_at).toLocaleString()}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button size="sm" icon="refresh" onClick={() => reopen(record)}>{t('terminal.reopen')}</Button>
              </ItemActions>
            </Item>
          ))}
        </Stack>
      )}
    </DialogContent>
  );
}
