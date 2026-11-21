// tgrep server lifecycle: the tool host is the transient owner of a per-root
// tgrep server. It adopts a healthy server, otherwise cleans stale state and
// starts one. Owned servers are stopped and their serve.json removed on exit,
// so no orphan state is ever left behind.
//
// This is the only pi_tools module allowed to hold process-global state and
// timers; file-harness.mjs stays stateless.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const isAlive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

// Canonical binary: the same one every owner uses. A different version breaks the RPC.
function tgrepBin() {
  return process.env.AURORA_TGREP_BIN
    || (process.platform === 'win32'
      ? join(process.env.USERPROFILE || '', '.pi', 'agent', 'bin', 'tgrep.exe')
      : 'tgrep');
}

function servePaths(root) {
  return { json: join(root, '.tgrep', 'serve.json'), lock: join(root, '.tgrep', 'serve.lock') };
}

function readServe(root) {
  try {
    const { pid, port } = JSON.parse(readFileSync(servePaths(root).json, 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(port)) return null;
    return { pid, port };
  } catch { return null; }
}

function cleanStale(root) {
  const serve = readServe(root);
  if (serve?.pid && isAlive(serve.pid)) {
    try { process.kill(serve.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
  const { json, lock } = servePaths(root);
  rmSync(json, { force: true });
  rmSync(lock, { force: true });
}

// Servers this process started: root -> pid.
const owned = new Map();
let registered = false;

export function registerCleanup() {
  if (registered) return;
  registered = true;
  const onExit = () => {
    for (const [root, pid] of owned) {
      try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
      // Remove the state only when we still own it; a successor may have adopted.
      if (readServe(root)?.pid === pid) {
        const { json, lock } = servePaths(root);
        rmSync(json, { force: true });
        rmSync(lock, { force: true });
      }
    }
  };
  process.on('exit', onExit);
  process.on('SIGINT', () => { onExit(); process.exit(130); });
  process.on('SIGTERM', () => { onExit(); process.exit(143); });
}

/**
 * Ensure a healthy tgrep server for this root. Returns true when searches can
 * go through the server (adopted or freshly started), false when they must
 * fall back to ripgrep (no index, or the server could not start).
 */
export async function ensureTgrepServer(root) {
  if (!existsSync(join(root, '.tgrep', 'index.bin'))) return false;
  registerCleanup();

  // Adopt a healthy existing server (another owner may run one).
  const existing = readServe(root);
  if (existing && isAlive(existing.pid)) return true;

  cleanStale(root);
  let child;
  try {
    child = spawn(tgrepBin(), ['serve'], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
  } catch { return false; }

  // Wait until our pid is the recorded, live owner.
  for (let i = 0; i < 20; i++) {
    await sleep(400);
    const serve = readServe(root);
    if (serve?.pid === child.pid && isAlive(serve.pid)) {
      owned.set(root, serve.pid);
      return true;
    }
    if (serve?.pid && serve.pid !== child.pid && isAlive(serve.pid)) {
      // A racing owner won; drop our orphan and adopt theirs.
      try { process.kill(child.pid, 'SIGKILL'); } catch { /* already gone */ }
      return true;
    }
  }
  try { process.kill(child.pid, 'SIGKILL'); } catch { /* already gone */ }
  cleanStale(root);
  return false;
}
