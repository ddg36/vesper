import { h } from 'preact';
import { useRef } from 'preact/hooks';
import { useWheelHorizontalScroll } from '/ui/components/basics/_shared/useWheelHorizontalScroll.tsx';
import './button-group.css';

// variant: 'attached' (one control made of buttons, borders joined) or
// 'toolbar' (loose buttons in groups split by ButtonGroupSeparator: a bar of
// actions, like Aurora's footer).
export function ButtonGroup({ orientation = 'horizontal', variant = 'attached', ariaLabel, className = '', children }) {
  const ref = useRef(null);
  // Solo horizontal -- en vertical la rueda ya hace lo suyo naturalmente.
  useWheelHorizontalScroll(orientation === 'horizontal' ? ref : { current: null });
  const cls = ['vesper-button-group', className].filter(Boolean).join(' ');
  return <div ref={ref} class={cls} role="group" aria-label={ariaLabel} data-orientation={orientation} data-variant={variant}>{children}</div>;
}

export function ButtonGroupSeparator({ orientation = 'vertical' }) {
  return <div class="vesper-button-group-separator" role="separator" data-orientation={orientation}></div>;
}

export function ButtonGroupText({ children }) {
  return <div class="vesper-button-group-text">{children}</div>;
}
