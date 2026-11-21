// Bounded filesystem exploration; no process-global mutable state or timers.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ensureTgrepServer } from './tgrep-server.mjs';

const HEAVY_DIRS = ['.git', 'node_modules', 'dist', 'build', '.next', 'coverage'];
const HEAVY_FILES = ['*.min.js', '*.map', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'Cargo.lock', 'poetry.lock', 'uv.lock'];
const MAX_OUTPUT_BYTES = 12_000;
const posix = value => String(value).replaceAll('\\', '/');
const normalizeLF = value => String(value).replace(/\r\n/g, '\n');

function explicitExclusion(pattern, exclusion) {
  // A literal path component (or a suffix glob such as *.map) is intentional.
  const parts = posix(pattern || '').split('/');
  return exclusion.startsWith('*.')
    ? parts.some(part => part.endsWith(exclusion.slice(1)))
    : parts.includes(exclusion);
}

export function searchGlobs(root, pattern = '', includeIgnored = false) {
  if (includeIgnored) return [];
  return [...HEAVY_DIRS, ...HEAVY_FILES]
    .filter(item => !explicitExclusion(root, item) && !explicitExclusion(pattern, item))
    .map(item => `!${item}`);
}

export function numberedContext(source, startLine, radius = 5) {
  const lines = normalizeLF(source).split('\n');
  const start = Math.max(0, startLine - 1 - radius);
  const end = Math.min(lines.length, startLine + radius);
  return lines.slice(start, end).map((line, index) =>
    `${start + index + 1}: ${line.length > 500 ? `${line.slice(0, 500)}… [line truncated]` : line}`
  ).join('\n').slice(0, 6500);
}

export function nearestContext(source, oldText) {
  const lines = normalizeLF(source).split('\n');
  const anchors = normalizeLF(oldText).split('\n').map(line => line.trim()).filter(Boolean).slice(0, 4);
  let best = 0;
  let score = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    let candidate = 0;
    for (const anchor of anchors) {
      if (line === anchor) candidate += 100;
      else if (line.includes(anchor) || anchor.includes(line) && line) candidate += 30;
      else candidate += anchor.split(/\W+/).filter(word => word.length > 2 && line.includes(word)).length;
    }
    if (candidate > score) { score = candidate; best = i; }
  }
  return numberedContext(source, best + 1);
}

export async function withEditFeedback(tool, callId, args, signal, onUpdate, resolvePath) {
  const absolutePath = resolvePath(args.path);
  let result;
  try {
    result = await tool.execute(callId, args, signal, onUpdate);
  } catch (error) {
    if (signal?.aborted) throw error;
    // Errors are diagnostic only: fuzzy anchors NEVER modify a file.
    if (/could not find|not found|occurrences|unique/i.test(String(error?.message))) {
      try {
        const source = await readFile(absolutePath, 'utf8');
        error.message += `\nCurrent source in ${posix(absolutePath)} (numbered, not automatically applied):\n${nearestContext(source, args.edits?.[0]?.oldText || '')}`;
      } catch { /* Preserve the original error if the file was removed. */ }
    }
    throw error;
  }
  if (signal?.aborted) return result; // A completed mutation must not be reported as unperformed.
  try {
    const source = await readFile(absolutePath, 'utf8');
    const line = result.details?.firstChangedLine || 1;
    return {
      ...result,
      content: [...(result.content || []), { type: 'text', text: `${posix(absolutePath)}\n${numberedContext(source, line)}` }],
      details: { ...(result.details || {}), path: posix(absolutePath) },
    };
  } catch { return result; }
}

function budgetCollector() {
  const lines = [];
  let bytes = 0;
  let truncated = false;
  return {
    add(line) {
      const size = Buffer.byteLength(line, 'utf8') + 1;
      if (bytes + size > MAX_OUTPUT_BYTES) { truncated = true; return false; }
      lines.push(line); bytes += size; return true;
    },
    result(empty, limited = false) {
      return { content: [{ type: 'text', text: (lines.join('\n') || empty)
        + (truncated || limited ? '\n[Output limit reached; narrow path/pattern or increase limit.]' : '') }],
        details: { truncated: truncated || limited } };
    },
  };
}

export function installSearchTools(tools, { ensureTool, resolvePath }) {
  for (const name of ['grep', 'find', 'ls']) {
    const tool = tools.get(name);
    tool.parameters = { ...tool.parameters, properties: { ...tool.parameters.properties,
      includeIgnored: { type: 'boolean', description: 'Include generated/dependency files and ignored files. Explicit paths/globs already allow named heavy targets.' },
    } };
    tool.execute = async (_id, args, signal) => {
      if (signal?.aborted) throw new Error('Operation aborted');
      const root = resolvePath(args.path || '.');
      const rootStat = await stat(root);
      const limit = args.limit ?? (name === 'ls' ? 500 : name === 'find' ? 1000 : 100);
      if (!Number.isInteger(limit) || limit < 1) throw new Error('limit must be a positive integer');
      const pattern = name === 'find' ? args.pattern : args.glob;
      const excludes = searchGlobs(root, pattern, args.includeIgnored);
      const collector = budgetCollector();
      if (name === 'ls') {
        if (!rootStat.isDirectory()) throw new Error(`Not a directory: ${root}`);
        const entries = await readdir(root, { withFileTypes: true });
        entries.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
        let count = 0;
        let limited = false;
        for (const entry of entries) {
          if (signal?.aborted) throw new Error('Operation aborted');
          const excluded = excludes.some(glob => {
            const value = glob.slice(1);
            return value.startsWith('*.') ? entry.name.endsWith(value.slice(1)) : entry.name === value;
          });
          if (excluded) continue;
          if (count++ >= limit || !collector.add(entry.name + (entry.isDirectory() ? '/' : ''))) { limited = true; break; }
        }
        return collector.result('(empty directory)', limited);
      }
      // tgrep wins with a usable index at this exact root, backed by a healthy
      // server (adopted or started by this host; stale state is cleaned first).
      // Subdirectory/file queries and ignore-bypassing scans go straight to rg.
      const indexed = name === 'grep' && rootStat.isDirectory() && !args.includeIgnored
        && excludes.length === HEAVY_DIRS.length + HEAVY_FILES.length
        && await ensureTgrepServer(root);
      const searchBin = indexed
        ? (process.env.AURORA_TGREP_BIN || (process.platform === 'win32'
          ? join(process.env.USERPROFILE, '.pi', 'agent', 'bin', 'tgrep.exe') : 'tgrep'))
        : await ensureTool('rg');
      if (!searchBin) throw new Error('ripgrep is unavailable');
      if (signal?.aborted) throw new Error('Operation aborted');
      const argv = ['--no-config', '--hidden', '--color=never', '--no-require-git'];
      if (args.includeIgnored || excludes.length < HEAVY_DIRS.length + HEAVY_FILES.length) argv.push('--no-ignore');
      if (pattern) argv.push('--glob', pattern);
      for (const glob of excludes) argv.push('--glob', glob);
      if (name === 'find') argv.push('--files', '--', root);
      else {
        const context = args.context ?? 2;
        if (!Number.isInteger(context) || context < 0 || context > 50) throw new Error('context must be an integer between 0 and 50');
        argv.push('--json', '--line-number', '--max-columns=500', '--max-columns-preview', '--context', String(context));
        if (args.ignoreCase) argv.push('--ignore-case');
        if (args.literal) argv.push('--fixed-strings');
        argv.push('--', args.pattern, root);
      }
      return await new Promise((resolve, reject) => {
        const child = spawn(searchBin, argv, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        const reader = createInterface({ input: child.stdout });
        let count = 0, stopped = false, aborted = false, stderr = '';
        const stop = () => { stopped = true; if (!child.killed) child.kill(); };
        const abort = () => { aborted = true; stop(); };
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
        child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-4096); });
        reader.on('line', line => {
          if (stopped) return;
          if (name === 'find') {
            if (!collector.add(posix(line)) || ++count >= limit) stop();
            return;
          }
          let event;
          try { event = JSON.parse(line); } catch { return; }
          if (!['match', 'context'].includes(event.type)) return;
          const data = event.data;
          if (!data?.path?.text || !Number.isInteger(data.line_number)) return;
          const text = String(data.lines?.text || '').replace(/\r?\n$/, '');
          const suffix = text.length > 500 ? `${text.slice(0, 500)}… [line truncated]` : text;
          if (!collector.add(`${posix(data.path.text)}:${data.line_number}: ${suffix}`)) stop();
          if (event.type === 'match' && ++count >= limit) stop();
        });
        const cleanup = () => { reader.close(); signal?.removeEventListener('abort', abort); };
        child.on('error', error => { cleanup(); reject(error); });
        // Wait for close, not exit: all output streams must have drained.
        child.on('close', code => {
          cleanup();
          if (aborted) reject(new Error('Operation aborted'));
          else if (!stopped && code !== 0 && code !== 1) reject(new Error(stderr || `ripgrep exited ${code}`));
          else resolve(collector.result(name === 'find' ? 'No files found matching pattern' : 'No matches found', stopped));
        });
      });
    };
  }
}
