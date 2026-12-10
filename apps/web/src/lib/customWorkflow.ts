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

function buildModelOutcomesForNode(
  node: WorkflowNode,
  idx: number,
  nodePos: number,
): Record<string, RecordedModelOutcome> {
  const sensitivity = roleReasoningSensitivity(node.role);
  const baseIn =
    node.avgInputTokensHint ??
    Math.max(
      280,
      Math.round((node.systemPrompt.length + node.promptTemplate.length) * 0.65) + 260,
    );
  const baseOut = node.avgOutputTokensHint ?? (node.role === 'synthesizer' ? 180 : 120);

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
  return modelOutcomes;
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
      const prevNode = nodePos > 0 ? llmOrder[nodePos - 1] : undefined;
      nodeSpecs[node.id] = {
        dependsOnNodes: prevNode ? [prevNode.id] : undefined,
        modelOutcomes: buildModelOutcomesForNode(node, idx, nodePos),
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

/**
 * Parses a custom GoldenDataset JSON or JSONL test case list against a parsed WorkflowGraph.
 * Hydrates missing nodeSpecs cleanly while preserving all user-supplied assertions and inputs.
 */
export function parseCustomDatasetInput(
  rawDatasetText: string,
  graph: WorkflowGraph,
): GoldenDataset {
  const trimmed = rawDatasetText.trim();
  if (!trimmed) {
    throw new Error('Dataset input is empty.');
  }

  // 1. Try full GoldenDataset JSON or array of cases
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      Array.isArray((parsed as GoldenDataset).cases)
    ) {
      const ds = parsed as GoldenDataset;
      if (ds.cases.length === 0) {
        throw new Error('Uploaded GoldenDataset contains 0 cases.');
      }
      return ds;
    }

    if (Array.isArray(parsed)) {
      return hydrateCasesArray(parsed, graph);
    }
  } catch (err) {
    // Only fall through to JSONL if JSON.parse failed
    if (err instanceof Error && err.message.includes('GoldenDataset')) {
      throw err;
    }
  }

  // 2. Parse JSONL lines
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const objects = lines.map((line, idx) => {
    try {
      return JSON.parse(line) as Record<string, unknown>;
    } catch {
      throw new Error(`Invalid JSONL at line ${idx + 1}.`);
    }
  });

  if (objects.length === 0) {
    throw new Error('No valid cases found in JSONL dataset.');
  }

  return hydrateCasesArray(objects, graph);
}

function hydrateCasesArray(
  items: unknown[],
  graph: WorkflowGraph,
): GoldenDataset {
  const llmOrder = graph.llmNodes;
  const lastNode = llmOrder[llmOrder.length - 1];

  const cases: GoldenTestCase[] = items.map((item, i) => {
    const idx = i + 1;
    const row = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const existingSpecs = row.nodeSpecs as Record<string, CaseNodeSpec> | undefined;
    const nodeSpecs: Record<string, CaseNodeSpec> = existingSpecs
      ? existingSpecs
      : Object.fromEntries(
          llmOrder.map((node, pos) => {
            const prev = pos > 0 ? llmOrder[pos - 1] : undefined;
            return [
              node.id,
              {
                dependsOnNodes: prev ? [prev.id] : undefined,
                modelOutcomes: buildModelOutcomesForNode(node, idx, pos),
              },
            ];
          }),
        );

    const assertions = Array.isArray(row.assertions)
      ? (row.assertions as GoldenTestCase['assertions'])
      : lastNode
        ? [
            {
              id: 'end_to_end_ok',
              description: `Terminal node ${lastNode.name} completed without cascade failure`,
              path: `${lastNode.id}_ok`,
              operator: 'equals' as const,
              expected: true,
            },
          ]
        : [];

    return {
      id: typeof row.id === 'string' ? row.id : `case-${String(idx).padStart(2, '0')}`,
      label:
        typeof row.label === 'string'
          ? row.label
          : `${graph.name} Case #${idx}`,
      category: typeof row.category === 'string' ? row.category : 'uploaded_case',
      expectedBranch:
        typeof row.expectedBranch === 'string' ? row.expectedBranch : undefined,
      input:
        row.input && typeof row.input === 'object'
          ? (row.input as Record<string, unknown>)
          : row,
      assertions,
      nodeSpecs,
    };
  });

  return {
    id: `uploaded-${Date.now()}`,
    name: `${graph.name} (Uploaded ${cases.length} Cases)`,
    domain: 'Uploaded Dataset',
    description: `User-uploaded golden evaluation dataset (${cases.length} cases).`,
    baselineModel: graph.llmNodes[0]?.currentModel || 'claude-3-5-sonnet',
    defaultMonthlyRuns: 100000,
    cases,
  };
}

export function parseCustomWorkflowInput(
  rawText: string,
  rawDatasetText?: string,
): {
  graph: WorkflowGraph;
  dataset: GoldenDataset;
  isStructuralEstimate: boolean;
} {
  const graph = parseWorkflow(rawText);
  if (graph.llmNodes.length === 0) {
    throw new Error(
      'No LLM nodes detected in this workflow. Expected LangChain chat/agent nodes, HTTP LLM calls, or LangGraph LLM nodes.',
    );
  }
  if (rawDatasetText && rawDatasetText.trim()) {
    const dataset = parseCustomDatasetInput(rawDatasetText, graph);
    return { graph, dataset, isStructuralEstimate: false };
  }
  const dataset = buildStructuralDatasetFromWorkflow(graph);
  return { graph, dataset, isStructuralEstimate: true };
}
