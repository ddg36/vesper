import type { ComponentChildren } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import './message.css';

export type MessageTone = 'user' | 'assistant' | 'cloud' | 'bash';

/** A message in a conversation (a chat bubble): a header (who, when), its
 *  body, and actions that float over its lower edge. tone: user (the
 *  person's, to the right), assistant (a local model's), cloud (an outside
 *  model's: a rail, no box), bash (a command the person ran: amber). `live`
 *  while it is being written. It marks itself as a surface, so skins dress it. */
export function Message({ tone = 'assistant', live = false, className = '', children }: {
  tone?: MessageTone; live?: boolean; className?: string; children?: ComponentChildren;
}) {
  const role = tone === 'user' ? 'user' : tone === 'bash' ? 'bash' : 'assistant';
  return (
    <Stack gap={1} data-surface="message" data-role={role} data-live={live ? '' : undefined}
      className={['vesper-message', `is-${tone}`, className].filter(Boolean).join(' ')}>
      {children}
    </Stack>
  );
}

/** The header: an icon (a name, or any element: a spinner), who, anything
 *  else (`children`), then at the far end `end` (badges) and the time. */
export function MessageHeader({ icon, who, time, timeTitle, end, actions, children }: {
  icon?: string | ComponentChildren; who?: ComponentChildren; time?: string; timeTitle?: string; end?: ComponentChildren; actions?: ComponentChildren; children?: ComponentChildren;
}) {
  return (
    <Row gap={1} className="vesper-message-header">
      {typeof icon === 'string' ? <Icon name={icon} size={12} /> : icon}
      {who != null && <span class="vesper-message-who" data-part="role">{who}</span>}
      {children}
      <Spacer />
      {end}
      {time && <time title={timeTitle}>{time}</time>}
      {actions}
    </Row>
  );
}

/** Compact buttons for a message. Normal transcript messages place them in
 *  the header beside the author/time instead of reserving a separate row. */
export function MessageActions({ children }: { children?: ComponentChildren }) {
  return <Row gap={0} className="vesper-message-actions">{children}</Row>;
}

/** A small word among the actions (how many tokens it took…). */
export function MessageMeta({ title, children }: { title?: string; children?: ComponentChildren }) {
  return <span class="vesper-message-meta" title={title}>{children}</span>;
}

/** A command in a header (`$ ls`), and what it printed. */
export function MessageCommand({ children }: { children?: ComponentChildren }) {
  return <code class="vesper-message-command">{children}</code>;
}

export function MessageOutput({ children }: { children?: ComponentChildren }) {
  return <pre class="vesper-message-output">{children}</pre>;
}
