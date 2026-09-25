import { h } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './alert.css';

// Same tones as Status.js (ok/warn/err) -- same convention throughout vesper.
export function Alert({ tone = 'ok', icon, onDismiss, className = '', children }) {
  const cls = ['vesper-alert', `vesper-alert-${tone}`, className].filter(Boolean).join(' ');
  return <div class={cls} role="alert">
      {icon && <Icon class="vesper-alert-icon" name={icon} size={16}  />}
      <div class="vesper-alert-body">{children}</div>
      {onDismiss && <button type="button" class="vesper-alert-dismiss" onClick={onDismiss} title="Close" aria-label="Close">
          <Icon name="close" size={14}  />
        </button>}
    </div>
  ;
}

export function AlertTitle({ children }) {
  return <div class="vesper-alert-title">{children}</div>;
}

export function AlertDescription({ children }) {
  return <div class="vesper-alert-description">{children}</div>;
}
