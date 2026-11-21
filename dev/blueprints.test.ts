import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BLUEPRINTS, discardBlueprint, saveBlueprint } from './blueprints.ts';

// Temporary disposable blueprint. No production source files are edited.
const name = 'studio-regression-' + process.pid;
const file = join(BLUEPRINTS, name + '.json');
assert.equal(existsSync(file), false, 'test name must not collide with a user blueprint');
try {
  const first = saveBlueprint(name, { title: 'valid state', page: '/', edits: [] });
  assert.equal(first.ok, true);
  const before = readFileSync(file, 'utf8');

  const rejected = saveBlueprint(name, {
    title: 'invalid replacement',
    page: '/',
    edits: [{
      file: 'ui/src/modules/ui-studio/scripts/code.ts',
      old: '___STUDIO_REGRESSION_NOT_FOUND___',
      new: 'new value',
    }],
  });
  assert.equal(rejected.ok, false, 'conflicting edits must be rejected');
  assert.equal(readFileSync(file, 'utf8'), before, 'valid saved blueprint must remain untouched');
} finally {
  discardBlueprint(name);
}
assert.equal(existsSync(file), false, 'temporary test blueprint is removed');
