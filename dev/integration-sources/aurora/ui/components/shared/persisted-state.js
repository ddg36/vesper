const { useState, useEffect, useRef } = globalThis.preactHooks;
import { getJSON, putJSON } from './api.js';
import { onEvento } from './eventos-ws.js';
import { scopeUIKey } from './workspace-scope.js';

// Estado durable de UI: la única fuente de verdad es SQLite vía /db/ajustes.
// No se mantiene espejo en localStorage/sessionStorage: Aurora se trata como
// una aplicación, no como estado prestado del navegador.
export function usePersistedState(clave, initial) {
  clave = scopeUIKey(clave);
  const [value, setValue] = useState(initial);
  // `hydrated` pasa a true cuando la primera lectura de la DB terminó (con dato
  // o vacío). Los efectos que "reparan" el estado (p.ej. si el id activo ya no
  // existe, caer al primero) deben esperar esto: si corren durante la ventana
  // de carga, escriben y esa escritura descarta el valor que venía de la DB.
  const [hydrated, setHydrated] = useState(false);
  const raw = useRef(undefined);
  const writes = useRef(0);
  // ponytail: mientras haya PUT propios sin resolver, el servidor va a hacer
  // eco de valores viejos por el bus `ajuste` (emitir() no excluye al emisor).
  // Aplicarlos pisa lo que el usuario acaba de tipear -> texto que "se borra
  // solo". Durante una ráfaga local, lo local manda; un cambio remoto real que
  // caiga justo en esa ventana se reconcilia en el próximo evento o recarga.
  const pendientes = useRef(0);

  useEffect(() => {
    let cancelado = false;
    const versionAlCargar = writes.current;

    const aplicar = (valor) => {
      raw.current = valor;
      if (valor === null || valor === undefined) { setValue(initial); return; }
      try { setValue(JSON.parse(valor)); } catch { setValue(valor); }
    };

    getJSON(`/db/ajustes/${clave}`).then(r => {
      if (cancelado) return;
      if (writes.current === versionAlCargar && r?.valor !== undefined && r?.valor !== null) aplicar(r.valor);
    }).catch(() => {}).finally(() => { if (!cancelado) setHydrated(true); });

    const off = onEvento('ajuste', (datos) => {
      if (cancelado || datos.clave !== clave) return;
      if (pendientes.current > 0) return;
      if (datos.valor === raw.current) return;
      aplicar(datos.valor);
    });

    return () => { cancelado = true; off(); };
  }, [clave]);

  function setPersisted(next) {
    setValue(prev => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      const serialized = JSON.stringify(resolved);
      // Un poll que llama setX(current => current) (nada cambió) no debe
      // pegarle a la DB en cada corrida -- un heartbeat de 2.5s así hace PUT
      // por siempre aunque el valor sea idéntico. Sin esto, cada pestaña con
      // este mismo estado montada multiplica el spam.
      if (serialized === raw.current) return resolved;
      raw.current = serialized;
      writes.current += 1;
      pendientes.current += 1;
      // keepalive: si el usuario hace hard reload justo después de tocar algo
      // (cambiar de sesión y recargar), el fetch normal se aborta con la
      // navegación y el estado no llega a la DB. keepalive lo deja terminar.
      putJSON(`/db/ajustes/${clave}`, { valor: raw.current }, { keepalive: true })
        .catch(() => {})
        .finally(() => { pendientes.current -= 1; });
      return resolved;
    });
  }

  return [value, setPersisted, hydrated];
}
