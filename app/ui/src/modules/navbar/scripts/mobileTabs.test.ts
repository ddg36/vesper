// Run: node --experimental-strip-types ui/src/modules/navbar/scripts/mobileTabs.test.ts
import assert from 'node:assert/strict';
import { MOBILE_MAIN_TABS, mobileMoreTabs } from './mobileTabs.ts';

const tabs = ['home', 'ai-chat', 'scratchpad', 'wiki', 'productivity', 'settings', 'music'];
const more = mobileMoreTabs(tabs);
assert.deepEqual(MOBILE_MAIN_TABS, ['ai-chat', 'scratchpad', 'productivity', 'settings']);
assert.deepEqual(more, ['home', 'wiki', 'music']);
assert.deepEqual([...MOBILE_MAIN_TABS, ...more].sort(), [...tabs].sort());
assert.deepEqual(tabs, ['home', 'ai-chat', 'scratchpad', 'wiki', 'productivity', 'settings', 'music']);
assert.deepEqual(mobileMoreTabs(['settings', 'ai-chat']), []);
console.log('mobile navigation coverage ok');
