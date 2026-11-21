import { AgentSession, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { nativePreferences } from './aurora-preferences';
import { nativeAuth, cancelNativeAuth } from './aurora-auth';
import { nativeModelRefresh } from './aurora-model-refresh';
import { nativeResources } from './aurora-resources';
import { nativeCacheNotices } from './aurora-cache-notices';
import { installRpcSummaryAbort } from './aurora-rpc-abort';

// Acciones oficiales disponibles en ExtensionCommandContext pero no como
// comandos RPC independientes. Los resúmenes usan el motor nativo de Pi.
export default function (pi: ExtensionAPI) {
  if (process.argv.some((arg, index, args) => arg === '--mode=rpc' || (arg === '--mode' && args[index + 1] === 'rpc'))) {
    // The package import is supplied by Pi's extension host. In bundled Pi,
    // importing dist/core separately would patch a different class instance.
    installRpcSummaryAbort(AgentSession.prototype);
  }
  pi.registerCommand('aurora-session-control', {
    description: 'Control interno de la sesión Pi desde Aurora',
    handler: async (args, ctx) => {
      const request = JSON.parse(args);
      if (request.action === 'auth-cancel') {
        cancelNativeAuth((ctx.modelRegistry as any).runtime);
        return;
      }
      if (request.action === 'reload') {
        // El contexto queda invalidado después de reload; no reutilizarlo.
        await ctx.reload();
        return;
      }
      try {
        let result = {};
        if (request.action === 'refresh-models') {
          const packageDir = process.env.AURORA_PI_PACKAGE_DIR;
          if (!packageDir) throw new Error('Falta el paquete Pi');
          const { refreshModelCatalogs } = await import(pathToFileURL(join(packageDir, 'dist/modes/interactive/model-catalog-refresh.js')).href);
          const runtime = (ctx.modelRegistry as any).runtime;
          const provider = request.currentOnly ? ctx.model?.provider : undefined;
          if (request.currentOnly && !provider) throw new Error('No hay proveedor activo');
          result = await nativeModelRefresh(runtime, refreshModelCatalogs, provider);
        } else if (request.action === 'auth') {
          result = await nativeAuth((ctx.modelRegistry as any).runtime, request, ctx.ui);
        } else if (request.action === 'preferences') {
          const packageDir = process.env.AURORA_PI_PACKAGE_DIR;
          if (!packageDir) throw new Error('Falta el paquete Pi');
          const { SettingsManager } = await import(pathToFileURL(join(packageDir, 'dist/core/settings-manager.js')).href);
          result = { options: await nativePreferences(SettingsManager.create(ctx.cwd), request.change) };
        } else if (request.action === 'resources') {
          const packageDir = process.env.AURORA_PI_PACKAGE_DIR;
          if (!packageDir) throw new Error('Falta el paquete Pi');
          const [{ SettingsManager }, { DefaultPackageManager }, { getAgentDir }] = await Promise.all([
            import(pathToFileURL(join(packageDir, 'dist/core/settings-manager.js')).href),
            import(pathToFileURL(join(packageDir, 'dist/core/package-manager.js')).href),
            import(pathToFileURL(join(packageDir, 'dist/config.js')).href),
          ]);
          const settings = SettingsManager.create(ctx.cwd, undefined, { projectTrusted: ctx.isProjectTrusted() });
          result = await nativeResources(settings, DefaultPackageManager, ctx.cwd, getAgentDir(), request.change, request.package);
        } else if (request.action === 'cache-notices') {
          const packageDir = process.env.AURORA_PI_PACKAGE_DIR;
          if (!packageDir) throw new Error('Falta el paquete Pi');
          const [{ SettingsManager }, { collectCacheMisses }] = await Promise.all([
            import(pathToFileURL(join(packageDir, 'dist/core/settings-manager.js')).href),
            import(pathToFileURL(join(packageDir, 'dist/core/cache-stats.js')).href),
          ]);
          const settings = SettingsManager.create(ctx.cwd);
          result = settings.getShowCacheMissNotices()
            ? nativeCacheNotices(ctx.sessionManager.getEntries(), (ctx.modelRegistry as any).runtime, collectCacheMisses)
            : { notices: [], lastAssistantEntryId: null };
        } else if (request.action === 'model-config') {
          const packageDir = process.env.AURORA_PI_PACKAGE_DIR;
          if (!packageDir) throw new Error('Falta el paquete Pi');
          const { SettingsManager } = await import(pathToFileURL(join(packageDir, 'dist/core/settings-manager.js')).href);
          const { resolveModelScopeFromModels } = await import(pathToFileURL(join(packageDir, 'dist/core/model-resolver.js')).href);
          const settings = SettingsManager.create(ctx.cwd);
          const models = ctx.modelRegistry.getAvailable();
          if ('patterns' in request && request.patterns !== null && (!Array.isArray(request.patterns) || request.patterns.some(value => typeof value !== 'string' || !value.trim()))) throw new Error('Selección de modelos inválida');
          const changes = request.thinking ? (Array.isArray(request.thinking) ? request.thinking : [request.thinking]) : [];
          for (const change of changes) {
            const { provider, modelId, level } = change;
            const model = models.find(model => model.provider === provider && model.id === modelId);
            if (!model) throw new Error('Modelo no disponible');
            const levels = model.reasoning ? getSupportedThinkingLevels(model) : ['off'];
            if (level !== null && !levels.includes(level)) throw new Error('Razonamiento no admitido por este modelo');
          }
          // Validate the entire batch before scheduling any settings writes.
          if ('patterns' in request) settings.setEnabledModels(request.patterns === null ? undefined : [...new Set(request.patterns)]);
          for (const { provider, modelId, level } of changes) {
            if (level === null) settings.removeModelThinkingLevel(provider, modelId);
            else settings.setModelThinkingLevel(provider, modelId, level);
          }
          await settings.flush();
          const patterns = settings.getEnabledModels();
          const resolved = resolveModelScopeFromModels(patterns || [], models);
          result = {
            patterns: patterns ?? null,
            selected: patterns == null ? models.map(model => `${model.provider}/${model.id}`) : resolved.scopedModels.map(item => `${item.model.provider}/${item.model.id}`),
            diagnostics: resolved.diagnostics,
            models: models.map(model => ({ id: `${model.provider}::${model.id}`, reference: `${model.provider}/${model.id}`, provider: model.provider, modelId: model.id,
              name: model.name || model.id, levels: model.reasoning ? getSupportedThinkingLevels(model) : ['off'],
              thinking: settings.getModelThinkingLevel(model.provider, model.id) ?? null })),
          };
        } else if (request.action === 'cycle-backward') {
          const available = ctx.modelRegistry.getAvailable();
          const scope = ctx.scopedModels.length ? ctx.scopedModels.filter(item => available.some(model => model.provider === item.model.provider && model.id === item.model.id)) : available.map(model => ({ model }));
          if (scope.length < 2) result = { model: null };
          else {
            const index = Math.max(0, scope.findIndex(item => item.model.provider === ctx.model?.provider && item.model.id === ctx.model?.id));
            const next = scope[(index - 1 + scope.length) % scope.length];
            if (!await pi.setModel(next.model)) throw new Error('Pi rechazó el modelo');
            if ('thinkingLevel' in next && next.thinkingLevel) pi.setThinkingLevel(next.thinkingLevel);
            result = { model: { provider: next.model.provider, id: next.model.id } };
          }
        } else if (request.action === 'label') {
          if (!ctx.sessionManager.getEntries().some(entry => entry.id === request.targetId)) throw new Error('Entrada inexistente');
          pi.setLabel(request.targetId, request.label || undefined);
          result = { entryId: request.targetId, label: request.label || null };
        } else if (request.action === 'default-model') {
          const packageDir = process.env.AURORA_PI_PACKAGE_DIR;
          if (!packageDir) throw new Error('Falta el paquete Pi');
          const { SettingsManager } = await import(pathToFileURL(join(packageDir, 'dist/core/settings-manager.js')).href);
          const settings = SettingsManager.create(ctx.cwd);
          settings.setDefaultModelAndProvider(request.provider, request.modelId);
          await settings.flush();
          result = { provider: request.provider, modelId: request.modelId };
        } else if (request.action === 'tree') {
          result = await ctx.navigateTree(request.targetId, {
            summarize: Boolean(request.summarize), customInstructions: request.customInstructions,
          });
        } else if (request.action === 'export') {
          const packageDir = process.env.AURORA_PI_PACKAGE_DIR;
          if (!packageDir) throw new Error('Falta el paquete Pi de este proceso');
          const { exportSessionToJsonl } = await import(pathToFileURL(join(packageDir, 'dist/core/session-export.js')).href);
          result = { path: exportSessionToJsonl(ctx.sessionManager, request.outputPath) };
        } else if (request.action === 'trust') {
          const packageDir = process.env.AURORA_PI_PACKAGE_DIR;
          if (!packageDir) throw new Error('Falta el paquete Pi de este proceso');
          const { getAgentDir } = await import(pathToFileURL(join(packageDir, 'dist/config.js')).href);
          const { ProjectTrustStore } = await import(pathToFileURL(join(packageDir, 'dist/core/trust-manager.js')).href);
          const store = new ProjectTrustStore(getAgentDir());
          if ('decision' in request) {
            if (request.decision !== null && typeof request.decision !== 'boolean') throw new Error('Decisión inválida');
            store.set(ctx.cwd, request.decision);
          }
          result = { cwd: ctx.cwd, decision: store.get(ctx.cwd) };
        } else {
          throw new Error('Acción no soportada');
        }
        ctx.ui.setStatus('aurora-session-control', JSON.stringify({ requestId: request.requestId, ...result }));
      } catch (error) {
        ctx.ui.setStatus('aurora-session-control', JSON.stringify({ requestId: request.requestId,
          error: error instanceof Error ? error.message : String(error) }));
      }
    },
  });
}
