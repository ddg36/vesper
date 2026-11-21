// Before an edit or a write touches a file, vesper saves that file as it is
// (crate …/chat/checkpoints.rs, under the tool call's id), so that one change
// can be reverted alone from the chat. It never blocks the tool: when vesper
// cannot save it, the change just has no undo. Outside vesper (no VESPER_URL
// / VESPER_TOKEN) nothing is installed.

const CHANGES_FILES = new Set(['edit', 'write']);
/** A little over the backend's own limit for a snapshot. */
const WAIT_MS = 25_000;

export function installCheckpoints(pi: any) {
  const base = process.env.VESPER_URL;
  const token = process.env.VESPER_TOKEN;
  if (!base || !token) return;

  pi.on('tool_call', async (event: any) => {
    const path = event?.input?.path ?? event?.input?.file_path;
    if (!CHANGES_FILES.has(event?.toolName) || typeof path !== 'string') return undefined;
    await fetch(`${base}/api/ai-chat/pi/checkpoint`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ tool_call_id: event.toolCallId, path }),
      signal: AbortSignal.timeout(WAIT_MS),
    }).catch(() => {});
    return undefined;
  });
}
