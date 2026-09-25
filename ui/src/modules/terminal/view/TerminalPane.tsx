// One session's xterm. Colors come from the --vesper-* tokens, so the
// terminal follows the theme like the rest of the app.
import { useEffect, useRef } from 'preact/hooks';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { registerSink, type Terminals } from '../scripts/terminals';

function token(name: string, fallback: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

export function TerminalPane({ id, visible, terminals }: { id: string; visible: boolean; terminals: Terminals }) {
  const host = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal>();
  const fitRef = useRef<() => void>(() => {});

  useEffect(() => {
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: token('--vesper-font-mono', 'monospace'),
      fontSize: 13,
      scrollback: 5000,
      theme: {
        background: token('--vesper-bg', '#0a0a0a'),
        foreground: token('--vesper-text', '#e5e5e5'),
        cursor: token('--vesper-accent', '#a855f7'),
        selectionBackground: token('--vesper-accent-dim', '#a855f733'),
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current!);
    const unregister = registerSink(id, { write: data => term.write(data), reset: () => term.reset() });
    const input = term.onData(data => terminals.input(id, data));
    fitRef.current = () => {
      if (!host.current?.offsetWidth) return;
      const before = `${term.cols}x${term.rows}`;
      fit.fit();
      if (`${term.cols}x${term.rows}` !== before) terminals.resize(id, term.cols, term.rows);
    };
    const observer = new ResizeObserver(() => fitRef.current());
    observer.observe(host.current!);
    fitRef.current();
    terminals.resize(id, term.cols, term.rows);
    termRef.current = term;
    return () => {
      observer.disconnect();
      input.dispose();
      unregister();
      term.dispose();
    };
  }, [id]);

  useEffect(() => {
    if (!visible) return;
    fitRef.current();
    termRef.current?.focus();
  }, [visible]);

  return <div ref={host} class="vesper-terminal-pane" style={{ display: visible ? 'block' : 'none' }} />;
}
