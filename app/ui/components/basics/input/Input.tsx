import { h } from 'preact';
import { memo } from 'preact/compat';
import { useRef } from 'preact/hooks';
import './input.css';

// variant 'ghost': no box until it is focused (a table's cell, a column's
// name); 'title': a page's own title, big and bare (Aurora's note title).
// size 'sm': a small control beside small buttons.
// The native element is unchanged when a heavyweight tab rerenders for reasons
// unrelated to this field. The stable event bridge always calls the *latest*
// handler, even if the memoized DOM child skipped that parent render.
const NativeInput = memo(({ type, inputRef, cls, invalid, ...rest }: any) =>
  <input type={type} ref={inputRef} class={cls} aria-invalid={invalid ? 'true' : undefined} {...rest} />
);

export function Input({ type = 'text', invalid, variant = 'default', size, inputRef, className = '',
  onInput, onChange, onKeyDown, onKeyUp, onFocus, onBlur, ...rest }: any) {
  const cls = ['vesper-input', variant !== 'default' && `is-${variant}`, size === 'sm' && 'is-sm', className].filter(Boolean).join(' ');
  const latest = useRef({ onInput, onChange, onKeyDown, onKeyUp, onFocus, onBlur });
  latest.current = { onInput, onChange, onKeyDown, onKeyUp, onFocus, onBlur };
  const handlers = useRef({
    onInput: (event: Event) => latest.current.onInput?.(event),
    onChange: (event: Event) => latest.current.onChange?.(event),
    onKeyDown: (event: KeyboardEvent) => latest.current.onKeyDown?.(event),
    onKeyUp: (event: KeyboardEvent) => latest.current.onKeyUp?.(event),
    onFocus: (event: FocusEvent) => latest.current.onFocus?.(event),
    onBlur: (event: FocusEvent) => latest.current.onBlur?.(event),
  });
  return <NativeInput type={type} inputRef={inputRef} cls={cls} invalid={invalid}
    onInput={onInput ? handlers.current.onInput : undefined}
    onChange={onChange ? handlers.current.onChange : undefined}
    onKeyDown={onKeyDown ? handlers.current.onKeyDown : undefined}
    onKeyUp={onKeyUp ? handlers.current.onKeyUp : undefined}
    onFocus={onFocus ? handlers.current.onFocus : undefined}
    onBlur={onBlur ? handlers.current.onBlur : undefined}
    {...rest} />;
}
