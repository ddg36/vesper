// The UI Studio workspace: one pane or two side by side (A and B), each
// with its own tool and session. Where this window's workspace is (split,
// tools, sessions) is remembered per window (place.ts); the designs
// themselves move to the DB with the logic step.
import { usePlace } from '../../../place';
import type { Page } from './drawing';

/** Pages sent here to draw on (a chat's image), by the session they open in. */
const arrived = new Map<string, Page[]>();
export const arrivedPages = (session: string) => arrived.get(session);

export const MODES = [
  { id: 'constructor', icon: 'layers' },
  { id: 'code', icon: 'code' },
  { id: 'drawing', icon: 'edit' },
  { id: 'canvas', icon: 'frame' },
] as const;
export type Mode = (typeof MODES)[number]['id'];
export type Side = 'a' | 'b';

export interface PaneState { mode: Mode; session: string }

const pane = (v: any) => v && MODES.some(m => m.id === v.mode) && typeof v.session === 'string' && /^[\w-]{1,40}$/.test(v.session);
const valid = (v: any) => !!v && pane(v.a) && pane(v.b);

export function useWorkspace() {
  const [split, setSplit] = usePlace('studio.split', false, v => typeof v === 'boolean');
  const [ratio, setRatio] = usePlace('studio.ratio', 0.5, v => typeof v === 'number' && v > 0 && v < 1);
  const [active, setActive] = usePlace<Side>('studio.active', 'a', v => v === 'a' || v === 'b');
  const [panes, setPanes] = usePlace<Record<Side, PaneState>>('studio.panes', {
    a: { mode: 'constructor', session: 'main' },
    b: { mode: 'code', session: 'split' },
  }, valid);
  const update = (side: Side, patch: Partial<PaneState>) => setPanes(p => ({ ...p, [side]: { ...p[side], ...patch } }));
  return {
    split, setSplit, ratio, setRatio, active, setActive, panes,
    setMode: (side: Side, mode: Mode) => update(side, { mode }),
    // A fresh, empty session in this pane only; the other keeps its own.
    newSession: (side: Side) => update(side, { session: `${side}-${Date.now().toString(36)}` }),
    /** These pages on the Drawing board, in a new session of the active pane. */
    openDrawing: (pages: Page[]) => {
      const session = `${active}-${Date.now().toString(36)}`;
      arrived.set(session, pages);
      update(active, { mode: 'drawing', session });
    },
  };
}

export type Workspace = ReturnType<typeof useWorkspace>;
