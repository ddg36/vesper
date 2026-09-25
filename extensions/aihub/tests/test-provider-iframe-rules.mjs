import assert from 'node:assert/strict';
import fs from 'node:fs';

// Cada proveedor que el RPC falso (cloud_shim) expone tiene que poder cargar en
// un iframe: XFO y CSP removidos para su dominio. Si falta, el iframe no monta y
// el RPC de ese proveedor falla con "iframe no disponible" sin pista clara.

const rules = JSON.parse(fs.readFileSync('extensions/aihub/rules.json', 'utf8'));
const shim = fs.readFileSync('src/llm/cloud_shim.py', 'utf8');

const xfo = rules.find(r => r.action.responseHeaders.some(h => /Frame-Options/i.test(h.header)));
const csp = rules.find(r => r.action.responseHeaders.some(h => /Content-Security-Policy/i.test(h.header)));
assert.ok(xfo && csp, 'deben existir reglas de XFO y CSP');

const DOMINIOS = {
  chatgpt: ['chatgpt.com', 'chat.openai.com'],
  gemini: ['gemini.google.com'],
  claude: ['claude.ai'],
  deepseek: ['chat.deepseek.com'],
  qwen: ['chat.qwen.ai'],
  grok: ['grok.com'],
  perplexity: ['perplexity.ai'],
  kimi: ['kimi.com', 'kimi.moonshot.cn'],
  poe: ['poe.com'],
};

const providers = [...shim.matchAll(/^\s{4}"([a-z]+)":\s*\{"name"/gm)].map(m => m[1]);
assert.ok(providers.includes('chatgpt') && providers.includes('poe'), 'PROVIDERS parseado');

for (const provider of providers) {
  const dominios = DOMINIOS[provider];
  assert.ok(dominios, `falta mapear el dominio de ${provider} en este test`);
  const enXfo = dominios.some(d => xfo.condition.requestDomains.includes(d));
  const enCsp = dominios.some(d => csp.condition.requestDomains.includes(d));
  assert.ok(enXfo, `${provider}: ningún dominio (${dominios}) en la regla XFO`);
  assert.ok(enCsp, `${provider}: ningún dominio (${dominios}) en la regla CSP`);
}

console.log('PROVIDER_IFRAME_RULES_OK');
