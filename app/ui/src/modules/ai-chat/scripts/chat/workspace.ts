// One list of available side-panels for the chat UI and its launcher.
export type WorkspacePanel = 'canvas' | 'terminal' | 'activity' | 'changes';
export type WorkspaceDirection = 'horizontal' | 'vertical';
export const WORKSPACE_PANELS: readonly { id: WorkspacePanel; icon: string; key: string }[] = [
  { id: 'canvas', icon: 'palette', key: 'chat.dock.canvas' },
  { id: 'terminal', icon: 'terminal', key: 'chat.dock.terminal' },
  { id: 'activity', icon: 'history', key: 'chat.dock.activity' },
  { id: 'changes', icon: 'file', key: 'chat.dock.changes' },
];
