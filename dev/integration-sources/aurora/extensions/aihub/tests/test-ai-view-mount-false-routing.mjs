import assert from 'node:assert/strict';
import fs from 'node:fs';

const bridge = fs.readFileSync('ui/components/shared/ai-view-bridge.js', 'utf8');

assert.match(
  bridge,
  /if \(mount === false\)[\s\S]{0,450}const current = describeAIViews\(view\);[\s\S]{0,450}if \(!current\?\.active\) return;/,
  'mount=false must ignore surfaces where the semantic view is not already active',
);
assert.doesNotMatch(
  bridge,
  /Vista no montada: \${view}/,
  'an unrelated Aurora surface must not race the mounted surface with view_not_mounted',
);
console.log('AI_VIEW_MOUNT_FALSE_ROUTING_OK');
