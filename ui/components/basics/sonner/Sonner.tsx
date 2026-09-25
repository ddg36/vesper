import { h } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './sonner.css';

// Store módulo-level (no componente) -- toast() se llama desde CUALQUIER
// lado sin pasar por props/Context, exactamente como el Sonner real.
// <Toaster/> se monta una sola vez y se suscribe a los cambios.
let toasts = [];

const listeners = new Set();

function notify() { listeners.forEach(fn => fn(toasts)); }

export function toast(message, options = {}) {
  const id = Date.now() + Math.random();
  const entry = { id, message, description: options.description, variant: options.variant || 'default' };
  toasts = [...toasts, entry];
  notify();
  const duration = options.duration ?? 3500;
  if (duration > 0) setTimeout(() => dismissToast(id), duration);
  return id;
}

toast.success = (message, options) => toast(message, { ...options, variant: 'success' });
toast.error = (message, options) => toast(message, { ...options, variant: 'error' });

function dismissToast(id) {
  toasts = toasts.filter(t => t.id !== id);
  notify();
}

export function Toaster({ position = 'bottom-right' }) {
  const [list, setList] = useState(toasts);
  useEffect(() => {
    listeners.add(setList);
    return () => listeners.delete(setList);
  }, []);

  return <div class={['vesper-toaster', `vesper-toaster-${position}`].filter(Boolean).join(' ')}>
      {list.map(t => <div key={t.id} class={['vesper-toast', t.variant !== 'default' && `vesper-toast-${t.variant}`].filter(Boolean).join(' ')}>
          <div class="vesper-toast-body">
            <strong class="vesper-toast-message">{t.message}</strong>
            {t.description && <span class="vesper-toast-description">{t.description}</span>}
          </div>
          <button type="button" class="vesper-toast-close" onClick={() => dismissToast(t.id)} aria-label="Close">
            <Icon name="close" size={12}  />
          </button>
        </div>
      )}
    </div>;
}
