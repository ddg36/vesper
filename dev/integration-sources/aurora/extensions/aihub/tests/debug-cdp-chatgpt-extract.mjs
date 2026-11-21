import fs from 'node:fs';
const raw = JSON.parse(fs.readFileSync('extensions/aihub/tests/debug-cdp-chatgpt.out.json', 'utf8'));
const value = JSON.parse(raw.result.result.value);
fs.writeFileSync('extensions/aihub/tests/debug-cdp-chatgpt-summary.json', JSON.stringify({
  href: value.href,
  driverChatgpt: value.driverChatgpt,
  driverChatgptMethods: value.driverChatgptMethods,
  cycleKeys: value.cycleKeys,
  lectorKeys: value.lectorKeys,
  turnSummaries: value.turnSummaries,
}, null, 2));
console.log('summary written');
