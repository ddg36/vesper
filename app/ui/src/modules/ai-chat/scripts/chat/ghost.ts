// Ghost tests (crate …/chat/ghost.rs): which edits have just finished and
// should run their file's tests. Only runs seen live (`transcript.tools`),
// each once: opening an old chat runs nothing.

const CHANGES_FILES = new Set(['edit', 'write']);

export function finishedEdits(tools: Record<string, { name: string; args: unknown; status: string }>, seen: Set<string>): { id: string; path: string }[] {
  return Object.entries(tools).flatMap(([id, run]) => {
    const args = run.args as { path?: unknown; file_path?: unknown } | null;
    const path = args?.path ?? args?.file_path;
    return run.status === 'done' && CHANGES_FILES.has(run.name) && typeof path === 'string' && !seen.has(id) ? [{ id, path }] : [];
  });
}
