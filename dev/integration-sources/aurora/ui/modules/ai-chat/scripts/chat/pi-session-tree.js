// Pi groups by parentSessionPath, then orders families by latest activity.
// Canonical path keys come from Pi's own path normalizer on the host.
export function sessionTreeRows(sessions) {
  const nodes = new Map(sessions.map(session => [session.sessionKey || session.path, {
    session, children: [], parent: null,
    activity: Number(new Date(session.modified)) || 0,
  }]));
  for (const node of nodes.values()) {
    node.parent = nodes.get(node.session.parentSessionKey || node.session.parentSessionPath) || null;
  }
  // Imported/corrupt files may contain cycles. Keep them selectable as roots.
  for (const node of nodes.values()) {
    const seen = new Set([node]);
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (seen.has(parent)) { node.parent = null; break; }
      seen.add(parent);
    }
  }
  const roots = [];
  for (const node of nodes.values()) {
    (node.parent ? node.parent.children : roots).push(node);
    for (let parent = node.parent; parent; parent = parent.parent) {
      parent.activity = Math.max(parent.activity, node.activity);
    }
  }
  const recent = (a, b) => b.activity - a.activity;
  roots.sort(recent);
  for (const node of nodes.values()) node.children.sort(recent);
  const rows = [], stack = roots.slice().reverse().map(node => ({ node, depth: 0 }));
  while (stack.length) {
    const { node, depth } = stack.pop();
    rows.push({ ...node.session, treeDepth: depth });
    for (let i = node.children.length - 1; i >= 0; i--) stack.push({ node: node.children[i], depth: depth + 1 });
  }
  return rows;
}
