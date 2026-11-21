const wsUrl = process.argv[2];
if (!wsUrl) throw new Error('missing websocket URL');
const expression = `(() => {
  const driver = globalThis.__vigiliaContrato?.driverDe?.(location) || globalThis.__vigiliaDriverChatgpt;
  const provider = globalThis.__auroraRelayV2?.findProvider?.(location);
  const validar = globalThis.__vigiliaValidar?.validar;
  const turnos = Array.from(driver?.turnosDelModelo?.() || []);
  const turno = turnos.at(-1);
  const driverText = String(driver?.leerTurno?.(turno) || '');
  const relayText = String(provider?.observe?.readAssistant?.(turno) || '');
  const pres = Array.from(turno?.querySelectorAll?.('pre') || []);
  const code = String(pres.at(-1)?.textContent || pres.at(-1)?.innerText || '').trim();
  const compact = value => String(value || '').replace(/\\s+/g, '');
  const oldText = driverText || '';
  const oldWithCode = code && !compact(oldText).includes(compact(code)) ? oldText + '\\n\\n' + code : oldText;
  const fence = String.fromCharCode(96, 96, 96);
  const normalized = code && code.startsWith('{') && code.endsWith('}') ? oldText + '\\n\\n' + fence + 'json\\n' + code + '\\n' + fence : oldText;
  return JSON.stringify({
    href: location.href,
    turnId: driver?.idTurno?.(turno) || '',
    turnCount: turnos.length,
    driverText,
    relayText,
    code,
    oldHallazgo: validar?.(oldText),
    oldWithCodeHallazgo: validar?.(oldWithCode),
    normalized,
    normalizedHallazgo: validar?.(normalized),
  });
})()`;
const ws = new WebSocket(wsUrl);
let id = 0;
ws.onopen = () => ws.send(JSON.stringify({ id: ++id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
ws.onmessage = event => {
  const message = JSON.parse(String(event.data));
  if (message.id !== id) return;
  process.stdout.write(message.result?.result?.value || JSON.stringify(message, null, 2));
  ws.close();
};
ws.onerror = error => { console.error(error); process.exitCode = 1; };
