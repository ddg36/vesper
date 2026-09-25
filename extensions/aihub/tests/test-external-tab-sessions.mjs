import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  endpointToTabSession, isProviderConversationUrl, normalizeExternalTabSessions, tabSessionTarget,
} from '../../../ui/components/ai-chat/external-tab-sessions.js';

const now = Date.now();
const chatgptEndpoint = {
  endpointId: 'tab:81:0', tabId: 81, frameId: 0, surface: 'tab', mode: 'top-level',
  providerId: 'chatgpt', conversationKey: 'https://chatgpt.com/c/exact', pageTitle: 'Trabajo',
  state: 'generating', lastHeartbeat: now,
};
const tab = endpointToTabSession(chatgptEndpoint);
assert.equal(tab.id, 'tab:81');
assert.equal(tab.paneId, 'tab:81');
assert.equal(tab.label, 'Tab · ChatGPT');
assert.equal(tab.status, 'working');
assert.deepEqual(tabSessionTarget(tab), {
  tabId: 81, paneId: 'tab:81', provider: 'chatgpt', url: 'https://chatgpt.com/c/exact',
});

assert.equal(endpointToTabSession({ ...tab, surface: 'embedded', providerId: 'chatgpt' }), null);
assert.equal(endpointToTabSession({ ...tab, frameId: 3, providerId: 'chatgpt' }), null);
assert.equal(isProviderConversationUrl('chatgpt', 'https://chatgpt.com/c/abc'), true);
assert.equal(isProviderConversationUrl('chatgpt', 'https://chatgpt.com/'), false);
assert.equal(isProviderConversationUrl('deepseek', 'https://chat.deepseek.com/a/chat/s/abc'), true);
assert.equal(isProviderConversationUrl('deepseek', 'https://chat.deepseek.com/'), false);
assert.equal(isProviderConversationUrl('claude', 'https://claude.ai/chat/abc'), true);
assert.equal(isProviderConversationUrl('claude', 'https://claude.ai/new'), false);
assert.equal(isProviderConversationUrl('meta', 'https://www.meta.ai/prompt/abc-123'), true);
assert.equal(isProviderConversationUrl('meta', 'https://www.meta.ai/'), false);
assert.equal(endpointToTabSession({
  endpointId: 'tab:70:0', surface: 'tab', mode: 'top-level', frameId: 0, tabId: 70,
  providerId: 'meta', state: 'idle', conversationKey: 'https://www.meta.ai/prompt/xyz',
}).label, 'Tab · Meta AI', 'Meta debe generar sesión espejo (steering/reprocesar/adjuntar)');
assert.equal(endpointToTabSession({
  tabId: 90, frameId: 0, surface: 'tab', mode: 'top-level', providerId: 'chatgpt',
  conversationKey: 'https://chatgpt.com/', state: 'idle',
}), null, 'una portada normal no debe convertirse en sesión');
const pendingCreatedTab = endpointToTabSession({
  tabId: 91, frameId: 0, surface: 'tab', mode: 'top-level', providerId: 'chatgpt',
  conversationKey: 'https://chatgpt.com/', state: 'idle', createdByVesper: true,
});
assert.equal(pendingCreatedTab.id, 'tab:91');
assert.equal(pendingCreatedTab.pendingConversation, true,
  'una tab creada desde Vesper debe reflejarse mientras abre su conversación');

const sessions = normalizeExternalTabSessions([
  { ...chatgptEndpoint, source: 'registry', state: 'idle', lastHeartbeat: now + 1000 },
  { ...chatgptEndpoint, source: 'chrome.tabs', state: 'generating', lastHeartbeat: now },
  { tabId: 22, frameId: 0, surface: 'tab', mode: 'top-level', providerId: 'deepseek', conversationKey: 'https://chat.deepseek.com/a/chat/s/abc', state: 'idle', lastHeartbeat: now - 5, source: 'chrome.tabs' },
  { tabId: 404, frameId: 0, surface: 'tab', mode: 'top-level', providerId: 'chatgpt', conversationKey: 'https://chatgpt.com/c/closed', state: 'idle', lastHeartbeat: now + 2000 },
]);
assert.equal(sessions.length, 2,
  'un endpoint registrado sin confirmación de chrome.tabs no debe crear una tab fantasma');
assert.equal(sessions[0].id, 'tab:81');
assert.equal(sessions[0].status, 'working');
assert.equal(sessions[1].label, 'Tab · DeepSeek');

const background = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');
assert.match(background, /VESPER_CDP_DELIVER[\s\S]*tabId:\s*msg\.tabId != null/,
  'el puente UI → background debe conservar el tabId exacto');
assert.match(background, /Promise\.all\(\[VesperEndpointRegistry\.list\(\), chrome\.tabs\.query\(\{\}\)\]\)/,
  'las tabs abiertas deben sobrevivir a heartbeats viejos o recargas de extensión');
assert.match(background, /VESPER_AI_TAB_CREATE[\s\S]*chrome\.tabs\.create\(\{ url, active: false \}\)/,
  'el sidepanel debe poder crear una tab real sin robar el primer plano');
assert.match(background, /createdByVesper: _vesperCreatedAiTabs\.has\(tab\.id\)/,
  'la tab recién creada debe reflejarse antes de obtener su URL de conversación');
const cdpDeliver = fs.readFileSync(new URL('../background/cdp-deliver.js', import.meta.url), 'utf8');
assert.match(cdpDeliver, /Page\.captureScreenshot/,
  'la vista original debe provenir de una captura visual CDP, no de reconstruir el DOM');

console.log('external tab sessions: ok');
