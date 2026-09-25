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
import { cancelNativeAuth, nativeAuth } from './auth';
import { nativeCacheNotices } from './cache-notices';
import { nativeModelRefresh } from './model-refresh';
import { importPi } from './pi-internals';
import { loadedInstructions } from './instructions';
import { installPermissions } from './permissions';
import { nativePreferences } from './preferences';
import { nativeResources } from './resources';
import { runTool } from './run-tool';
import { installTools } from './tools';

const STATUS_KEY = 'vesper-session-control';

export default async function (pi: ExtensionAPI) {
  installPermissions(pi);
  await installTools(pi);
  pi.registerCommand(STATUS_KEY, {
    description: 'Internal vesper control channel',
    handler: async (args, ctx) => {
      let request: any = {};
      const reply = (result: object) => ctx.ui.setStatus(STATUS_KEY, JSON.stringify({ requestId: request.requestId, ...result }));
      try {
        request = JSON.parse(args);
        const runtime = (ctx.modelRegistry as any).runtime;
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
            const target: any = ctx.sessionManager.getEntries().find((entry: any) => entry.id === request.targetId);
            result = await ctx.navigateTree(request.targetId, {
              summarize: Boolean(request.summarize),
              customInstructions: request.customInstructions,
            });
            if (target?.type === 'message' && target.message?.role === 'user') {
              const content = target.message.content;
              const editorText = typeof content === 'string' ? content : content.filter((part: any) => part.type === 'text').map((part: any) => part.text).join('\n');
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

/** Favorite models (the cycle scope) and thinking level per model. */
async function modelConfig(ctx: any, request: any) {
  const [{ SettingsManager }, { resolveModelScopeFromModels }] = await Promise.all([
    importPi('dist/core/settings-manager.js'),
    importPi('dist/core/model-resolver.js'),
  ]);
  const settings = SettingsManager.create(ctx.cwd);
  const models = ctx.modelRegistry.getAvailable();
  const levelsOf = (model: any) => (model.reasoning ? getSupportedThinkingLevels(model) : ['off']);
  if ('patterns' in request && request.patterns !== null
    && (!Array.isArray(request.patterns) || request.patterns.some((value: any) => typeof value !== 'string' || !value.trim()))) {
    throw new Error('model.invalid_selection');
  }
  const changes = request.thinking ? (Array.isArray(request.thinking) ? request.thinking : [request.thinking]) : [];
  // Validate the whole batch before writing anything.
  for (const { provider, modelId, level } of changes) {
    const model = models.find((model: any) => model.provider === provider && model.id === modelId);
    if (!model) throw new Error('model.not_available');
    if (level !== null && !levelsOf(model).includes(level)) throw new Error('model.thinking_not_supported');
  }
  if ('patterns' in request) settings.setEnabledModels(request.patterns === null ? undefined : [...new Set(request.patterns)]);
  for (const { provider, modelId, level } of changes) {
    if (level === null) settings.removeModelThinkingLevel(provider, modelId);
    else settings.setModelThinkingLevel(provider, modelId, level);
  }
  await settings.flush();
  const patterns = settings.getEnabledModels();
  const resolved = resolveModelScopeFromModels(patterns || [], models);
  return {
    patterns: patterns ?? null,
    selected: patterns == null
      ? models.map((model: any) => `${model.provider}/${model.id}`)
      : resolved.scopedModels.map((item: any) => `${item.model.provider}/${item.model.id}`),
    diagnostics: resolved.diagnostics,
    models: models.map((model: any) => ({
      id: `${model.provider}::${model.id}`,
      reference: `${model.provider}/${model.id}`,
      provider: model.provider,
      modelId: model.id,
      name: model.name || model.id,
      levels: levelsOf(model),
      thinking: settings.getModelThinkingLevel(model.provider, model.id) ?? null,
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
