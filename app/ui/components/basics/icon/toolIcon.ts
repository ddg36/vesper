// Shared tool → Basics Icon registry. No chat-specific dependencies.
// All named glyphs live in Icon.tsx, so the Icon gallery inventories them.
// Unknown/new tools use a visible generic toolkit mark, never a blank SVG.
const EXACT: Record<string, string> = {
  bash: 'toolBash',
  read: 'toolRead',
  write: 'toolWrite',
  edit: 'toolEdit',
  ls: 'toolLs',
  grep: 'toolGrep',
  find: 'toolFind',
  web_search: 'toolWebSearch',
  web_fetch: 'toolWebFetch',
  codex_image_generate: 'toolImage',
  git: 'toolGit',
  build: 'toolBuild',
  terminal_send: 'toolBash',
  terminal_read: 'toolRead',
  terminal_note: 'toolNote',
  browser_capture_page: 'camera',
  browser_tab_list: 'viewports',
  browser_youtube: 'play',
  comfyui_queue: 'toolImage',
  comfyui_history: 'toolImage',
};

export function toolIconName(name: string): string {
  const key = name.toLowerCase().replace(/^vesper_/, '').replace(/[.\-]/g, '_');
  const exact = EXACT[key];
  if (exact) return exact;
  if (key.startsWith('notes_') || key.startsWith('scratchpad_')) return 'toolNote';
  if (key.startsWith('comfyui_') || key.includes('_image_') || key.includes('_image')) return 'toolImage';
  if (key.startsWith('web_')) return 'globe';
  if (key.startsWith('browser_')) return 'globe';
  if (key.startsWith('terminal_')) return 'toolBash';
  if (key.startsWith('productivity_') || key.startsWith('tasks_')) return 'productivity';
  if (key.startsWith('forge_')) return 'toolkit';
  return 'toolkit';
}
