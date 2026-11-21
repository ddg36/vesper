// `run-tool`: runs one of Pi's own tools (the code Pi's agent runs) on
// behalf of a web AI relayed by the browser extension. No model, no
// session entry, no `tool_call` hook: vesper decided the permission before
// asking (POST /api/relay/run). Replaces Aurora's Node pi-tool-host.mjs.
import { importPi } from './pi-internals.ts';

export const RELAY_TOOLS = ['read', 'bash', 'edit', 'write', 'grep', 'find', 'ls'];
// ponytail: a hard cap per run; Aurora promoted long bash runs to background
// tasks (process_status / output / kill). Port that if relays need servers.
const MAX_RUN_MS = 15 * 60 * 1000;

export async function runTool(cwd: string, request: any) {
  if (!RELAY_TOOLS.includes(request.tool)) throw new Error('relay.unknown_tool');
  if (!request.args || typeof request.args !== 'object' || Array.isArray(request.args)) throw new Error('relay.invalid_args');
  const { createTool } = await importPi('dist/core/tools/index.js');
  const tool = createTool(request.tool, cwd);
  const args = tool.prepareArguments ? tool.prepareArguments(request.args) : request.args;
  try {
    const result = await tool.execute(String(request.callId ?? request.requestId), args, AbortSignal.timeout(MAX_RUN_MS), () => {});
    // The official edit result may include a full diff and patch for a very
    // large file. Preserve the tool outcome but avoid duplicating megabytes
    // of source in the relay response and Vesper's tool-run storage.
    const details = request.tool === 'edit' && result?.details && typeof result.details === 'object'
      ? Object.fromEntries(Object.entries(result.details).filter(([key]) => key !== 'diff' && key !== 'patch'))
      : result?.details ?? null;
    return { content: result?.content ?? [], details, isError: false };
  } catch (error) {
    // Pi's tools throw to report a failure to the model: that is a result.
    return { content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], details: null, isError: true };
  }
}
