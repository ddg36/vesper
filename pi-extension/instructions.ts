// Which instruction files this Pi loaded: the context files it put in the
// system prompt (AGENTS.md / CLAUDE.md from Pi's home and the folder tree),
// and where SYSTEM.md / APPEND_SYSTEM.md came from (a trusted project's
// `.pi/` wins over Pi's home, Pi docs configuration.md).
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function loadedInstructions(options: { contextFiles?: { path: string }[]; customPrompt?: string; appendSystemPrompt?: string },
  cwd: string, agentDir: string, trusted: boolean) {
  const source = (name: string) => [...(trusted ? [join(cwd, '.pi', name)] : []), join(agentDir, name)].find(p => existsSync(p)) ?? null;
  return {
    cwd,
    agentDir,
    contextFiles: (options.contextFiles ?? []).map(f => f.path),
    systemPrompt: options.customPrompt ? source('SYSTEM.md') : null,
    appendSystemPrompt: options.appendSystemPrompt ? source('APPEND_SYSTEM.md') : null,
  };
}
