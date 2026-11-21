import assert from 'node:assert/strict';
import { installRpcSummaryAbort } from '../../pi/aurora-rpc-abort';

class Session {
  calls: string[] = [];
  abortCompaction() { this.calls.push('compact'); }
  abortBranchSummary() { this.calls.push('branch'); }
  async abort(value: string) { this.calls.push(value); return 'idle'; }
}
installRpcSummaryAbort(Session.prototype);
installRpcSummaryAbort(Session.prototype); // /reload must not wrap twice.
const session = new Session();
assert.equal(await session.abort('agent'), 'idle');
assert.deepEqual(session.calls, ['compact', 'branch', 'agent']);
const other = new Session();
await other.abort('other');
assert.deepEqual(session.calls, ['compact', 'branch', 'agent']);
assert.deepEqual(other.calls, ['compact', 'branch', 'other']);
assert.throws(() => installRpcSummaryAbort({ abort() {} }), /abortCompaction/);
console.log('PI_RPC_SUMMARY_ABORT_OK');
