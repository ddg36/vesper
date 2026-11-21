// A reply's own picture (Pictures settings → written by the character): the roleplay model ends
// a reply worth a picture with "<image>[rating] english keywords</image>". vesper draws those
// words and never shows the line; one still being written is hidden too.

const ASK = /<image>([\s\S]*?)<\/image>/i;
const ANY = /\s*<image>[\s\S]*?(<\/image>|$)/gi;

/** The words a finished reply asked to be drawn, if it asked. */
export function pictureAsk(text: string): string | null {
  const words = ASK.exec(text)?.[1]?.replace(/\s+/g, ' ').trim();
  return words || null;
}

/** The reply as it is shown and read: without its picture line. */
export const withoutPictureAsk = (text: string) => (text.includes('<image>') ? text.replace(ANY, '').trimEnd() : text);
