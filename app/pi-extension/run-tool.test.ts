// Run with VESPER_PI_PACKAGE_DIR pointing to the installed Pi package:
// node --experimental-strip-types pi-extension/run-tool.test.ts
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { runTool } from './run-tool.ts';

if (!process.env.VESPER_PI_PACKAGE_DIR) throw new Error('Set VESPER_PI_PACKAGE_DIR to the installed Pi package.');
const cwd = await mkdtemp(join(tmpdir(), 'vesper-pi-large-file-'));
try {
  const size = 2_500_000;
  const path = 'large-generated.txt';
  const content = 'ORIGINAL_MARKER\n' + 'x'.repeat(size) + '\nEND';
  const start = performance.now();
  const written = await runTool(cwd, { tool: 'write', requestId: 'write-1', args: { path, content } });
  assert.equal(written.isError, false, JSON.stringify(written).slice(0, 180));
  assert.equal((await stat(join(cwd, path))).size, Buffer.byteLength(content));
  const writeMs = performance.now() - start;
  const edited = await runTool(cwd, { tool: 'edit', requestId: 'edit-1', args: {
    path, edits: [{ oldText: 'ORIGINAL_MARKER', newText: 'UPDATED_MARKER' }]
  } });
  assert.equal(edited.isError, false, JSON.stringify(edited).slice(0, 200));
  assert.equal((await readFile(join(cwd, path), 'utf8')).startsWith('UPDATED_MARKER\n'), true);
  assert.equal(edited.details && Object.hasOwn(edited.details, 'diff'), false, 'The relay must not resend the whole diff');
  assert.equal(edited.details && Object.hasOwn(edited.details, 'patch'), false, 'The relay must not resend the whole patch');
  assert.ok(Buffer.byteLength(JSON.stringify(edited)) < 2_000, 'Relay result must remain compact');
  const read = await runTool(cwd, { tool: 'read', requestId: 'read-1', args: { path, limit: 1 } });
  assert.equal(read.isError, false);
  assert.ok(JSON.stringify(read.content).includes('UPDATED_MARKER'));
  console.log('VESPER_PI_1_5_LARGE_WRITE_EDIT_READ_OK', 'bytes', size, 'write_ms', writeMs.toFixed(0),
    'edit_result_bytes', Buffer.byteLength(JSON.stringify(edited)));
} finally {
  await rm(cwd, { recursive: true, force: true });
}
