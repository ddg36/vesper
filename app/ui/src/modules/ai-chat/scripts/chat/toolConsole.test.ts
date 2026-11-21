// node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/toolConsole.test.ts
import assert from 'node:assert/strict';
import { toolConsole } from './toolConsole.ts';

const call = (name: string, args: any, output = '', status = 'done', details?: any) => toolConsole({ name, args, status, output, details }, {});
const bash = (command: string) => call('bash', { command })!;

// bash: Pi's exit line becomes the exit code, out of the text; a clean run is exit 0.
const failed = call('bash', { command: 'make' }, 'boom\n\nCommand exited with code 2', 'error')!;
assert.deepEqual([failed.output, failed.exitCode], ['boom', 2]);
assert.equal(call('bash', { command: 'ls' }, 'a')!.exitCode, 0);
assert.equal(call('bash', { command: 'sleep 9' }, '', 'running')!.exitCode, undefined);
assert.deepEqual([bash('ls -la').family, bash('ls -la').variant], ['bash', 'block']);
// git: a powerline, the folder (cd or -C) then the subcommand.
assert.deepEqual(bash('cd vesper && git status --short').context, ['vesper', '⎇ status']);
assert.deepEqual([bash('git -C ui log -3').variant, bash('git -C ui log -3').context], ['powerline', ['ui', '⎇ log']]);
assert.equal(bash('echo git status').family, 'bash');
// By program: containers a blue powerline, ssh an amber CRT, builds a window titled with the command.
assert.deepEqual([bash('docker compose up').family, bash('docker compose up').tint, bash('docker compose up').context], ['docker', '#1d63ed', ['docker', 'compose']]);
assert.deepEqual([bash('ssh pi@box uptime').variant, bash('ssh pi@box uptime').tint], ['retro', '#ffb000']);
assert.deepEqual([bash('cd crate && cargo build').variant, bash('cd crate && cargo build').title], ['window', 'cargo build — crate']);
assert.equal(bash('make -C dev check').title, 'make check — dev');
// read: the command that prints those lines; the file's language colors it.
assert.equal(call('read', { path: 'a/b.ts', offset: 10, limit: 5 })!.command, "sed -n '10,14p' a/b.ts");
assert.equal(call('read', { path: 'my notes.md' })!.command, "cat 'my notes.md'");
assert.equal(call('read', { path: 'Makefile' })!.outputLang, undefined);
// edit: a window on the diff once there is one; before, its own view.
assert.equal(call('edit', { path: 'x.ts' }, '', 'running'), null);
assert.equal(call('edit', { path: 'x.ts' }, '', 'done', { diff: '+ a' })!.outputLang, 'diff');
// write: a heredoc in the file's folder.
const write = call('write', { path: 'ui/hello.ts', content: 'x' })!;
assert.deepEqual([write.variant, write.context, write.command, write.output], ['zsh', ['ui'], "cat > hello.ts << 'EOF'", 'x']);
// searches: the phosphor CRT.
assert.equal(call('grep', { pattern: "it's", path: 'src', ignoreCase: true })!.command, "grep -rni 'it'\\''s' src");
assert.equal(call('vesper_web_search', { query: 'x' }), null);
// The person's look for a family wins over its own.
assert.equal(toolConsole({ name: 'bash', args: { command: 'git log' }, status: 'done', output: '' }, { git: 'retro' })!.variant, 'retro');
// The time, once both ends are known.
assert.equal(toolConsole({ name: 'ls', args: {}, status: 'done', output: '', startedAt: 1000, endedAt: 1420 }, {})!.duration, 420);
assert.equal(toolConsole({ name: 'ls', args: {}, status: 'running', output: '', startedAt: 1000 }, {})!.duration, undefined);
console.log('toolConsole ok');
