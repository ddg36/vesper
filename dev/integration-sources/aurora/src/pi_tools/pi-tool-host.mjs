// Runtime persistente de las tools OFICIALES de pi.
// Protocolo privado JSONL por stdin/stdout. No crea AgentSession, RPC ni LLM.

import readline from 'node:readline';
import { existsSync, statSync, appendFileSync, readFileSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { AsyncLocalStorage } from 'node:async_hooks';
import { installSearchTools, nearestContext, numberedContext, withEditFeedback } from './file-harness.mjs';

const PKG = '@earendil-works/pi-coding-agent';
const PKG_ENTRY = `${PKG}/dist/core/sdk.js`;

let cachedBash = null;

// Propaga qué sesión (owner.instancia, el UUID que cliente.js genera una
// vez por pane) está detrás del bash en curso, sin tocar la firma de
// ops.exec() que impone bash.js de pi. AsyncLocalStorage evita que dos
// bash concurrentes de sesiones distintas se pisen la sessionKey — cada
// cadena async tiene su propio store, no hay una variable global compartida.
const sessionContext = new AsyncLocalStorage();

// Comandos que el modelo lanzó y que, pasado un umbral corto, seguían
// corriendo — en vez de tenerlo bloqueado indefinidamente (o matarlo con un
// timeout duro y perder lo que estaba haciendo a propósito, ej. un server),
// se promueven acá: el modelo recupera el control YA, y puede consultarlos o
// matarlos con los métodos process_status/process_output/process_kill.
// Confirmado en vivo (sesión real): sin esto, `llama-server.exe &` deja un
// proceso huérfano que Aurora nunca vuelve a ver ni puede apagar.
// Without its own timeout, a command still running after this moves to the
// background (it keeps running; aurora.process.* reads / stops it).
const SOFT_BACKGROUND_MS = 120_000;
// A command given its own timeout (seconds) holds the call until it ends or
// that timeout kills it, up to this ceiling (under the extension's 16 min).
const SOFT_BACKGROUND_MAX_MS = 15 * 60_000;
const BG_OUTPUT_MAX_CHARS = 200_000;
const BG_MAX_FINISHED_TASKS = 30;
const BG_FINISHED_TTL_MS = 5 * 60_000;
const backgroundTasks = new Map(); // taskId -> task
const sessionTasks = new Map();    // sessionKey -> Set<taskId>
// Durable snapshots permit cross-session lookup. Running jobs whose host died are
// explicitly marked interrupted; the child process is not claimed as recovered.
const bgStatePath = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'user', 'bg-tasks.jsonl');
function persistBgTask(task) {
  try {
    mkdirSync(dirname(bgStatePath), { recursive: true });
    appendFileSync(bgStatePath, JSON.stringify({ ...task, output: task.output.slice(-BG_OUTPUT_MAX_CHARS) }) + '\n');
  } catch (error) { process.stderr.write(`Background task persistence failed: ${error.message}\n`); }
}
function restoreBgTasks() {
  if (!existsSync(bgStatePath)) return;
  const latest = new Map();
  for (const line of readFileSync(bgStatePath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { const task = JSON.parse(line); if (task.taskId) latest.set(task.taskId, task); } catch { /* ignore incomplete final write */ }
  }
  for (const task of latest.values()) {
    if (task.status === 'running') {
      task.status = 'interrupted'; task.finishedAt = Date.now(); task.exitCode = null;
      persistBgTask(task);
    }
    backgroundTasks.set(task.taskId, task);
    if (!sessionTasks.has(task.sessionKey)) sessionTasks.set(task.sessionKey, new Set());
    sessionTasks.get(task.sessionKey).add(task.taskId);
  }
}
restoreBgTasks();

function pruneFinishedBackgroundTasks() {
  const finished = [...backgroundTasks.values()]
    .filter(task => task.status !== 'running')
    .sort((a, b) => (a.finishedAt || 0) - (b.finishedAt || 0));
  while (finished.length && (finished.length > BG_MAX_FINISHED_TASKS
    || Date.now() - finished[0].finishedAt >= BG_FINISHED_TTL_MS)) {
    const oldest = finished.shift();
    backgroundTasks.delete(oldest.taskId);
    sessionTasks.get(oldest.sessionKey)?.delete(oldest.taskId);
    if (sessionTasks.get(oldest.sessionKey)?.size === 0) sessionTasks.delete(oldest.sessionKey);
  }
}
const backgroundReaper = setInterval(pruneFinishedBackgroundTasks, 30_000);
backgroundReaper.unref();

function registerBackgroundTask({ sessionKey, command, child, initialOutput }) {
  const taskId = `bg_${randomUUID()}`;
  const task = {
    taskId, sessionKey: sessionKey || 'anon', command: String(command || '').slice(0, 2000),
    pid: child.pid, status: 'running', exitCode: null, output: String(initialOutput || '').slice(-BG_OUTPUT_MAX_CHARS),
    truncated: false, startedAt: Date.now(), finishedAt: null,
  };
  backgroundTasks.set(taskId, task);
  if (!sessionTasks.has(task.sessionKey)) sessionTasks.set(task.sessionKey, new Set());
  sessionTasks.get(task.sessionKey).add(taskId);
  persistBgTask(task);
  pruneFinishedBackgroundTasks();
  return taskId;
}

function appendBackgroundOutput(taskId, chunk) {
  const task = backgroundTasks.get(taskId);
  if (!task) return;
  task.output += chunk.toString('utf8');
  if (task.output.length > BG_OUTPUT_MAX_CHARS) {
    task.output = task.output.slice(task.output.length - BG_OUTPUT_MAX_CHARS);
    task.truncated = true;
  }
}

function finishBackgroundTask(taskId, exitCode) {
  const task = backgroundTasks.get(taskId);
  if (!task || task.status !== 'running') return;
  task.status = 'finished';
  task.exitCode = exitCode;
  task.finishedAt = Date.now();
  persistBgTask(task);
  send({ event: 'bg_finished', task: { ...publicBackgroundTask(task), sessionKey: task.sessionKey } });
  pruneFinishedBackgroundTasks();
}

async function killBackgroundTask(task) {
  if (task.status === 'running') await killProcessTree(task.pid);
  task.status = 'killed';
  task.finishedAt = Date.now();
  persistBgTask(task);
}

function publicBackgroundTask(task) {
  return {
    taskId: task.taskId, command: task.command, status: task.status,
    exitCode: task.exitCode, pid: task.pid,
    startedAt: task.startedAt, finishedAt: task.finishedAt,
    elapsedMs: (task.finishedAt || Date.now()) - task.startedAt,
  };
}

// A detached Python supervisor owns every explicit bg job and writes its result
// and completion event transactionally to SQLite. The Pi host never owns it.
function callDurableBackgroundApi(message) {
  const python = process.env.AURORA_BG_PYTHON || (
    process.platform === 'win32'
      ? join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.venv-windows', 'Scripts', 'python.exe')
      : 'python3'
  );
  const helper = join(dirname(fileURLToPath(import.meta.url)), 'bg_jobs.py');
  return new Promise((resolve, reject) => {
    const child = spawn(python, [helper, 'api'], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err); else resolve(value);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error('bg API timed out after 8s'));
    }, 8000);
    child.stdout.on('data', data => {
      stdout += data.toString('utf8');
      if (stdout.length > 1024 * 1024) {
        child.kill();
        finish(new Error('bg API response exceeded 1MB'));
      }
    });
    child.stderr.on('data', data => { stderr += data.toString('utf8').slice(-4000); });
    child.on('error', error => finish(error));
    child.on('close', () => {
      try {
        const result = JSON.parse(stdout);
        if (!result.ok) throw new Error(result.error || 'bg API failed');
        finish(null, result.result);
      } catch (error) {
        finish(new Error(error.message + (stdout ? '' : ': ' + stderr.slice(-400))));
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(message));
  });
}

function resolveBash() {
  if (cachedBash) return cachedBash;
  const isWin = process.platform === 'win32';
  const candidates = [
    process.env.AURORA_PI_BASH,
    !isWin && process.env.SHELL,
    !isWin && '/bin/bash',
    !isWin && '/usr/bin/bash',
    isWin && process.env.ProgramFiles && join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe'),
    isWin && process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Git', 'bin', 'bash.exe'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      cachedBash = candidate;
      return candidate;
    }
  }
  if (isWin) {
    try {
      const found = execFileSync('where.exe', ['bash.exe'], {
        timeout: 5000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).toString().trim().split(/\r?\n/).find(existsSync);
      if (found) {
        cachedBash = found;
        return found;
      }
    } catch {}
  }
  throw new Error(
    isWin
      ? 'Bash no encontrado en Windows. Instalá Git for Windows o configurá AURORA_PI_BASH.'
      : 'Bash no encontrado. Instalá bash o configurá AURORA_PI_BASH.',
  );
}

// Recorre el árbol de procesos por WMI (ParentProcessId) para matar todo lo
// que un bash haya generado, no solo el shell de arriba. Límite conocido y
// confirmado en vivo: MSYS2/Git Bash resuelve un binario externo POSIX (ej.
// coreutils como `sleep`) a través de un proceso intermedio que se muere
// solo, casi instantáneo — ningún polling práctico (probado cada 1.5s
// durante 20s+) llega a verlo vivo, así que ese caso puntual puede dejar un
// nieto huérfano sin vínculo recuperable. Los ejecutables nativos de Windows
// (el caso real que motivó esto: `llama-server.exe`, lanzado con `&`) no
// tienen ese problema — su padre queda bash.exe de forma estable, y este
// snapshot los mata correctamente.
function queryDescendantPids(rootPids) {
  return new Promise(resolve => {
    const roots = rootPids.map(Number).join(',');
    const script = `
      $ErrorActionPreference = 'SilentlyContinue'
      $all = Get-CimInstance Win32_Process
      $toKill = [System.Collections.Generic.HashSet[int]]::new()
      $frontier = @(${roots})
      foreach ($r in $frontier) { [void]$toKill.Add($r) }
      while ($frontier.Count -gt 0) {
        $children = $all | Where-Object { $frontier -contains $_.ParentProcessId } | Select-Object -ExpandProperty ProcessId
        $new = @($children | Where-Object { -not $toKill.Contains($_) })
        foreach ($c in $new) { [void]$toKill.Add($c) }
        $frontier = $new
      }
      ($toKill | ForEach-Object { $_ }) -join ','
    `;
    try {
      const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
      });
      let out = '';
      p.stdout.on('data', chunk => { out += chunk; });
      let settled = false;
      let timer;
      const finish = value => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      p.once('close', () => finish(out.trim().split(',').map(Number).filter(pid => Number.isInteger(pid) && pid > 0)));
      p.once('error', () => finish([]));
      timer = setTimeout(() => {
        p.kill();
        p.stdout?.destroy();
        finish([]);
      }, 4000);
    } catch {
      resolve([]);
    }
  });
}

function killPidList(pids) {
  const list = [...new Set(pids.filter(Number.isInteger))];
  if (!list.length) return Promise.resolve();
  return new Promise(finish => {
    const script = `foreach ($p in @(${list.join(',')})) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }`;
    try {
      const killer = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true, stdio: 'ignore',
      });
      let done = false;
      let timer;
      const settle = () => { if (!done) { done = true; clearTimeout(timer); finish(); } };
      killer.once('close', settle);
      killer.once('error', settle);
      timer = setTimeout(() => { killer.kill(); settle(); }, 5000);
    } catch {
      finish();
    }
  });
}

function killPosixProcessGroup(pid) {
  const pgid = Number(pid);
  if (!Number.isInteger(pgid) || pgid <= 1) return Promise.resolve();
  // El bash POSIX se lanza como líder de un process-group propio (detached).
  // Así un stop de turno mata shell + hijos + nietos, no sólo el wrapper.
  try { process.kill(-pgid, 'SIGKILL'); } catch (error) {
    if (error?.code !== 'ESRCH') throw error;
  }
  return Promise.resolve();
}

async function killProcessTree(pid) {
  if (process.platform !== 'win32') return killPosixProcessGroup(pid);
  const pids = await queryDescendantPids([Number(pid)]);
  await killPidList(pids.length ? pids : [Number(pid)]);
}

function createStdinBashOperations() {
  return {
    exec(command, workingDirectory, { onData, signal, timeout, env }) {
      if (signal?.aborted) return Promise.reject(new Error('aborted'));
      const { sessionKey } = sessionContext.getStore() || {};
      return new Promise((resolve, reject) => {
        const child = spawn(resolveBash(), ['-s'], {
          cwd: workingDirectory,
          env: {
            ...env,
            // En Windows Python hereda una consola no interactiva de Git Bash.
            // En POSIX estas variables son inocuas y mantienen stdout/stderr
            // consistentemente UTF-8 en ambos hosts.
            PYTHONUTF8: env?.PYTHONUTF8 || '1',
            PYTHONIOENCODING: env?.PYTHONIOENCODING || 'utf-8',
          },
          // En POSIX crea un process-group nuevo cuyo PGID coincide con child.pid;
          // killProcessTree puede entonces matar el árbol completo al abortar.
          detached: process.platform !== 'win32',
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        let settled = false;
        let timedOut = false;
        let aborted = false;
        let promoted = false;
        let promotedTaskId = null;
        let timeoutHandle;
        let softHandle;

        const finish = (callback, value) => {
          if (settled) return;
          settled = true;
          if (timeoutHandle) clearTimeout(timeoutHandle);
          if (softHandle) clearTimeout(softHandle);
          if (signal) signal.removeEventListener('abort', onAbort);
          callback(value);
        };
        const stopTree = () => killProcessTree(child.pid);
        const onAbort = () => {
          aborted = true;
          if (promotedTaskId) {
            const task = backgroundTasks.get(promotedTaskId);
            if (task) killBackgroundTask(task);
          } else {
            stopTree();
          }
        };

        const onChunk = chunk => {
          if (promoted) appendBackgroundOutput(promotedTaskId, chunk);
          else onData(chunk);
        };
        child.stdout?.on('data', onChunk);
        child.stderr?.on('data', onChunk);
        // Si el proceso termina mientras Node aún vacía un script grande, el
        // cierre de la tubería se refleja en el exit code; no debe tumbar el host.
        child.stdin?.on('error', () => {});
        child.on('error', error => {
          if (promoted) return;
          finish(reject, error);
        });
        child.on('close', exitCode => {
          if (promoted) { finishBackgroundTask(promotedTaskId, exitCode); return; }
          if (aborted || signal?.aborted) return finish(reject, new Error('aborted'));
          if (timedOut) return finish(reject, new Error(`timeout:${timeout}`));
          return finish(resolve, { exitCode });
        });

        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        if (timeout !== undefined) {
          timeoutHandle = setTimeout(() => {
            if (promoted) return;
            timedOut = true;
            stopTree();
          }, timeout * 1000);
        }
        // Umbral corto e independiente del timeout duro: pasado este punto no
        // tiene sentido seguir bloqueando al modelo esperando — si todavía no
        // terminó, probablemente sea un server/proceso de larga duración (o
        // simplemente lento). Se promueve a background en vez de colgar la
        // tool call hasta el timeout duro (150-900s) o dejarlo huérfano.
        const softMs = timeout !== undefined ? SOFT_BACKGROUND_MAX_MS : SOFT_BACKGROUND_MS;
        softHandle = setTimeout(() => {
          if (settled) return;
          const taskId = registerBackgroundTask({ sessionKey, command, child, initialOutput: '' });
          const elapsedS = Math.round(softMs / 1000);
          // pi/bash.js solo lee result.exitCode de lo que devuelve exec() —
          // cualquier otro campo se descarta. Este es el canal real que sí
          // llega al modelo: se inyecta como si fuera más output del comando,
          // ANTES de cambiar a modo background (onData, no onChunk).
          onData(Buffer.from(
            `\n\n[Aurora: this command has been running for ${elapsedS}s without finishing — it looks ` +
            `long-running (a server, a wait loop, something waiting on input). Nothing was cancelled: it ` +
            `keeps running, moved to the background as task "${taskId}". Your bash session is free again ` +
            `for other commands. Use {"tool":"aurora.process.output","args":{"task_id":"${taskId}"}} to read ` +
            `its output so far, {"tool":"aurora.process.status","args":{"task_id":"${taskId}"}} to check if ` +
            `it finished, or {"tool":"aurora.process.kill","args":{"task_id":"${taskId}"}} to stop it. If you ` +
            `meant for this to run in the background from the start, that's fine — just check on it with ` +
            `those tools instead of waiting. To keep a long command in the foreground next time, give bash ` +
            `a "timeout" in seconds (e.g. 900): the call then waits until it ends, up to 15 min.]`,
            'utf8',
          ));
          promoted = true;
          promotedTaskId = taskId;
          // 0, not null: the command did not fail, it goes on in the background
          // (Pi's bash reports a missing exit code as an error).
          finish(resolve, { exitCode: 0 });
        }, softMs);

        // Git Bash recibe como argumento de `-c` sólo ~8191 caracteres en
        // Windows. `-s` mantiene el mismo lenguaje Bash y elimina ese límite al
        // leer el script completo desde stdin (incluidos heredocs grandes).
        child.stdin.end(command, 'utf8');
      });
    },
  };
}

function findSdk() {
  // 1. Variable de entorno explícita (escape hatch para cualquier setup)
  if (process.env.AURORA_PI_SDK && existsSync(process.env.AURORA_PI_SDK))
    return process.env.AURORA_PI_SDK;

  // 2. require.resolve: Node resuelve el paquete según su propio mecanismo
  //    (respeta NODE_PATH, pnp, yarn workspaces, etc.)
  try {
    const req = createRequire(import.meta.url);
    return req.resolve(PKG_ENTRY);
  } catch {}

  // 3. Raíces globales propias de cada plataforma.
  //
  //    Unix:    <prefix>/bin/node → <prefix>/lib/node_modules/<pkg>
  //    Windows: npm instala por defecto en %APPDATA%/npm/node_modules. El
  //             ejecutable oficial vive en C:/Program Files/nodejs, así que
  //             derivar ../lib desde process.execPath apunta a una raíz Unix
  //             inexistente y deja invisible una instalación válida de Pi.
  const nodeDir = dirname(process.execPath);
  const isWin = process.platform === 'win32';
  const prefix = isWin ? nodeDir : dirname(nodeDir);
  const globalRoots = [
    process.env.NODE_PATH,
    process.env.NPM_CONFIG_PREFIX && join(
      process.env.NPM_CONFIG_PREFIX, isWin ? 'node_modules' : join('lib', 'node_modules'),
    ),
    isWin && process.env.APPDATA && join(process.env.APPDATA, 'npm', 'node_modules'),
    isWin ? join(nodeDir, 'node_modules') : join(prefix, 'lib', 'node_modules'),
  ].filter(Boolean).flatMap(value => String(value).split(process.platform === 'win32' ? ';' : ':'));
  for (const root of globalRoots) {
    const sdk = join(root, PKG, 'dist', 'core', 'sdk.js');
    if (existsSync(sdk)) return sdk;
  }

  // 3.b Instalación global de Bun (`bun add -g`). Bun NO usa <prefix>/lib/node_modules
  //     ni es visible para require.resolve de Node, porque instala en su propio árbol:
  //     $BUN_INSTALL/install/global/node_modules. Cubre tanto el caso de correr bajo
  //     bun (process.execPath = .../bun) como bajo node con el SDK instalado por Bun.
  const bunHomes = [
    process.env.BUN_INSTALL,
    process.env.HOME && join(process.env.HOME, '.bun'),
    process.env.USERPROFILE && join(process.env.USERPROFILE, '.bun'),
    dirname(dirname(process.execPath)),        // <bun_install>/bin/bun → <bun_install>
  ].filter(Boolean);
  for (const home of bunHomes) {
    const sdkViaBun = join(home, 'install', 'global', 'node_modules',
      PKG, 'dist', 'core', 'sdk.js');
    if (existsSync(sdkViaBun)) return sdkViaBun;
  }

  // 4. npm del mismo node, invocado directamente con process.execPath
  //    (evita el problema de #!/usr/bin/env node cuando node no está en PATH)
  const npmCliCandidates = [
    isWin && join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    !isWin && join(prefix, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ].filter(Boolean);
  for (const npmCli of npmCliCandidates) {
    if (!existsSync(npmCli)) continue;
    try {
      const root = execFileSync(process.execPath, [npmCli, 'root', '-g'],
        { timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
      const sdk = join(root, PKG, 'dist', 'core', 'sdk.js');
      if (existsSync(sdk)) return sdk;
    } catch {}
  }

  return null;
}

const sdkPath = findSdk();
if (!sdkPath) {
  process.stdout.write(JSON.stringify({
    fatal: true,
    error: `SDK de Pi no encontrado. Instalalo con: npm install -g ${PKG}`,
  }) + '\n');
  process.exit(2);
}

// El loader ESM dinámico de Node en Windows exige URLs file:// explícitas
// para rutas absolutas — un import(sdkPath) con "C:\..." crudo falla con
// ERR_UNSUPPORTED_ESM_URL_SCHEME (interpreta "C:" como protocolo). En Unix,
// pathToFileURL de una ruta ya absoluta es un no-op efectivo, así que esto
// no cambia nada ahí.
const sdkUrl = pathToFileURL(sdkPath);
// The persistent host only executes Pi's official tool definitions. Importing
// core/sdk.js also loads the entire agent/model runtime (slow on cold starts),
// while skills and tool discovery are only needed when explicitly requested.
const toolDefinitions = await import(new URL('./tools/index.js', sdkUrl).href);
const { resolveToCwd } = await import(new URL('./tools/path-utils.js', sdkUrl).href);
const { withFileMutationQueue } = await import(new URL('./tools/file-mutation-queue.js', sdkUrl).href);
const ensureTool = async (...args) => {
  const toolsManager = await import(new URL('../utils/tools-manager.js', sdkUrl).href);
  return toolsManager.ensureTool(...args);
};
const cwd = process.env.AURORA_PI_TOOL_CWD || process.cwd();
const factorySpecs = [
  [toolDefinitions.createReadToolDefinition, {}],
  // stdin en todas las plataformas preserva scripts multilinea/heredocs y
  // nos da control directo del subprocess para cancelar su process-group real.
  [toolDefinitions.createBashToolDefinition,
    { operations: createStdinBashOperations() }],
  [toolDefinitions.createEditToolDefinition, {}],
  [toolDefinitions.createWriteToolDefinition, {}],
  [toolDefinitions.createGrepToolDefinition, {}],
  [toolDefinitions.createFindToolDefinition, {}],
  [toolDefinitions.createLsToolDefinition, {}],
];
const tools = new Map(factorySpecs.map(([factory, options]) => {
  if (typeof factory !== 'function') throw new Error('La versión instalada de pi no exporta las siete factories requeridas.');
  const tool = factory(cwd, options);
  return [tool.name, tool];
}));
installSearchTools(tools, { ensureTool, resolvePath: value => resolveToCwd(value, cwd) });
const running = new Map();
let skillLoader = null;
let skillReload = Promise.resolve();

function send(value) {
  process.stdout.write(JSON.stringify(value) + '\n');
}

function publicSkill(skill) {
  return {
    name: String(skill?.name || ''),
    description: String(skill?.description || ''),
    location: String(skill?.filePath || ''),
    baseDir: String(skill?.baseDir || ''),
    source: skill?.sourceInfo?.source || null,
    scope: skill?.sourceInfo?.scope || null,
    origin: skill?.sourceInfo?.origin || null,
    modelInvocable: !skill?.disableModelInvocation,
  };
}

async function discoverSkills() {
  // Serializar reload: el loader conserva caches y mapas internos mutables.
  // Se recarga en cada llamada para que una skill recién instalada aparezca
  // sin reiniciar Aurora ni mantener un catálogo paralelo que se desactualice.
  const operation = skillReload.catch(() => {}).then(async () => {
    if (!skillLoader) {
      const [{ DefaultResourceLoader }, { getAgentDir }] = await Promise.all([
        import(new URL('./resource-loader.js', sdkUrl).href),
        import(new URL('../config.js', sdkUrl).href),
      ]);
      skillLoader = new DefaultResourceLoader({
        cwd,
        agentDir: getAgentDir(),
        // Sólo queremos el mismo resolvedor/configuración de Pi para skills.
        // Descubrir una skill nunca debe ejecutar extensiones ni cargar temas.
        noExtensions: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
      });
    }
    await skillLoader.reload();
    return skillLoader.getSkills();
  });
  skillReload = operation.then(() => undefined, () => undefined);
  return operation;
}

async function skillRequest(message) {
  const action = String(message.action || 'list').trim().toLowerCase();
  const { skills, diagnostics } = await discoverSkills();
  const visible = skills.map(publicSkill);
  if (action === 'list') {
    const query = String(message.query || '').trim().toLowerCase();
    const filtered = query
      ? visible.filter(skill => `${skill.name} ${skill.description}`.toLowerCase().includes(query))
      : visible;
    return { action, count: filtered.length, skills: filtered, diagnostics };
  }
  if (!['describe', 'load'].includes(action)) {
    throw new Error('action debe ser list, describe o load.');
  }
  const requested = String(message.name || '').trim();
  if (!requested) throw new Error(`name es obligatorio para action=${action}.`);
  const skill = skills.find(item => item.name === requested)
    || skills.find(item => item.name.toLowerCase() === requested.toLowerCase());
  if (!skill) throw new Error(`Skill Pi desconocida: ${requested}. Usa pi-skill action=list.`);
  const result = { action, skill: publicSkill(skill) };
  if (action === 'load') {
    // La ruta no viene del caller: sólo se lee el archivo que el loader de Pi
    // descubrió y validó. El contenido viaja como un campo JSON, nunca como XML.
    result.skill.instructions = await readFile(skill.filePath, 'utf8');
    result.skill.protocol = 'aurora-json';
  }
  return result;
}

const READ_RANGE_ALIAS_PROPERTIES = {
  line_start: {
    type: 'integer',
    minimum: 1,
    description: 'Alias de offset: primera línea a leer (1-indexed).',
  },
  line_end: {
    type: 'integer',
    minimum: 1,
    description: 'Última línea a leer, inclusiva. Se convierte a limit.',
  },
};

const EDIT_REPEAT_PROPERTIES = {
  replaceAll: {
    type: 'boolean',
    description: 'Reemplaza todas las coincidencias literales de oldText. Por defecto edit exige una coincidencia única.',
  },
  expectedReplacements: {
    type: 'integer',
    minimum: 1,
    description: 'Conteo exacto esperado. Si no coincide, edit falla sin modificar el archivo.',
  },
};

// Pi publica schemas correctos, pero sus snippets están pensados para un
// agente de terminal que ya conoce la jerarquía de tools. En un chat web,
// "bash (ls, grep, find...)" convierte Bash en el martillo universal y hace
// que el modelo transporte archivos mediante Python/heredocs. Estas reglas no
// alteran la ejecución oficial: sólo vuelven explícita la selección correcta.
const AURORA_PROMPT_SNIPPETS = {
  bash: 'Ejecutar programas, builds, tests y operaciones propias del shell',
};

const AURORA_TOOL_DESCRIPTIONS = {
  read: 'Text or images (jpg/png/gif/webp/bmp). Text capped at 2000 lines/50KB — page with offset/limit.',
  bash: 'Returns stdout/stderr, capped at 2000 lines/50KB (full output saved to a temp file). Optional timeout in seconds. Without it, a command still running after 120 s moves to the background (it keeps running; read it with aurora.process.output); with it, the call waits until the command ends (killed at that timeout), up to 15 min.',
  write: 'Creates or overwrites a file; makes parent dirs as needed.',
  edit: 'Exact replacement with CRLF/LF normalization, numbered result context and recovery context on failed matches. oldText must be unique unless replaceAll is set.',
  grep: 'Fast text search: live indexed tgrep for project roots, native rg for narrow or unindexed paths. Absolute file:line matches plus 2 context lines; generated files skipped by default. Capped at 100 matches/12KB; lines cut at 500 chars.',
  find: 'Native rg glob file search with absolute paths. Skips generated/dependency files unless explicitly targeted or includeIgnored=true. Capped at 1000 results/12KB.',
  ls: 'Sorted directory listing using one async readdir. Skips generated/dependency entries unless includeIgnored=true. Directly opening an excluded directory is allowed. Capped at 500 entries/12KB.',
};

const AURORA_PROMPT_GUIDELINES = {
  read: [
    'El límite de 50KB/2000 líneas es por página de salida, no por tamaño del archivo. Continúa con offset/limit o line_start/line_end hasta obtener el rango necesario.',
    'Para inspeccionar texto usa read; no uses Bash con cat, sed o Python como sustituto.',
  ],
  edit: [
    'Lee primero el fragmento exacto y usa edit para cambios localizados; no escribas un script Python/Bash para reemplazar texto.',
    'Formato canónico: {path, edits:[{oldText,newText}]}. Compatibilidad: también acepta old_string/new_string planos para una edición única.',
    'Si el mismo texto debe cambiar en varios lugares, usa replaceAll: true y expectedReplacements para proteger el conteo; el reemplazo es literal, no regex.',
    'Para una reescritura completa usa write, no un oldText gigantesco.',
  ],
  write: [
    'write.content no tiene el límite de salida de 50KB de read/bash: Aurora lo transporta como JSON, fuera de la línea de comandos.',
    'Para crear un archivo o reemplazarlo por completo usa write directamente, incluso con contenido grande; no uses Bash, Python, heredocs, base64 ni echo para transportar el contenido.',
  ],
  bash: [
    'Usa bash para ejecutar programas, builds, tests y operaciones que realmente requieren un shell.',
    'El campo canónico es command. Aurora también acepta cmd como alias compatible cuando un modelo usa ese nombre habitual.',
    'En Windows esta tool usa Git Bash/POSIX: escribe rutas con / (C:/ruta/archivo), no con \\; invoca powershell.exe o cmd.exe explícitamente si necesitas su sintaxis.',
    'Al invocar PowerShell desde Bash, encierra -Command entre comillas simples si contiene variables como $_ o $env:NAME; las comillas dobles harían que Bash expanda el signo $ antes que PowerShell.',
    'No uses bash para leer, crear, sobrescribir o editar archivos cuando read, write o edit expresan la operación.',
    'No uses ls, grep o find dentro de bash cuando las tools dedicadas ls, grep y find bastan.',
  ],
  grep: [
    'Usa grep para localizar texto y números de línea antes de read/edit; no ejecutes grep o Python desde bash para esta tarea.',
    'grep interpreta pattern como regex por defecto. Usa literal: true para buscar texto con paréntesis, corchetes, puntos u otros metacaracteres sin escaparlos.',
    'El campo canónico es ignoreCase; Aurora acepta ignore_case como alias compatible.',
    'El máximo canónico es limit; Aurora acepta max_results como alias compatible.',
  ],
  find: [
    'Usa find para localizar rutas por patrón; no recorras el árbol mediante Bash o Python si esta tool basta.',
  ],
  ls: [
    'Usa ls para listar directorios; no invoques ls mediante bash si esta tool basta.',
  ],
};

function publicParameters(tool) {
  const parameters = tool.parameters || {};
  if (parameters.type !== 'object') return parameters;
  if (tool.name === 'read') {
    return {
      ...parameters,
      properties: {
        ...(parameters.properties || {}),
        ...READ_RANGE_ALIAS_PROPERTIES,
      },
    };
  }
  if (tool.name === 'grep') {
    return {
      ...parameters,
      properties: {
        ...(parameters.properties || {}),
        max_results: {
          type: 'number',
          description: 'Alias compatible de limit: máximo de coincidencias a devolver.',
        },
      },
    };
  }
  if (tool.name === 'edit') {
    const edits = parameters.properties?.edits || {};
    const item = edits.items || {};
    return {
      ...parameters,
      properties: {
        ...(parameters.properties || {}),
        edits: {
          ...edits,
          items: {
            ...item,
            properties: {
              ...(item.properties || {}),
              oldText: {
                ...(item.properties?.oldText || {}),
                description: 'Texto literal exacto. Debe ser único salvo cuando replaceAll sea true.',
              },
              ...EDIT_REPEAT_PROPERTIES,
            },
          },
        },
      },
    };
  }
  return parameters;
}

function publicTool(tool) {
  const officialGuidelines = Array.isArray(tool.promptGuidelines) ? tool.promptGuidelines : [];
  const auroraGuidelines = AURORA_PROMPT_GUIDELINES[tool.name] || [];
  return {
    name: tool.name,
    label: tool.label,
    description: AURORA_TOOL_DESCRIPTIONS[tool.name] || tool.description,
    promptSnippet: AURORA_PROMPT_SNIPPETS[tool.name] || tool.promptSnippet || null,
    promptGuidelines: [...new Set([...officialGuidelines, ...auroraGuidelines])],
    parameters: publicParameters(tool),
    executionMode: tool.executionMode || null,
  };
}

function positiveLineInteger(value, path) {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`Argumentos inválidos para read: ${path} debe ser un entero mayor o igual a 1.`);
  }
  return value;
}

function aliasedLineValue(args, primary, secondary) {
  const first = args[primary];
  const second = args[secondary];
  if (first !== undefined && second !== undefined && first !== second) {
    throw new Error(`Argumentos inválidos para read: args.${primary} y args.${secondary} se contradicen.`);
  }
  return first ?? second;
}

function normalizeReadArgs(args) {
  const normalized = { ...args };
  const aliasStart = aliasedLineValue(args, 'line_start', 'start_line');
  const aliasEnd = aliasedLineValue(args, 'line_end', 'end_line');

  delete normalized.line_start;
  delete normalized.start_line;
  delete normalized.line_end;
  delete normalized.end_line;

  const canonicalOffset = normalized.offset === undefined
    ? undefined
    : positiveLineInteger(normalized.offset, 'args.offset');
  const canonicalLimit = normalized.limit === undefined
    ? undefined
    : positiveLineInteger(normalized.limit, 'args.limit');
  const start = aliasStart === undefined
    ? canonicalOffset
    : positiveLineInteger(aliasStart, 'args.line_start');

  if (canonicalOffset !== undefined && start !== undefined && canonicalOffset !== start) {
    throw new Error('Argumentos inválidos para read: args.offset y args.line_start se contradicen.');
  }
  if (start !== undefined) normalized.offset = start;

  if (aliasEnd !== undefined) {
    const end = positiveLineInteger(aliasEnd, 'args.line_end');
    const effectiveStart = start ?? 1;
    if (end < effectiveStart) {
      throw new Error('Argumentos inválidos para read: args.line_end debe ser mayor o igual a la línea inicial.');
    }
    const rangeLimit = end - effectiveStart + 1;
    if (canonicalLimit !== undefined && canonicalLimit !== rangeLimit) {
      throw new Error('Argumentos inválidos para read: args.limit y args.line_end se contradicen.');
    }
    normalized.limit = rangeLimit;
  }

  return normalized;
}

function normalizeFindArgs(args) {
  const normalized = { ...args };
  const pattern = String(normalized.pattern || '');
  // Pi documenta **/*.json como ejemplo. Su backend fd activa --full-path
  // cuando el patrón contiene '/', pero fd sobre Windows compara contra la
  // ruta absoluta con separadores nativos y ese glob devuelve cero resultados.
  // Para el caso recursivo por basename, fd ya recorre todo el search path sin
  // --full-path, así que quitar sólo el prefijo es semánticamente equivalente.
  if (process.platform === 'win32' && pattern.startsWith('**/')) {
    const basenamePattern = pattern.slice(3);
    if (basenamePattern && !basenamePattern.includes('/')) {
      normalized.pattern = basenamePattern;
    }
  }
  return normalized;
}

function normalizeGrepArgs(args) {
  const normalized = { ...args };
  const snake = normalized.ignore_case;
  const canonical = normalized.ignoreCase;
  if (canonical !== undefined && snake !== undefined && Boolean(canonical) !== Boolean(snake)) {
    throw new Error('Argumentos inválidos para grep: args.ignoreCase y args.ignore_case se contradicen.');
  }
  if (canonical === undefined && snake !== undefined) normalized.ignoreCase = Boolean(snake);
  delete normalized.ignore_case;

  const maxResults = normalized.max_results;
  const limit = normalized.limit;
  if (limit !== undefined && maxResults !== undefined && Number(limit) !== Number(maxResults)) {
    throw new Error('Argumentos inválidos para grep: args.limit y args.max_results se contradicen.');
  }
  if (limit === undefined && maxResults !== undefined) normalized.limit = Number(maxResults);
  delete normalized.max_results;
  return normalized;
}

function normalizeEditArgs(args) {
  const normalized = { ...args };
  if (Array.isArray(normalized.edits)) {
    normalized.edits = normalized.edits.map((item, index) => {
      const edit = { ...item };
      if (edit.oldText === undefined && edit.old_string !== undefined) edit.oldText = edit.old_string;
      if (edit.newText === undefined && edit.new_string !== undefined) edit.newText = edit.new_string;
      if (edit.oldText !== undefined && edit.old_string !== undefined && edit.oldText !== edit.old_string) {
        throw new Error(`Argumentos inválidos para edit: args.edits[${index}].oldText y old_string se contradicen.`);
      }
      if (edit.newText !== undefined && edit.new_string !== undefined && edit.newText !== edit.new_string) {
        throw new Error(`Argumentos inválidos para edit: args.edits[${index}].newText y new_string se contradicen.`);
      }
      delete edit.old_string; delete edit.new_string;
      return edit;
    });
    return normalized;
  }
  const oldText = normalized.oldText ?? normalized.old_string;
  const newText = normalized.newText ?? normalized.new_string;
  const hasFlatEdit = oldText !== undefined || newText !== undefined;
  if (!hasFlatEdit) return normalized;
  if (oldText === undefined || newText === undefined) {
    throw new Error('Argumentos inválidos para edit: el formato plano requiere old_string/oldText y new_string/newText.');
  }
  if (normalized.oldText !== undefined && normalized.old_string !== undefined && normalized.oldText !== normalized.old_string) {
    throw new Error('Argumentos inválidos para edit: args.oldText y args.old_string se contradicen.');
  }
  if (normalized.newText !== undefined && normalized.new_string !== undefined && normalized.newText !== normalized.new_string) {
    throw new Error('Argumentos inválidos para edit: args.newText y args.new_string se contradicen.');
  }
  normalized.edits = [{
    oldText, newText,
    ...(normalized.replaceAll === undefined ? {} : { replaceAll: normalized.replaceAll }),
    ...(normalized.expectedReplacements === undefined ? {} : { expectedReplacements: normalized.expectedReplacements }),
  }];
  for (const key of ['oldText', 'newText', 'old_string', 'new_string', 'replaceAll', 'expectedReplacements']) delete normalized[key];
  return normalized;
}

// Un heredoc necesita que el terminador viva en su propia línea. Cuando los
// saltos de línea del comando se pierden (p.ej. un renderer de chat que colapsa
// el whitespace del bloque de código), el `<<PY ... PY` queda todo en una línea
// y bash se cuelga para siempre esperando el cierre. Lo detectamos antes de
// ejecutar y devolvemos un error accionable en vez de colgar la tool.
// <<WORD como token de redirección: precedido por inicio/espacio (excluye
// <<< here-strings y un << dentro de una palabra), seguido de fin de token.
const HEREDOC_RE = /(?:^|\s)<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1(?=\s|$)/g;

function brokenHeredoc(command) {
  const s = String(command || '');
  HEREDOC_RE.lastIndex = 0;
  let match;
  while ((match = HEREDOC_RE.exec(s))) {
    const word = match[2];
    const rest = s.slice(match.index + match[0].length);
    const terminator = new RegExp(`(?:^|\\n)[ \\t]*${word}[ \\t]*(?:\\n|$)`);
    if (!terminator.test(rest)) return word;
  }
  return null;
}

function normalizeBashArgs(args) {
  const normalized = { ...args };
  const canonical = normalized.command;
  const alias = normalized.cmd;
  if (canonical !== undefined && alias !== undefined && canonical !== alias) {
    throw new Error('Argumentos inválidos para bash: args.command y args.cmd se contradicen.');
  }
  if (canonical === undefined && alias !== undefined) normalized.command = alias;
  delete normalized.cmd;
  const word = brokenHeredoc(normalized.command);
  if (word) {
    throw new Error(
      `El comando abre un heredoc (<<${word}) sin una línea que sea solo "${word}" para cerrarlo. `
      + 'Casi siempre significa que los saltos de línea del comando se perdieron y quedó todo en '
      + 'una sola línea; bash se colgaría esperando el cierre. Reescribilo sin heredoc: '
      + 'python -c "..." en una línea, o escribí el script a un archivo con la tool write y '
      + 'ejecutá python archivo.py.',
    );
  }
  return normalized;
}

function shellSingleQuote(value) {
  return `'${String(value ?? '').replace(/'/g, `'"'"'`)}'`;
}

function isSolFullReloadCommand(command) {
  const text = String(command || '');
  return /(?:^|[\\/\s])sol-debug\.py(?:\s|$)/i.test(text)
    && /(?:^|\s)--full-reload(?:\s|$)/.test(text);
}

function withSolFullReloadCallback(args, message) {
  if (!isSolFullReloadCommand(args?.command)) return args;
  const owner = message?.owner && typeof message.owner === 'object' ? message.owner : {};
  const requestId = String(message?.callId || message?.id || '').trim();
  if (!requestId) return args;

  const env = {
    AURORA_TOOL_CALLBACK: '1',
    AURORA_TOOL_REQUEST_ID: requestId,
    AURORA_TOOL_SITE: String(owner.site || '').trim(),
    AURORA_TOOL_CONVERSATION: String(owner.conversation || '').trim(),
    AURORA_TOOL_TAB_ID: owner.tabId == null ? '' : String(owner.tabId),
    AURORA_TOOL_WINDOW_ID: owner.windowId == null ? '' : String(owner.windowId),
    AURORA_TOOL_BROWSER_INSTANCE_ID: owner.browserInstanceId == null ? '' : String(owner.browserInstanceId),
  };
  const exports = Object.entries(env)
    .map(([key, value]) => `export ${key}=${shellSingleQuote(value)}`)
    .join('\n');
  return { ...args, command: `${exports}\n${args.command}` };
}

function normalizeToolArgs(toolName, args) {
  if (toolName === 'read') return normalizeReadArgs(args);
  if (toolName === 'find') return normalizeFindArgs(args);
  if (toolName === 'grep') return normalizeGrepArgs(args);
  if (toolName === 'edit') return normalizeEditArgs(args);
  if (toolName === 'bash') return normalizeBashArgs(args);
  return { ...args };
}

function usesExtendedEdit(args) {
  return Array.isArray(args?.edits) && args.edits.some(edit =>
    edit?.replaceAll !== undefined || edit?.expectedReplacements !== undefined
  );
}

function literalOccurrences(text, needle) {
  if (!needle) throw new Error('Argumentos inválidos para edit: edits[].oldText no puede estar vacío.');
  const positions = [];
  let cursor = 0;
  while (cursor <= text.length - needle.length) {
    const found = text.indexOf(needle, cursor);
    if (found < 0) break;
    positions.push(found);
    cursor = found + needle.length;
  }
  return positions;
}

async function executeExtendedEdit(callId, args, signal, onUpdate) {
  if (signal.aborted) throw new Error('aborted');
  if (!args.edits.length) throw new Error('edits must contain at least one replacement');
  const filePath = resolveToCwd(String(args.path), cwd);
  return withFileMutationQueue(filePath, async () => {
  if (signal.aborted) throw new Error('aborted');
  const raw = await readFile(filePath, 'utf8');
  const ending = raw.includes('\r\n') ? '\r\n' : '\n';
  const original = raw.replace(/\r\n/g, '\n');
  const replacements = [];

  for (let editIndex = 0; editIndex < args.edits.length; editIndex++) {
    const edit = args.edits[editIndex];
    const oldText = String(edit.oldText).replace(/\r\n/g, '\n');
    const newText = String(edit.newText).replace(/\r\n/g, '\n');
    const positions = literalOccurrences(original, oldText);
    const replaceAll = edit.replaceAll === true;
    const expected = edit.expectedReplacements;

    if (expected !== undefined && (!Number.isInteger(expected) || expected < 1)) {
      throw new Error(`Argumentos inválidos para edit: args.edits[${editIndex}].expectedReplacements debe ser un entero mayor o igual a 1.`);
    }
    if (expected !== undefined && positions.length !== expected) {
      throw new Error(
        `Conteo inseguro en ${filePath}: edits[${editIndex}] esperaba ${expected} coincidencia(s), pero encontró ${positions.length}. No se modificó el archivo.\n${nearestContext(original, oldText)}`,
      );
    }
    if (!replaceAll && positions.length !== 1) {
      throw new Error(positions.length === 0
        ? `Could not find the text in ${filePath}.\n${nearestContext(original, oldText)}`
        : `Found ${positions.length} occurrences of the text in ${filePath}. The text must be unique or use replaceAll: true.\n${nearestContext(original, oldText)}`);
    }
    if (replaceAll && positions.length === 0) {
      throw new Error(`Could not find the text in ${filePath}. No se modificó el archivo.\n${nearestContext(original, oldText)}`);
    }
    for (const start of (replaceAll ? positions : positions.slice(0, 1))) {
      replacements.push({ start, end: start + oldText.length, newText, editIndex });
    }
  }

  replacements.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let index = 1; index < replacements.length; index++) {
    if (replacements[index].start < replacements[index - 1].end) {
      throw new Error(
        `Argumentos inválidos para edit: edits[${replacements[index - 1].editIndex}] y edits[${replacements[index].editIndex}] se superponen. No se modificó el archivo.`,
      );
    }
  }

  let transformed = original;
  for (let index = replacements.length - 1; index >= 0; index--) {
    const replacement = replacements[index];
    transformed = transformed.slice(0, replacement.start) + replacement.newText + transformed.slice(replacement.end);
  }
  if (signal.aborted) throw new Error('aborted');
  // Hold the same SDK mutation queue across read/match/write. Calling write's
  // own queued execute here would deadlock; write directly inside the queue.
  await writeFile(filePath, ending === '\r\n' ? transformed.replace(/\n/g, '\r\n') : transformed, 'utf8');
  const bytes = (await stat(filePath)).size;
  const count = replacements.length;
  const firstChangedLine = original.slice(0, replacements[0].start).split('\n').length;
  return {
    content: [{
      type: 'text',
      text: `Successfully replaced ${count} occurrence${count === 1 ? '' : 's'} in ${filePath}\n${numberedContext(transformed, firstChangedLine)}`,
    }],
    details: { bytes, replacements: count, edits: args.edits.length, firstChangedLine, path: filePath },
  };
  });
}

function validateTopLevelProperties(schema = {}, value, path = 'args') {
  if (schema.type !== 'object') return null;
  const properties = schema.properties || {};
  const extra = Object.keys(value).find(key => !Object.prototype.hasOwnProperty.call(properties, key));
  return extra ? `${path}.${extra} no está permitido` : null;
}

function validateSchema(schema = {}, value, path = 'args') {
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return `${path} debe ser objeto JSON`;
    for (const key of schema.required || []) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) return `Falta ${path}.${key}`;
    }
    const properties = schema.properties || {};
    if (schema.additionalProperties === false) {
      const extra = Object.keys(value).find(key => !Object.prototype.hasOwnProperty.call(properties, key));
      if (extra) return `${path}.${extra} no está permitido`;
    }
    for (const [key, item] of Object.entries(value)) {
      if (!properties[key]) continue;
      const error = validateSchema(properties[key], item, `${path}.${key}`);
      if (error) return error;
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value)) return `${path} debe ser array`;
    for (let index = 0; index < value.length; index++) {
      const error = validateSchema(schema.items || {}, value[index], `${path}[${index}]`);
      if (error) return error;
    }
  } else if (schema.type === 'string' && typeof value !== 'string') return `${path} debe ser string`;
  else if (schema.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) return `${path} debe ser number`;
  else if (schema.type === 'integer' && !Number.isInteger(value)) return `${path} debe ser integer`;
  else if (schema.type === 'boolean' && typeof value !== 'boolean') return `${path} debe ser boolean`;
  if ((schema.type === 'number' || schema.type === 'integer') && schema.minimum !== undefined && value < schema.minimum) {
    return `${path} debe ser mayor o igual a ${schema.minimum}`;
  }
  if (schema.enum && !schema.enum.includes(value)) return `${path} debe ser uno de: ${schema.enum.join(', ')}`;
  return null;
}

// Las tools de archivo resuelven rutas con path.resolve de Node, que en Windows
// interpreta un "/" inicial como raiz de la unidad del cwd: resolve('D:/x', '/d/a/b')
// devuelve 'D:\\d\\a\\b'. Una ruta estilo Git Bash (/d/...) por tanto NO falla:
// escribe silenciosamente en un arbol paralelo equivocado. bash queda excluido
// a proposito porque ahi esa sintaxis es la correcta (Git Bash si la traduce).
const MSYS_PATH_TOOLS = new Set(['write', 'edit', 'read', 'ls', 'grep', 'find']);

function msysPathError(toolName, rawPath) {
  if (process.platform !== 'win32') return null;
  if (!MSYS_PATH_TOOLS.has(toolName)) return null;
  const match = /^\/([a-zA-Z])\/(.*)$/.exec(String(rawPath || ''));
  if (!match) return null;
  const sugerida = `${match[1].toUpperCase()}:/${match[2]}`;
  return `Ruta estilo MSYS/Git Bash no valida para ${toolName}: "${rawPath}". `
    + `Usa la forma Windows: "${sugerida}". El prefijo /${match[1]}/ solo lo traduce `
    + `Git Bash; estas tools resuelven con Node y escribirian en la unidad del cwd. `
    + `En bash si es correcto usar /${match[1]}/.`;
}

async function execute(message) {
  const tool = tools.get(message.tool);
  if (!tool) throw new Error(`Tool pi desconocida: ${message.tool}`);
  const suppliedArgs = message.args;
  if (!suppliedArgs || typeof suppliedArgs !== 'object' || Array.isArray(suppliedArgs)) throw new Error('args debe ser un objeto JSON.');
  let args = normalizeToolArgs(tool.name, suppliedArgs);
  if (tool.name === 'bash') args = withSolFullReloadCallback(args, message);
  const extendedEdit = tool.name === 'edit' && usesExtendedEdit(args);
  if (!extendedEdit && typeof tool.prepareArguments === 'function') {
    args = tool.prepareArguments(args);
  }
  const validationSchema = publicParameters(tool);
  const propertyError = validateTopLevelProperties(validationSchema, args);
  if (propertyError) throw new Error(`Argumentos inválidos para ${tool.name}: ${propertyError}.`);
  const schemaError = validateSchema(validationSchema, args);
  if (schemaError) throw new Error(`Argumentos inválidos para ${tool.name}: ${schemaError}.`);
  const pathError = msysPathError(tool.name, args.path);
  if (pathError) throw new Error(pathError);
  const controller = new AbortController();
  running.set(message.id, controller);
  const sessionKey = String(message?.owner?.instancia || message?.owner?.tabId || 'anon');
  try {
    const update = value => send({ id: message.id, event: 'update', result: value });
    const result = await sessionContext.run({ sessionKey }, () => (extendedEdit
      ? executeExtendedEdit(message.callId || message.id, args, controller.signal, update)
      : tool.name === 'edit'
        ? withEditFeedback(tool, message.callId || message.id, args, controller.signal, update, value => resolveToCwd(value, cwd))
        : tool.execute(message.callId || message.id, args, controller.signal, update)));
    if (tool.name === 'write' && Array.isArray(result?.content)) {
      // Pi upstream usa String.length y rotula esa cifra como bytes. En UTF-8
      // eso es falso para ñ/í/emoji. El archivo ya existe: stat es la fuente
      // exacta y evita engañar al LLM durante una verificación de escritura.
      const resolvedPath = resolve(cwd, String(args.path));
      const bytes = statSync(resolvedPath).size;
      // Pi ecoa args.path tal cual llego. Si el LLM mando una ruta que resolvio
      // a otro sitio, ecoarla confirma una ubicacion falsa y el error queda
      // invisible durante turnos. Mostramos siempre la ruta real en disco.
      const shownPath = resolvedPath.replace(/\\/g, '/');
      return {
        ...result,
        content: result.content.map(item => item?.type === 'text'
          ? { ...item, text: String(item.text || '')
              .replace(/(Successfully wrote )[\d,]+( bytes)/, `$1${bytes}$2`)
              .replace(/( to ).*$/, `$1${shownPath}`) }
          : item),
        details: { ...(result.details || {}), bytes, path: shownPath },
      };
    }
    return result;
  } finally {
    running.delete(message.id);
  }
}

async function handle(message) {
  const id = String(message?.id || '');
  if (!id) return send({ id, ok: false, error: 'Falta id.' });
  try {
    if (message.method === 'ping') {
      return send({ id, ok: true, result: {
        ready: true, cwd, sdkPath, tools: tools.size,
        bashTransport: 'stdin-process-group',
      } });
    }
    if (message.method === 'catalog') {
      return send({ id, ok: true, result: {
        provider: 'pi', cwd, sdkPath,
        bashTransport: 'stdin-process-group',
        tools: [...tools.values()].map(publicTool),
      } });
    }
    if (message.method === 'skills') {
      const result = await skillRequest(message);
      return send({ id, ok: true, result });
    }
    if (message.method === 'cancel') {
      const target = String(message.targetId || '');
      const controller = running.get(target);
      if (controller) controller.abort();
      return send({ id, ok: true, result: { targetId: target, cancelled: !!controller } });
    }
    if (message.method === 'execute') {
      const result = await execute(message);
      return send({ id, ok: true, result });
    }
    if (['bg_start', 'bg_list', 'process_status', 'process_output',
         'process_kill', 'process_kill_session'].includes(message.method)) {
      const result = await callDurableBackgroundApi(message);
      return send({ id, ok: true, result });
    }
    throw new Error(`Método desconocido: ${message.method}`);
  } catch (error) {
    return send({ id, ok: false, error: error?.message || String(error), name: error?.name || 'Error' });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  let message;
  try { message = JSON.parse(line); }
  catch (error) { send({ id: '', ok: false, error: `JSONL inválido: ${error.message}` }); return; }
  void handle(message);
});
rl.on('close', () => {
  for (const controller of running.values()) controller.abort();
  process.exit(0);
});

send({
  event: 'ready', ready: true, cwd, sdkPath, tools: tools.size,
  bashTransport: 'stdin-process-group',
});
