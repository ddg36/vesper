import { CORE_HOME_MODULES } from './core-modules.js';
import { homeModuleRegistry } from './module-registry.js';
import { homeCommandRegistry } from './command-registry.js';
import { coreHomeCommands } from './core-commands.js';

let ready = false;

export function ensureHomeCore() {
  if (ready) return { registry: homeModuleRegistry, commands: homeCommandRegistry };
  for (const module of CORE_HOME_MODULES) {
    if (!homeModuleRegistry.has(module.id)) homeModuleRegistry.register(module);
  }
  for (const command of coreHomeCommands(homeModuleRegistry)) {
    if (!homeCommandRegistry.get(command.id)) homeCommandRegistry.register(command);
  }
  ready = true;
  return { registry: homeModuleRegistry, commands: homeCommandRegistry };
}

export default ensureHomeCore;
