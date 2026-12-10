import { inferProviderFromModelAndType, type N8nRawDocument } from './n8nParser.js';
import type { LangGraphRawDocument } from './langgraphParser.js';
import type {
  DiffLine,
  ModelMixAssignment,
  PatchDiffEntry,
  PatchResult,
  WorkflowGraph,
  WorkflowNode,
} from './types.js';

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function resolveAssignedModel(
  node: WorkflowNode,
  assignments: ModelMixAssignment,
): string | undefined {
  return (
    assignments[node.id] ??
    assignments[node.originalNodeId] ??
    assignments[node.name] ??
    assignments[node.patchTargetNodeName]
  );
}

/**
 * Computes a readable line-by-line diff between two JSON strings with surrounding context.
 */
export function computeJsonDiff(
  beforeJson: string,
  afterJson: string,
  contextLines = 2,
): DiffLine[] {
  const beforeLines = beforeJson.split('\n');
  const afterLines = afterJson.split('\n');
  const maxLen = Math.max(beforeLines.length, afterLines.length);

  // Use LCS DP on smaller files or line-aligned LCS for accurate diffs
  const n = beforeLines.length;
  const m = afterLines.length;
  if (n * m > 250_000) {
    // Fallback for unusually huge workflows
    const quick: DiffLine[] = [];
    for (let i = 0; i < maxLen; i++) {
      const b = beforeLines[i];
      const a = afterLines[i];
      if (b === a && b !== undefined) {
        quick.push({ type: 'context', lineNumberBefore: i + 1, lineNumberAfter: i + 1, content: b });
      } else {
        if (b !== undefined) quick.push({ type: 'removed', lineNumberBefore: i + 1, content: b });
        if (a !== undefined) quick.push({ type: 'added', lineNumberAfter: i + 1, content: a });
      }
    }
    return quick;
  }

  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (beforeLines[i] === afterLines[j]) {
        dp[i]![j] = dp[i + 1]![j + 1]! + 1;
      } else {
        dp[i]![j] = Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
      }
    }
  }

  const rawDiff: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (beforeLines[i] === afterLines[j]) {
      rawDiff.push({
        type: 'context',
        lineNumberBefore: i + 1,
        lineNumberAfter: j + 1,
        content: beforeLines[i]!,
      });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      rawDiff.push({
        type: 'removed',
        lineNumberBefore: i + 1,
        content: beforeLines[i]!,
      });
      i++;
    } else {
      rawDiff.push({
        type: 'added',
        lineNumberAfter: j + 1,
        content: afterLines[j]!,
      });
      j++;
    }
  }
  while (i < n) {
    rawDiff.push({ type: 'removed', lineNumberBefore: i + 1, content: beforeLines[i]! });
    i++;
  }
  while (j < m) {
    rawDiff.push({ type: 'added', lineNumberAfter: j + 1, content: afterLines[j]! });
    j++;
  }

  const changedIndices = new Set<number>();
  rawDiff.forEach((line, idx) => {
    if (line.type !== 'context') {
      for (
        let k = Math.max(0, idx - contextLines);
        k <= Math.min(rawDiff.length - 1, idx + contextLines);
        k++
      ) {
        changedIndices.add(k);
      }
    }
  });

  if (changedIndices.size === 0) {
    return [];
  }

  return rawDiff.filter((_, idx) => changedIndices.has(idx));
}

function patchN8nNodeParameters(
  parameters: Record<string, unknown>,
  nextModel: string,
): { fieldPath: string; previousModel: string } {
  const existingModel = parameters.model;

  if (existingModel && typeof existingModel === 'object' && !Array.isArray(existingModel)) {
    const rl = existingModel as Record<string, unknown>;
    const prev = typeof rl.value === 'string' ? rl.value : '';
    rl.value = nextModel;
    return { fieldPath: 'parameters.model.value', previousModel: prev };
  }

  if (typeof existingModel === 'string') {
    parameters.model = nextModel;
    return { fieldPath: 'parameters.model', previousModel: existingModel };
  }

  if (parameters.options && typeof parameters.options === 'object') {
    const options = parameters.options as Record<string, unknown>;
    if (typeof options.model === 'string') {
      const prev = options.model;
      options.model = nextModel;
      return { fieldPath: 'parameters.options.model', previousModel: prev };
    }
  }

  const rawJsonBody = parameters.jsonBody;
  if (typeof rawJsonBody === 'string') {
    try {
      const parsed = JSON.parse(rawJsonBody) as Record<string, unknown>;
      const prev = typeof parsed.model === 'string' ? parsed.model : '';
      parsed.model = nextModel;
      parameters.jsonBody = JSON.stringify(parsed, null, 2);
      return { fieldPath: 'parameters.jsonBody.model', previousModel: prev };
    } catch {
      const prevMatch = rawJsonBody.match(/"model"\s*:\s*"([^"]*)"/);
      const prev = prevMatch?.[1] ?? '';
      parameters.jsonBody = rawJsonBody.replace(
        /"model"\s*:\s*"[^"]*"/,
        `"model": "${nextModel}"`,
      );
      return { fieldPath: 'parameters.jsonBody', previousModel: prev };
    }
  }

  if (parameters.jsonBody && typeof parameters.jsonBody === 'object') {
    const body = parameters.jsonBody as Record<string, unknown>;
    const prev = typeof body.model === 'string' ? body.model : '';
    body.model = nextModel;
    return { fieldPath: 'parameters.jsonBody.model', previousModel: prev };
  }

  parameters.model = nextModel;
  return { fieldPath: 'parameters.model', previousModel: '' };
}

/**
 * Applies a ModelMixAssignment non-destructively to an n8n or LangGraph workflow.
 */
export class WorkflowPatcher {
  patch(graph: WorkflowGraph, assignments: ModelMixAssignment): PatchResult {
    const beforeJson = JSON.stringify(graph.rawDocument, null, 2);
    const cloned = deepClone(graph.rawDocument);
    const diffs: PatchDiffEntry[] = [];

    if (graph.format === 'n8n') {
      const doc = cloned as N8nRawDocument;
      for (const node of graph.llmNodes) {
        const nextModel = resolveAssignedModel(node, assignments);
        if (!nextModel || nextModel === node.currentModel) {
          continue;
        }

        const rawTarget = doc.nodes.find(
          (n) => n.name === node.patchTargetNodeName || n.id === node.originalNodeId,
        );
        if (!rawTarget) continue;

        rawTarget.parameters = rawTarget.parameters ?? {};
        const { fieldPath, previousModel } = patchN8nNodeParameters(
          rawTarget.parameters,
          nextModel,
        );
        const nextProvider = inferProviderFromModelAndType(
          nextModel,
          rawTarget.type,
        );

        diffs.push({
          nodeId: node.id,
          nodeName: node.name,
          patchTargetNodeName: rawTarget.name,
          fieldPath,
          previousModel: previousModel || node.currentModel,
          nextModel,
          previousProvider: node.provider,
          nextProvider,
        });
      }
    } else {
      const doc = cloned as LangGraphRawDocument;
      for (const node of graph.llmNodes) {
        const nextModel = resolveAssignedModel(node, assignments);
        if (!nextModel || nextModel === node.currentModel) {
          continue;
        }

        const rawTarget = doc.nodes.find(
          (n) => n.id === node.originalNodeId || n.name === node.originalName,
        );
        if (!rawTarget) continue;

        const previousModel = rawTarget.model ?? node.currentModel;
        const previousProvider = rawTarget.provider ?? node.provider;
        const nextProvider = inferProviderFromModelAndType(nextModel);

        rawTarget.model = nextModel;
        rawTarget.provider = nextProvider;

        diffs.push({
          nodeId: node.id,
          nodeName: node.name,
          patchTargetNodeName: rawTarget.id,
          fieldPath: `nodes[${rawTarget.id}].model`,
          previousModel,
          nextModel,
          previousProvider,
          nextProvider,
        });
      }
    }

    const patchedJson = JSON.stringify(cloned, null, 2);
    const unifiedDiff = computeJsonDiff(beforeJson, patchedJson);

    return {
      format: graph.format,
      patchedDocument: cloned,
      patchedJson,
      diffs,
      unifiedDiff,
    };
  }
}
