import assert from 'node:assert/strict';
import { quotaLevel, quotaPercent, validWindow, validQuota } from './codexQuota.ts';

const sample = {
  primary: { usedPercent: 19, remainingPercent: 81, windowMinutes: 300, resetsAt: 1793739570 },
  secondary: { usedPercent: 36, remainingPercent: 64, windowMinutes: 10080, resetsAt: 1794075555 },
  ordinaryUsageAllowed: true, fetchedAt: 1793720000, source: 'codex_app_server',
};
const parsed = validQuota(sample);
assert.equal(parsed?.primary?.remainingPercent, 81);
assert.equal(parsed?.secondary?.remainingPercent, 64);
assert.equal(parsed?.secondary?.windowMinutes, 10080);
assert.equal(parsed?.primary?.resetsAt, 1793739570);
assert.equal(quotaPercent(parsed?.primary?.remainingPercent), '81%');
assert.equal(quotaPercent(null), '—');
assert.equal(quotaPercent(NaN), '—');
assert.equal(quotaLevel(10), 'critical');
assert.equal(quotaLevel(25), 'low');
assert.equal(quotaLevel(81), 'ok');
assert.equal(quotaLevel(null), 'unknown');
assert.equal(validQuota({ ...sample, source: 'something-else' }), null);
assert.equal(validQuota({ ...sample, primary: null, secondary: null }), null);
assert.equal(validWindow({ remainingPercent: 0, usedPercent: 100 })?.remainingPercent, 0);
assert.equal(validWindow({ remainingPercent: -1, usedPercent: 101 }), null);
assert.equal(validWindow({ remainingPercent: undefined, usedPercent: 19 }), null);
assert.equal(validQuota({ ...sample, ordinaryUsageAllowed: false })?.ordinaryUsageAllowed, false);
console.log('Codex quota normalization and thresholds: ok');
