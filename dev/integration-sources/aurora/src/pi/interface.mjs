import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
const [packageDir, cwd] = process.argv.slice(2);
const native = path => import(pathToFileURL(join(packageDir, 'dist', path)).href);
const { KEYBINDINGS, KeybindingsManager } = await native('core/keybindings.js');
const { SettingsManager } = await native('core/settings-manager.js');
const { BUILTIN_SLASH_COMMANDS } = await native('core/slash-commands.js');
const settings = SettingsManager.create(cwd);
console.log(JSON.stringify({
  bindings: KeybindingsManager.create().getEffectiveConfig(),
  actions: Object.entries(KEYBINDINGS).filter(([id]) => id.startsWith('app.')).map(([id, definition]) => ({id, ...definition})),
  commands: BUILTIN_SLASH_COMMANDS,
  doubleEscapeAction: settings.getDoubleEscapeAction(),
  treeFilterMode: settings.getTreeFilterMode(),
  hideThinkingBlock: settings.getHideThinkingBlock(),
  mermaidRenderingMode: settings.getMermaidRenderingMode(),
  showCacheMissNotices: settings.getShowCacheMissNotices(),
  showImages: settings.getShowImages(),
  imageWidthCells: settings.getImageWidthCells(),
  editorPaddingX: settings.getEditorPaddingX(),
  outputPad: settings.getOutputPad(),
  autocompleteMaxVisible: settings.getAutocompleteMaxVisible(),
  quietStartup: settings.getQuietStartup(),
  collapseChangelog: settings.getCollapseChangelog(),
  defaultModel: [settings.getDefaultProvider(), settings.getDefaultModel()].filter(Boolean).join('::'),
}));
