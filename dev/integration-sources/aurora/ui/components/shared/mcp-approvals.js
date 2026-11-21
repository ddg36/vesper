import { signal } from '../../store.js';
import { getJSON, postJSON } from './api.js';
import { onEvento } from './eventos-ws.js';

export const mcpApprovals = signal([]);

let started = false;
let inFlight = null;

export function refreshMcpApprovals() {
  if (inFlight) return inFlight;
  inFlight = getJSON('/mcp/approvals')
    .then(r => {
      mcpApprovals.value = Array.isArray(r?.pending) ? r.pending : [];
      return mcpApprovals.value;
    })
    .catch(() => mcpApprovals.value)
    .finally(() => { inFlight = null; });
  return inFlight;
}

export function initMcpApprovals() {
  if (started) return refreshMcpApprovals();
  started = true;
  onEvento('mcp_approvals', datos => {
    if (Array.isArray(datos?.pending)) {
      mcpApprovals.value = datos.pending;
    } else {
      refreshMcpApprovals();
    }
  });
  return refreshMcpApprovals();
}

export async function decideMcpApproval(approvalId, decision) {
  const result = await postJSON(`/mcp/approvals/${encodeURIComponent(approvalId)}/decide`, { decision });
  // El backend emite mcp_approvals por WebSocket. Este filtro optimista evita
  // que la tarjeta quede visible durante el pequeño viaje de ida y vuelta.
  mcpApprovals.value = mcpApprovals.value.filter(item => item.id !== approvalId);
  return result;
}
