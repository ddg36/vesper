// Browser smoke for Files interactions. Isolated CDP tab and in-memory mock only.
import fs from 'node:fs/promises';

const base = 'http://127.0.0.1:9222';
const url = 'http://127.0.0.1:1420/files/';
const tab = await fetch(base + '/json/new?' + encodeURIComponent(url), { method: 'PUT' }).then(response => {
  if (!response.ok) throw Error('CDP tab failed: ' + response.status);
  return response.json();
});
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});
let callId = 0;
const pending = new Map();
const runtimeErrors = [];
ws.addEventListener('message', event => {
  const data = JSON.parse(event.data.toString());
  if (data.method === 'Runtime.exceptionThrown') runtimeErrors.push((data.params?.exceptionDetails?.exception?.description || data.params?.exceptionDetails?.text || 'exception').slice(0,1100));
  if (!data.id || !pending.has(data.id)) return;
  const { resolve, reject } = pending.get(data.id);
  pending.delete(data.id);
  if (data.error) reject(Error(JSON.stringify(data.error)));
  else resolve(data.result);
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++callId;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});
await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
const wait = (ms = 150) => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (predicate, limit = 2500) => {
  const deadline = Date.now() + limit;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await wait(60);
  }
  return Boolean(await predicate());
};
const evaluate = async expression => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw Error(result.exceptionDetails.text + ': ' + (result.exceptionDetails.exception?.description || ''));
  return result.result?.value;
};
const click = (selector, text = '') => evaluate(`(() => {
  const el=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e => !${JSON.stringify(text)} || e.textContent.includes(${JSON.stringify(text)}));
  if(!el)return false;el.click();return true;
})()`);
const dbl = (selector, text = '') => evaluate(`(() => {
  const el=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e => !${JSON.stringify(text)} || e.textContent.includes(${JSON.stringify(text)}));
  if(!el)return false;el.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));return true;
})()`);
const field = (label, value) => evaluate(`(() => {
  const el=document.querySelector('input[aria-label='+JSON.stringify(${JSON.stringify(label)})+']');
  if(!el)return false;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});
  el.dispatchEvent(new Event('input',{bubbles:true}));
  return true;
})()`);
const key = (keyName, mods = {}, selector = '.vesper-files-entry') => evaluate(`(() => {
  const el=document.querySelector(${JSON.stringify(selector)}) || document.querySelector('.vesper-files');
  if(!el)return false; if(el.focus)el.focus();
  return el.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(keyName)},bubbles:true,cancelable:true,
    ctrlKey:${Boolean(mods.ctrl)},shiftKey:${Boolean(mods.shift)},altKey:${Boolean(mods.alt)}}));
})()`);
const selectedCount = () => evaluate('document.querySelectorAll(".vesper-files-entry.is-active").length');
const listed = text => evaluate(`[...document.querySelectorAll(".vesper-files-entry")].some(e=>e.textContent.includes(${JSON.stringify(text)}))`);
const present = selector => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
const formSubmit = selector => evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)})?.closest('form');if(!el)return false;el.requestSubmit();return true;})()`);
const diagnostics = {};
const checked = [];
const check = (name, value) => { checked.push({ name, ok: Boolean(value) }); };
await wait(1300);

check('initial file listing', await listed('server-notes.md'));
check('no empty page filler', !(await evaluate('document.body.innerText')).includes('Explora y organiza'));
check('dotfiles hidden by default', !(await listed('.env.example')));
await click('button[title="Mostrar archivos ocultos (con punto)"]');
await wait();
check('show dotfiles', await listed('.env.example'));
await click('button[title="Ocultar archivos ocultos (con punto)"]');
await wait();
check('hide dotfiles', !(await listed('.env.example')));

await field('Buscar', 'server');
await wait();
check('instant name filtering', (await selectedCount()) === 0 && await listed('server-notes.md') && !(await listed('reference-image.png')));
await field('Buscar', '');
await wait();
check('filter reset', await listed('reference-image.png'));

await click('button[title="Ordenar"]');
await waitFor(() => present('.vesper-dropdown-menu-item'));
diagnostics.sortMenu = await evaluate('[...document.querySelectorAll(".vesper-dropdown-menu-item")].map(e=>e.textContent)');
check('sort menu', await click('.vesper-dropdown-menu-item', 'Tamaño'));
await wait();
check('size sort applied', await listed('server-notes.md'));
await click('button[title="Ordenar"]');
await waitFor(() => present('.vesper-dropdown-menu-item'));
await click('.vesper-dropdown-menu-item', 'Descendente');
await wait();
check('reverse sort', await present('.vesper-files-items.list'));

await click('.vesper-files-entry', 'server-notes.md');
await wait(80);
check('single select', (await selectedCount()) === 1);
const ctrlSelected = await evaluate(`(() => {
  const el=[...document.querySelectorAll('.vesper-files-entry')].find(e=>e.textContent.includes('reference-image.png'));
  if(!el)return false;el.dispatchEvent(new MouseEvent('click',{bubbles:true,ctrlKey:true}));return true;
})()`);
await wait(90);
check('Ctrl multi-select', ctrlSelected && (await selectedCount()) === 2);
const rangeSelected = await evaluate(`(() => {
  const el=[...document.querySelectorAll('.vesper-files-entry')].find(e=>e.textContent.includes('stage-preview.mp4'));
  if(!el)return false;el.dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}));return true;
})()`);
await wait(90);
check('Shift range-select', rangeSelected && (await selectedCount()) >= 2);
await key('a', {ctrl:true});
await wait(120);
check('Ctrl+A select all', (await selectedCount()) === 9);
await key('Escape');
await wait(110);
check('Escape clears selection', (await selectedCount()) === 0);

check('double click folder', await dbl('.vesper-files-entry','aurora'));
await waitFor(() => listed('extensions'));
diagnostics.afterDbl = await evaluate('({toolbar:document.querySelector(".vesper-files-breadcrumbs")?.textContent, entries:[...document.querySelectorAll(".vesper-files-entry")].slice(0,8).map(e=>e.textContent?.slice(0,30))})');
check('folder navigated', await listed('extensions'));
await click('button[title="Atrás"]');
await waitFor(() => listed('server-notes.md'));
check('back history', await listed('server-notes.md'));
await click('button[title="Adelante"]');
await waitFor(() => listed('extensions'));
check('forward history', await listed('extensions'));
const mouseButton = button => evaluate(`(() => {
  const target=document.querySelector('.vesper-files-entries');
  if(!target)return null;
  const down=new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:${button}});
  const up=new MouseEvent('mouseup',{bubbles:true,cancelable:true,button:${button}});
  const aux=new MouseEvent('auxclick',{bubbles:true,cancelable:true,button:${button}});
  const downAllowed=target.dispatchEvent(down);
  const upAllowed=target.dispatchEvent(up);
  const auxAllowed=target.dispatchEvent(aux);
  return { downPrevented: !downAllowed, upPrevented: !upAllowed, auxPrevented: !auxAllowed };
})()`);
const mouseBack = await mouseButton(3);
await waitFor(() => listed('server-notes.md'));
check('mouse button 4 goes back', Boolean(mouseBack?.downPrevented && mouseBack.upPrevented && mouseBack.auxPrevented && await listed('server-notes.md')));
const mouseForward = await mouseButton(4);
await waitFor(() => listed('extensions'));
check('mouse button 5 goes forward', Boolean(mouseForward?.downPrevented && mouseForward.upPrevented && mouseForward.auxPrevented && await listed('extensions')));
check('mouse buttons stay inside Files', await evaluate('location.pathname === "/files/"'));
await click('button[title="Fijar carpeta"]');
await wait(120);
check('pin location', await present('.vesper-files-favorites'));
await click('button[title="Atrás"]');
await wait(160);
check('favorite opens pinned folder', await click('.vesper-files-favorites .vesper-item','aurora'));
await waitFor(() => listed('extensions'));
check('favorite navigation', await listed('extensions'));

await key('l',{ctrl:true},'.vesper-files');
await wait(100);
check('Ctrl+L address', await present('input[aria-label="Editar ruta (Ctrl+L)"]'));
await field('Editar ruta (Ctrl+L)', 'vesper');
await formSubmit('input[aria-label="Editar ruta (Ctrl+L)"]');
await waitFor(() => listed('README.md'));
check('address navigation', await listed('README.md'));
await key('n',{ctrl:true,shift:true},'.vesper-files');
await wait(100);
check('Ctrl+Shift+N create folder', await present('input[aria-label="Nombre de carpeta"]'));
await field('Nombre de carpeta','testing-folder');
await formSubmit('input[aria-label="Nombre de carpeta"]');
await wait(200);
check('folder created', await listed('testing-folder'));
await click('.vesper-files-entry','testing-folder');
await wait(100);
await key('F2',{},'.vesper-files-entry');
await wait(100);
check('F2 rename', await present('input[aria-label="Renombrar"]'));
await field('Renombrar','renamed-folder');
await formSubmit('input[aria-label="Renombrar"]');
await wait(200);
check('rename persisted in mock', await listed('renamed-folder'));

await click('.vesper-files-entry', 'README.md');
await wait(70);
await key('c',{ctrl:true});
await wait(80);
check('Ctrl+C copy', (await evaluate('document.body.innerText')).includes('Copiar aquí'));
await dbl('.vesper-files-entry','renamed-folder');
await wait(160);
await key('v',{ctrl:true},'.vesper-files');
await wait(240);
check('Ctrl+V paste file', await listed('README.md'));
await key('Backspace',{},'.vesper-files');
await waitFor(() => listed('renamed-folder'));
check('Backspace parent', await listed('renamed-folder'));
await key('ArrowDown',{},'.vesper-files-entry');
await wait(80);
check('arrow keyboard selection', (await selectedCount()) >= 1);
await key('Escape');
await wait(80);

await click('.vesper-files-location','Laptop');
await waitFor(() => listed('server-notes.md'));
check('returned to root', await listed('server-notes.md'));
const nativeDrop = await evaluate(`(() => {
  const box=document.querySelector('.vesper-files-dropzone');
  const dt=new DataTransfer();
  dt.items.add(new File(['demo-data'],'sample-dropped.txt',{type:'text/plain'}));
  const over=new DragEvent('dragenter',{bubbles:true,cancelable:true,dataTransfer:dt});
  const end=new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt});
  if(!box)return false; box.dispatchEvent(over);box.dispatchEvent(end);return true;
})()`);
await waitFor(() => listed('sample-dropped.txt'));
check('OS drag and drop upload', nativeDrop && await listed('sample-dropped.txt'));

const internalDrop = await evaluate(`(() => {
  const from=[...document.querySelectorAll('.vesper-files-entry')].find(e=>e.textContent.includes('server-notes.md'));
  const dest=[...document.querySelectorAll('.vesper-files-entry')].find(e=>e.textContent.includes('models'));
  if(!from||!dest)return false;
  const dt=new DataTransfer();
  from.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt}));
  dest.dispatchEvent(new DragEvent('dragenter',{bubbles:true,cancelable:true,dataTransfer:dt}));
  dest.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt}));
  dest.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
  from.dispatchEvent(new DragEvent('dragend',{bubbles:true,cancelable:true,dataTransfer:dt}));
  return true;
})()`);
await wait(260);
check('drag move removed source', internalDrop && !(await listed('server-notes.md')));
await dbl('.vesper-files-entry','models');
await waitFor(() => listed('server-notes.md'));
check('drag move added target', await listed('server-notes.md'));
await click('.vesper-files-location','Laptop');
await wait(160);

const altDrop = await evaluate(`(() => {
  const from=[...document.querySelectorAll('.vesper-files-entry')].find(e=>e.textContent.includes('reference-image.png'));
  const dest=[...document.querySelectorAll('.vesper-files-entry')].find(e=>e.textContent.includes('aurora'));
  if(!from||!dest)return false;
  const dt=new DataTransfer();from.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:dt}));
  dest.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt,altKey:true}));
  window.__vesperTestDrag=dt;
  return true;
})()`);
await wait(160);
if (altDrop) await evaluate(`(() => {
  const dest=[...document.querySelectorAll('.vesper-files-entry')].find(e=>e.textContent.includes('aurora'));
  const dt=window.__vesperTestDrag;
  if(!dest||!dt)return false;
  dest.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt,altKey:true}));
  delete window.__vesperTestDrag;
  return true;
})()`);
await wait(170);
check('Alt+drag copies without removing original', altDrop && await listed('reference-image.png'));
await dbl('.vesper-files-entry','aurora');
await waitFor(() => listed('reference-image.png'));
check('Alt+drag destination received copy', await listed('reference-image.png'));
await click('.vesper-files-location','Laptop');
await waitFor(() => listed('stage-preview.mp4'));
await wait(220);

const rightClick = await evaluate(`(() => {
  const el=[...document.querySelectorAll('.vesper-files-entry')].find(e=>e.textContent.includes('stage-preview.mp4'));
  if(!el)return false;el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:400,clientY:300}));return true;
})()`);
await waitFor(() => present('.vesper-context-menu-content'));
check('context menu on right-click', rightClick && await present('.vesper-context-menu-content'));
await key('Escape',{},'.vesper-files');

check('grid switch', await click('button[title="Vista de cuadrícula"]'));
await wait(130);
check('grid layout', await present('.vesper-files-items.grid'));
check('list switch', await click('button[title="Vista de lista"]'));
await wait(130);
check('list layout', await present('.vesper-files-items.list'));
await click('.vesper-files-location', 'Servidor Windows');
await wait(170);
check('offline state', (await evaluate('document.body.innerText')).includes('Desconectado'));
await click('.vesper-files-location', 'Laptop');
await wait(170);

const desktopScreenshot = await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
await fs.writeFile(process.env.TEMP+'/vesper-files-vite-preview.png',Buffer.from(desktopScreenshot.data,'base64'));
await send('Emulation.setDeviceMetricsOverride',{width:500,height:780,deviceScaleFactor:1,mobile:false});
await wait(160);
check('mobile no horizontal overflow', await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'));
const mobileScreenshot = await send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
await fs.writeFile(process.env.TEMP+'/vesper-files-vite-mobile.png',Buffer.from(mobileScreenshot.data,'base64'));

const failed = checked.filter(item=>!item.ok);
console.log(JSON.stringify({url,tabId:tab.id,passed:checked.length-failed.length,total:checked.length,failures:failed.map(item=>item.name),diagnostics,runtimeErrors:runtimeErrors.slice(0,6)},null,2));
ws.close();
await fetch(base + '/json/close/' + tab.id).catch(() => {});
process.exit(failed.length || runtimeErrors.length ? 1 : 0);
