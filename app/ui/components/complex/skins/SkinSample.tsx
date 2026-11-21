import type { ComponentChildren } from 'preact';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import './skins.ts';
import './skin-sample.css';

/** A little chat dressed by one skin: the top bar, a question, an answer,
 *  one being written and the composer — every surface a skin can dress. */
export function SkinSample({ skin }: { skin: string }) {
  return (
    <Stack gap={3} data-skin={skin} className="vesper-skin-sample">
      <Row gap={4} data-surface="nav" className="vesper-skin-sample-nav">
        <strong>vesper</strong><span>Chat</span><span>Music</span><span>Wiki</span>
      </Row>
      <Message role="user" who="You">Write a tiny Mario in one HTML file.</Message>
      <Message role="assistant" who="llamacpp">Here it is: a canvas, the arrows to move and space to jump. Stomp the purple blocks for points.</Message>
      <Message role="assistant" who="llamacpp" live>Adding the enemies…</Message>
      <Stack gap={2} data-surface="composer" className="vesper-skin-sample-composer">
        <span class="vesper-skin-sample-input">Message Pi (Enter to send)</span>
        <Row justify="end"><Button iconOnly icon="send" variant="primary" title="Send" /></Row>
      </Stack>
    </Stack>
  );
}

function Message({ role, who, live = false, children }: { role: 'user' | 'assistant'; who: string; live?: boolean; children: ComponentChildren }) {
  return (
    <Stack gap={1} data-surface="message" data-role={role} data-live={live ? '' : undefined} className={`vesper-skin-sample-message is-${role}`}>
      <Row gap={1} className="vesper-skin-sample-header">
        <Icon name={role === 'user' ? 'user' : 'bot'} size={12} />
        <span data-part="role">{who}</span>
      </Row>
      <span>{children}</span>
    </Stack>
  );
}
