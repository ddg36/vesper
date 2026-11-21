import { hablar } from '../voz/voz.js';
import { copiarTexto } from '../../../../components/shared/clipboard.js';

const Toast = () => globalThis.Toast || { setStatus() {}, show() {} };

const RE_ITEM_NUMERADO = /^(\s*)(\d+)\.(\s+)/;
function renumerarListasMarkdown(texto) {
  const lineas = texto.split('\n');
  let contador = 0;
  let dentroDeLista = false;
  for (let i = 0; i < lineas.length; i++) {
    const m = lineas[i].match(RE_ITEM_NUMERADO);
    if (m) {
      contador = dentroDeLista ? contador + 1 : 1;
      dentroDeLista = true;
      lineas[i] = lineas[i].replace(RE_ITEM_NUMERADO, `${m[1]}${contador}.${m[3]}`);
      continue;
    }
    if (dentroDeLista && (/^\s*#{1,6}\s/.test(lineas[i]) || /^\s*[-*•]\s/.test(lineas[i]))) {
      dentroDeLista = false;
    }
  }
  return lineas.join('\n');
}

export async function copiarMensaje(texto) {
  if (!texto) return;
  const ok = await copiarTexto(renumerarListasMarkdown(texto));
  Toast().setStatus(ok ? 'Copiado al portapapeles' : 'Error al copiar');
}

export async function añadirAScratchpad(texto) {
  if (!texto) return;
  try {
    const { sendMarkdownToScratchpad } = await import('../../../../components/scratchpad/destination-dialog.js?v=v1');
    const result = await sendMarkdownToScratchpad(texto, {
      dialogTitle: 'Guardar respuesta en Scratchpad',
      newTitle: 'Respuesta de AI Chat',
      success: saved => `${saved.mode === 'new' ? 'Nueva nota creada' : 'Añadido'} · ${saved.pageTitle}`,
    });
    if (result?.cancelled) return;
    Toast().setStatus(result?.ok ? `Guardado en Scratchpad · ${result.pageTitle}` : 'No se guardó en Scratchpad');
  } catch (e) {
    Toast().setStatus(`Error: ${e.message}`);
  }
}

// Alias temporal para consumidores internos que todavía importan el nombre
// antiguo. Ya no escribe "notas" en Nexus: delega al Scratchpad DB-first.
export const añadirANotas = añadirAScratchpad;

export function reformularRespuesta(regenerarRespuesta, msg) {
  Toast().setStatus('Regenerando…');
  setTimeout(() => regenerarRespuesta(msg), 100);
}

export function leerMensaje(texto) {
  if (!texto) return;
  hablar(texto);
  Toast().setStatus('Leyendo…');
}
