// Run: node --experimental-strip-types app/ui/components/basics/_shared/scrollFollow.test.ts
import assert from 'node:assert/strict';
import { ScrollFollow } from './scrollFollow.ts';

for (const name of ['chat transcript', 'long thinking box', 'running tool output']) {
  const follow = new ScrollFollow();
  follow.pinned(1000, 240);
  let top = 760;
  // As text grows, unchanged scrollTop is not evidence of user scrolling up.
  for (let height = 1010; height < 20000; height += 37) {
    assert.equal(follow.scrolled(top, height - top - 240), true, name);
    follow.pinned(height, 240);
    top = height - 240;
  }
  assert.equal(follow.scrolled(8000, 100), false, name + ': wheel/drag up stops following');
  follow.scrolled(7950, 150);
  assert.equal(follow.active, false);
  follow.scrolled(8990, 100);
  assert.equal(follow.active, false, name + ': moving down partway does not interrupt reading');
  follow.scrolled(9075, 4);
  assert.equal(follow.active, true, name + ': returning to the bottom resumes following');
  follow.pause();
  assert.equal(follow.active, false);
  follow.resume();
  assert.equal(follow.active, true);
  follow.reset();
  assert.equal(follow.active, true);
}
console.log('automatic scrolling and reader interruption: ok');
