import { signal } from '../../../../store.js';
import { BASE, hdrs } from '../../../../components/shared/api.js';

// La "Instrucción de sistema" de AI Chat ES el SYSTEM.md nativo de Pi.
//
// Antes esta capa guardaba en `ajustes.local_instruccion` (DB de Aurora) y
// viajaba como prefijo de texto en el WS. Pi nunca lo leía: su system prompt
// real sale de `<agentDir>/SYSTEM.md` (resource-loader.discoverSystemPromptFile).
// Resultado: dos fuentes de verdad y un panel que no hacía nada.
//
// Ahora hay UNA sola fuente: el archivo nativo. Este módulo lo lee y lo
// escribe vía /pi/system-md; el valor en memoria sólo sirve para mostrar el
// estado actual en la UI. No se cachea entre sesiones: si otra AI (o el
// usuario en disco) cambia SYSTEM.md, el próximo load lo trae actualizado.
export const instruccion = signal('');
export const instruccionPath = signal('');
export const instruccionExiste = signal(false);
export const instruccionCargando = signal(false);

const URL_SYSTEM_MD = `${BASE}/pi/system-md`;

export async function cargarInstruccion() {
  instruccionCargando.value = true;
  try {
    const res = await fetch(URL_SYSTEM_MD, { headers: hdrs() });
    if (!res.ok) return;
    const data = await res.json();
    if (data.ok) {
      instruccion.value = data.contenido || '';
      instruccionPath.value = data.path || '';
      instruccionExiste.value = !!data.existe;
    }
  } catch {
    // Silencioso: si el server no responde, el panel queda como estaba
    // (vacío o con el último valor conocido). No es fatal.
  } finally {
    instruccionCargando.value = false;
  }
}

export async function guardarInstruccion(texto) {
  const contenido = String(texto ?? '');
  try {
    const res = await fetch(URL_SYSTEM_MD, {
      method: 'POST',
      headers: hdrs(),
      body: JSON.stringify({ contenido }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    // Confirmado por el server: recién ahora reflejamos el cambio en memoria.
    instruccion.value = contenido;
    instruccionExiste.value = contenido.trim().length > 0;
    return { ok: true, path: data.path };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}
