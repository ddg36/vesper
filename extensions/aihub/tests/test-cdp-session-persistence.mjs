import fs from 'node:fs';
import assert from 'node:assert/strict';

const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const lifecycle = fs.readFileSync('extensions/aihub/content-scripts/relay/provider-lifecycle.js', 'utf8');
const llmcloud = fs.readFileSync('ui/modules/llmcloud/view/llmcloud.js', 'utf8');
const aiChat = fs.readFileSync('ui/modules/ai-chat/view/ai-chat.js', 'utf8');
const sessionKeys = fs.readFileSync('ui/components/shared/llm-sesiones.js', 'utf8');

assert.match(background, /async function _vigiliaPersistCdpSessionUrl\(owner = \{\}, snapshot = \{\}\)/,
  'background must own CDP session URL persistence');
assert.match(background, /\/db\/llm\/history/,
  'CDP persistence must write the sniffer history endpoint');
assert.match(background, /slot: 'sniffer'/,
  'CDP persistence must use the sniffer history slot');
assert.match(background, /void _vigiliaPersistCdpSessionUrl\(owner, snapshot\)/,
  'the normal CDP watcher must invoke session persistence');
assert.doesNotMatch(lifecycle, /sessionArmarTrasClick|sessionReportar|VESPER_LLM_SESSION_URL/,
  'provider lifecycle must not own the legacy click/DOM URL sniffer');
assert.match(llmcloud, /useMemo\(\(\) => restaurar\(izq\), \[izq\?\.id, listo, sesiones\]\)/,
  'LLM Cloud must recompute the iframe source when session history changes');
assert.match(llmcloud, /useMemo\(\(\) => restaurar\(der\), \[der\?\.id, listo, sesiones\]\)/,
  'the second LLM Cloud pane must also recompute its source');
assert.match(llmcloud, /const restaurada = paneId\n\s+\? \(sesiones\[claveSesion\(host, 'assistant-cloud', paneId\)\]/,
  'LLM Cloud must keep pane-specific restoration strict');
assert.match(background, /const paneId = String\(owner\.paneId \|\| snapshot\?\.context\?\.paneId/,
  'history writes must include the exact pane when available');
assert.match(sessionKeys, /if \(surface && pane\) return `\$\{surface\}:\$\{pane\}:\$\{host\}`/,
  'shared session keys must support pane-specific URLs');
assert.match(aiChat, /sesionesSniffer\[claveSesion\(host, surface, paneId\)\]/,
  'AI Chat must prefer the exact pane URL');
assert.match(aiChat, /const restaurada = paneId\n\s+\? sesionesSniffer\[claveSesion\(host, surface, paneId\)\]/,
  'pane sessions must not fall back to a surface-wide URL');
assert.doesNotMatch(aiChat, /\|\| sesionesSniffer\[claveSesion\(host, surface\)\]\n\s+\|\| sesionesSniffer\[claveSesion\(host, 'llmcloud', paneId\)\]/,
  'pane hydration must not mix assistant-cloud and llmcloud keys');
assert.match(aiChat, /if \(!usaExtPane \|\| sesionesSniffer === null\) return/,
  'AI Chat must not publish base URLs before history hydration');

console.log('CDP_SESSION_PERSISTENCE_OK');
