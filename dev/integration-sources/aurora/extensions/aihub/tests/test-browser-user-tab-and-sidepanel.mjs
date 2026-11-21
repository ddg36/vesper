import assert from 'node:assert/strict';
import fs from 'node:fs';

const tools = fs.readFileSync('src/tools/builtin.py', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');

assert.match(tools,
  /async def productividad_tabs_list[\s\S]*?payload\["owner"\] = _duenio_workspace\(caller\)[\s\S]*?ext_cmd\("tabs_list", payload/,
  'aurora.tabs.list debe ligar el grant al mismo owner que usará browser.*');
assert.match(background,
  /case 'tabs_list':[\s\S]*?_grantExplicitUserTabs\(params\?\.owner, tabs\)/,
  'tabs_list debe conceder acceso temporal a las tabs que realmente enumeró');
assert.match(background,
  /EXPLICIT_USER_TAB_GRANT_MS = 10 \* 60 \* 1000/,
  'el grant debe expirar en vez de ser permiso permanente');
assert.doesNotMatch(background, /case 'sidepanel_screenshot'/,
  'la captura del side panel no debe depender del service worker');
assert.match(tools,
  /async def browser_sidepanel_screenshot[\s\S]*?cdp_gateway\.targets\(\)[\s\S]*?Page\.captureScreenshot/,
  'la tool debe descubrir y capturar el sidepanel mediante el gateway CDP central');
assert.doesNotMatch(tools,
  /async def browser_sidepanel_screenshot[\s\S]{0,1200}?ext_cmd\(\"sidepanel_screenshot\"/,
  'la captura del side panel no debe pasar por la extensión');
assert.doesNotMatch(tools, /\"cdp_url\"\s*:/,
  'el endpoint CDP no debe ser configurable desde la tool');
assert.match(tools,
  /name="aurora\.browser\.sidepanel_screenshot"[\s\S]*?handler=browser_sidepanel_screenshot/,
  'debe existir una tool explícita para capturar el side panel');

console.log('BROWSER_USER_TAB_AND_SIDEPANEL_OK');
