import { setTab } from '../../../store.js';
import { Toast } from '../../../components/shared/toast.js';
import { iconButtonClass, ICON_BTN_SQUARE } from '../../../components/shared/iconButton.js';
import { copiarTexto } from '../../../components/shared/clipboard.js';
import { getCloudToolPrimer, CLOUD_TOOL_PRIMER } from '../../../components/shared/cloud-tool-primer.js';
import { capturarIdeaRapida } from '../../scratchpad/scripts/notas.js?v=v44-stale-pageid-guard';
import { sendMarkdownToScratchpad } from '../../../components/scratchpad/destination-dialog.js?v=v1';

async function leerClipboard() {
 try {
 return await navigator.clipboard.readText();
 } catch {
 Toast.show('No se pudo leer el portapapeles (permiso denegado)', 'error');
 return null;
 }
}

async function aihubLoadClipboard() {
 const text = await leerClipboard();
 if (!text) { Toast.show('Portapapeles vacío', 'warning'); return; }
 try {
 await sendMarkdownToScratchpad(text, {
 dialogTitle: 'Guardar portapapeles en Scratchpad',
 newTitle: 'Portapapeles',
 success: saved => `${saved.mode === 'new'? 'Nueva nota creada' : 'Añadido'} · ${saved.pageTitle}`,
 });
 } catch (error) {
 Toast.show(`No se pudo guardar en Scratchpad: ${error?.message || error}`, 'error');
 }
}

async function quickIdea() {
 const text = await leerClipboard();
 if (!text) { Toast.show('Portapapeles vacío', 'warning'); return; }
 const res = capturarIdeaRapida(text);
 if (!res.ok) { Toast.show('No se pudo guardar la idea', 'error'); return; }
 Toast.show(`Idea guardada (${res.blockCount} en total)`, 'success');
}

function aihubOpenAddLlm() {
 setTab('ajustes');
 Toast.show('Agregá tu LLM custom abajo en Ajustes', 'info');
}

async function aihubInjectProtocol() {
 let tutorial = '';
 try {
 tutorial = await getCloudToolPrimer({ refresh: true });
 } catch (error) {
 console.warn('[aihubInjectProtocol] getCloudToolPrimer falló, usando fallback', error?.message||error);
 tutorial = CLOUD_TOOL_PRIMER;
 if (!tutorial || tutorial.length < 50) {
 Toast.show('Backend caído, usando tutorial base (' + (tutorial?.length||0) + ' chars)', 'warning');
 }
 }

 if (!tutorial) {
 Toast.show('No se pudo generar tutorial (vacío)', 'error');
 return;
 }

 try {
 const copiado = await copiarTexto(tutorial);
 // Doble verificación: si el bgRequest dijo ok pero el navegador no tiene permiso, intentamos navigator directo
 let finalOk = copiado;
 if (!copiado) {
 try { await navigator.clipboard.writeText(tutorial); finalOk = true; } catch {}
 }
 Toast.show(
 finalOk
? `Tutorial agéntico copiado (${tutorial.length.toLocaleString()} caracteres)`
 : 'No se pudo copiar el tutorial agéntico - revisa permisos de clipboard',
 finalOk? 'success' : 'error',
 );
 if (finalOk) console.log('[aihubInjectProtocol] copiado', tutorial.length);
 } catch (error) {
 console.error('[aihubInjectProtocol] error copiando', error);
 Toast.show('No se pudo copiar el tutorial agéntico: ' + (error?.message || error), 'error');
 // último intento desesperado: mostrar en prompt para copiar manual
 try { prompt('Copia manual:', tutorial.slice(0, 8000)); } catch {}
 }
}

async function quickScreenshot() {
 const bgReq = globalThis.__aurora_bgRequest;
 const enExt = globalThis.__aurora_enExtension?.value;
 if (!enExt ||!bgReq) { Toast.show('Requiere extensión activa', 'warning'); return; }
 Toast.show('Capturando…', 'loading');
 try {
 const res = await bgReq({ type: 'VISUAL_OBSERVE_ACTIVE_TAB' });
 if (!res?.success ||!res?.screenshot) throw new Error(res?.error || 'Sin imagen');
 const dataUrl = res.screenshot;
 try {
 const blob = await (await fetch(dataUrl)).blob();
 await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
 Toast.show('Screenshot copiado', 'success');
 } catch {
 await navigator.clipboard.writeText(dataUrl);
 Toast.show('Screenshot (dataUrl) copiado', 'warning');
 }
 fetch((globalThis.AURORA_BASE || 'http://localhost:7779') + '/ext/capture', {
 method: 'POST',
 headers: globalThis.AURORA_HDRS?.() || { 'Content-Type': 'application/json' },
 body: JSON.stringify({ tipo: 'screenshot', content: dataUrl, tab: res.tab || {}, ts: Date.now() }),
 }).catch(() => {});
 } catch (e) {
 Toast.show('Screenshot fallido: ' + e.message, 'error');
 }
}

async function quickCapturePage() {
 const bgReq = globalThis.__aurora_bgRequest;
 const enExt = globalThis.__aurora_enExtension?.value;
 if (!enExt ||!bgReq) { Toast.show('Requiere extensión activa', 'warning'); return; }
 Toast.show('Capturando página…', 'loading');
 try {
 const res = await bgReq({ type: 'CAPTURE_ACTIVE_TAB' });
 if (!res?.success) throw new Error(res?.error || 'Sin contenido');
 const texto = res.data || '';
 await copiarTexto(texto);
 Toast.show(`Página copiada (${texto.length.toLocaleString()} chars)`, 'success');
 } catch (e) {
 Toast.show('Captura fallida: ' + e.message, 'error');
 }
}

export const ACCIONES_MODULO = [
 { id: 'aihub-add-llm', icon: 'plus', title: 'Añadir LLM', onClick: aihubOpenAddLlm },
 { id: 'aihub-load-clipboard', icon: 'clipboard', title: 'Guardar portapapeles en Scratchpad', onClick: aihubLoadClipboard },
 { id: 'aihub-quick-idea', icon: 'spark', title: 'Captura rápida: guardar portapapeles como idea', onClick: quickIdea },
 { id: 'aihub-inject-protocol', icon: 'braces', title: 'Copiar tutorial agéntico de Pi Tools', onClick: aihubInjectProtocol },
];

export const ACCIONES_CAPTURA_RAPIDA = [
 {
 id: 'quick-screenshot',
 title: 'Screenshot rápido',
 icon: 'camera',
 onClick: quickScreenshot,
 },
 {
 id: 'quick-capture',
 title: 'Capturar página',
 icon: 'file-text',
 onClick: quickCapturePage,
 },
];
