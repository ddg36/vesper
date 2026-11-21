// An instruction given in the Canvas, as the chat message the model reads:
// what it points at, how to answer (edit, suggest as `<file>.proposal.<ext>`,
// variants as `<canvas>.a/ .b/ .c/`: pi-extension/canvas.ts reads them back),
// the lines themselves, what the person did by hand, the canvas's brief.
// Pure; the panel is view/canvas/CanvasView.tsx.
import { type Lines, linesLabel, nameOf } from './files.ts';

export interface Asked {
  path: string;
  lines: Lines | null;
  message: string;
  mode: 'edit' | 'suggest' | 'variants';
  locked?: boolean;
  pick?: { tag: string; text: string } | null;
  sketch?: number[][] | null;
  attachment?: string | null;
  edited?: string[];
}

const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/'));
/** `style.css` → `style.proposal.css`. */
export const proposalOf = (path: string) => path.replace(/(\.[^./]+)$/, '.proposal$1');

export function formatInstruction(asked: Asked, text: string | null, brief = ''): string {
  const { path, lines, message, mode } = asked;
  const head = ['[canvas]', path, lines && `lines ${linesLabel(lines)}`, mode, asked.locked && lines && 'only these lines may change']
    .filter(Boolean).join(' · ');
  const out = [head, message];
  if (asked.pick) out.push(`I pointed at <${asked.pick.tag}>${asked.pick.text ? ` "${asked.pick.text}"` : ''} in the page.`);
  if (asked.sketch?.length) out.push('I drew over the page to show you where: the picture goes with this message.');
  if (asked.attachment) out.push('My sketch goes with this message as a picture.');
  if (asked.edited?.length) out.push(`I edited ${asked.edited.map(nameOf).join(', ')} by hand since your last turn: read before you change it.`);
  if (mode === 'suggest') out.push(`Suggest only: do not change ${nameOf(path)}; write your proposed version as ${proposalOf(path)} and I will take or leave each change.`);
  if (mode === 'variants') out.push(`Make three variants as full copies in ${folderOf(path)}.a/, ${folderOf(path)}.b/ and ${folderOf(path)}.c/, each starting with a one-line comment saying what it is.`);
  if (text !== null && lines) {
    const rows = text.split('\n').slice(lines.from - 1, lines.to);
    const width = String(lines.to).length;
    out.push('```\n' + rows.map((row, i) => `${String(lines.from + i).padStart(width)}| ${row}`).join('\n') + '\n```');
  }
  if (brief.trim()) out.push(`Brief for this canvas: ${brief.trim()}`);
  return out.join('\n\n');
}
