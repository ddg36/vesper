// llama.cpp can end a running completion's thinking on demand: a request
// armed with `reasoning_control` accepts POST /v1/chat/completions/control
// {id, action: "reasoning_end"}, and the model answers right away. Pi cannot
// ask for it, so every request to a llama.cpp server (any model: the server
// says `Server: llama.cpp` on /health) goes out armed, the live completion id
// is kept, and vesper ends the thinking through the `reasoning-end` action.
// The status line `vesper-reasoning-control` is "armed" while that holds.
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

export const STATUS_KEY = 'vesper-reasoning-control';
// Injected before the forced end tag: without it the model keeps reasoning inside its answer.
const END_MESSAGE = '\n\nI must stop thinking now and give the final answer directly, without showing any working.\n';
const PROBE_TIMEOUT_MS = 2_000;
const CONTROL_TIMEOUT_MS = 5_000;

type ReasoningModel = { provider?: string; id?: string; api?: string; baseUrl?: string; reasoning?: boolean };

/** Pi's native levels are for provider APIs; llama.cpp has an additional,
 *  independent per-completion token budget. Never send it to a cloud API. */
const budgets = new Map<string, number | null>();
const budgetKey = (model: ReasoningModel) => `${model.provider}/${model.id}`;
const validBudget = (value: unknown): value is number | null =>
  value === null || (typeof value === 'number' && Number.isInteger(value) &&
    (value === -1 || (value >= 0 && value <= 65536)));

export async function reasoningBackend(model: ReasoningModel | null | undefined) {
  if (!model?.api) return { kind: 'none' as const, budget: null };
  // A local address alone is not evidence of llama.cpp (it could be vLLM,
  // Ollama or a remote OpenAI-compatible proxy). Probe its actual Server header.
  const base = model.baseUrl;
  const local = model.api === 'openai-completions' &&
    typeof base === 'string' && /^https?:\/\//i.test(base) &&
    await isLlamaCpp(serverRoot(base));
  return local
    ? { kind: 'llama.cpp' as const, budget: budgets.get(budgetKey(model)) ?? null }
    : { kind: 'api' as const, budget: null };
}

export async function setReasoningBudget(model: ReasoningModel | null | undefined, value: unknown) {
  if (!validBudget(value)) throw new Error('reasoning.invalid_budget');
  const backend = await reasoningBackend(model);
  if (backend.kind !== 'llama.cpp' || !model) throw new Error('reasoning.budget_local_only');
  budgets.set(budgetKey(model), value);
  return { kind: 'llama.cpp' as const, budget: value };
}

/** Modifies the outgoing local completion, not Pi's global thinking level. */
export function withReasoningBudget(payload: Record<string, unknown>, budget: number | null) {
  if (budget === null) return payload;
  const kwargs = (payload.chat_template_kwargs && typeof payload.chat_template_kwargs === 'object')
    ? payload.chat_template_kwargs as Record<string, unknown> : {};
  return {
    ...payload,
    reasoning_budget: budget,
    ...(budget === 0 && { chat_template_kwargs: { ...kwargs, enable_thinking: false } }),
  };
}

type Live = { root: string; apiKey?: string; model?: string; id?: string };

// Only answers are cached: an unreachable server is probed again next time.
const servers = new Map<string, Promise<boolean>>();
let live: Live | null = null;
let nextThinking: boolean | null = null;

/** The next run only: false = the model answers without thinking (a quick
 *  canvas edit); null = as its settings say. Cleared when the run ends. */
export function nextTurnThinking(on: boolean | null) {
  nextThinking = on;
}

/** llama.cpp serves /health and /v1/... from the base URL without Pi's `/v1`. */
export function serverRoot(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
}

/** The request fields that arm the control; a budget message already chosen is kept. */
export function armed(payload: Record<string, unknown>): Record<string, unknown> {
  return { ...payload, reasoning_control: true, reasoning_budget_message: payload.reasoning_budget_message ?? END_MESSAGE };
}

export function isLlamaCpp(root: string): Promise<boolean> {
  let known = servers.get(root);
  if (!known) {
    known = fetch(`${root}/health`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).then(
      res => res.headers.get('server')?.toLowerCase().startsWith('llama.cpp') === true,
      () => { servers.delete(root); return false; },
    );
    servers.set(root, known);
  }
  return known;
}

export function installReasoningControl(pi: ExtensionAPI) {
  pi.on('before_provider_request', async (event, ctx) => {
    live = null;
    const model: any = ctx.model;
    const payload = event.payload;
    let root: string | null = null;
    let apiKey: string | undefined;
    if (model?.api === 'openai-completions' && payload && typeof payload === 'object') {
      const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
      root = serverRoot((auth.ok && auth.baseUrl) || model.baseUrl || '');
      apiKey = auth.ok ? auth.apiKey : undefined;
      if (!root || !await isLlamaCpp(root)) root = null;
    }
    ctx.ui.setStatus(STATUS_KEY, root ? 'armed' : undefined);
    if (!root) return;
    const body = payload as Record<string, unknown>;
    // The router mode picks the model's server by `model`; a single server ignores it.
    live = { root, apiKey, model: typeof body.model === 'string' ? body.model : undefined };
    const configured = withReasoningBudget(body, budgets.get(budgetKey(model)) ?? null);
    const quick = nextThinking === false ? { chat_template_kwargs: { ...(configured.chat_template_kwargs as object), enable_thinking: false } } : {};
    return armed({ ...configured, ...quick });
  });
  pi.on('message_update', event => {
    const id = (event.message as any).responseId;
    if (live && id) live.id = id;
  });
}

export async function endReasoning() {
  if (!live?.id) throw new Error('reasoning.not_running');
  const res = await fetch(`${live.root}/v1/chat/completions/control`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(live.apiKey && { Authorization: `Bearer ${live.apiKey}` }) },
    body: JSON.stringify({ id: live.id, action: 'reasoning_end', ...(live.model && { model: live.model }) }),
    signal: AbortSignal.timeout(CONTROL_TIMEOUT_MS),
  }).catch(() => null);
  const reply: any = await res?.json().catch(() => null);
  if (!res?.ok || !reply?.success) throw new Error('reasoning.not_running');
  return { ended: true };
}
