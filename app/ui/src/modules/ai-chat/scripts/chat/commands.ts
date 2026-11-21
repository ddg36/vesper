// Slash commands in the composer: vesper's catalog (pi_operations with a
// command, served by /api/ai-chat/commands) plus Pi's own commands (skills,
// prompt templates, extension commands from `get_commands`), which Pi runs
// itself when they arrive as a prompt.
import { api } from '../../../../api';
import type { Chat } from './useChat';
import { selectManualModel } from './modelSelection';

export interface SlashCommand { command: string; usage: string; description: string; channel: string; method: string; native?: boolean }

let catalog: Promise<SlashCommand[]> | null = null;
export const vesperCommands = () => (catalog ??= api<SlashCommand[]>('/ai-chat/commands').catch(() => []));

/** Pi's own commands for this chat (loaded extensions, skills, prompts). */
export async function piCommands(chat: Chat): Promise<SlashCommand[]> {
  const data = await chat.run({ type: 'get_commands' }).catch(() => null);
  return (data?.commands ?? [])
    .filter((c: any) => c?.name && c.name !== 'vesper-session-control')
    .map((c: any) => ({ command: c.name, usage: `/${c.name}`, description: c.description ?? '', channel: 'pi', method: 'prompt', native: true }));
}

/** Commands matching what is typed ("/co" → compact, copy), only while the
 *  first word is being typed. */
export function matching(draft: string, list: SlashCommand[]): SlashCommand[] {
  const m = draft.match(/^\/([\w:.-]*)$/);
  if (!m) return [];
  return list.filter(c => c.command.startsWith(m[1].toLowerCase())).slice(0, 12);
}

export type Panel = 'stats' | 'tree' | 'resources' | 'models' | 'settings' | 'providers' | 'hotkeys' | 'trust' | 'resume' | 'changelog' | 'system';
export type Outcome = { panel: Panel } | { notice: string; params?: Record<string, string | number> } | null;

export interface SlashContext { chatId: string; newChat: () => void; rename: (title: string) => Promise<unknown> }

/** Runs a vesper slash command; null = not one of ours (send it to Pi as text). */
export async function runSlash(chat: Chat, text: string, ctx: SlashContext): Promise<Outcome | undefined> {
  const [, name, rest = ''] = text.trim().match(/^\/([\w:.-]+)\s*([\s\S]*)$/) ?? [];
  const arg = rest.trim();
  const known = (await vesperCommands()).some(c => c.command === name);
  if (!known) return undefined;
  switch (name) {
    case 'new': ctx.newChat(); return null;
    case 'clone': await chat.run({ type: 'clone' }); return { notice: 'chat.slash.cloned' };
    case 'compact': await chat.run(arg ? { type: 'compact', customInstructions: arg } : { type: 'compact' }); return { notice: 'chat.slash.compacted' };
    case 'copy': {
      const data = await chat.run({ type: 'get_last_assistant_text' });
      await navigator.clipboard?.writeText(data?.text ?? '');
      return { notice: 'chat.slash.copied' };
    }
    case 'export': {
      const data = await chat.run({ type: 'export_html' });
      return { notice: 'chat.slash.exported', params: { path: data?.path ?? '' } };
    }
    case 'share': {
      const data = await chat.run({ type: 'export_html' });
      const shared = await api<{ url: string }>(`/ai-chat/chats/${ctx.chatId}/share`, { path: data.path });
      return { notice: 'chat.slash.shared', params: { url: shared.url } };
    }
    case 'fork':
      if (!arg) return { panel: 'tree' };
      await chat.run({ type: 'fork', entryId: arg });
      return { notice: 'chat.slash.forked' };
    case 'model': {
      if (!arg) return { panel: 'models' };
      const [provider, ...id] = arg.split('/');
      await selectManualModel(chat, provider, id.join('/'));
      return { notice: 'chat.slash.model', params: { model: arg } };
    }
    case 'name':
      if (!arg) return { notice: 'chat.slash.name_needed' };
      await chat.run({ type: 'set_session_name', name: arg });
      await ctx.rename(arg);
      return null;
    case 'thinking':
      if (!arg) return { panel: 'models' };
      const model = chat.piState?.model;
      if (chat.reasoningBackend === 'api' && model?.reasoning) {
        // The public API calls this value `none`, while Pi's RPC calls it `off`.
        const level = arg === 'none' ? 'off' : arg;
        await chat.run({ type: 'provider', operation: 'reasoning', level, provider: model.provider, modelId: model.id });
      } else {
        await chat.run({ type: 'set_thinking_level', level: arg });
      }
      await chat.refreshState();
      return { notice: 'chat.slash.thinking', params: { level: arg } };
    case 'reload': await chat.run({ type: 'reload' }); return { notice: 'chat.slash.reloaded' };
    case 'quit': await chat.run({ type: 'kill' }); return { notice: 'chat.slash.stopped' };
    case 'import': {
      if (!arg) return { notice: 'chat.slash.import_needed' };
      const { sessionPath } = await api<{ sessionPath: string }>(`/ai-chat/chats/${ctx.chatId}/import`, { path: arg });
      await chat.run({ type: 'switch_session', sessionPath });
      return { notice: 'chat.slash.imported' };
    }
    case 'resume':
      if (!arg) return { panel: 'resume' };
      await chat.run({ type: 'switch_session', sessionPath: arg });
      return null;
    case 'session': return { panel: 'stats' };
    case 'tree': return { panel: 'tree' };
    case 'resources': return { panel: 'resources' };
    case 'scoped-models': return { panel: 'models' };
    case 'settings': return { panel: 'settings' };
    case 'login': case 'logout': return { panel: 'providers' };
    case 'hotkeys': return { panel: 'hotkeys' };
    case 'trust': return { panel: 'trust' };
    case 'changelog': return { panel: 'changelog' };
    default: return undefined;
  }
}
