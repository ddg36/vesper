// Render any Pi extension UI that RPC actually supports. No extension-specific
// view code, HTML injection, CSS from plugins, or Pi runtime modifications.
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Popover, PopoverTrigger, PopoverContent } from '/ui/components/basics/popover/Popover.tsx';
import { t } from '../../../../i18n';
import { piWidgetsAt, publicPiStatuses, type PiExtensionUi, type WidgetPlacement } from '../../scripts/chat/piExtensionUi.ts';

export function PiExtensionWidgets({ ui, placement }: { ui: PiExtensionUi; placement: WidgetPlacement }) {
  const widgets = piWidgetsAt(ui.widgets, placement);
  if (!widgets.length) return null;
  return <div className={'vesper-pi-extension-widgets is-' + placement}>
    {widgets.map(([key, widget]) =>
      <div key={key} className="vesper-pi-extension-widget" title={key}>
        <pre>{widget.lines.join('\n')}</pre>
      </div>)}
  </div>;
}

/** Statuses from every Pi extension, not only Vesper's built-in extension. */
export function PiExtensionStatuses({ ui }: { ui: PiExtensionUi }) {
  const entries = publicPiStatuses(ui.statuses);
  if (!entries.length && !ui.title) return null;
  const first = entries[0];
  const text = first ? first[1] : ui.title ?? '';
  return <Popover>
    <PopoverTrigger>
      <Button size="sm" variant="ghost" className="vesper-pi-extension-status"
        title={t('chat.pi_extensions.statuses') + ': ' + entries.map(([key, val]) => key + ': ' + val).join(' | ')}>
        <Icon name="puzzle" size={13} />
        <span className="vesper-pi-extension-status-value">{text}</span>
        {(entries.length > 1 || (ui.title && first)) && <span className="vesper-pi-extension-count">+{entries.length - 1 + Number(!!ui.title && !!first)}</span>}
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" className="vesper-pi-extension-details">
      <Stack gap={2}>
        <strong>{t('chat.pi_extensions.statuses')}</strong>
        {ui.title && <span className="vesper-pi-extension-title"><Icon name="terminal" size={13} />{ui.title}</span>}
        {entries.map(([key, value]) => <Row key={key} gap={2} align="start">
          <span className="vesper-pi-extension-status-key">{key}</span>
          <span className="vesper-pi-extension-status-data">{value}</span>
        </Row>)}
      </Stack>
    </PopoverContent>
  </Popover>;
}

export function PiExtensionNotices({ ui, onDismiss }: {
  ui: PiExtensionUi; onDismiss: (id: string) => void;
}) {
  if (!ui.notices.length) return null;
  return <Stack gap={1} className="vesper-pi-extension-notices">
    {ui.notices.map(notice => <Alert key={notice.id} variant="inline"
      tone={notice.kind === 'error' ? 'err' : notice.kind === 'warning' ? 'warn' : 'ok'}
      icon={notice.kind === 'error' ? 'warning' : 'info'}
      onDismiss={() => onDismiss(notice.id)}>
      {notice.message}
    </Alert>)}
  </Stack>;
}
