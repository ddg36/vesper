import process from 'process';
import { spawn as spawnPty } from 'node-pty';

// Worker PTY de Aurora para Windows. El servidor WebSocket vive en Litestar
// (/terminal/ws sobre 7779). Este proceso es únicamente un hijo de Aurora y
// habla JSON-lines por stdin/stdout; no abre puertos ni named pipes propios.
const spec = JSON.parse(process.env.AURORA_PTY_SPEC || '{}');
if (!spec.id) throw new Error('AURORA_PTY_SPEC.id required');

const shell = spec.shell || process.env.COMSPEC || 'cmd.exe';
let cols = Number.isInteger(spec.cols) ? spec.cols : 80;
let rows = Number.isInteger(spec.rows) ? spec.rows : 24;
const createdAt = spec.createdAt || Date.now();
let closing = false;
let pending = '';

const pty = spawnPty(shell, [], {
  name: 'aurora-terminal',
  cols,
  rows,
  cwd: spec.cwd || process.cwd(),
  env: {
    ...process.env,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    AURORA_TERMINAL_SESSION_ID: spec.id,
  },
});

function emit(message) {
  try { process.stdout.write(`${JSON.stringify(message)}\n`); } catch (_) {}
}

function snapshot() {
  return {
    version: 2,
    id: spec.id,
    workerPid: process.pid,
    transport: 'stdio',
    name: spec.name || `terminal-${spec.id.slice(0, 6)}`,
    mission: spec.mission || '',
    cwd: spec.cwd || process.cwd(),
    cols,
    rows,
    createdAt,
  };
}

function shutdown() {
  if (closing) return;
  closing = true;
  try { pty.kill(); } catch (_) {}
}

pty.onData(data => {
  emit({ type: 'output', sessionId: spec.id, data });
});

pty.onExit(({ exitCode, signal }) => {
  emit({ type: 'exit', sessionId: spec.id, exitCode, signal });
  setTimeout(() => process.exit(0), 10).unref?.();
});

process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  pending += chunk;
  let index;
  while ((index = pending.indexOf('\n')) >= 0) {
    const line = pending.slice(0, index).trim();
    pending = pending.slice(index + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch (_) { continue; }
    if (msg.type === 'input') {
      try { pty.write(String(msg.data || '')); } catch (_) {}
    } else if (msg.type === 'resize') {
      if (Number.isInteger(msg.cols)) cols = msg.cols;
      if (Number.isInteger(msg.rows)) rows = msg.rows;
      try { pty.resize(cols, rows); } catch (_) {}
    } else if (msg.type === 'close') {
      shutdown();
    } else if (msg.type === 'ping') {
      emit({ type: 'pong', sessionId: spec.id, at: Date.now() });
    }
  }
});

// Si Aurora muere/cierra el pipe, el worker y su PTY terminan también.
process.stdin.on('end', shutdown);
process.stdin.on('close', shutdown);
process.stdin.on('error', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

emit({ type: 'ready', session: snapshot(), output: '' });

if (spec.initialCommand) {
  setTimeout(() => {
    try { pty.write(`${String(spec.initialCommand)}\r`); } catch (_) {}
  }, 80).unref?.();
}
