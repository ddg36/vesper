// terminal tab root: session tabs + one xterm pane per session (all kept
// mounted so switching never loses the screen), history and session details.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { errorText, t } from '../../../i18n';
import { onNavigate, takeLink } from '../../../navigate';
import { useTerminals } from '../scripts/terminals';
import { DetailsDialog } from './DetailsDialog';
import { HistoryDialog } from './HistoryDialog';
import { TerminalPane } from './TerminalPane';
import './terminal.css';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function TerminalTab() {
  const terminals = useTerminals();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const editedSession = terminals.sessions.find(s => s.id === editing);
  // A command sent here (a chat's terminal): a new session with it typed, not run.
  useEffect(() => {
    if (!terminals.online) return;
    const open = () => { const text = takeLink('terminal')?.input; if (text) terminals.createWith(text); };
    open();
    return onNavigate(link => { if (link.view === 'terminal') open(); });
  }, [terminals.online]);

  // A trigger is a <button>, so controls inside it cannot be buttons.
  const control = (icon: string, label: string, run: () => void) => (
    <Row as="span" gap={0} role="button" tabIndex={0} className="vesper-terminal-control" title={label}
      onClick={e => { e.stopPropagation(); run(); }}
      onKeyDown={e => { if (e.key === 'Enter') { e.stopPropagation(); run(); } }}>
      <Icon name={icon} size={12} />
    </Row>
  );
  return (
    <Stack gap={0} className="vesper-terminal">
      <Row className="vesper-terminal-bar">
        {/* The terminals take the free room and slide sideways; the buttons stay. */}
        <Row scroll w="fill">
          <Tabs value={terminals.active ?? undefined} onValueChange={terminals.select}>
            <TabsList>
              {terminals.sessions.map(session => (
                <TabsTrigger key={session.id} value={session.id}>
                  <Icon name="terminal" size={12} /> {session.title}
                  {session.state === 'exited' && <Badge variant="secondary">{t('terminal.exited', { code: session.exit_code ?? '?' })}</Badge>}
                  {control('edit', t('terminal.details'), () => setEditing(session.id))}
                  {control('close', t('terminal.close'), () => terminals.close(session.id))}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </Row>
        <Button size="sm" iconOnly icon="plus" title={t('terminal.new')} onClick={terminals.create} />
        <Button size="sm" icon="history" onClick={() => setHistoryOpen(true)}>{t('terminal.history')}</Button>
        {!terminals.online && <Badge variant="outline">{t('terminal.offline')}</Badge>}
      </Row>
      {terminals.error && <Alert tone="err" icon="warning" className="vesper-terminal-alert">{errorText(terminals.error)}</Alert>}
      {terminals.sessions.find(s => s.id === terminals.active)?.mission && (
        <div class="vesper-terminal-mission">{terminals.sessions.find(s => s.id === terminals.active)!.mission}</div>
      )}
      <Stack gap={0} grow className="vesper-terminal-panes">
        {terminals.sessions.map(session => (
          <TerminalPane key={session.id} id={session.id} visible={session.id === terminals.active} terminals={terminals} />
        ))}
      </Stack>
      {historyOpen && <HistoryDialog terminals={terminals} onClose={() => setHistoryOpen(false)} />}
      {editedSession && <DetailsDialog session={editedSession} terminals={terminals} onClose={() => setEditing(null)} />}
    </Stack>
  );
}
