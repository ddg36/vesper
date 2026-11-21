// Pi settings editable from vesper.
// Labels are not here: the UI translates each id (ui/src/locales).

// Explicit allowlist: never call a settings method supplied by a client.
// [id, SettingsManager get/set suffix, allowed values]
const specs = [
  ['double-escape', 'DoubleEscapeAction', ['tree', 'fork', 'none']],
  ['hide-thinking', 'HideThinkingBlock', [true, false]],
  ['mermaid-rendering', 'MermaidRenderingMode', ['off', 'final', 'streaming']],
  ['cache-miss-notices', 'ShowCacheMissNotices', [true, false]],
  ['cache-warming', 'CacheWarmingMode', ['off', 'streaming', 'idle']],
  ['default-thinking', 'DefaultThinkingLevel', ['off', 'minimal', 'low', 'medium', 'high', 'xhigh']],
  ['transport', 'Transport', ['sse', 'websocket', 'websocket-cached', 'auto']],
  ['http-idle-timeout', 'HttpIdleTimeoutMs', [30000, 60000, 120000, 300000, 0]],
  ['retry-enabled', 'RetryEnabled', [true, false]],
  ['tree-filter', 'TreeFilterMode', ['default', 'no-tools', 'user-only', 'labeled-only', 'all']],
  ['skill-commands', 'EnableSkillCommands', [true, false]],
  ['show-images', 'ShowImages', [true, false]],
  ['image-width-cells', 'ImageWidthCells', [60, 80, 120]],
  ['image-autoresize', 'ImageAutoResize', [true, false]],
  ['block-images', 'BlockImages', [true, false]],
  ['editor-padding', 'EditorPaddingX', [0, 1, 2, 3]],
  ['output-padding', 'OutputPad', [0, 1]],
  ['autocomplete-max-visible', 'AutocompleteMaxVisible', [3, 5, 7, 10, 15, 20]],
  ['install-telemetry', 'EnableInstallTelemetry', [true, false]],
  ['quiet-startup', 'QuietStartup', [true, false]],
  ['collapse-changelog', 'CollapseChangelog', [true, false]],
  ['default-project-trust', 'DefaultProjectTrust', ['ask', 'always', 'never']],
] as const;

export async function nativePreferences(settings: any, change?: { id: string; value: string }) {
  if (change) {
    if (change.id === 'anthropic-warning') {
      if (!['true', 'false'].includes(change.value)) throw new Error('preferences.invalid_value');
      settings.setWarnings({ ...settings.getWarnings(), anthropicExtraUsage: change.value === 'true' });
    } else {
      const spec = specs.find(([id]) => id === change.id);
      if (!spec) throw new Error('preferences.unknown_setting');
      const value = spec[2].find(value => String(value) === change.value);
      if (value === undefined) throw new Error('preferences.invalid_value');
      settings['set' + spec[1]](value);
    }
    await settings.flush();
  }
  return specs.map(([id, method, values]) => ({
    id,
    value: String(settings['get' + method]() ?? 'medium'),
    values: values.map(String),
  })).concat([
    { id: 'anthropic-warning', value: String(settings.getWarnings().anthropicExtraUsage ?? true), values: ['true', 'false'] },
  ]);
}
