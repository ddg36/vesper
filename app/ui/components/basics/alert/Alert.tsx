import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { t } from '../../../src/i18n';
import './alert.css';

// Same tones as Status.js (ok/warn/err) -- same convention throughout vesper.
// variant 'inline': a notice inside a flow (a chat turn) -- a rail on its
// left, small, no box.
export type AlertProps = {
  tone?: string;
  icon?: string;
  onDismiss?: () => void;
  variant?: string;
  className?: string;
  children?: ComponentChildren;
};

export function Alert({ tone = 'ok', icon, onDismiss, variant = 'box', className = '', children }: AlertProps) {
  const cls = ['vesper-alert', `vesper-alert-${tone}`, variant === 'inline' && 'is-inline', className].filter(Boolean).join(' ');
  return <div class={cls} role="alert">
      {icon && <Icon class="vesper-alert-icon" name={icon} size={16}  />}
      <div class="vesper-alert-body">{children}</div>
      {onDismiss && <button type="button" class="vesper-alert-dismiss" onClick={onDismiss} title={t('common.close')} aria-label={t('common.close')}>
          <Icon name="close" size={14}  />
        </button>}
    </div>
  ;
}

export function AlertTitle({ children }: { children?: ComponentChildren }) {
  return <div class="vesper-alert-title">{children}</div>;
}

export function AlertDescription({ children }: { children?: ComponentChildren }) {
  return <div class="vesper-alert-description">{children}</div>;
}
