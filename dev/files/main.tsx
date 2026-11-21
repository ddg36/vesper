// Standalone Vite design page: the exact Files view, backed by in-memory
// sample folders. Does not bypass auth or change the real Vesper app.
import { render } from 'preact';
import { FontsProvider } from '../../app/ui/components/basics/fonts/FontsProvider';
import { Row, Screen } from '/ui/components/basics/layout/Layout.tsx';
import { Files } from '/ui/src/modules/files/view/Files';
import { setLocale } from '/ui/src/i18n';
import { mockFiles } from './mockFiles';
import '/ui/components/ui.css';
import '/ui/src/app.css';
import './preview.css';

document.documentElement.dataset.themeMode = 'dark';
setLocale('es');

const tabLinks: Array<[string, string]> = [
  ['Inicio', 'home'], ['Chat', 'ai-chat'], ['Scratchpad', 'scratchpad'],
  ['Files', 'files'], ['Music', 'music'], ['Settings', 'settings'],
];
render(
  <FontsProvider>
    <Screen className="vesper-app files-preview-root">
      <Row as="header" align="center" gap={3} className="files-preview-navbar">
        <a className="files-preview-brand" href="/#home">vesper</a>
        <nav className="files-preview-tabs" aria-label="Vesper tabs">
          {tabLinks.map(([label, tab]) => <a key={tab} href={tab === 'files' ? '/files/' : '/#' + tab}
            className={tab === 'files' ? 'active' : ''}>{label}</a>)}
        </nav>
      </Row>
      <main className="files-preview-main"><Files provider={mockFiles} preview /></main>
    </Screen>
  </FontsProvider>,
  document.getElementById('app')!,
);
