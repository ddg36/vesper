const wsUrl = process.argv[2];
const expression = process.argv.slice(3).join(' ');
if (!wsUrl || !expression) throw new Error('usage: node script.mjs websocketUrl expression');
const ws = new WebSocket(wsUrl);
let id = 0;
ws.onopen = () => ws.send(JSON.stringify({ id: ++id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
ws.onmessage = event => {
  const message = JSON.parse(String(event.data));
  if (message.id !== id) return;
  process.stdout.write(JSON.stringify(message, null, 2));
  ws.close();
};
ws.onerror = error => { console.error(error); process.exitCode = 1; };
