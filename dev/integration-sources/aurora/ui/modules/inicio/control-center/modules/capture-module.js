const html = (...args) => globalThis.html(...args);

import Captura from '../../../captura/view/captura.js?v=v1-home-capture-module';

// Wrapper Home Control Center para Captura.
// Captura es una capacidad de inspección/contexto (página activa, transcript,
// screenshot e historial), por eso vive como módulo del Home y no como tab
// suelta. La implementación real sigue en ui/modules/captura/view/captura.js;
// acá sólo se adapta al contrato de ModuleHost: no hay estado de instancia ni
// toolbar propios, se conserva la vista completa.
export default function CaptureHomeModule({ active = false }) {
  return html`
    <div class="" data-home-module="capture" data-home-active=${active ? 'true' : 'false'}>
      <${Captura} />
    </div>
  `;
}
