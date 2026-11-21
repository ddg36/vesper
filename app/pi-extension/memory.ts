// Before each turn, the newest entries of the project's memory page (crate
// …/chat/memory.rs: what was decided, why, the key files, one entry per turn
// that changed files) go at the end of the system prompt. A slow or missing
// vesper never holds a turn: it just starts without the memory. Outside
// vesper (no VESPER_URL / VESPER_TOKEN) nothing is installed.

const WAIT_MS = 1500;
const HEADER = '\n\n# Project memory\nDecisions taken earlier in this project (newest last), kept by Vesper. Follow them unless the person says otherwise.\n\n';

export function installMemory(pi: any) {
  const base = process.env.VESPER_URL;
  const token = process.env.VESPER_TOKEN;
  if (!base || !token) return;

  pi.on('before_agent_start', async (event: any) => {
    const memory = await fetch(`${base}/api/ai-chat/pi/memory`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(WAIT_MS),
    }).then(r => (r.ok ? r.json() : null)).then(b => (typeof b?.memory === 'string' ? b.memory.trim() : ''), () => '');
    if (!memory) return undefined;
    return { systemPrompt: `${event?.systemPrompt ?? ''}${HEADER}${memory}` };
  });
}
