import { signal } from '../../store.js';
import { getJSON, postJSON } from './api.js';
import { onEvento } from './eventos-ws.js';

export const runtimeApprovals = signal([]);
export const runtimeApprovalCapacity = signal({ active: 0, max: 32 });

let started = false;
let inFlight = null;
let pollTimer = null;
const POLL_MS = 30000;

export function refreshRuntimeApprovals() {
  if (inFlight) return inFlight;
  inFlight = getJSON('/runtime/approvals')
    .then(r => {
      runtimeApprovals.value = Array.isArray(r?.pending) ? r.pending : [];
      if (r?.capacity && typeof r.capacity === 'object') {
        runtimeApprovalCapacity.value = {
          active: Math.max(0, Number(r.capacity.active) || 0),
          max: Math.max(1, Number(r.capacity.max) || 32),
        };
      }
      return runtimeApprovals.value;
    })
    .catch(() => runtimeApprovals.value)
    .finally(() => { inFlight = null; });
  return inFlight;
}

export function initRuntimeApprovals() {
  if (!started) {
    started = true;
    onEvento('runtime_approvals', datos => {
      if (Array.isArray(datos?.pending)) {
        runtimeApprovals.value = datos.pending;
        if (datos?.capacity && typeof datos.capacity === 'object') {
          runtimeApprovalCapacity.value = {
            active: Math.max(0, Number(datos.capacity.active) || 0),
            max: Math.max(1, Number(datos.capacity.max) || 32),
          };
        }
      } else {
        refreshRuntimeApprovals();
      }
    });
    // Red de seguridad para reconexiones o eventos perdidos. El camino normal
    // es push por /eventos, no polling frecuente.
    pollTimer = globalThis.setInterval(() => {
      if (globalThis.document?.visibilityState === 'hidden') return;
      refreshRuntimeApprovals();
    }, POLL_MS);
  }
  return refreshRuntimeApprovals();
}

export function stopRuntimeApprovalsPollingForTests() {
  if (pollTimer) globalThis.clearInterval(pollTimer);
  pollTimer = null;
  started = false;
}

export async function decideRuntimeApproval(approvalId, decision) {
  const verb = decision === 'approve' ? 'approve' : 'deny';
  const result = await postJSON(`/runtime/approvals/${encodeURIComponent(approvalId)}/${verb}`, {});
  if (result?.ok) {
    runtimeApprovals.value = runtimeApprovals.value.filter(item => item.id !== approvalId);
  } else {
    await refreshRuntimeApprovals();
  }
  return result;
}
