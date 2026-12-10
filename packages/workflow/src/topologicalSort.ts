import type { WorkflowEdge, WorkflowNode } from './types.js';

export class WorkflowCycleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkflowCycleError';
  }
}

/**
 * Computes a deterministic Kahn topological sort over workflow nodes.
 * Preserves declaration order when multiple nodes have zero in-degree.
 */
export function sortTopologicalOrder(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
): string[] {
  const nodeIndex = new Map<string, number>();
  const adjacency = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();

  nodes.forEach((node, idx) => {
    nodeIndex.set(node.id, idx);
    adjacency.set(node.id, new Set<string>());
    inDegree.set(node.id, 0);
  });

  for (const edge of edges) {
    if (!nodeIndex.has(edge.from) || !nodeIndex.has(edge.to)) {
      continue;
    }
    if (edge.from === edge.to) {
      continue;
    }
    const targets = adjacency.get(edge.from)!;
    if (!targets.has(edge.to)) {
      targets.add(edge.to);
      inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const node of nodes) {
    if ((inDegree.get(node.id) ?? 0) === 0) {
      queue.push(node.id);
    }
  }

  const sorted: string[] = [];
  while (queue.length > 0) {
    queue.sort((a, b) => (nodeIndex.get(a) ?? 0) - (nodeIndex.get(b) ?? 0));
    const current = queue.shift()!;
    sorted.push(current);

    for (const next of adjacency.get(current) ?? []) {
      const updated = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, updated);
      if (updated === 0) {
        queue.push(next);
      }
    }
  }

  if (sorted.length !== nodes.length) {
    const remaining = nodes
      .filter((n) => !sorted.includes(n.id))
      .map((n) => n.name)
      .join(', ');
    throw new WorkflowCycleError(
      `Workflow graph contains a cycle involving: ${remaining}`,
    );
  }

  return sorted;
}

/**
 * Returns all node IDs reachable downstream from a given starting node ID.
 */
export function getDownstreamNodeIds(
  startNodeId: string,
  edges: WorkflowEdge[],
): string[] {
  const visited = new Set<string>();
  const queue = [startNodeId];
  const downstream: string[] = [];

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const edge of edges) {
      if (edge.from === current && !visited.has(edge.to) && edge.to !== startNodeId) {
        visited.add(edge.to);
        downstream.push(edge.to);
        queue.push(edge.to);
      }
    }
  }

  return downstream;
}
