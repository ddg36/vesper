// La lista la interpreta Pi: Aurora no mantiene otro índice del JSONL.
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { readdir } from 'node:fs/promises';

const [packageDir, cwd, sessionDir] = process.argv.slice(2);
const { SessionManager, getDefaultSessionDir } = await import(pathToFileURL(path.join(packageDir, 'dist/core/session-manager.js')));
const { canonicalizePath } = await import(pathToFileURL(path.join(packageDir, 'dist/utils/paths.js')));
const list = () => process.argv[6] === 'all'
  ? SessionManager.listAll(sessionDir || undefined)
  : SessionManager.list(cwd, sessionDir || undefined);
let sessions = await list();
if (process.argv[5] === 'trash') {
  let directories = [sessionDir || getDefaultSessionDir(cwd)];
  if (process.argv[6] === 'all' && !sessionDir) {
    const { getSessionsDir } = await import(pathToFileURL(path.join(packageDir, 'dist/config.js')));
    const root = getSessionsDir();
    const entries = await readdir(root, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    directories = entries.filter(entry => entry.isDirectory()).map(entry => path.join(root, entry.name));
  }
  sessions = (await Promise.all(directories.map(directory => SessionManager.list(cwd, path.join(directory, '.aurora-trash'))))).flat();
  sessions.sort((a, b) => b.modified.getTime() - a.modified.getTime());
}
if (process.argv[5] === 'search') {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const { query = '', sort = 'relevance' } = JSON.parse(input);
  if (typeof query !== 'string' || !['recent', 'relevance'].includes(sort)) throw new Error('Búsqueda de sesiones inválida');
  const { parseSearchQuery, filterAndSortSessions } = await import(pathToFileURL(path.join(packageDir,
    'dist/modes/interactive/components/session-selector-search.js')));
  const parsed = parseSearchQuery(query);
  if (parsed.error) throw new Error(parsed.error);
  sessions = filterAndSortSessions(sessions, query, sort);
}
if (process.argv[5] === 'rename') {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const { sessionPath, name } = JSON.parse(input);
  const session = sessions.find(item => item.path === sessionPath);
  if (!session) throw new Error('La sesión no pertenece al workspace actual');
  if (typeof name !== 'string' || !name.trim()) throw new Error('El nombre no puede estar vacío');
  SessionManager.open(session.path).appendSessionInfo(name.trim());
  sessions = await list();
}
console.log(JSON.stringify(sessions.map(({ allMessagesText, ...session }) => ({
  ...session,
  sessionKey: canonicalizePath(session.path),
  parentSessionKey: session.parentSessionPath ? canonicalizePath(session.parentSessionPath) : null,
}))));
