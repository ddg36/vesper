// Only an explicit user selection should become Pi's default for new chats.
// The automatic router and duel setup intentionally keep their choices local
// to the current conversation.
export interface ModelSelectionChat {
  run: (command: Record<string, unknown>) => Promise<any>;
  refreshState: () => Promise<unknown>;
}

export async function selectManualModel(chat: ModelSelectionChat, provider: string, modelId: string): Promise<void> {
  if (!provider || !modelId) throw new Error('model.invalid_selection');
  // The session must accept the model before it can become a global default.
  await chat.run({ type: 'set_model', provider, modelId });
  await chat.run({ type: 'default-model', provider, modelId });
  await chat.refreshState();
}
