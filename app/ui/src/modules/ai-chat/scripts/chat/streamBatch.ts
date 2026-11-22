// Combine adjacent streamed deltas without changing their order or final content.
// A stalled renderer may receive hundreds of tokens in one animation frame.
export function compactStreamEvents<T extends Record<string, any>>(events: readonly T[]): T[] {
  const result: T[] = [];
  for (const event of events) {
    const last = result[result.length - 1];
    if (last?.type === 'message_update' && event.type === 'message_update') {
      const previous = last.assistantMessageEvent;
      const current = event.assistantMessageEvent;
      if (previous?.contentIndex === current?.contentIndex &&
          (current?.type === 'text_delta' || current?.type === 'thinking_delta') &&
          previous?.type === current.type &&
          typeof previous.delta === 'string' && previous.delta.length > 0 && typeof current.delta === 'string') {
        result[result.length - 1] = {
          ...last,
          assistantMessageEvent: { ...previous, delta: previous.delta + current.delta },
        };
        continue;
      }
    }
    if (last?.type === 'bash_execution_update' && event.type === 'bash_execution_update' &&
        typeof last.delta === 'string' && typeof event.delta === 'string') {
      result[result.length - 1] = { ...last, delta: last.delta + event.delta };
      continue;
    }
    if (last?.type === 'tool_execution_update' && event.type === 'tool_execution_update' &&
        last.toolCallId === event.toolCallId) {
      // Pi's partialResult is a snapshot of the tool output, not a delta.
      result[result.length - 1] = event;
      continue;
    }
    result.push(event);
  }
  return result;
}
