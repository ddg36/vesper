const TOOL_JSON_START = /(?:^|```(?:json|pitool)?\s*)(?:json\s*)?\{?\s*"tool"\s*:/i;

export function estimateTextTokens(value) {
  const text = String(value ?? '');
  if (!text) return 0;
  const cjk = (text.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const codeSymbols = (text.match(/[{}()[\];=<>:/\\|`~]/g) || []).length;
  return Math.max(1, Math.ceil(text.length / 4 + cjk * 0.5 + codeSymbols * 0.2));
}

function tokenizable(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value); } catch (_) { return String(value); }
}

function addText(bucket, field, value) {
  bucket[field] += estimateTextTokens(tokenizable(value));
}

function splitCloudToolDraft(message) {
  const content = String(message?.content || '');
  if (!message?._toolDraft) return { text: content, tool: '' };
  const start = content.search(TOOL_JSON_START);
  if (start < 0) return { text: message._toolText || '', tool: content };
  return { text: content.slice(0, start).trim(), tool: content.slice(start) };
}

function countBlocks(bucket, blocks) {
  for (const block of blocks || []) {
    if (!block) continue;
    if (block.tipo === 'tool' || block.type === 'tool') {
      bucket.toolCalls += 1;
      addText(bucket, 'tools', block.argsFull ?? block.args);
      addText(bucket, 'tools', block.output);
    } else {
      addText(bucket, 'output', block.contenido ?? block.content ?? block.text);
    }
  }
}

export function estimateConversationTokens(messages = [], liveBlocks = []) {
  const usage = { input: 0, output: 0, tools: 0, total: 0, toolCalls: 0, estimated: true };

  for (const message of messages || []) {
    if (!message || message.role === 'system' || message.rol === 'system') continue;
    const role = message.role ?? message.rol;
    if (role === 'user') {
      addText(usage, 'input', message.content ?? message.contenido);
      continue;
    }
    if (role !== 'assistant') continue;

    const blocks = message._piTurn?.blocks ?? message.estructura?.blocks;
    if (Array.isArray(blocks)) {
      countBlocks(usage, blocks);
      continue;
    }

    if (message._via === 'pi-tool') {
      usage.toolCalls += 1;
      const visual = message._toolVisual;
      addText(usage, 'tools', visual?.output || visual?.error || message.content);
      continue;
    }

    const cloud = splitCloudToolDraft(message);
    addText(usage, 'output', cloud.text);
    if (cloud.tool) {
      usage.toolCalls += 1;
      addText(usage, 'tools', cloud.tool);
    }
  }

  countBlocks(usage, liveBlocks);
  usage.total = usage.input + usage.output + usage.tools;
  return usage;
}

export function estimatePersistedMessageTokens(role, content, structure = null) {
  const usage = estimateConversationTokens([{ role, content, estructura: structure }]);
  return usage.total;
}
