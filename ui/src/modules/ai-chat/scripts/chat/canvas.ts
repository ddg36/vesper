// The Canvas: a code block of the chat opened beside it, previewed (HTML,
// SVG) or run. Pure helpers; the panel is view/chat/Canvas.tsx.

export interface CanvasItem {
  lang: string;
  text: string;
  /** Run it as soon as it opens (the code block's ▶). */
  run?: boolean;
}

// The languages the backend's runner has an interpreter for (scratchpad runs.rs).
const RUNNABLE = ['sh', 'bash', 'shell', 'zsh', 'python', 'py', 'python3', 'js', 'javascript', 'node', 'powershell', 'ps1', 'pwsh', 'ruby', 'rb'];

export const runnable = (lang: string) => RUNNABLE.includes(lang.trim().toLowerCase());

/** What the preview can draw: a page or an SVG image. */
export function previewKind(lang: string, text: string): 'html' | 'svg' | null {
  const l = lang.trim().toLowerCase();
  const start = text.trimStart().slice(0, 200).toLowerCase();
  if (l === 'svg' || (l !== 'html' && start.startsWith('<svg'))) return 'svg';
  if (l === 'html' || l === 'htm' || start.startsWith('<!doctype html') || start.startsWith('<html')) return 'html';
  return null;
}

// The preview runs its scripts, but in a sandboxed frame with no origin (no
// cookies, no vesper API) and this policy: nothing reaches the network, so a
// page a model wrote cannot send anything anywhere.
export const PREVIEW_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'";

/** The document the sandboxed frame shows, with the policy first in its head. */
export function previewDoc(lang: string, text: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`;
  if (previewKind(lang, text) === 'svg') return `<!doctype html><html><head>${meta}<style>body{margin:0;display:grid;place-items:center;min-height:100vh}</style></head><body>${text}</body></html>`;
  const head = /<head[^>]*>/i.exec(text);
  if (head) return text.slice(0, head.index + head[0].length) + meta + text.slice(head.index + head[0].length);
  const html = /<html[^>]*>/i.exec(text);
  if (html) return text.slice(0, html.index + html[0].length) + `<head>${meta}</head>` + text.slice(html.index + html[0].length);
  return `<!doctype html><html><head>${meta}</head><body>${text}</body></html>`;
}
