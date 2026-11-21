const { useEffect } = globalThis.preactHooks;
import { setTab } from '../../../store.js';

export default function GridCompatibilityRedirect() {
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('aurora:control-section', { detail: { section: 'Grid' } }));
    setTab('aurora');
  }, []);
  return null;
}
