import { getModelSpec, MODEL_CATALOG } from '@flowbench/metrics';
import type {
  CaseNodeSpec,
  GoldenDataset,
  GoldenTestCase,
  RecordedModelOutcome,
} from '@flowbench/runner';
import { parseWorkflow, type WorkflowGraph, type WorkflowNode } from '@flowbench/workflow';

function roleReasoningSensitivity(role: WorkflowNode['role']): number {
  switch (role) {
    case 'reasoner':
      return 0.92;
    case 'synthesizer':
      return 0.42;
    case 'extractor':
      return 0.35;
    case 'verifier':
      return 0.28;
    case 'router':
      return 0.22;
    default:
      return 0.5;
  }
}

function deterministicUnit(seed: number, key: string): number {
  let h = seed + 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

/**
 * Builds a deterministic structural benchmark suite for a user-uploaded n8n or LangGraph workflow
 * so the real FlowOptimizer and WorkflowPatcher can analyze, score, and patch any custom DAG.
 */
export function buildStructuralDatasetFromWorkflow(
  graph: WorkflowGraph,
): GoldenDataset {
  const cases: GoldenTestCase[] = [];
  const llmOrder = graph.llmNodes;

  for (let i = 0; i < 30; i++) {
    const idx = i + 1;
    const nodeSpecs: Record<string, CaseNodeSpec> = {};

    llmOrder.forEach((node, nodePos) => {
      const sensitivity = roleReasoningSensitivity(node.role);
      const baseIn =
        node.avgInputTokensHint ??
        Math.max(280, Math.round((node.systemPrompt.length + node.promptTemplate.length) * 0.65) + 260);
      const baseOut = node.avgOutputTokensHint ?? (node.role === 'synthesizer' ? 180 : 120);
      const prevNode = nodePos > 0 ? llmOrder[nodePos - 1] : undefined;

      const modelOutcomes: Record<string, RecordedModelOutcome> = {};
      for (const spec of MODEL_CATALOG) {
        const threshold = sensitivity * (0.65 + (idx % 5) * 0.08);
        const cap =
          node.role === 'reasoner'
            ? spec.reasoningStrength
            : spec.instructionStrength * 0.7 + spec.reasoningStrength * 0.3;

        const rand = deterministicUnit(idx * 31 + nodePos * 17, spec.id);
        const failProb = Math.max(0, (threshold - cap) * 0.85);
        const failed = rand < failProb;

        modelOutcomes[spec.id] = {
          output: {
            [`${node.id}_ok`]: !failed,
            [`${node.id}_model`]: spec.id,
            status: failed ? 'degraded' : 'verified',
          },
          schemaValid: !failed || node.role !== 'extractor',
          inputTokens: baseIn + (idx % 30),
          outputTokens: baseOut + (idx % 18),
          latencyMs: Math.round(
            (spec.baseLatencyMs + baseOut * spec.msPerOutputToken) * (0.92 + (idx % 4) * 0.04),
          ),
          failureReason: failed
            ? `${node.name} degraded under ${spec.displayName} capability threshold`
            : undefined,
        };
      }

      nodeSpecs[node.id] = {
        dependsOnNodes: prevNode ? [prevNode.id] : undefined,
        modelOutcomes,
      };
    });

    const lastNode = llmOrder[llmOrder.length - 1];
    cases.push({
      id: `custom-${String(idx).padStart(2, '0')}`,
      label: `Custom Trace #${idx}`,
      category: 'structural_eval',
      input: {
        trace_id: idx,
        workflow: graph.name,
      },
      assertions: lastNode
        ? [
            {
              id: 'end_to_end_ok',
              description: `Terminal node ${lastNode.name} completed without upstream cascade failure`,
              path: `${lastNode.id}_ok`,
              operator: 'equals',
              expected: true,
            },
          ]
        : [],
      nodeSpecs,
    });
  }

  const firstModel = graph.llmNodes[0]?.currentModel || 'claude-3-5-sonnet';
  const baselineSpec = getModelSpec(firstModel);

  return {
    id: `custom-${Date.now()}`,
    name: `${graph.name} (Structural DAG Evaluation)`,
    domain: 'Custom Uploaded Workflow',
    description:
      'Structural DAG sensitivity benchmark synthesized from parsed node roles, prompt lengths, and topological edges.',
    baselineModel: baselineSpec.tier === 'frontier' ? baselineSpec.id : 'claude-3-5-sonnet',
    defaultMonthlyRuns: 100000,
    cases,
  };
}

export function parseCustomWorkflowInput(rawText: string): {
  graph: WorkflowGraph;
  dataset: GoldenDataset;
} {
  const graph = parseWorkflow(rawText);
  if (graph.llmNodes.length === 0) {
    throw new Error(
      'No LLM nodes detected in this workflow. Expected LangChain chat/agent nodes, HTTP LLM calls, or LangGraph LLM nodes.',
    );
  }
  const dataset = buildStructuralDatasetFromWorkflow(graph);
  return { graph, dataset };
}
