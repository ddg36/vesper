export async function copiarTexto(texto = '') {
 const value = String(texto?? '');
 if (!value) return false;

 // 1) Intentar via background (offscreen) con timeout para no colgarse
 if (globalThis.__aurora_enExtension?.value && globalThis.__aurora_bgRequest) {
 try {
 const p = globalThis.__aurora_bgRequest({ type: 'CLIPBOARD_WRITE', text: value });
 const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('clipboard bg timeout')), 1200));
 await Promise.race([p, timeout]);
 // Verificamos que realmente esté en clipboard si podemos
 return true;
 } catch (e) {
 console.warn('[clipboard] bgRequest falló, fallback a navigator', e?.message||e);
 }
 }

 // 2) API moderna - requiere gesto de usuario pero el botón ya lo es
 if (navigator.clipboard?.writeText) {
 try { 
 await navigator.clipboard.writeText(value); 
 return true; 
 } catch (e) { 
 console.warn('[clipboard] navigator.clipboard falló', e?.message||e);
 }
 }

 // 3) Fallback legacy execCommand
 try {
 const el = document.createElement('textarea');
 el.value = value;
 el.setAttribute('readonly', '');
 el.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none';
 document.body.appendChild(el);
 el.focus();
 el.select();
 el.setSelectionRange(0, value.length);
 const ok = document.execCommand('copy');
 document.body.removeChild(el);
 if (ok) return true;
 } catch (e) {
 console.warn('[clipboard] execCommand falló', e?.message||e);
 }

 // 4) Último intento: copiar via offscreen directo si existe
 try {
 if (globalThis.__aurora_bgRequest) {
 await globalThis.__aurora_bgRequest({ type: 'CLIPBOARD_WRITE', text: value });
 return true;
 }
 } catch {}

 return false;
}

export async function leerTexto() {
 if (globalThis.__aurora_enExtension?.value && globalThis.__aurora_bgRequest) {
 try {
 const res = await globalThis.__aurora_bgRequest({ type: 'CLIPBOARD_READ' });
 if (res?.text!== undefined) return res.text;
 } catch (_) {}
 }
 if (navigator.clipboard?.readText) return navigator.clipboard.readText();
 return '';
}
