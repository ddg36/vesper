// Explicit allowlist: never call a settings method supplied by a client.
const specs = [
  ['double-escape', 'Doble Escape con el editor vacío', 'DoubleEscapeAction', ['tree', 'fork', 'none']],
  ['hide-thinking', 'Ocultar thinking en Pi', 'HideThinkingBlock', [true, false]],
  ['mermaid-rendering', 'Diagramas Mermaid', 'MermaidRenderingMode', ['off', 'final', 'streaming']],
  ['cache-miss-notices', 'Avisos de fallos de caché', 'ShowCacheMissNotices', [true, false]],
  ['default-thinking', 'Razonamiento predeterminado', 'DefaultThinkingLevel', ['off', 'minimal', 'low', 'medium', 'high', 'xhigh']],
  ['transport', 'Transporte', 'Transport', ['sse', 'websocket', 'websocket-cached', 'auto']],
  ['http-idle-timeout', 'Timeout HTTP idle (ms)', 'HttpIdleTimeoutMs', [30000, 60000, 120000, 300000, 0]],
  ['retry-enabled', 'Reintentos automáticos', 'RetryEnabled', [true, false]],
  ['tree-filter', 'Filtro predeterminado del árbol', 'TreeFilterMode', ['default', 'no-tools', 'user-only', 'labeled-only', 'all']],
  ['skill-commands', 'Skills como /comandos', 'EnableSkillCommands', [true, false]],
  ['show-images', 'Mostrar imágenes', 'ShowImages', [true, false]],
  ['image-width-cells', 'Ancho preferido de imágenes', 'ImageWidthCells', [60, 80, 120]],
  ['image-autoresize', 'Redimensionar imágenes para Pi', 'ImageAutoResize', [true, false]],
  ['block-images', 'Bloquear imágenes a proveedores', 'BlockImages', [true, false]],
  ['editor-padding', 'Espaciado del editor', 'EditorPaddingX', [0, 1, 2, 3]],
  ['output-padding', 'Espaciado de las respuestas', 'OutputPad', [0, 1]],
  ['autocomplete-max-visible', 'Máximo de sugerencias visibles', 'AutocompleteMaxVisible', [3, 5, 7, 10, 15, 20]],
  ['install-telemetry', 'Telemetría de instalación', 'EnableInstallTelemetry', [true, false]],
  ['quiet-startup', 'Inicio silencioso: plegar recursos de Pi', 'QuietStartup', [true, false]],
  ['collapse-changelog', 'Plegar registro de cambios', 'CollapseChangelog', [true, false]],
  ['default-project-trust', 'Confianza para proyectos nuevos (próximo inicio de Pi)', 'DefaultProjectTrust', ['ask', 'always', 'never']],
] as const;

export async function nativePreferences(settings: any, change?: { id: string; value: string }) {
  if (change) {
    if (change.id === 'anthropic-warning') {
      if (!['true', 'false'].includes(change.value)) throw new Error('Valor booleano inválido');
      settings.setWarnings({ ...settings.getWarnings(), anthropicExtraUsage: change.value === 'true' });
    } else {
      const spec = specs.find(([id]) => id === change.id);
      if (!spec) throw new Error('Configuración desconocida');
      const value = spec[3].find(value => String(value) === change.value);
      if (value === undefined) throw new Error('Valor no admitido');
      settings['set' + spec[2]](value);
    }
    await settings.flush();
  }
  return specs.map(([id, label, method, values]) => ({ id, label,
    actual: String(settings['get' + method]() ?? 'medium'), valores: values.map(String) })).concat([
      { id: 'anthropic-warning', label: 'Aviso de uso extra Anthropic', actual: String(settings.getWarnings().anthropicExtraUsage ?? true), valores: ['true', 'false'] },
    ]);
}
