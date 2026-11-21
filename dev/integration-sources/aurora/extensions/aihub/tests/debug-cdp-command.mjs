const wsUrl = process.argv[2];
const method = process.argv[3];
const params = process.argv[4] ? JSON.parse(process.argv[4]) : {};
if (!wsUrl || !method) throw new Error('usage: node script.mjs websocketUrl method [jsonParams]');
const ws = new WebSocket(wsUrl);
let id = 0;
ws.onopen = () => ws.send(JSON.stringify({ id: ++id, method, params }));
ws.onmessage = event => {
  const message = JSON.parse(String(event.data));
  if (message.id !== id) return;
  process.stdout.write(JSON.stringify(message, null, 2));
  ws.close();
};
ws.onerror = error => { console.error(error); process.exitCode = 1; };
