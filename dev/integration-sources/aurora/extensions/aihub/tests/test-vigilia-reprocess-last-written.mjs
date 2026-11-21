import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ROOT = 'extensions/aihub/content-scripts/vigilia';
const ctx = vm.createContext({ globalThis: null, console, Date, JSON, Object, Array, String, Number, Boolean, Error, SyntaxError, RegExp, Map, Set, WeakMap, WeakSet });
ctx.globalThis = ctx;
for (const file of ['dom/lector/lector.js', 'dom/lector/validar.js']) {
  vm.runInContext(fs.readFileSync(`${ROOT}/${file}`, 'utf8'), ctx, { filename: file });
}

const turn = (id, text) => ({ id, textContent: text, childElementCount: 1, isConnected: true });
const make = turns => {
  const driver = {
    turnosDelModelo: () => [...turns],
    idTurno: t => t.id,
    zonaVisible: t => [{ textContent: t.textContent }],
    zonaEditor: () => [],
    desplegar: () => 0,
  };
  return ctx.__vigiliaLector.crear(driver);
};

const fence = raw => `\`\`\`json\n${raw}\n\`\`\``;
const OLD = fence('{"tool":"read","args":{"path":"old.txt"}}');
const NEW = fence('{"tool":"grep","args":{"pattern":"LATEST","path":"new.txt"}}');

{
  const lector = make([turn('old', OLD), turn('wait1', 'waiting'), turn('new', NEW), turn('wait2', 'waiting')]);
  const got = lector.leerUltimaSolicitud(ctx.__vigiliaValidar.validar);
  assert.equal(got.turno.id, 'new');
  assert.equal(got.hallazgo.tool, 'grep');
  assert.equal(got.hallazgo.args.pattern, 'LATEST');
}

{
  const broken = fence('{"tool":"write","args":{"path":"new.txt","content":"unterminated}');
  const lector = make([turn('old', OLD), turn('broken-new', broken), turn('wait', 'waiting')]);
  const got = lector.leerUltimaSolicitud(ctx.__vigiliaValidar.validar);
  assert.equal(got.turno.id, 'broken-new');
  assert.equal(got.hallazgo.ok, false);
  assert.match(got.hallazgo.error, /incomplete tool JSON/i);
}

{
  const two = `${OLD}\n${NEW}`;
  const lector = make([turn('older', OLD), turn('newest', two), turn('wait', 'waiting')]);
  const got = lector.leerUltimaSolicitud(ctx.__vigiliaValidar.validar);
  assert.equal(got.turno.id, 'newest');
  assert.equal(got.hallazgo.ok, true, `dos tools sueltas deben fusionarse: ${JSON.stringify(got.hallazgo)}`);
  assert.equal(got.hallazgo.tools.length, 2);
  assert.equal(got.hallazgo.reparado, undefined, 'varias tools juntas es el formato correcto, no una reparación');
}


{
  const steering = fs.readFileSync(`${ROOT}/puente/steering-isolated.js`, 'utf8');
  assert.match(steering, /replayBtn\.addEventListener\('click',[\s\S]{0,180}if \(waiting \|\| replayPending\) return;/,
    'el botón flotante debe bloquear doble click mientras espera ACK');
  assert.match(steering, /dataset\.control === 'reprocess' && \(waiting \|\| replayPending\)\) return;/,
    'el control avanzado debe bloquear doble click mientras espera ACK');
}

console.log('VIGILIA_REPROCESS_LAST_WRITTEN_READER_OK');
