// A message sent with pictures inline reads "look at [image 1] and [image 2]":
// the text with its pictures put back where the person put them.
const MARKER = /\[image (\d+)\]/g;

/** The text cut at its markers: strings, and numbers (1-based) for a marker with a picture behind it. */
export function splitMarkers(text: string, images: number): Array<string | number> {
  const parts: Array<string | number> = [];
  let from = 0;
  for (const match of text.matchAll(MARKER)) {
    const n = Number(match[1]);
    if (n < 1 || n > images) continue;
    if (match.index > from) parts.push(text.slice(from, match.index));
    parts.push(n);
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

/** The pictures the text already shows inline. */
export const placed = (text: string, images: number) => new Set(splitMarkers(text, images).filter((p): p is number => typeof p === 'number'));

/** A name made from a message, without the marks ("[image 1] is it the same?" → "is it the same?"). */
export const withoutMarkers = (text: string) => text.replace(MARKER, ' ').replace(/\s+/g, ' ').trim();
