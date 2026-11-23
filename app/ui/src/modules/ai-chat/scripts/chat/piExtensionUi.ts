// Pi RPC extension UI adapter. Only render protocol text, never extension HTML
// or terminal component factories. Everything is scoped to the current Pi chat.
export type WidgetPlacement = 'aboveEditor' | 'belowEditor';
export interface PiWidget { lines: string[]; placement: WidgetPlacement }
export interface PiNotice { id: string; message: string; kind: 'info' | 'warning' | 'error' }
export interface PiExtensionUi {
  statuses: Record<string, string>;
  widgets: Record<string, PiWidget>;
  title: string | null;
  notices: PiNotice[];
}

export const emptyPiExtensionUi = (): PiExtensionUi => ({
  statuses: {}, widgets: {}, title: null, notices: [],
});

const LIMIT = 32;
const safeKey = (key: unknown): key is string =>
  typeof key === 'string' && key.length > 0 && key.length <= 128;
const plain = (value: unknown, limit: number) =>
  typeof value === 'string' ? value.replace(/\x1b\[[0-9;]*m/g, '').slice(0, limit) : '';
const update = <T>(entries: Record<string, T>, key: string, value: T | null): Record<string, T> => {
  if (value === null) {
    if (!(key in entries)) return entries;
    const next = { ...entries };
    delete next[key];
    return next;
  }
  if (!(key in entries) && Object.keys(entries).length >= LIMIT) return entries;
  return { ...entries, [key]: value };
};

/** Pi already handles loading and executing plugins; this handles only their RPC UI. */
export function applyPiExtensionUi(state: PiExtensionUi, event: any): PiExtensionUi {
  if (event?.type === 'vesper_process_exit') return emptyPiExtensionUi();
  if (event?.type !== 'extension_ui_request') return state;
  if (event.method === 'setStatus' && safeKey(event.statusKey)) {
    const value = plain(event.statusText, 512);
    if (state.statuses[event.statusKey] === value) return state;
    const statuses = update(state.statuses, event.statusKey, value || null);
    return statuses === state.statuses ? state : { ...state, statuses };
  }
  if (event.method === 'setWidget' && safeKey(event.widgetKey)) {
    const lines = Array.isArray(event.widgetLines)
      ? event.widgetLines.filter((line: unknown): line is string => typeof line === 'string')
        .slice(0, 16).map((line: string) => plain(line, 512))
      : [];
    const placement = event.widgetPlacement === 'belowEditor' ? 'belowEditor' : 'aboveEditor';
    const previous = state.widgets[event.widgetKey];
    if (previous && previous.placement === placement && previous.lines.length === lines.length &&
        previous.lines.every((line, index) => line === lines[index])) return state;
    const widgets = update(state.widgets, event.widgetKey,
      lines.length ? { lines, placement } : null);
    return widgets === state.widgets ? state : { ...state, widgets };
  }
  if (event.method === 'setTitle') {
    const title = plain(event.title, 160) || null;
    return title === state.title ? state : { ...state, title };
  }
  if (event.method === 'notify') {
    const message = plain(event.message, 1200);
    if (!message) return state;
    const kind = event.notifyType === 'warning' || event.notifyType === 'error' ? event.notifyType : 'info';
    const id = safeKey(event.id) ? event.id : 'notice-' + String(state.notices.length);
    if (state.notices.some(n => n.id === id)) return state;
    return { ...state, notices: [...state.notices, { id, message, kind }].slice(-3) };
  }
  return state;
}

export const publicPiStatuses = (statuses: Record<string, string>) =>
  Object.entries(statuses).filter(([key, value]) => !key.startsWith('vesper-') && Boolean(value));

export const piWidgetsAt = (widgets: PiExtensionUi['widgets'], placement: WidgetPlacement) =>
  Object.entries(widgets).filter(([, widget]) => widget.placement === placement);
