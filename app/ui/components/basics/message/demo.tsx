import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Message, MessageActions, MessageCommand, MessageHeader, MessageMeta, MessageOutput } from './Message.tsx';

const actions = (
  <MessageActions>
    <Button iconOnly size="sm" variant="ghost" icon="copy" title="Copy" />
    <Button iconOnly size="sm" variant="ghost" icon="refresh" title="Ask again" />
    <MessageMeta title="Tokens of the answer">171 tokens</MessageMeta>
  </MessageActions>
);

export function Demo() {
  return (
    <Stack gap={4}>
      <Message tone="user">
        <MessageHeader icon="user" who="You" time="05:58" />
        <span>What is using the memory?</span>
        <MessageActions><Button iconOnly size="sm" variant="ghost" icon="edit" title="Edit" /></MessageActions>
      </Message>
      <Message tone="assistant">
        <MessageHeader icon="cpu" who="llamacpp" time="05:58" />
        <span>The model server: about 30% of the memory. Hover me for the actions — they take no room.</span>
        {actions}
      </Message>
      <Message tone="cloud">
        <MessageHeader icon="cloud" who="claude" time="05:59" />
        <span>An outside model's answer: a rail, no box.</span>
      </Message>
      <Message tone="bash">
        <MessageHeader icon="terminal" end={<Badge variant="outline">outside the context</Badge>}>
          <MessageCommand>$ free -h</MessageCommand>
        </MessageHeader>
        <MessageOutput>{'       total   used   free\nMem:    31Gi   18Gi   12Gi'}</MessageOutput>
      </Message>
      <Message tone="assistant" live>
        <MessageHeader icon={<Spinner size={12} />} who="llamacpp" />
        <span>Being written…</span>
      </Message>
    </Stack>
  );
}
