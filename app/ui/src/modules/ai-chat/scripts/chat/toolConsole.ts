// Which terminal a tool call is drawn as (the basic Console), each family
// its own: bash a block (its exit code out of Pi's text), git and the
// containers a powerline, ssh an amber CRT, the builds a window with the
// project's command, read / edit a window on the file, write a zsh heredoc,
// the searches a phosphor CRT. Each shows the shell command it amounts to.
// The person may give a family another look (Settings, this browser).
// null: the call keeps its own view.
import type { ConsoleVariant } from '/ui/components/basics/console/Console.tsx';

export type Family = 'bash' | 'git' | 'docker' | 'remote' | 'build' | 'read' | 'edit' | 'write' | 'search';

/** Each family with the look it gets unless the person picked another. */
export const FAMILIES: Record<Family, ConsoleVariant> = {
  bash: 'block', git: 'powerline', docker: 'powerline', remote: 'retro', build: 'window',
  read: 'window', edit: 'window', write: 'zsh', search: 'retro',
};
export const VARIANTS: ConsoleVariant[] = ['block', 'window', 'powerline', 'zsh', 'retro'];
export type Looks = Partial<Record<Family, ConsoleVariant>>;

const LOOKS = 'vesper.chat.consoles';

export function savedLooks(): Looks {
  try { return JSON.parse(localStorage.getItem(LOOKS) ?? '{}'); } catch { return {}; }
}

/** null: back to the family's own look. */
export function saveLook(family: Family, variant: ConsoleVariant | null) {
  const looks = savedLooks();
  if (variant) looks[family] = variant; else delete looks[family];
  try { localStorage.setItem(LOOKS, JSON.stringify(looks)); } catch { /* storage off: this visit only */ }
}

export interface ToolConsole {
  family: Family; variant: ConsoleVariant; command: string; output: string; running: boolean;
  outputLang?: string; exitCode?: number; duration?: number; title?: string; context?: string[]; tint?: string;
}

type Call = { name: string; args: any; status: string; output: string; details?: any; startedAt?: number; endedAt?: number };
type Shape = Omit<ToolConsole, 'variant' | 'duration'>;

const EXIT = /\n*Command exited with code (\d+)\s*$/;
/** A command's lead: an optional `cd dir &&`, the program, an optional `-C dir`, its subcommand. */
const LEAD = /^(?:cd\s+(\S+)\s*(?:&&|;)\s*)?(?:sudo\s+)?([\w.-]+)(?:\s+(?:-C\s+(\S+)\s+)?([\w:.-]+))?/;
const DOCKER = new Set(['docker', 'podman', 'kubectl', 'docker-compose']);
const REMOTE = new Set(['ssh', 'scp', 'rsync', 'sftp', 'mosh']);
const BUILD = new Set(['npm', 'npx', 'pnpm', 'yarn', 'bun', 'cargo', 'make', 'pip', 'uv', 'go', 'gradle', 'mvn', 'tsc', 'vite']);

const quote = (s: string) => (/^[\w./~@:+,=-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
const ext = (path: string) => (/\.(\w+)$/.exec(path)?.[1] ?? '').toLowerCase() || undefined;
const split = (path: string) => { const i = path.lastIndexOf('/'); return i < 0 ? ['.', path] : [path.slice(0, i) || '/', path.slice(i + 1)]; };

/** read's lines as the command that prints them. */
function cat(path: string, offset?: number, limit?: number): string {
  if (offset && limit) return `sed -n '${offset},${offset + limit - 1}p' ${quote(path)}`;
  if (offset) return `tail -n +${offset} ${quote(path)}`;
  if (limit) return `head -n ${limit} ${quote(path)}`;
  return `cat ${quote(path)}`;
}

/** The call's terminal in the person's look for its family, with how long it
 *  took when its start and end are known. */
export function toolConsole(call: Call, looks: Looks = savedLooks()): ToolConsole | null {
  const terminal = shape(call);
  if (!terminal) return null;
  const variant = looks[terminal.family] ?? FAMILIES[terminal.family];
  return { ...terminal, variant, ...(call.startedAt && call.endedAt && { duration: call.endedAt - call.startedAt }) };
}

function bash(command: string, output: string, status: string, running: boolean): Shape {
  const exit = EXIT.exec(output);
  const base = { command, output: exit ? output.slice(0, exit.index) : output, running, exitCode: exit ? Number(exit[1]) : status === 'done' ? 0 : undefined };
  const [, cdDir, program = '', cDir, sub] = LEAD.exec(command.trimStart()) ?? [];
  const where = cdDir || cDir ? [cdDir || cDir] : [];
  if (program === 'git') return { ...base, family: 'git', context: [...where, `⎇ ${sub ?? 'git'}`] };
  if (DOCKER.has(program)) return { ...base, family: 'docker', tint: '#1d63ed', context: [...where, program, ...(sub ? [sub] : [])] };
  if (REMOTE.has(program)) return { ...base, family: 'remote', tint: '#ffb000', context: [program] };
  if (BUILD.has(program)) return { ...base, family: 'build', title: [program, sub].filter(Boolean).join(' ') + (where.length ? ` — ${where[0]}` : ''), context: [...where, program] };
  return { ...base, family: 'bash', context: where };
}

function shape({ name, args, status, output, details }: Call): Shape | null {
  const a = args && typeof args === 'object' ? args : {};
  const path = String(a.path ?? a.file_path ?? '');
  const running = status === 'running';
  switch (name) {
    case 'bash':
      return bash(String(a.command ?? ''), output, status, running);
    case 'read':
      return { family: 'read', title: path, command: cat(path, a.offset, a.limit), output, outputLang: ext(path), running };
    case 'edit':
      return details?.diff ? { family: 'edit', title: path, command: `edit ${quote(path)}`, output: details.diff, outputLang: 'diff', running } : null;
    case 'write': {
      const [dir, file] = split(path);
      return { family: 'write', context: [dir], command: `cat > ${quote(file)} << 'EOF'`, output: String(a.content ?? ''), outputLang: ext(path), running };
    }
    case 'ls':
      return { family: 'search', command: `ls ${quote(path || '.')}`, output, running };
    case 'grep': {
      const flags = `-rn${a.ignoreCase ? 'i' : ''}${a.literal ? 'F' : ''}`;
      return { family: 'search', command: `grep ${flags}${a.glob ? ` --include=${quote(a.glob)}` : ''} ${quote(String(a.pattern ?? ''))} ${quote(path || '.')}`, output, running };
    }
    case 'find':
      return { family: 'search', command: `find ${quote(path || '.')} -name ${quote(String(a.pattern ?? ''))}`, output, running };
    default:
      return null;
  }
}
