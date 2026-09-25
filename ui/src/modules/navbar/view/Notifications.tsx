// Frame: the bell. What needs you (Pi waiting in a chat) or went wrong (Pi
// stopped), on every tab. A click opens where it happened.
import { useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { t } from '../../../i18n';
import { navigate } from '../../../navigate';
import { type Notification, useNotifications } from '../scripts/notifications';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

const LEVEL_ICON: Record<string, string> = { action: 'bell', problem: 'warning', info: 'info' };

function text(n: Notification) {
  const key = `notification.${n.message_key}`;
  const params = Object.fromEntries(Object.entries(n.params).map(([k, v]) => [k, v ?? t('rules.untitled_chat')]));
  const rendered = t(key, params);
  return rendered === key ? n.fallback_text : rendered;
}

export function Notifications() {
  const { list, unread, read, dismiss } = useNotifications();
  const [open, setOpen] = useState(false);
  const go = (n: Notification) => {
    read(n.id);
    if (n.link) navigate(n.link);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen} className="vesper-notifications">
      <PopoverTrigger>
        <Button iconOnly variant="ghost" icon="bell" title={t('notifications.title')} aria-label={t('notifications.title')} />
        {unread > 0 && <Badge variant="red" className="vesper-notifications-count">{unread}</Badge>}
      </PopoverTrigger>
      <PopoverContent align="end" className="vesper-notifications-panel"><Stack gap={1}>
        {list.length === 0 ? (
          <Empty><EmptyTitle>{t('notifications.none')}</EmptyTitle></Empty>
        ) : (
          list.map(n => (
            <Item key={n.id} active={!n.read_at} onClick={() => go(n)} title={text(n)}>
              <ItemMedia icon={LEVEL_ICON[n.level] ?? 'bell'} />
              <ItemContent>
                <ItemTitle>{text(n)}{n.occurrences > 1 && ` ×${n.occurrences}`}</ItemTitle>
                <ItemDescription>{new Date(n.updated_at).toLocaleTimeString()}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button iconOnly variant="ghost" icon="close" title={t('notifications.dismiss')} aria-label={t('notifications.dismiss')}
                  onClick={(e: Event) => { e.stopPropagation(); dismiss(n.id); }} />
              </ItemActions>
            </Item>
          ))
        )}
      </Stack></PopoverContent>
    </Popover>
  );
}
