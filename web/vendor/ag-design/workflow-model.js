import { indexed, recordId } from "./run-dom.js";

/** Validate bounds, endpoints and acyclicity before changing the visible workflow. */
export function checkWorkflow(graph, blocks) {
  if (!graph || typeof graph !== "object")
    throw new TypeError("A workflow is required");
  const nodes = indexed(graph.nodes, 40, (node) => {
    const id = recordId(node?.id);
    if (!blocks.has(node.kind))
      throw new TypeError("Unknown workflow block type");
    const input =
      node.input == null
        ? null
        : {
            nodeId: recordId(node.input.nodeId),
            field: recordId(node.input.field),
          };
    return { id, kind: node.kind, input };
  });
  const edges = indexed(graph.edges, 80, (edge) => {
    const id = recordId(edge?.id);
    const from = recordId(edge.from);
    const to = recordId(edge.to);
    if (!nodes.has(from) || !nodes.has(to) || from === to)
      throw new TypeError("Invalid edge endpoints");
    return { id, from, to, label: String(edge.label ?? "").slice(0, 120) };
  });
  const outgoing = new Map();
  const incoming = new Map();
  for (const id of nodes.keys()) {
    outgoing.set(id, []);
    incoming.set(id, []);
  }
  for (const edge of edges.values()) {
    const parents = incoming.get(edge.to);
    if (parents.includes(edge.from))
      throw new TypeError("Duplicate workflow connection");
    parents.push(edge.from);
    outgoing.get(edge.from).push(edge.to);
  }
  for (const node of nodes.values()) {
    if (!node.input) continue;
    const parent = nodes.get(node.input.nodeId);
    if (
      !parent ||
      !incoming.get(node.id).includes(parent.id) ||
      !blocks.get(parent.kind).outputs.includes(node.input.field)
    )
      throw new TypeError(
        "Inputs must refer to a direct predecessor's declared output",
      );
  }
  const pending = new Map();
  const depth = new Map();
  const queue = [];
  for (const [id, parents] of incoming) {
    pending.set(id, parents.length);
    depth.set(id, 0);
    if (!parents.length) queue.push(id);
  }
  for (let index = 0; index < queue.length; index++) {
    const parent = queue[index];
    for (const id of outgoing.get(parent)) {
      depth.set(id, Math.max(depth.get(id), depth.get(parent) + 1));
      const remaining = pending.get(id) - 1;
      pending.set(id, remaining);
      if (!remaining) queue.push(id);
    }
  }
  if (queue.length !== nodes.size)
    throw new TypeError("A workflow cannot contain a cycle");
  // Keep sibling order stable when an upstream dependency moves a step to another level.
  const levels = [];
  for (const node of nodes.values()) {
    const rank = depth.get(node.id);
    (levels[rank] ??= []).push(node);
  }
  return {
    nodes: Array.from(nodes.values()),
    edges: Array.from(edges.values()),
    incoming,
    levels,
  };
}
