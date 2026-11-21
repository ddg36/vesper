// What the chat offers for a piece of a message the person selected
// (view/chat/SelectionBar.tsx), and how the selection goes into a message.

export type SelectAction =
  | 'explain' | 'summarize' | 'simplify' | 'translate' | 'examples' | 'deeper' | 'table' | 'visual'
  | 'explain_code' | 'bugs' | 'tests' | 'improve' | 'fix'
  | 'ask' | 'copy' | 'note' | 'elsewhere' | 'task';

/** The actions that send a message at once; the rest use the composer, the clipboard or a note. */
export const SENDS: ReadonlySet<SelectAction> = new Set<SelectAction>([
  'explain', 'summarize', 'simplify', 'translate', 'examples', 'deeper', 'table', 'visual', 'explain_code', 'bugs', 'tests', 'improve', 'fix',
]);

const ERROR = /\b(error|exception|traceback|failed|failure|cannot|undefined|panic|denied|refused|not found)\b/i;

/** The first actions show as buttons, the others under "More". Code gets code actions; an error, Fix first. */
export function actionsFor(text: string, code: boolean): { main: SelectAction[]; more: SelectAction[] } {
  const fix: SelectAction[] = ERROR.test(text) ? ['fix'] : [];
  return code
    ? { main: [...fix, 'explain_code', 'bugs', 'ask', 'copy'], more: ['visual', 'tests', 'improve', 'elsewhere', 'note', 'task'] }
    : { main: [...fix, 'explain', 'summarize', 'ask', 'copy'], more: ['visual', 'simplify', 'translate', 'examples', 'deeper', 'table', 'elsewhere', 'note', 'task'] };
}

/** The selection as a message shows it: a fenced block for code, a quote for prose. */
export function quoteOf(text: string, code: boolean): string {
  const clean = text.replace(/\s+$/, '');
  return code ? '```\n' + clean + '\n```' : clean.split('\n').map(line => `> ${line}`.trimEnd()).join('\n');
}

/** What the session search starts with: a short selection as it is, a long one as its
 * longest words (the search wants every word, in any order). The person edits it there. */
export function searchSeed(text: string): string {
  const words = text.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [];
  if (words.length <= 4) return words.join(' ');
  // ponytail: longest words stand in for the topic; real keywords need a stopword list or the model.
  return [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, 3).join(' ');
}
