const wsUrl = process.argv[2];
if (!wsUrl) throw new Error('missing websocket URL');
const expression = `(() => {
  const text = document.body?.innerText || '';
  const globals = Object.keys(globalThis).filter(key => /aurora|vigilia|relay|chatgpt/i.test(key)).sort();
  const driver = globalThis.__vigiliaDriverChatgpt;
  let turnSummaries = [];
  let lectorKeys = [];
  try {
    const turns = driver?.turnosDelModelo?.() || [];
    turnSummaries = turns.slice(-8).map(turn => ({
      id: driver.idTurno?.(turn),
      text: (driver.zonaVisible?.(turn) || []).map(node => node?.textContent || '').join('\\n'),
      html: (driver.zonaVisible?.(turn) || []).map(node => node?.innerHTML || '').join('\\n').slice(-12000),
    }));
    lectorKeys = Object.keys(globalThis.__vigiliaLector?.crear?.(driver) || {});
  } catch (error) {
    turnSummaries = [{ error: String(error?.stack || error) }];
  }
  const buttons = [...document.querySelectorAll('button')].map(button => ({
    text: (button.innerText || '').trim().slice(0, 120),
    aria: button.getAttribute('aria-label'),
    title: button.getAttribute('title'),
    disabled: button.disabled,
  })).filter(item => item.text || item.aria || item.title).slice(-80);
  return JSON.stringify({
    href: location.href,
    title: document.title,
    bodyTail: text.slice(-16000),
    globals,
    hasRelay: Boolean(globalThis.__auroraRelayV2),
    relayKeys: globalThis.__auroraRelayV2 ? Object.keys(globalThis.__auroraRelayV2) : [],
    relayProviderKeys: globalThis.__auroraRelayV2?.providers ? Object.keys(globalThis.__auroraRelayV2.providers) : [],
    driverChatgpt: globalThis.__vigiliaDriverChatgpt ? Object.keys(globalThis.__vigiliaDriverChatgpt) : [],
    driverChatgptMethods: globalThis.__vigiliaDriverChatgpt ? Object.entries(globalThis.__vigiliaDriverChatgpt).filter(([, value]) => typeof value === 'function').map(([key]) => key) : [],
    cycleKeys: globalThis.__vigiliaCiclo ? Object.keys(globalThis.__vigiliaCiclo) : [],
    turnSummaries,
    lectorKeys,
    buttons,
  });
})()`;

const ws = new WebSocket(wsUrl);
let id = 0;
ws.onopen = () => {
  ws.send(JSON.stringify({ id: ++id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
};
ws.onmessage = event => {
  const message = JSON.parse(String(event.data));
  if (message.id !== id) return;
  process.stdout.write(JSON.stringify(message, null, 2));
  ws.close();
};
ws.onerror = error => { console.error(error); process.exitCode = 1; };
