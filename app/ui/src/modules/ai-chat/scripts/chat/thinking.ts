// Provider reasoning (Codex/Gemini/etc.) and llama.cpp token budgets are
// independent settings. Both are scoped to chat AND model, so switching from
// a local server to a cloud API never carries an incompatible 'effort' value.
const LEVELS = 'vesper.chat.thinking.by_model';
const BUDGETS = 'vesper.chat.local_reasoning_budget';

const entries = (key: string): Record<string, unknown> => {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
};
const storageId = (chatId: string, modelKey: string) => `${chatId}::${modelKey}`;
const save = (key: string, id: string, value: unknown) => {
  try { localStorage.setItem(key, JSON.stringify({ ...entries(key), [id]: value })); } catch { /* unavailable in a private browser */ }
};

export const chatThinking = (chatId: string, modelKey: string): string | undefined => {
  const value = entries(LEVELS)[storageId(chatId, modelKey)];
  return typeof value === 'string' ? value : undefined;
};
export const keepChatThinking = (chatId: string, modelKey: string, level: string) => {
  save(LEVELS, storageId(chatId, modelKey), level);
};

/** null: llama.cpp server default, -1: unlimited; 0: answer without thinking. */
export const chatLocalBudget = (chatId: string, modelKey: string): number | null => {
  const value = entries(BUDGETS)[storageId(chatId, modelKey)];
  return value === -1 || (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 65536)
    ? value : null;
};
export const keepChatLocalBudget = (chatId: string, modelKey: string, value: number | null) => {
  save(BUDGETS, storageId(chatId, modelKey), value);
};
