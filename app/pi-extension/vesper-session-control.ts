// Loaded inside every vesper Pi process (`--extension`). vesper reaches the
// parts of Pi that have no RPC command through one internal slash command:
//   prompt "/vesper-session-control {"action", "requestId", ...}"
// The result comes back as setStatus('vesper-session-control', JSON) carrying
// the same requestId, or `error` with a stable code. The action names are
// the `method` column of vesper's `pi_operations` rows with channel 'extension'.
//
// It also installs the permission hook (permissions.ts): every tool call
// is decided by vesper before it runs; and vesper's built-in tools
// (tools.ts) as native Pi tools.
//
// Pi 0.87's RPC `abort` already cancels compaction and branch summaries
// (AgentSession.abort), so no separate abort module is needed.
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { exposedReasoningLevels, visibleReasoningLevel } from './reasoning-levels';
import { cancelNativeAuth, nativeAuth, piAuthRuntime } from './auth';
import { canvasCheckpoint, canvasFiles, canvasList, canvasReply, canvasRestore, canvasState, canvasTurn, canvasVersion, canvasWrite, installCanvas } from './canvas';
import { nativeCacheNotices } from './cache-notices';
import { nativeModelRefresh } from './model-refresh';
import { colabBackupAction } from './colab-backup';
import { resolvePiModelScope, thinkingScopePatterns } from './model-scope';
import { patientFetch } from './patient-fetch';
import { installPrefixWatch } from './prefix-watch';
import { importPi } from './pi-internals';
import { loadedInstructions } from './instructions';
import { installPermissions } from './permissions';
import { installClaims } from './claims';
import { installCheckpoints } from './checkpoints';
import { installMemory } from './memory';
import { installVisualUI } from './visual-ui';
import { characterGreet, characterSaid, characterTurn, installCharacters } from './characters';
import { editorTextForUser, installMessages } from './messages.ts';
import { nativePreferences } from './preferences';
import { endReasoning, installReasoningControl, isLlamaCpp, reasoningBackend, serverRoot, setReasoningBudget } from './reasoning-control';
import { nativeResources } from './resources';
import { runTool } from './run-tool';
import { installTools } from './tools';

const STATUS_KEY = 'vesper-session-control';

export default async function (pi: ExtensionAPI) {
  await patientFetch();
  // The canvas first: its scope lock blocks an edit before anyone is asked about it.
  installCanvas(pi);
  // Another agent's lane first: its files are stopped before the person is asked about them.
  installClaims(pi);
  installPermissions(pi);
  // After permissions: a file is saved only for a change that may run.
  installCheckpoints(pi);
  installMemory(pi);
  // After memory: a card with tools keeps Pi's prompt, memory included, where it says {{original}}.
  installCharacters(pi);
  // Teach the agent the schema supported by the chat's visual block renderer.
  installVisualUI(pi);
  // After characters: its notes are in when marks go and the reply being continued goes last.
  const messageTools = installMessages(pi);
  installReasoningControl(pi);
  installPrefixWatch(pi);
  // Last of the request's hooks: the inspector sees what the model gets.
  messageTools.watchPrompt();
  await installTools(pi);
  pi.registerCommand(STATUS_KEY, {
    description: 'Internal vesper control channel',
    handler: async (args, ctx) => {
      let request: any = {};
      const reply = (result: object) => ctx.ui.setStatus(STATUS_KEY, JSON.stringify({ requestId: request.requestId, ...result }));
      try {
        request = JSON.parse(args);
        const runtime = piAuthRuntime((ctx.modelRegistry as any).runtime, ctx.modelRegistry);
        if (request.action === 'reload') {
          // The context is invalid after reload: answer first, never reuse it.
          reply({});
          await ctx.reload();
          return;
        }
        let result: object = {};
        switch (request.action) {
          case 'auth':
            result = await nativeAuth(runtime, request, ctx.ui);
            break;
          case 'auth-cancel':
            cancelNativeAuth(runtime);
            break;
          case 'refresh-models': {
            const { refreshModelCatalogs } = await importPi('dist/modes/interactive/model-catalog-refresh.js');
            const provider = request.currentOnly ? ctx.model?.provider : undefined;
            if (request.currentOnly && !provider) throw new Error('model.no_active_provider');
            result = await nativeModelRefresh(runtime, refreshModelCatalogs, provider);
            break;
          }
          case 'preferences': {
            const { SettingsManager } = await importPi('dist/core/settings-manager.js');
            result = { options: await nativePreferences(SettingsManager.create(ctx.cwd), request.change) };
            break;
          }
          case 'resources': {
            const [{ SettingsManager }, { DefaultPackageManager }, { getAgentDir }] = await Promise.all([
              importPi('dist/core/settings-manager.js'),
              importPi('dist/core/package-manager.js'),
              importPi('dist/config.js'),
            ]);
            const settings = SettingsManager.create(ctx.cwd, undefined, { projectTrusted: ctx.isProjectTrusted() });
            result = await nativeResources(settings, DefaultPackageManager, ctx.cwd, getAgentDir(), request.change, request.package);
            break;
          }
          case 'cache-notices': {
            const [{ SettingsManager }, { collectCacheMisses }] = await Promise.all([
              importPi('dist/core/settings-manager.js'),
              importPi('dist/core/cache-stats.js'),
            ]);
            result = SettingsManager.create(ctx.cwd).getShowCacheMissNotices()
              ? nativeCacheNotices(ctx.sessionManager.getEntries(), runtime, collectCacheMisses)
              : { notices: [], lastAssistantEntryId: null };
            break;
          }
          case 'model-config':
            result = await modelConfig(ctx, request);
            break;
          case 'cycle-backward':
            result = await cycleBackward(pi, ctx);
            break;
          case 'label':
            if (!ctx.sessionManager.getEntries().some((entry: any) => entry.id === request.targetId)) throw new Error('session.entry_not_found');
            pi.setLabel(request.targetId, request.label || undefined);
            result = { entryId: request.targetId, label: request.label || null };
            break;
          case 'default-model': {
            const { SettingsManager } = await importPi('dist/core/settings-manager.js');
            const settings = SettingsManager.create(ctx.cwd);
            settings.setDefaultModelAndProvider(request.provider, request.modelId);
            await settings.flush();
            result = { provider: request.provider, modelId: request.modelId };
            break;
          }
          case 'tree': {
            // Pi's TUI puts a person's message back in its editor on its own;
            // an extension's navigateTree only says {cancelled}, so the text
            // comes from the entry itself.
            // Capture the EFFECTIVE text while still on the current branch.
            // navigateTree may move to the target's parent and discard its
            // context_edit entries from the active branch.
            const editorText = editorTextForUser(ctx, request.targetId);
            result = await ctx.navigateTree(request.targetId, {
              summarize: Boolean(request.summarize),
              customInstructions: request.customInstructions,
            });
            if (!result?.cancelled && editorText !== null) {
              result = { ...result, editorText };
            }
            break;
          }
          case 'export': {
            const { exportSessionToJsonl } = await importPi('dist/core/session-export.js');
            result = { path: exportSessionToJsonl(ctx.sessionManager, request.outputPath) };
            break;
          }
          case 'trust': {
            const [{ getAgentDir }, { ProjectTrustStore }] = await Promise.all([
              importPi('dist/config.js'),
              importPi('dist/core/trust-manager.js'),
            ]);
            const store = new ProjectTrustStore(getAgentDir());
            if ('decision' in request) {
              if (request.decision !== null && typeof request.decision !== 'boolean') throw new Error('trust.invalid_decision');
              store.set(ctx.cwd, request.decision);
            }
            result = { cwd: ctx.cwd, decision: store.get(ctx.cwd) };
            break;
          }
          case 'instructions': {
            const { getAgentDir } = await importPi('dist/config.js');
            result = loadedInstructions(ctx.getSystemPromptOptions(), ctx.cwd, getAgentDir(), ctx.isProjectTrusted());
            break;
          }
          case 'run-tool':
            result = await runTool(ctx.cwd, request);
            break;
          case 'reasoning-end':
            result = await endReasoning();
            break;
          case 'canvas-files':
            result = canvasFiles(ctx.cwd, request);
            break;
          case 'canvas-write':
            result = canvasWrite(ctx.cwd, request);
            break;
          case 'canvas-reply':
            result = canvasReply(request);
            break;
          case 'canvas-turn':
            result = canvasTurn(ctx.cwd, request);
            break;
          case 'canvas-list':
            result = canvasList(ctx.cwd);
            break;
          case 'canvas-state':
            result = canvasState(ctx.cwd, request);
            break;
          case 'canvas-version':
            result = canvasVersion(ctx.cwd, request);
            break;
          case 'canvas-checkpoint':
            result = canvasCheckpoint(ctx.cwd, request);
            break;
          case 'canvas-restore':
            result = canvasRestore(ctx.cwd, request);
            break;
          case 'character-turn':
            result = await characterTurn(pi, request, ctx);
            break;
          case 'character-greet':
            result = characterGreet(pi, request);
            break;
          case 'character-said':
            result = characterSaid(pi, request);
            break;
          case 'message-edit':
          case 'message-hide':
          case 'message-delete':
          case 'message-regenerate':
          case 'message-continue':
          case 'message-insert':
          case 'prompt-last':
            result = await messageTools.run(request.action, request, ctx);
            break;
          case 'provider':
            if (request.operation === 'reasoning') {
              const kind = await reasoningBackend(ctx.model);
              if ('budget' in request) {
                result = await setReasoningBudget(ctx.model, request.budget);
              } else if ('level' in request) {
                // Validate the real model-specific API value before calling
                // Pi. Pi's RPC accepts compatibility aliases (minimal->low),
                // so accepting the bare RPC levels invents API capabilities.
                // Model identity prevents a slow popup from changing the
                // thinking level of a *different* selected model.
                if (request.provider && (request.provider !== ctx.model?.provider || request.modelId !== ctx.model?.id)) {
                  throw new Error('reasoning.model_changed');
                }
                const levels = exposedReasoningLevels(ctx.model, ctx.model ? getSupportedThinkingLevels(ctx.model) : []);
                if (kind.kind !== 'api' || !levels.includes(request.level)) throw new Error('reasoning.level_not_supported');
                pi.setThinkingLevel(request.level);
                result = { ...kind, levels, level: request.level };
              } else {
                const piLevels = ctx.model ? getSupportedThinkingLevels(ctx.model) : [];
                result = { ...kind,
                  levels: kind.kind === 'api' ? exposedReasoningLevels(ctx.model, piLevels) : [],
                  selectedLevel: kind.kind === 'api' ? visibleReasoningLevel(ctx.model, piLevels, pi.getThinkingLevel()) : null };
              }
            } else if (request.operation === 'colab-backup') {
              const { getAgentDir } = await importPi('dist/config.js');
              result = await colabBackupAction(getAgentDir(), { operation: request.task, endpoint: request.endpoint }, ctx.modelRegistry);
            } else {
              result = await providerHealth(ctx.model);
            }
            break;
          default:
            throw new Error('control.unknown_action');
        }
        reply(result);
      } catch (error) {
        reply({ error: error instanceof Error ? error.message : String(error) });
      }
    },
  });
}

/** Favorite models (Pi's cycle scope) and thinking levels per model. */
async function modelConfig(ctx: any, request: any) {
  const [{ SettingsManager }, resolver] = await Promise.all([
    importPi('dist/core/settings-manager.js'),
    importPi('dist/core/model-resolver.js'),
  ]);
  const settings = SettingsManager.create(ctx.cwd);
  const models = await ctx.modelRegistry.getAvailable();
  const levelsOf = (model: any) => exposedReasoningLevels(model, getSupportedThinkingLevels(model));
  if ('patterns' in request && request.patterns !== null
    && (!Array.isArray(request.patterns) || request.patterns.some((value: any) => typeof value !== 'string' || !value.trim()))) {
    throw new Error('model.invalid_selection');
  }
  const changes = request.thinking ? (Array.isArray(request.thinking) ? request.thinking : [request.thinking]) : [];
  // Validate *all* edits before writing Pi's settings. Unavailable models or
  // unsupported levels should never corrupt the person's Codex/Gemini scope.
  for (const { provider, modelId, level } of changes) {
    const model = models.find((model: any) => model.provider === provider && model.id === modelId);
    if (!model) throw new Error('model.not_available');
    if (level !== null && !levelsOf(model).includes(level)) throw new Error('model.thinking_not_supported');
  }

  let patterns: string[] | undefined = 'patterns' in request
    ? request.patterns == null ? undefined : [...new Set<string>(request.patterns)]
    : settings.getEnabledModels();
  const nativeThinking = typeof settings.getModelThinkingLevel === 'function'
    && typeof settings.setModelThinkingLevel === 'function'
    && typeof settings.removeModelThinkingLevel === 'function';
  if (changes.length && !nativeThinking) {
    // Pi 0.74.2 has no individual thinking-setting methods, but its *own*
    // scope resolver supports provider/model:level. Use that native format.
    patterns = await thinkingScopePatterns(patterns, models, changes, resolver);
  }
  if ('patterns' in request || (changes.length && !nativeThinking)) settings.setEnabledModels(patterns);
  if (nativeThinking) for (const { provider, modelId, level } of changes) {
    if (level === null) settings.removeModelThinkingLevel(provider, modelId);
    else settings.setModelThinkingLevel(provider, modelId, level);
  }
  if ('patterns' in request || changes.length) await settings.flush();

  const resolution = patterns == null
    ? { scopedModels: models.map((model: any) => ({ model, thinkingLevel: undefined })), diagnostics: [] }
    : await resolvePiModelScope(patterns, models, resolver);
  const selectedScope = resolution.scopedModels;
  const scopeLevels = new Map<string, string | undefined>();
  for (const item of selectedScope) scopeLevels.set(`${item.model.provider}/${item.model.id}`, item.thinkingLevel);
  return {
    patterns: patterns ?? null,
    selected: selectedScope.map((item: any) => `${item.model.provider}/${item.model.id}`),
    // Pi's API used to return diagnostics; modern releases only return the
    // scoped list. No invented warnings are presented in Vesper's UI.
    diagnostics: resolution.diagnostics,
    supportsPerModelThinking: nativeThinking,
    models: models.map((model: any) => ({
      id: `${model.provider}::${model.id}`,
      reference: `${model.provider}/${model.id}`,
      provider: model.provider,
      modelId: model.id,
      name: model.name || model.id,
      // Safe catalog hints: never return base URLs or credentials to the UI.
      local: (() => {
        // A WSL loopback port can be a secure tunnel to a Colab GPU. Classify
        // that backup by its compute location, not the network hop.
        if (model.provider === 'colab-backup') return false;
        try {
          const host = new URL(model.baseUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '');
          return host === 'localhost' || host === '::1' || host.endsWith('.local')
            || /^127\./.test(host) || /^10\./.test(host)
            || /^192\.168\./.test(host) || /^172\.(1[6-9]|2[0-9]|3[01])\./.test(host);
        } catch { return false; }
      })(),
      inputCost: Number.isFinite(model.cost?.input) ? model.cost.input : null,
      outputCost: Number.isFinite(model.cost?.output) ? model.cost.output : null,
      levels: levelsOf(model),
      thinking: visibleReasoningLevel(model, getSupportedThinkingLevels(model), nativeThinking
        ? (settings.getModelThinkingLevel(model.provider, model.id) ?? null)
        : (scopeLevels.get(`${model.provider}/${model.id}`) ?? null)),
    })),
  };
}

/** RPC only has `cycle_model` (forward); this is the way back. */
async function cycleBackward(pi: ExtensionAPI, ctx: any) {
  const available = ctx.modelRegistry.getAvailable();
  const scope = ctx.scopedModels.length
    ? ctx.scopedModels.filter((item: any) => available.some((model: any) => model.provider === item.model.provider && model.id === item.model.id))
    : available.map((model: any) => ({ model }));
  if (scope.length < 2) return { model: null };
  const index = Math.max(0, scope.findIndex((item: any) => item.model.provider === ctx.model?.provider && item.model.id === ctx.model?.id));
  const next = scope[(index - 1 + scope.length) % scope.length];
  if (!await pi.setModel(next.model)) throw new Error('model.rejected');
  if ('thinkingLevel' in next && next.thinkingLevel) pi.setThinkingLevel(next.thinkingLevel);
  return { model: { provider: next.model.provider, id: next.model.id } };
}

/** Whether the chat model's server answers at all (any provider): any reply
 *  below 500 is a live server, even a 401/404 (no key is sent); 503 is
 *  llama.cpp still loading its model. On llama.cpp, its slot too: busy, and how
 *  far the prompt's prefill got (/slots answers between batches, so it may lag). */
export async function providerHealth(model: any) {
  if (!model?.baseUrl) return { provider: model?.provider ?? null, state: 'unknown' };
  const base = String(model.baseUrl).replace(/\/+$/, '');
  const started = Date.now();
  const status = await fetch(`${base}/models`, { signal: AbortSignal.timeout(4000) }).then(r => r.status, () => 0);
  const state = status === 503 ? 'loading' : status && status < 500 ? 'up' : 'down';
  const ms = Date.now() - started;
  const root = serverRoot(base);
  const slots: any[] | null = state === 'up' && await isLlamaCpp(root)
    ? await fetch(`${root}/slots`, { signal: AbortSignal.timeout(8000) }).then(r => r.json(), () => null) : null;
  const s = Array.isArray(slots) ? slots.find(x => x.is_processing) ?? slots[0] : null;
  const slot = s && {
    busy: Boolean(s.is_processing), prompt: s.n_prompt_tokens ?? 0,
    read: (s.n_prompt_tokens_cache ?? 0) + (s.n_prompt_tokens_processed ?? 0), cache: s.n_prompt_tokens_cache ?? 0, decoded: s.next_token?.[0]?.n_decoded ?? 0,
  };
  return { provider: model.provider, state, ms, ...(slot && { slot }) };
}
