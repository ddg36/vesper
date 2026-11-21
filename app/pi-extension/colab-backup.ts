// On-demand backup model: never replaces the user's main Pi provider.
// The optional endpoint is private configuration; no credential is stored here.
// An unavailable Colab runtime is shown as offline, never reported as connected.
import { readFile, writeFile, rename, chmod, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

export const COLAB_PROVIDER = 'colab-backup';
const FILE_NAME = 'vesper-colab-backup.json';
const MODEL_FILE = 'models.json';
const DEFAULT_MODEL_ID = 'Qwen3.8-27B-UD-Q4_K_M.gguf';
const RESPONSE_TIMEOUT_MS = 5_000;

export function normalizeColabEndpoint(input: unknown): string {
  if (typeof input !== 'string' || !input.trim() || input.length > 2048) {
    throw new Error('colab.invalid_endpoint');
  }
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw new Error('colab.invalid_endpoint'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase());
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('colab.https_or_loopback_required');
  }
  if (url.username || url.password || url.search || url.hash) throw new Error('colab.url_credentials_disallowed');
  const pathname = url.pathname.replace(/\/+$/, '');
  if (pathname !== '' && pathname !== '/v1') throw new Error('colab.endpoint_must_be_v1');
  return `${url.origin}/v1`;
}

async function jsonFile(path: string): Promise<any> {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error: any) {
    if (error?.code === 'ENOENT') return {};
    throw error;
  }
}

async function atomicJson(path: string, data: unknown) {
  // Restrict permissions even when an existing umask is permissive.
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  await rename(temp, path);
  await chmod(path, 0o600);
}

export type BackupState = {
  configured: boolean; registered: boolean; endpoint: string | null;
  state: 'not_configured' | 'offline' | 'online' | 'requires_key' | 'invalid_model';
  modelId: string | null; httpStatus?: number; message?: string;
};

export async function probeColab(endpoint: string, apiKey?: string): Promise<{
  state: BackupState['state']; httpStatus?: number; modelId?: string; message?: string;
}> {
  // No requests to the network are made during ordinary status reads.
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  try {
    const response = await fetch(`${endpoint}/models`, {
      method: 'GET', headers, signal: AbortSignal.timeout(RESPONSE_TIMEOUT_MS), redirect: 'error',
    });
    if (response.status === 401 || response.status === 403) return { state: 'requires_key', httpStatus: response.status };
    if (!response.ok) return { state: 'offline', httpStatus: response.status };
    const body: any = await response.json();
    const models: any[] = Array.isArray(body?.data) ? body.data : [];
    const candidate = models.find(item => typeof item?.id === 'string' && /Qwen3[.\-]8.*27B/i.test(item.id));
    if (!candidate || typeof candidate.id !== 'string' || !candidate.id.trim()) {
      return { state: 'invalid_model', httpStatus: response.status };
    }
    return { state: 'online', httpStatus: response.status, modelId: candidate.id };
  } catch {
    return { state: 'offline' };
  }
}

function entry(modelId: string, endpoint: string, needsKey: boolean) {
  return {
    name: 'Colab · Respaldo L4',
    baseUrl: endpoint,
    api: 'openai-completions',
    // Pi needs a configured key even for a private local endpoint. This
    // placeholder is not a secret; real remote keys stay in Pi's credential store.
    ...(endpoint.startsWith('http://') ? { apiKey: 'vesper-colab-loopback' } : {}),
    ...(needsKey || endpoint.startsWith('https://') ? { authHeader: true } : {}),
    models: [{
      id: modelId,
      name: 'Qwen3.8-27B · L4 (emergencia)',
      reasoning: true,
      input: ['text'],
      contextWindow: 8192,
      maxTokens: 2048,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    }],
  };
}

export async function colabBackupAction(
  agentDir: string,
  request: { operation?: string; endpoint?: string },
  registry?: any,
): Promise<BackupState> {
  const file = join(agentDir, FILE_NAME);
  const modelsFile = join(agentDir, MODEL_FILE);
  const operation = request.operation || 'status';
  if (!['status', 'save', 'test', 'activate', 'deactivate'].includes(operation)) {
    throw new Error('colab.unknown_operation');
  }
  await mkdir(agentDir, { recursive: true });
  const data = await jsonFile(file);
  const modelsConfig = await jsonFile(modelsFile);
  const registered = Boolean(modelsConfig.providers?.[COLAB_PROVIDER]);
  if (operation === 'save') {
    const endpoint = normalizeColabEndpoint(request.endpoint);
    // Changing a live provider's endpoint must not silently redirect its traffic.
    // Require explicit deactivation before editing its endpoint.
    if (registered && endpoint !== modelsConfig.providers[COLAB_PROVIDER].baseUrl) {
      throw new Error('colab.deactivate_before_edit');
    }
    await atomicJson(file, { endpoint });
    return { configured: true, endpoint, registered, state: 'offline', modelId: null };
  }
  const endpoint = typeof data.endpoint === 'string' ? data.endpoint : null;
  if (operation === 'deactivate') {
    if (registered) {
      delete modelsConfig.providers[COLAB_PROVIDER];
      await atomicJson(modelsFile, modelsConfig);
      await registry?.refresh?.({ allowNetwork: false });
    }
    return { configured: Boolean(endpoint), endpoint, registered: false,
      state: endpoint ? 'offline' : 'not_configured', modelId: null };
  }
  if (!endpoint) return { configured: false, endpoint: null, registered: false, state: 'not_configured', modelId: null };
  const registeredModelId = modelsConfig.providers?.[COLAB_PROVIDER]?.models?.[0]?.id ?? null;
  if (operation === 'status') {
    return { configured: true, registered, endpoint,
      state: 'offline', modelId: registeredModelId,
      message: 'colab.test_to_check' };
  }
  const key = registered && typeof registry?.getApiKeyForProvider === 'function'
    ? await registry.getApiKeyForProvider(COLAB_PROVIDER).catch(() => undefined) : undefined;
  const check = await probeColab(endpoint, key);
  const state = endpoint.startsWith('https://') && !key && check.state === 'online'
    ? 'requires_key' : check.state;
  if (operation === 'activate' && (state === 'online' || state === 'requires_key')) {
    // For auth-required HTTPS endpoints, register first and use Pi's native
    // secure API-key login. The UI must keep its status "requires_key".
    if (registered && registeredModelId && check.modelId && registeredModelId !== check.modelId) {
      throw new Error('colab.model_changed');
    }
    modelsConfig.providers ||= {};
    modelsConfig.providers[COLAB_PROVIDER] = entry(check.modelId ?? registeredModelId ?? DEFAULT_MODEL_ID, endpoint,
      state === 'requires_key' || Boolean(modelsConfig.providers[COLAB_PROVIDER]?.authHeader));
    await atomicJson(modelsFile, modelsConfig);
    await registry?.refresh?.({ allowNetwork: false });
  }
  return { configured: true, registered: registered || (operation === 'activate' && (state === 'online' || state === 'requires_key')),
    endpoint, state, modelId: check.modelId ?? registeredModelId, httpStatus: check.httpStatus };
}
