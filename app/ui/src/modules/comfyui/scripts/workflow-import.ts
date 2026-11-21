/** Describe an imported ComfyUI graph without executing or rewriting its nodes. */
export type WorkflowFormat = 'visual' | 'api';
export interface WorkflowSummary {
  format: WorkflowFormat;
  nodeCount: number;
  nodeTypes: string[];
}

export function inspectWorkflowJson(source: unknown): WorkflowSummary | null {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  const record = source as Record<string, unknown>;
  const graph = record.nodes && Array.isArray(record.nodes)
    ? record
    : record.prompt && typeof record.prompt === 'object' && !Array.isArray(record.prompt)
      ? record.prompt as Record<string, unknown>
      : record.workflow && typeof record.workflow === 'object' && !Array.isArray(record.workflow)
        ? record.workflow as Record<string, unknown>
        : record;

  if (Array.isArray(graph.nodes)) {
    const nodes = graph.nodes.filter((node): node is Record<string, unknown> =>
      !!node && typeof node === 'object' && !Array.isArray(node) && typeof node.type === 'string');
    if (!nodes.length || nodes.length !== graph.nodes.length) return null;
    return {
      format: 'visual',
      nodeCount: nodes.length,
      nodeTypes: [...new Set(nodes.map(node => String(node.type)))].slice(0, 12),
    };
  }

  const entries = Object.entries(graph);
  if (!entries.length || !entries.every(([id, node]) =>
    /^\d+$/.test(id) && !!node && typeof node === 'object' && !Array.isArray(node) &&
    typeof (node as Record<string, unknown>).class_type === 'string' &&
    !!(node as Record<string, unknown>).inputs &&
    typeof (node as Record<string, unknown>).inputs === 'object' &&
    !Array.isArray((node as Record<string, unknown>).inputs))) return null;
  return {
    format: 'api',
    nodeCount: entries.length,
    nodeTypes: [...new Set(entries.map(([, node]) =>
      String((node as Record<string, unknown>).class_type)))].slice(0, 12),
  };
}


/** Authoritative bindings returned by the Rust workflow inspector. */
export interface WorkflowInputBinding {
  node_id: string;
  input: string;
  value: string;
}
export interface WorkflowInspection {
  format: 'api' | 'visual' | 'invalid';
  node_count: number;
  positive: WorkflowInputBinding | null;
  negative: WorkflowInputBinding | null;
  model: WorkflowInputBinding | null;
  model_kind: 'checkpoint' | 'diffusion' | null;
  warnings: string[];
  can_generate: boolean;
}
export interface ImportedWorkflowSelection {
  name: string;
  workflow: unknown;
  inspection: WorkflowInspection;
}
