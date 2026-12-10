import yaml from 'js-yaml';
import { LangGraphParser } from './langgraphParser.js';
import { N8nWorkflowParser } from './n8nParser.js';
import { WorkflowPatcher } from './patcher.js';
import type { ModelMixAssignment, PatchResult, WorkflowGraph } from './types.js';

export * from './types.js';
export * from './topologicalSort.js';
export * from './n8nParser.js';
export * from './langgraphParser.js';
export * from './patcher.js';

export class UnsupportedWorkflowFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedWorkflowFormatError';
  }
}

/**
 * Parses an n8n JSON string/object or LangGraph JSON/YAML string/object into a WorkflowGraph.
 */
export function parseWorkflow(input: string | unknown): WorkflowGraph {
  let doc: unknown = input;
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      throw new UnsupportedWorkflowFormatError('Workflow input is empty.');
    }
    try {
      doc = JSON.parse(trimmed);
    } catch {
      doc = yaml.load(trimmed);
    }
  }

  if (N8nWorkflowParser.isN8nDocument(doc)) {
    return new N8nWorkflowParser().parse(doc);
  }
  if (LangGraphParser.isLangGraphDocument(doc)) {
    return new LangGraphParser().parse(doc);
  }

  throw new UnsupportedWorkflowFormatError(
    'Unrecognized workflow document. Expected n8n JSON (nodes + connections) or LangGraph JSON/YAML (nodes + edges).',
  );
}

/**
 * Patches a parsed WorkflowGraph with a model-mix map without mutating the source document.
 */
export function patchWorkflow(
  graph: WorkflowGraph,
  assignments: ModelMixAssignment,
): PatchResult {
  return new WorkflowPatcher().patch(graph, assignments);
}
