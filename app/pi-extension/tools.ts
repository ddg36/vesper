// vesper's built-in tools inside Pi. The catalog (GET /api/tools) becomes native Pi tools
// named vesper_<name> (web.fetch → vesper_web_fetch); each call runs on
// vesper (POST /api/tools/:name/run) with this lane's VESPER_TOKEN, where the
// permission resolver gates it with what it really touches (the URL, the
// query), so the tool_call hook lets them through (api/permissions.rs).
// Pi's tool call id is the request id: a retried call is not run twice.
// Outside vesper (no VESPER_URL / VESPER_TOKEN), or with vesper down at
// startup, nothing is registered.

interface CatalogTool { name: string; pi_name: string; description: string; input_schema: object }

export async function installTools(pi: any) {
  const base = process.env.VESPER_URL;
  const token = process.env.VESPER_TOKEN;
  if (!base || !token) return;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

  let catalog: CatalogTool[];
  try {
    const res = await fetch(`${base}/api/tools`, { headers, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return;
    catalog = await res.json();
  } catch {
    return;
  }

  for (const tool of catalog) {
    pi.registerTool({
      name: tool.pi_name,
      label: tool.name,
      description: tool.description,
      // Plain JSON Schema: Pi validates non-TypeBox schemas too.
      parameters: tool.input_schema,
      async execute(toolCallId: string, params: unknown, signal?: AbortSignal, _onUpdate?: unknown, ctx?: any) {
        // Codex image generation spends subscription quota and must NEVER be
        // offered through a non-Codex model. Do not fall back to ComfyUI/API.
        if (tool.name === 'codex.image_generate' &&
            (ctx?.model?.provider !== 'openai-codex' || !ctx.model.id)) {
          throw new Error('codex.image_requires_codex_model');
        }
        const res = await fetch(`${base}/api/tools/${encodeURIComponent(tool.name)}/run`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ arguments: params ?? {}, request_id: toolCallId }),
          signal,
        });
        const body = await res.json().catch(() => ({ error: `tool.http_${res.status}` }));
        if (!res.ok) throw new Error(body.detail ? `${body.error}: ${body.detail}` : body.error);
        const data = body.data;
        // A tool that answers with content blocks (a screenshot) hands them to Pi as they are.
        if (Array.isArray(data?.content)) return { content: data.content, details: {} };
        return { content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }], details: data };
      },
    });
  }
}
