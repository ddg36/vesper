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

export { PREVIEW_CSP, previewDoc, previewKind } from '../../../../../components/basics/markdown/preview.ts';
