import { HOME_COMMAND_TYPES } from './command-bus.js';

const ALIASES = Object.freeze({
  search: ['search', 'buscar'],
  reminders: ['reminder', 'reminders', 'recordar'],
  launchpad: ['launch', 'launchpad'],
  'ai-chat': ['chat', 'ai'],
  agent: ['agent', 'agente'],
});

export function coreHomeCommands(registry) {
  return registry.list().flatMap(module => {
    const commands = [{
      id: `home.open.${module.id}`,
      title: `Abrir ${module.title}`,
      description: module.metadata?.detail || '',
      icon: module.icon,
      group: 'Home',
      moduleId: module.id,
      aliases: ALIASES[module.id] || [module.id],
      keywords: ['home', module.title],
      run: async ({ input, context }) => {
        if (input?.text && context.stateStore) context.stateStore.patchModuleState(module.id, { draft: input.text });
        return context.commandBus.emit(HOME_COMMAND_TYPES.MODULE_OPEN, { moduleId: module.id });
      },
    }];
    if (module.capabilities?.multipleInstances === true) commands.push({
      id: `home.new.${module.id}`,
      title: `Nueva instancia de ${module.title}`,
      description: `Crea otra vista independiente de ${module.title}`,
      icon: 'plus',
      group: 'Home',
      moduleId: module.id,
      aliases: [`new-${module.id}`],
      keywords: ['new', 'instance', 'nueva', module.title],
      run: ({ context }) => context.commandBus.emit(HOME_COMMAND_TYPES.MODULE_NEW_INSTANCE, { moduleId: module.id }),
    });
    return commands;
  });
}
