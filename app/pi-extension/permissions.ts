// Every tool Pi wants to run is decided by vesper's permission system
// first (crate/src/core/permissions.rs): allow runs it, deny blocks it, ask
// waits until the person answers on any device. If vesper cannot be reached
// the handler throws and Pi blocks the tool (its fail-safe): no vesper, no
// tools. Outside vesper (no VESPER_URL / VESPER_TOKEN) nothing is installed.

const POLL_MS = 1000;

type Verdict = { decision: 'allow' | 'deny' } | { decision: 'ask'; approval_id: string };

export function installPermissions(pi: any) {
  const base = process.env.VESPER_URL;
  const token = process.env.VESPER_TOKEN;
  if (!base || !token) return;

  const call = async (path: string, body?: unknown) => {
    const res = await fetch(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`permissions.unreachable: ${res.status}`);
    return res.json();
  };

  pi.on('tool_call', async (event: any, ctx: any) => {
    const verdict: Verdict = await call('/api/permissions/check', { tool: event.toolName, input: event.input });
    if (verdict.decision === 'allow') return undefined;
    if (verdict.decision === 'deny') return { block: true, reason: 'Blocked by the user\'s vesper permissions.' };
    for (;;) {
      if (ctx?.signal?.aborted) return { block: true, reason: 'Cancelled while waiting for the user\'s permission.' };
      await new Promise(resolve => setTimeout(resolve, POLL_MS));
      const { status } = await call(`/api/permissions/approvals/${verdict.approval_id}`);
      if (status === 'approved') return undefined;
      if (status !== 'pending') {
        return { block: true, reason: status === 'denied' ? 'The user denied this in vesper.' : 'The permission request expired.' };
      }
    }
  });
}
