import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { patientFetch } from './patient-fetch.ts';

// A stream silent for 2 s: a 1.2 s patience drops it, a 30 min one waits it out.
const server = createServer((_q, r) => { r.writeHead(200); r.write('a'); setTimeout(() => r.end('b'), 2000); }).listen(0);
await new Promise(r => server.on('listening', r));
const url = `http://127.0.0.1:${(server.address() as any).port}/`;
const body = () => fetch(url).then(r => r.text()).catch(e => `dropped: ${e.cause?.code ?? e.message}`);
assert.equal(await patientFetch(0.02), true);
assert.match(await body(), /UND_ERR_BODY_TIMEOUT/, 'the swapped dispatcher is the one fetch uses');
await patientFetch();
assert.equal(await body(), 'ab');
server.close();
console.log('patient-fetch ok');
