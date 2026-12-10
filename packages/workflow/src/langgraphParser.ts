import { inferNodeRole, inferProviderFromModelAndType, slugifyNodeId } from './n8nParser.js';
import { sortTopologicalOrder } from './topologicalSort.js';
import type { WorkflowEdge, WorkflowGraph, WorkflowNode } from './types.js';

export interface LangGraphRawNode {
  id: string;
  name?: string;
  label?: string;
  type?: string;
  role?: WorkflowNode['role'];
  model?: string;
  provider?: string;
  systemPrompt?: string;
  promptTemplate?: string;
  outputSchema?: Record<string, unknown>;
  avgInputTokens?: number;
  avgOutputTokens?: number;
}

export interface LangGraphRawEdge {
  from: string;
  to: string;
  condition?: string;
}

export interface LangGraphRawDocument extends Record<string, unknown> {
  name?: string;
  version?: string;
  framework?: string;
  entryPoint?: string;
  nodes: LangGraphRawNode[];
  edges: LangGraphRawEdge[];
}

/**
 * Parses declarative LangGraph JSON/YAML workflow specs into a WorkflowGraph.
 */
export class LangGraphParser {
  static isLangGraphDocument(doc: unknown): doc is LangGraphRawDocument {
    if (!doc || typeof doc !== 'object') return false;
    const candidate = doc as Record<string, unknown>;
    return (
      Array.isArray(candidate.nodes) &&
      Array.isArray(candidate.edges) &&
      !('connections' in candidate)
    );
  }

  parse(rawDoc: LangGraphRawDocument): WorkflowGraph {
    const idMap = new Map<string, string>();
    const nodes: WorkflowNode[] = rawDoc.nodes.map((raw) => {
      const normalizedId = slugifyNodeId(raw.id || raw.name || 'node');
      idMap.set(raw.id, normalizedId);
      const displayName = raw.label ?? raw.name ?? raw.id;
      const nodeType = raw.type ?? 'llm';
      const isLlm = nodeType !== 'tool' && nodeType !== 'branch';
      const model = raw.model ?? (isLlm ? 'gpt-4o' : '');

      return {
        id: normalizedId,
        name: displayName,
        originalNodeId: raw.id,
        originalName: displayName,
        patchTargetNodeName: raw.id,
        rawType: nodeType,
        role: raw.role ?? inferNodeRole(displayName, nodeType),
        isLlm,
        provider: isLlm
          ? raw.provider ?? inferProviderFromModelAndType(model)
          : 'system',
        currentModel: model,
        systemPrompt: raw.systemPrompt ?? '',
        promptTemplate: raw.promptTemplate ?? '',
        outputSchema: raw.outputSchema,
        avgInputTokensHint: raw.avgInputTokens,
        avgOutputTokensHint: raw.avgOutputTokens,
      };
    });

    const edges: WorkflowEdge[] = rawDoc.edges
      .map((edge) => {
        const from = idMap.get(edge.from) ?? slugifyNodeId(edge.from);
        const to = idMap.get(edge.to) ?? slugifyNodeId(edge.to);
        return {
          from,
          to,
          edgeType: edge.condition ? ('conditional' as const) : ('main' as const),
          conditionLabel: edge.condition,
        };
      })
      .filter((e) => e.from !== e.to);

    const topologicalOrder = sortTopologicalOrder(nodes, edges);
    const orderRank = new Map(topologicalOrder.map((id, idx) => [id, idx]));
    const llmNodes = nodes
      .filter((n) => n.isLlm)
      .sort((a, b) => (orderRank.get(a.id) ?? 0) - (orderRank.get(b.id) ?? 0));

    return {
      format: 'langgraph',
      name: rawDoc.name ?? 'Untitled LangGraph Workflow',
      version: rawDoc.version ?? '1.0',
      nodes,
      llmNodes,
      edges,
      topologicalOrder,
      rawDocument: rawDoc,
    };
  }
}
