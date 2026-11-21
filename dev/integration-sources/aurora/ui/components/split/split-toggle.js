import { splitMode, toggleSplitMode } from '../../store.js';
import { ICON_BTN_SQUARE } from '../shared/iconButton.js';
import { Icon } from '../Icon.js';

export function SplitToggle() {
  const html = (...args) => globalThis.html(...args);
  const { useEffect, useState } = globalThis.preactHooks;
  const [activo, setActivo] = useState(splitMode.value);

  useEffect(() => splitMode.subscribe(setActivo), []);

  return html`
    <button
      type="button"
      class="flex items-center justify-center transition-colors cursor-pointer overflow-hidden whitespace-nowrap flex-shrink-0 hover:bg-white/5 ${ICON_BTN_SQUARE} footer-action ${activo ? '' : 'text-white/40 hover:text-white/70'}"
      data-active=${activo ? 'true' : 'false'}
      title=${activo ? 'Salir de modo split' : 'Modo split: dos vistas lado a lado'}
      aria-pressed=${activo ? 'true' : 'false'}
      onClick=${toggleSplitMode}
    ><${Icon} name="split" size=${16} /></button>
  `;
}

export default SplitToggle;
