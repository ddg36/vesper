import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const input = { value: '', innerText: '', textContent: '', focus() {} };
const sendButton = {
  disabled: false,
  getBoundingClientRect: () => ({ left: 10, top: 20, width: 20, height: 20 }),
};
let insertSucceeds = false;
let generating = false;
let submitAttempts = 0;
let submitFailuresRemaining = 0;
let submitDropsRemaining = 0;
const userTurns = [];

const provider = {
  id: 'chatgpt',
  observe: {
    getInput: () => input,
    readInputText: () => input.value,
    isGenerating: () => generating,
    getSendControl: () => submitFailuresRemaining > 0 ? null : sendButton,
    getUserTurns: () => userTurns,
    getUserTurnCount: () => userTurns.length,
    readUser: turn => turn.innerText,
  },
  act: {
    async insertText(_input, text) {
      await Promise.resolve();
      if (!insertSucceeds) return false;
      input.value = text;
      return true;
    },
    submit: async () => {
      submitAttempts += 1;
      if (submitFailuresRemaining > 0) {
        submitFailuresRemaining -= 1;
        return false;
      }
      if (submitDropsRemaining > 0) {
        submitDropsRemaining -= 1;
        input.value = '';
        return true;
      }
      userTurns.push({ innerText: input.value });
      input.value = '';
      generating = true;
      return true;
    },
    stopGeneration: () => true,
  },
};

const providerContext = vm.createContext({
  globalThis: null,
  location: { hostname: 'chatgpt.com', href: 'https://chatgpt.com/' },
  document: { hasFocus: () => false },
  Promise, JSON, String, Object, Array, Number, Boolean,
  sessionStorage: (() => {
    const values = new Map();
    return {
      getItem: key => values.has(key) ? values.get(key) : null,
      setItem: (key, value) => values.set(key, String(value)),
    };
  })(),
});
providerContext.globalThis = providerContext;
providerContext.window = providerContext;
providerContext.__vesperRelayV2 = {
  findProvider: () => provider,
};

const chrome = {
  debugger: {
    onDetach: { addListener() {} },
    async getTargets() { return []; },
    async attach() {},
    async detach() {},
    async sendCommand(_source, method, params = {}) {
      if (method === 'Runtime.evaluate') {
        let value = vm.runInContext(params.expression, providerContext);
        if (params.awaitPromise) value = await value;
        return { result: { value } };
      }
      return {};
    },
  },
};

const worker = vm.createContext({
  globalThis: null, chrome, URL, JSON, String, Number, Object, Array, Set, Map,
  Promise, setTimeout, clearTimeout,
});
worker.globalThis = worker;
vm.runInContext(fs.readFileSync(
  'extensions/aihub/background/cdp-deliver.js', 'utf8',
), worker, { filename: 'cdp-deliver.js' });

const failed = await worker.VesperCdpDeliver.deliver({
  urlFragment: 'chatgpt.com', op: 'text', payload: 'hola', tabId: 7,
});
assert.equal(failed.ok, false,
  'una Promise de insertText que resuelve false no puede convertirse en ok:true');
assert.match(String(failed.error || ''), /rechazó insertText sin foco|no persistió/);
assert.equal(input.value, '');

insertSucceeds = true;
const delivered = await worker.VesperCdpDeliver.deliver({
  urlFragment: 'chatgpt.com', op: 'text', payload: 'hola', tabId: 7,
});
assert.equal(delivered.ok, true);
assert.equal(input.value, 'hola');
assert.equal(delivered.largo, 4);

// Regresión real del caso Gemini: insertText ya dejó el feedback escrito,
// pero Send todavía no está reconciliado y submit() falla transitoriamente.
// deliverFeedback debe esperar/reintentar, sin duplicar, hasta que el mismo
// payload sea consumido.
input.value = '';
generating = false;
submitAttempts = 0;
submitFailuresRemaining = 2;
const feedback = await worker.VesperCdpDeliver.deliverFeedback({
  urlFragment: 'gemini.google.com',
  text: '[tool:test OK]\nRESULTADO=4821',
  tabId: 7,
  internal: false,
});
assert.equal(feedback.ok, true,
  `deliverFeedback debía recuperarse del Send todavía no listo: ${JSON.stringify(feedback)}`);
assert.equal(submitAttempts, 3,
  'debe reintentar la acción semántica hasta que el proveedor consuma el feedback');
assert.equal(input.value, '',
  'el feedback enviado no puede quedar retenido en el composer');
assert.equal(generating, true,
  'el envío CDP exitoso debe haber iniciado generación');

// Regresión real de ChatGPT + uvicorn --reload: el primer submit vacía el
// composer durante un detach/re-attach, pero no crea turno ni generación.
// Vacío por sí solo no puede convertirse en un receipt delivered.
input.value = '';
generating = false;
submitAttempts = 0;
submitFailuresRemaining = 0;
submitDropsRemaining = 1;
userTurns.length = 0;
const recovered = await worker.VesperCdpDeliver.deliverFeedback({
  urlFragment: 'chatgpt.com',
  text: '[tool:grep OK]\nresultado durable',
  requestId: 'vigilia-reload-race',
  tabId: 7,
  internal: false,
});
assert.equal(recovered.ok, true,
  `deliverFeedback debía reinsertar tras el falso vacío: ${JSON.stringify(recovered)}`);
assert.equal(submitAttempts, 2,
  'el submit sin turno debe reintentarse aunque haya vaciado el composer');
assert.equal(userTurns.length, 1,
  'la entrega sólo se confirma cuando existe un turno real del usuario');


const backgroundTransport = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');
assert.match(backgroundTransport,
  /for \(let intentoSubmit = 0; intentoSubmit < 5; intentoSubmit \+= 1\)/,
  'deliverFeedback debe reintentar el submit cuando el provider todavía no reconcilió Send');
assert.match(backgroundTransport,
  /if \(estadoAntes\.generando === true\)[\s\S]*return \{ ok: true/,
  'deliverFeedback no debe volver a pulsar Send si una pulsación anterior ya inició generación');
assert.match(backgroundTransport,
  /retenido[\s\S]*!retenido\.includes\(payloadFirma\)/,
  'deliverFeedback sólo puede reintentar mientras siga retenido el mismo feedback');
assert.doesNotMatch(backgroundTransport,
  /if \(composer\.ok && !String\(composer\.texto \|\| ''\)\.trim\(\)\) \{[\s\S]{0,100}return \{ ok: true/,
  'el composer vacío no puede confirmar una entrega sin turno o generación');
assert.match(backgroundTransport, /acceptedByTurn/,
  'el receipt debe reconocer un turno de usuario real');
assert.match(backgroundTransport, /acceptedByGeneration/,
  'el receipt puede reconocer el inicio inequívoco de generación');

const askSupervisor = fs.readFileSync('extensions/aihub/background/cloud-ask-supervisor.js', 'utf8');
assert.match(askSupervisor,
  /composer = await op\('composer'\)[\s\S]*Number\(composer\.largo \|\| 0\) === 0/,
  'el supervisor background debe verificar que el prompt persistió antes de submit');
assert.match(askSupervisor, /reason: 'cdp_text_no_persistio'/,
  'el fallo de persistencia debe tener diagnóstico propio en el supervisor');
const uiTransport = fs.readFileSync('ui/components/shared/cloud-cdp.js', 'utf8');
assert.match(uiTransport, /type: 'VESPER_CLOUD_ASK_CDP'/,
  'askCloudCdp debe delegar la transacción completa al supervisor background');

console.log('OK — CDP espera insertText async, confirma composer y reintenta feedback Gemini hasta consumirlo');
