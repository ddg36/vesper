// Canvas data changes infrequently, but the parent chat updates every token.
// Ignore recreated useCanvas functions while retaining each meaningful change.
import type { Live } from './useCanvas.ts';

export interface CanvasRenderInputs {
  live: Live;
  liveRef: object;
  wide: boolean;
  composerDocked?: boolean;
  onWide: () => void;
  onClose: () => void;
  onSendToNote: (markdown: string) => void;
  onComposerContext?: unknown;
  onComposerDraft?: (text: string) => void;
}

export function sameCanvasRenderInputs(a: CanvasRenderInputs, b: CanvasRenderInputs): boolean {
  if (a.wide !== b.wide || a.composerDocked !== b.composerDocked ||
      a.onWide !== b.onWide || a.onClose !== b.onClose ||
      a.onSendToNote !== b.onSendToNote || a.onComposerContext !== b.onComposerContext ||
      a.onComposerDraft !== b.onComposerDraft || a.liveRef !== b.liveRef) return false;
  const x = a.live, y = b.live;
  if (x.picker !== y.picker || x.canvas !== y.canvas || x.focus !== y.focus ||
      x.request !== y.request || x.canvases !== y.canvases || x.versionFiles !== y.versionFiles ||
      x.activity !== y.activity || x.critiquing !== y.critiquing ||
      x.wish !== y.wish || x.output !== y.output || x.open !== y.open ||
      x.notes.length !== y.notes.length) return false;
  return x.notes.every((note, index) => note === y.notes[index]);
}
