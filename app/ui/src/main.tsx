import { render } from 'preact';
import { FontsProvider } from '../components/basics/fonts/FontsProvider';
import '/ui/components/ui.css';
import './app.css';
import App from './App';
import { t } from './i18n';
import { setToolkitLabels } from '/ui/components/demo_uistudio/toolkits/labels.ts';
import { setLightboxEditor } from '/ui/components/basics/lightbox/Lightbox.tsx';
import { deferLightboxEditor } from '/ui/components/basics/lightbox/DeferredLightbox.tsx';

setLightboxEditor(deferLightboxEditor(() => import('/ui/components/demo_uistudio/toolkits/ImageLightbox.tsx').then(module => module.ImageLightbox)));
setToolkitLabels(t);

/** A UI module that failed (an edit caught half-way, an HMR update gone wrong): which one, and the reload
 *  that fixes it, in plain DOM so it shows even when the app itself cannot render. */
function brokenModule(what: string) {
  if (document.getElementById('vesper-broken')) return;
  const bar = document.createElement('div');
  bar.id = 'vesper-broken';
  bar.className = 'vesper-broken';
  bar.textContent = t('app.broken', { what });
  const again = document.createElement('button');
  again.textContent = t('app.broken_reload');
  again.onclick = () => location.reload();
  bar.append(again);
  document.body.append(bar);
}
window.addEventListener('vite:preloadError', (e: any) => { e.preventDefault(); brokenModule(String(e.payload?.message ?? e.payload ?? '')); });
window.addEventListener('error', e => {
  if (!(e.error instanceof ReferenceError || e.error instanceof SyntaxError) || !e.filename?.startsWith(location.origin)) return;
  brokenModule(`${e.error.name}: ${e.error.message} (${e.filename.split('/').pop()?.split('?')[0]})`);
});
window.addEventListener('unhandledrejection', e => {
  if (/dynamically imported module|Importing a module script failed/.test(String(e.reason?.message ?? ''))) brokenModule(String(e.reason.message));
});

// The extension iframe uses live Vesper components and an authenticated
// background transport. Ordinary browser tabs and Tauri stay unchanged.
if (new URLSearchParams(location.search).get('vesper_embed') === '1' && window.parent !== window) {
  void import('./browser/BrowserShell').then(({ BrowserShell }) => {
    render(<FontsProvider><BrowserShell /></FontsProvider>, document.getElementById('app')!);
  });
} else {
  render(<FontsProvider><App /></FontsProvider>, document.getElementById('app')!);
}
