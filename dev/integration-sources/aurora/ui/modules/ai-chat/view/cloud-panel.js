const html = (...args) => globalThis.html(...args);
import { Icon } from '../../../components/index.js';

export function CloudPanel({ visible, expanded, hidden, aiLabel, iframeRef, usaExtPane, onExpand, onReload, onClose }) {
  return html`
    <div class=${'cloud-panel ' + (expanded ? 'expanded' : hidden ? 'hidden-mode' : 'mini') + (visible ? '' : ' cloud-panel-hidden')}>
      ${!expanded && visible && html`
        <div class="">
          <span class=""><${Icon} name="cloud" size=${14}/> ${aiLabel}</span>
          <div class="">
            <button class="" title="Expandir" onClick=${onExpand}><${Icon} name="expand" size=${14}/></button>
            <button class="" title="Recargar" onClick=${onReload}><${Icon} name="refresh" size=${14}/></button>
            <button class="" title="Cerrar" onClick=${onClose}><${Icon} name="close" size=${14}/></button>
          </div>
        </div>
      `}
      <div class="" style="position:relative;">
        ${usaExtPane
          ? html`<div data-llm-pane="cloud" class="cloud-panel-ext-hole" style="width:100%;height:100%;"></div>`
          : html`<iframe
              data-pane="cloud"
              src="about:blank"
              ref=${iframeRef}
              allow="clipboard-read; clipboard-write; microphone"
              title="Cloud Backend"
              tabIndex="-1"
            ></iframe>`}
        ${!expanded && html`
          <div
            class=""
            onClick=${e => e.stopPropagation()}
            title="Cloud Backend en miniatura"
          ></div>
        `}
      </div>
    </div>
  `;
}
