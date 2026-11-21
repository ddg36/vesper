export function navigatePromptHistory(previous, { scope, messages, text, start, end, direction }) {
  const entries = messages.filter(message => message.role === 'user' && !message._paneId)
    .map(message => typeof message.content === 'string' ? message.content : '')
    .filter(value => value.trim()).filter((value, index, values) => index === 0 || value !== values[index - 1])
    .slice(-100).reverse();
  const signature = JSON.stringify(entries);
  let state = previous;
  if (!state || state.scope !== scope || state.displayed !== text || state.signature !== signature) state = { scope, index: -1 };
  if (start !== end || (direction === -1 ? start !== 0 : start !== text.length)) return null;
  const index = state.index - direction;
  if (index < -1 || index >= entries.length || (direction === 1 && state.index === -1)) return null;
  const draft = state.draft || { text, start, end };
  const result = index === -1 ? draft : { text: entries[index], start: direction === -1 ? 0 : entries[index].length,
    end: direction === -1 ? 0 : entries[index].length };
  return { ...result, state: { scope, index, signature, draft, displayed: result.text } };
}
