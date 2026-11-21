const html = (...args) => globalThis.html(...args);

function formatTokens(value) {
  const n = Number(value || 0);
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1))}m`;
  if (n >= 1_000) return `${Number((n / 1_000).toFixed(n % 1_000 === 0 ? 0 : 1))}k`;
  return String(Math.round(n));
}

function contextLabel(footer = {}) {
  const usage = footer.contextUsage || {};
  const windowTokens = Number(usage.contextWindow || 0);
  const percent = usage.percent;
  const percentText = percent == null ? '?' : `${Number(percent).toFixed(1)}%`;
  return `${percentText}/${formatTokens(windowTokens)}${footer.autoCompactionEnabled ? ' (auto)' : ''}`;
}

function modelLabel(footer = {}) {
  const model = footer.model || {};
  const id = model.id || 'no-model';
  const thinking = footer.thinkingLevel || 'off';
  const detail = model.reasoning
    ? (thinking === 'off' ? `${id} • thinking off` : `${id} • ${thinking}`)
    : id;
  return Number(footer.availableProviderCount || 0) > 1 && model.provider
    ? `(${model.provider}) ${detail}`
    : detail;
}

export function PiPromptMetrics({ info }) {
  const footer = info?.piRuntime?.footer;
  if (!footer || !footer.cwd) return null;
  return html`
    <div class="pi-prompt-metrics" aria-label="Métricas de Pi">
      <div class="" title=${footer.cwd}>${footer.cwd}</div>
      <div class="">
        <span class="">${contextLabel(footer)}</span>
        <span class="">${modelLabel(footer)}</span>
      </div>
    </div>
  `;
}
