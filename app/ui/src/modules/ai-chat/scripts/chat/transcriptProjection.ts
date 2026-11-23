// Reuse the immutable history while Pi replaces the current assistant message.
// The complete projection remains the reference implementation for all other events.
import { greetingsFirst } from '../characters/group.ts';
import { groupShell, mergeTurns, type Message } from './transcript.ts';

const SHOWN = new Set(['user', 'assistant', 'bashExecution', 'compactionSummary', 'branchSummary', 'notice', 'custom']);
const group = (messages: readonly Message[]): Message[] =>
  groupShell(mergeTurns(greetingsFirst(messages.filter(message => SHOWN.has(message.role)))));

export class TranscriptProjection {
  private previous: readonly Message[] = [];
  private prefix: Message[] = [];
  private grouped: Message[] = [];
  private results = new Map<string, Message>();

  project(messages: readonly Message[]): { grouped: Message[]; results: Map<string, Message> } {
    const last = messages[messages.length - 1];
    const oldLast = this.previous[this.previous.length - 1];
    // Only a streamed assistant message can reuse the prefix; edits, tools,
    // compactions and branches always take the complete path. Checking every
    // prefix reference prevents stale history after edits/reloads.
    const samePrefix = Boolean(last && oldLast && last.role === 'assistant' &&
      oldLast.role === 'assistant' && !last.entryId && !oldLast.entryId &&
      messages.length === this.previous.length &&
      messages.slice(0, -1).every((message, index) => message === this.previous[index]));
    if (samePrefix) {
      // Appending an assistant may merge with the previous assistant turn.
      // Merge only that boundary, not the whole saved conversation.
      const tail = this.prefix[this.prefix.length - 1];
      this.grouped = tail?.role === 'assistant'
        ? [...this.prefix.slice(0, -1), ...mergeTurns([tail, last])]
        : [...this.prefix, last];
    } else {
      this.grouped = group(messages);
      this.prefix = last?.role === 'assistant' && !last.entryId ? group(messages.slice(0, -1)) : [];
      this.results = new Map(messages.filter(message => message.role === 'toolResult' && message.toolCallId)
        .map(message => [message.toolCallId!, message]));
    }
    this.previous = messages;
    return { grouped: this.grouped, results: this.results };
  }
}
