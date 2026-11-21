// Canvas mode: the canvas button opens the chat's canvas, a picker when there
// are several or none, and a new canvas starts as a blank runnable page.

/** A canvas folder name from what the person typed (never `x.a`: that is a variant). */
export function slugOf(name: string, taken: string[] = []): string {
  const base = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'canvas';
  let slug = base;
  for (let n = 2; taken.includes(slug); n++) slug = `${base}-${n}`;
  return slug;
}

/** The first file of a new canvas: an empty page the model fills in. */
export function starterOf(name: string): string {
  const title = name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!doctype html>\n<html>\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${title}</title>\n</head>\n<body>\n</body>\n</html>\n`;
}
