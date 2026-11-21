import { Message, MessageHeader } from './Message.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { tone: 'assistant', who: 'Vesper', text: 'Hello! How can I help?' },
  fields: [{ key: 'tone', kind: 'select', options: ['assistant', 'user'] }, { key: 'who', kind: 'text' }, { key: 'text', kind: 'text' }],
  render: p => <Message tone={p.tone}><MessageHeader icon={p.tone === 'user' ? 'user' : 'bot'} who={p.who} /><span>{p.text}</span></Message>,
};
