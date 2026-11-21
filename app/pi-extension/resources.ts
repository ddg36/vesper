// Extensions, skills, prompts, themes and packages as Pi resolves them, with
// enable/disable and package install/remove/update.
import { relative } from 'node:path';

const resourceTypes = ['extensions', 'skills', 'prompts', 'themes'] as const;
const setters = {
  extensions: ['setExtensionPaths', 'setProjectExtensionPaths'],
  skills: ['setSkillPaths', 'setProjectSkillPaths'],
  prompts: ['setPromptTemplatePaths', 'setProjectPromptTemplatePaths'],
  themes: ['setThemePaths', 'setProjectThemePaths'],
} as const;
const MAX_SOURCE_CHARS = 2048;

function target(entry: string) {
  return /^[!+-]/.test(entry) ? entry.slice(1) : entry;
}

function flatten(resolved: any) {
  return resourceTypes.flatMap(type => (resolved[type] || []).map((resource: any) => ({
    key: `${type}\u001f${resource.path}`,
    type,
    path: resource.path,
    enabled: Boolean(resource.enabled),
    source: resource.metadata.source,
    scope: resource.metadata.scope,
    origin: resource.metadata.origin,
    baseDir: resource.metadata.baseDir,
  })));
}

function toggleTopLevel(settings: any, resource: any, enabled: boolean) {
  const project = resource.scope === 'project';
  const config = project ? settings.getProjectSettings() : settings.getGlobalSettings();
  const pattern = relative(resource.baseDir || (project ? `${settings.getCwd?.() || ''}/.pi` : ''), resource.path) || resource.path;
  const entries = [...(config[resource.type] || [])].filter((entry: string) => target(entry) !== pattern);
  entries.push(`${enabled ? '+' : '-'}${pattern}`);
  const method = setters[resource.type as keyof typeof setters][project ? 1 : 0];
  settings[method](entries);
}

function togglePackage(settings: any, resource: any, enabled: boolean) {
  const project = resource.scope === 'project';
  const config = project ? settings.getProjectSettings() : settings.getGlobalSettings();
  const packages = [...(config.packages || [])];
  const index = packages.findIndex((item: any) => (typeof item === 'string' ? item : item.source) === resource.source);
  if (index < 0) throw new Error('resources.package_not_configured');
  const value: any = typeof packages[index] === 'string' ? { source: packages[index] } : { ...packages[index] };
  const pattern = relative(resource.baseDir || resource.path, resource.path) || resource.path.split('/').pop();
  const entries = [...(value[resource.type] || [])].filter((entry: string) => target(entry) !== pattern);
  entries.push(`${enabled ? '+' : '-'}${pattern}`);
  value[resource.type] = entries;
  packages[index] = value;
  settings[project ? 'setProjectPackages' : 'setPackages'](packages);
}

export async function nativeResources(
  settings: any,
  PackageManager: any,
  cwd: string,
  agentDir: string,
  change?: { key: string; enabled: boolean },
  packageAction?: { operation: string; source: string; local?: boolean },
) {
  const manager = new PackageManager({ cwd, agentDir, settingsManager: settings });
  if (packageAction) {
    const source = String(packageAction.source || '').trim();
    if (!source || source.length > MAX_SOURCE_CHARS || /[\r\n\0]/.test(source)) throw new Error('resources.invalid_source');
    if (packageAction.local && !settings.isProjectTrusted()) throw new Error('resources.project_not_trusted');
    if (packageAction.operation === 'install') await manager.installAndPersist(source, { local: Boolean(packageAction.local) });
    else if (packageAction.operation === 'remove') await manager.removeAndPersist(source, { local: Boolean(packageAction.local) });
    else if (packageAction.operation === 'update') await manager.update(source);
    else throw new Error('resources.invalid_operation');
  }
  let resources = flatten(await manager.resolve(async () => 'skip'));
  if (change) {
    const resource = resources.find(item => item.key === change.key);
    if (!resource) throw new Error('resources.not_found');
    if (typeof change.enabled !== 'boolean') throw new Error('resources.invalid_state');
    if (resource.origin === 'package') togglePackage(settings, resource, change.enabled);
    else toggleTopLevel(settings, resource, change.enabled);
    await settings.flush();
    resources = flatten(await manager.resolve(async () => 'skip'));
  }
  return { resources, packages: manager.listConfiguredPackages(), requiresReload: Boolean(change || packageAction) };
}
