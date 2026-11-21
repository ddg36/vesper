import { h } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './input-group.css';

export function InputGroup({ className = '', children }) {
  return <div class={['vesper-input-group', className].filter(Boolean).join(' ')}>{children}</div>;
}

export function InputGroupAddon({ icon, className = '', children }) {
  return <span class={['vesper-input-group-addon', className].filter(Boolean).join(' ')}>
      {icon && <Icon name={icon} size={14}  />}
      {children}
    </span>
  ;
}

export function InputGroupInput({ className = '', ...rest }) {
  return <input class={['vesper-input-group-input', className].filter(Boolean).join(' ')} {...rest} />;
}

export function InputGroupButton({ onClick, disabled, className = '', children }) {
  return <button type="button" class={['vesper-input-group-btn', className].filter(Boolean).join(' ')} onClick={onClick} disabled={disabled}>{children}</button>;
}
