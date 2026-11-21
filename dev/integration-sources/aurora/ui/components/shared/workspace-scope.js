// Un workspace explícito conserva su propia selección y disposición de UI.
// Las URLs habituales mantienen las claves existentes.
const params = new URLSearchParams(globalThis.location?.search || '');
export const workspaceId = (params.get('workspace') || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
export function scopeUIKey(key) {
  return workspaceId ? `${key}_workspace_${workspaceId}` : key;
}
