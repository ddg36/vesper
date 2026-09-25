import assert from 'node:assert/strict';
import fs from 'node:fs';

const view = fs.readFileSync('ui/modules/aurora/view/aurora.js', 'utf8');
const live = fs.readFileSync('ui/modules/aurora/scripts/live.js', 'utf8');

assert.match(view, /const SECTIONS = \['Live', 'Grid', 'Missions', 'Runtime', 'Services', 'LLM', 'Tools', 'MCP'\]/,
  'Live must remain first while Grid and Missions are exposed in Control Center');
assert.match(view, /const \[activeRaw, setActive\] = usePersistedState\('vesper_control_center_section', 'Live'\)/,
  'Control Center persiste la sección con Live como valor inicial');
assert.match(view, /const active = SECTIONS\.includes\(activeRaw\) \? activeRaw : 'Live'/,
  'Control Center sigue cayendo a Live si la sección persistida ya no existe');
assert.match(view, /function LiveView\(/,
  'Control Center must render a LiveView');
assert.match(view, /snapshot\.summary|snapshot\?\.summary/,
  'LiveView must consume snapshot summary data');
assert.match(view, /batch\.children|batch\?\.children/,
  'LiveView must render Multi Tool child telemetry');
assert.match(view, /setInterval\(\(\) => \{[\s\S]*loadLive\(\);[\s\S]*1500\)/,
  'Live polling must keep refreshing endpoint activity while Live, Grid or Missions is active');
assert.match(live, /VESPER_CONTROL_SNAPSHOT/,
  'Live data loader must request the unified Control Center snapshot');
assert.match(live, /HOME_FOCUS_TAB/,
  'Live controls must reuse the existing tab focus action');
assert.match(live, /result\?\.success/,
  'Tab focus must honor the HOME_FOCUS_TAB success contract');
assert.match(live, /VESPER_CONTROL_CANCEL_EXECUTION/,
  'Live cancellation must use the Control Center scoped cancellation action');
assert.match(view, />Abrir<\/\$\{Button\}>|>Abrir<\/\$\{Button\}/,
  'Live endpoint cards must expose an Open control');
assert.match(view, />Cancelar<\/\$\{Button\}>|>Cancelar<\/\$\{Button\}/,
  'Active executions must expose a Cancel control');
assert.match(view, />Identidad<\/\$\{Button\}>|>Identidad<\/\$\{Button\}/,
  'Live endpoint cards must expose identity editing');
assert.match(view, /IDENTITY_ROLES[\s\S]*DRIVER[\s\S]*NAVIGATOR/,
  'Identity editor must expose orchestration-ready roles');
assert.match(view, /identity\.role/,
  'Live endpoint cards must render the assigned human role');
assert.match(live, /VESPER_CONTROL_SET_IDENTITY/,
  'Identity writes must use the scoped Control Center action');

console.log('VESPER_CONTROL_LIVE_UI_OK');
