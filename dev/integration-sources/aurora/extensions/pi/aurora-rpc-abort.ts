// Pi 0.84.x RPC abort delegates to AgentSession.abort(), which omits the
// separate summary controllers used by the terminal's Escape handler.
// Adapt only Aurora's RPC process; leave the installed Pi package untouched.
const installed = Symbol.for('aurora.rpc.abortSummaries');

export function installRpcSummaryAbort(prototype: any) {
  if (Object.prototype.hasOwnProperty.call(prototype, installed)) return;
  for (const method of ['abort', 'abortCompaction', 'abortBranchSummary']) {
    if (typeof prototype[method] !== 'function') throw new Error(`Pi no expone ${method} para cancelar resúmenes`);
  }
  const abort = prototype.abort;
  prototype.abort = function (...args: unknown[]) {
    this.abortCompaction();
    this.abortBranchSummary();
    return abort.apply(this, args);
  };
  Object.defineProperty(prototype, installed, { value: true });
}
