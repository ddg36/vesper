import assert from 'node:assert/strict';
import fs from 'node:fs';
const s=fs.readFileSync('ui/modules/ai-chat/scripts/chat/cloud.js','utf8');
assert.match(s,/import \{[^}]*askCloudCdp[^}]*estadoCloudCdp[^}]*\} from .*cloud-cdp\.js/);
assert.doesNotMatch(s,/from .*cloud-ask\.js/);
for (const token of ['askCloud(','marcarCloudRunActivo','confirmarCloudAnswer','estadoRealDelIframe','urlRealDelIframe']) assert.equal(s.includes(token),false,token);
assert.match(s,/images:\s*adjImgs/); assert.match(s,/files:\s*adjFiles/);
console.log('CLOUD_CDP_AUTHORITATIVE_ASK_OK');
