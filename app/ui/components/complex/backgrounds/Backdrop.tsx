import { h } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { BACKGROUNDS } from './backgrounds.ts';
import './backdrop.css';

// The scene behind the whole page. It follows <html>: `data-background` (the
// scene id, set by the appearance painter) and `data-theme-mode`, so the app
// and the gallery share it and nothing else has to pass it down.
const read = () => {
  const root = document.documentElement;
  return { id: root.dataset.background ?? 'none', mode: root.dataset.themeMode === 'light' ? 'light' : 'dark' };
};

export function Backdrop() {
  const [{ id, mode }, setState] = useState(read);
  const [Scene, setScene] = useState<any>(null);
  useEffect(() => {
    const watch = new MutationObserver(() => setState(read()));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-background', 'data-theme-mode'] });
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    let live = true;
    const scene = BACKGROUNDS.find(b => b.id === id);
    if (!scene?.load) setScene(null);
    else scene.load().then(Component => { if (live) setScene(() => Component); });
    return () => { live = false; };
  }, [id]);
  return Scene && <div class="vesper-backdrop" aria-hidden="true"><Scene mode={mode} /></div>;
}
