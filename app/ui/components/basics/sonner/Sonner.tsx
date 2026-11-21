import { h } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './sonner.css';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  description?: string;
  variant?: 'default' | 'success' | 'error' | 'info';
  duration?: number;
  action?: ToastAction;
}

export interface ToastEntry {
  id: number;
  message: string;
  description?: string;
  variant: 'default' | 'success' | 'error' | 'info';
  action?: ToastAction;
}

// Store at window level so toast() called from ANY chunk, module or Vite HMR
// updates the exact same state without duplicating sets.
const getStore = () => {
  const w = typeof window !== 'undefined' ? (window as any) : globalThis as any;
  if (!w.__vesper_toasts) w.__vesper_toasts = [];
  if (!w.__vesper_toast_listeners) w.__vesper_toast_listeners = new Set();
  return {
    get toasts(): ToastEntry[] { return w.__vesper_toasts; },
    set toasts(v: ToastEntry[]) { w.__vesper_toasts = v; },
    listeners: w.__vesper_toast_listeners as Set<(toasts: ToastEntry[]) => void>,
  };
};

function notify() {
  const store = getStore();
  store.listeners.forEach(fn => fn([...store.toasts]));
}

export function toast(message: string, options: ToastOptions = {}) {
  const id = Date.now() + Math.random();
  const entry: ToastEntry = {
    id,
    message,
    description: options.description,
    variant: options.variant || 'default',
    action: options.action,
  };
  const store = getStore();
  store.toasts = [...store.toasts, entry];
  notify();
  const duration = options.duration ?? 3500;
  if (duration > 0) setTimeout(() => dismissToast(id), duration);
  return id;
}

toast.success = (message: string, options?: ToastOptions) => toast(message, { ...options, variant: 'success' });
toast.error = (message: string, options?: ToastOptions) => toast(message, { ...options, variant: 'error' });

if (typeof window !== 'undefined') {
  (window as any).__vesper_toast = toast;
}

export function dismissToast(id: number) {
  const store = getStore();
  store.toasts = store.toasts.filter(t => t.id !== id);
  notify();
}

export function Toaster({ position = 'bottom-right' }: { position?: 'bottom-right' | 'top-right' | 'bottom-left' | 'top-left' }) {
  const store = getStore();
  const [list, setList] = useState<ToastEntry[]>(store.toasts);
  useEffect(() => {
    store.listeners.add(setList);
    setList([...store.toasts]);
    return () => store.listeners.delete(setList);
  }, []);

  return (
    <div class={['vesper-toaster', `vesper-toaster-${position}`].filter(Boolean).join(' ')}>
      {list.map(t => (
        <div key={t.id} class={['vesper-toast', t.variant !== 'default' && `vesper-toast-${t.variant}`].filter(Boolean).join(' ')}>
          <div class="vesper-toast-body">
            <strong class="vesper-toast-message">{t.message}</strong>
            {t.description && <span class="vesper-toast-description">{t.description}</span>}
            {t.action && (
              <button
                type="button"
                class="vesper-toast-action"
                onClick={() => {
                  dismissToast(t.id);
                  t.action!.onClick();
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
          <button type="button" class="vesper-toast-close" onClick={() => dismissToast(t.id)} aria-label="Close">
            <Icon name="close" size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
