// The UI Studio workspace: one pane or two side by side (A and B), each
// with its own tool and session. Visual phase: the state lives in the view;
// it moves to the DB (the person's, on every device) when the logic lands.
import { useState } from 'preact/hooks';

export const MODES = [
  { id: 'constructor', icon: 'layers' },
  { id: 'code', icon: 'code' },
  { id: 'drawing', icon: 'edit' },
] as const;
export type Mode = (typeof MODES)[number]['id'];
export type Side = 'a' | 'b';

export interface PaneState { mode: Mode; session: string }

export function useWorkspace() {
  const [split, setSplit] = useState(false);
  const [ratio, setRatio] = useState(0.5);
  const [active, setActive] = useState<Side>('a');
  const [panes, setPanes] = useState<Record<Side, PaneState>>({
    a: { mode: 'constructor', session: 'main' },
    b: { mode: 'code', session: 'split' },
  });
  const update = (side: Side, patch: Partial<PaneState>) => setPanes(p => ({ ...p, [side]: { ...p[side], ...patch } }));
  return {
    split, setSplit, ratio, setRatio, active, setActive, panes,
    setMode: (side: Side, mode: Mode) => update(side, { mode }),
    // A fresh, empty session in this pane only; the other keeps its own.
    newSession: (side: Side) => update(side, { session: `${side}-${Date.now().toString(36)}` }),
  };
}

export type Workspace = ReturnType<typeof useWorkspace>;
