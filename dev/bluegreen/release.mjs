// Build snapshots without replacing the Rust or UI used by live Vesper.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const rt = path.join(root, 'tmp', 'dev-runtime', 'bluegreen');
export const releaseDir = id => path.join(rt, 'releases', id);
export const valid = id => /^[A-Za-z0-9_-]{1,80}$/.test(id ?? '');
export function run(exe, args, cwd = root) {
  // Historical Linux/WSL blue-green deployment only. Never wake Debian from
  // a native Windows Vesper installation without an explicit developer opt-in.
  if (exe === 'wsl.exe' && process.env.VESPER_ENABLE_LINUX_WSL !== '1')
    throw Error('Legacy Linux/WSL deployment disabled; set VESPER_ENABLE_LINUX_WSL=1 explicitly');
  const r = spawnSync(exe, args, { cwd, stdio: 'inherit', windowsHide: true });
  if (r.error) throw r.error;
  if (r.status !== 0) throw Error(exe + ' failed with ' + r.status);
}
export function slot(op, id, port, mode = 'production') {
  if (!valid(id) || !Number.isInteger(port)) throw Error('Invalid slot');
  run('wsl.exe', ['-d', process.env.VESPER_WSL_DISTRO || 'Debian', '--',
    'bash', './dev/bluegreen/slot.sh', op, id, String(port), mode]);
}
export function migrations() {
  const dir = path.join(root, 'app', 'crate', 'migrations'), h = crypto.createHash('sha256');
  for (const name of fs.readdirSync(dir).filter(x => x.endsWith('.sql')).sort()) {
    h.update(name); h.update(fs.readFileSync(path.join(dir, name)));
  }
  return h.digest('hex');
}
export const manifest = id => JSON.parse(fs.readFileSync(path.join(releaseDir(id), 'manifest.json'), 'utf8'));
export function build(id, reuse = false) {
  if (!valid(id) || fs.existsSync(releaseDir(id))) throw Error('Invalid or existing immutable release');
  const stage = path.join(rt, 'staging', id);
  if (fs.existsSync(stage)) throw Error('Staging directory exists');
  fs.mkdirSync(stage, { recursive: true });
  try {
    if (!reuse) run('wsl.exe', ['-d', process.env.VESPER_WSL_DISTRO || 'Debian', '--', 'bash', '-c',
      'export PATH="$HOME/.cargo/bin:$PATH"; cd app/crate; export CARGO_TARGET_DIR=../../tmp/dev-runtime/bluegreen/cargo-target; cargo build --locked -q']);
    fs.copyFileSync(reuse ? path.join(root, 'app', 'crate', 'target', 'debug', 'vesper')
      : path.join(rt, 'cargo-target', 'debug', 'vesper'), path.join(stage, 'vesper'));
    run(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'vite.config.ts',
      '--outDir', path.join(stage, 'ui'), '--emptyOutDir'], path.join(root, 'dev'));
    fs.cpSync(path.join(root, 'app', 'pi-extension'), path.join(stage, 'pi-extension'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify({
      id, migrations: migrations(), supervised: !reuse, builtAt: new Date().toISOString(),
    }));
    fs.mkdirSync(path.dirname(releaseDir(id)), { recursive: true });
    fs.renameSync(stage, releaseDir(id));
    // The release ID is already validated above. Embed it in the WSL command:
    // passing it as bash -c $1 through wsl.exe can discard the positional arg.
    run('wsl.exe', ['-d', process.env.VESPER_WSL_DISTRO || 'Debian', '--', 'bash', '-c',
      `chmod +x "./tmp/dev-runtime/bluegreen/releases/${id}/vesper"`]);
    return releaseDir(id);
  } catch (e) { fs.rmSync(stage, { recursive: true, force: true }); throw e; }
}
