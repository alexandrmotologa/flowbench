import { getModelSpec } from '@flowbench/metrics';
import type { OptimizationResult } from '@flowbench/optimizer';
import {
  type ModelMixAssignment,
  patchWorkflow,
  type PatchResult,
  type WorkflowGraph,
} from '@flowbench/workflow';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface FlowbenchReportDocument {
  schemaVersion: string;
  generatedAt: string;
  workflowName: string;
  workflowFormat: 'n8n' | 'langgraph';
  datasetId: string;
  datasetName: string;
  slaTarget: number;
  slaSatisfied: boolean;
  searchStats: OptimizationResult['searchStats'];
  baseline: {
    model: string;
    passRate: number;
    costPer1kRuns: number;
    p95LatencyMs: number;
  };
  optimalMix: {
    label: string;
    assignments: Record<string, string>;
    passRate: number;
    wilsonCI: { low: number; high: number };
    mcnemarPValue: number;
    costPer1kRuns: number;
    p50LatencyMs: number;
    p95LatencyMs: number;
    finOps: OptimizationResult['optimalMix']['finOps'];
    perNodeStats: OptimizationResult['optimalMix']['perNodeStats'];
  };
  sensitivitySummary: Array<{
    nodeId: string;
    nodeName: string;
    role: string;
    classification: string;
    maxAccuracyDropOnFastModels: number;
    recommendedModel: string;
  }>;
  paretoFrontier: Array<{
    label: string;
    assignments: Record<string, string>;
    passRate: number;
    costPer1kRuns: number;
    p95LatencyMs: number;
    meetsSla: boolean;
    savingsPercent: number;
  }>;
  patchDiffs: PatchResult['diffs'];
}

export function buildJsonReport(
  result: OptimizationResult,
  patchResult?: PatchResult,
): FlowbenchReportDocument {
  return {
    schemaVersion: '1.0.0',
    generatedAt: new Date().toISOString(),
    workflowName: result.workflowName,
    workflowFormat: result.workflowFormat,
    datasetId: result.datasetId,
    datasetName: result.datasetName,
    slaTarget: result.minAccuracySla,
    slaSatisfied: result.slaSatisfied,
    searchStats: result.searchStats,
    baseline: {
      model: result.baselineModel,
      passRate: result.allFrontierBaseline.passRate,
      costPer1kRuns: result.allFrontierBaseline.costPer1kRuns,
      p95LatencyMs: result.allFrontierBaseline.p95LatencyMs,
    },
    optimalMix: {
      label: result.optimalMix.label,
      assignments: result.optimalMix.assignments,
      passRate: result.optimalMix.passRate,
      wilsonCI: result.optimalMix.wilsonCI,
      mcnemarPValue: result.optimalMix.mcnemarVsBaseline?.pValue ?? 1,
      costPer1kRuns: result.optimalMix.costPer1kRuns,
      p50LatencyMs: result.optimalMix.p50LatencyMs,
      p95LatencyMs: result.optimalMix.p95LatencyMs,
      finOps: result.optimalMix.finOps,
      perNodeStats: result.optimalMix.perNodeStats,
    },
    sensitivitySummary: result.sensitivitySummary.map((s) => ({
      nodeId: s.nodeId,
      nodeName: s.nodeName,
      role: s.role,
      classification: s.classification,
      maxAccuracyDropOnFastModels: s.maxAccuracyDropOnFastModels,
      recommendedModel: s.recommendedModel,
    })),
    paretoFrontier: result.paretoFrontier.map((p) => ({
      label: p.label,
      assignments: p.assignments,
      passRate: p.passRate,
      costPer1kRuns: p.costPer1kRuns,
      p95LatencyMs: p.p95LatencyMs,
      meetsSla: p.meetsSla,
      savingsPercent: p.finOps.savingsPercent,
    })),
    patchDiffs: patchResult?.diffs ?? [],
  };
}

export function exportJsonReport(
  result: OptimizationResult,
  patchResult?: PatchResult,
): string {
  return JSON.stringify(buildJsonReport(result, patchResult), null, 2);
}

export function exportMarkdownReport(
  result: OptimizationResult,
  patchResult?: PatchResult,
): string {
  const base = result.allFrontierBaseline;
  const opt = result.optimalMix;
  const lines: string[] = [];

  lines.push(`# flowbench Ablation Report: ${result.workflowName}`);
  lines.push('');
  lines.push(
    `Dataset: \`${result.datasetName}\` (${opt.totalCases} cases) | Format: \`${result.workflowFormat}\` | Target SLA: ${(result.minAccuracySla * 100).toFixed(1)}%`,
  );
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push('| Metric | All-Frontier Baseline | Optimal Pareto Mix | Delta |');
  lines.push('| :--- | ---: | ---: | ---: |');
  lines.push(
    `| End-to-End Pass Rate | ${(base.passRate * 100).toFixed(1)}% | ${(opt.passRate * 100).toFixed(1)}% | ${((opt.passRate - base.passRate) * 100).toFixed(1)} pp |`,
  );
  lines.push(
    `| Cost per 1k Runs | $${base.costPer1kRuns.toFixed(2)} | $${opt.costPer1kRuns.toFixed(2)} | -${opt.finOps.savingsPercent.toFixed(1)}% |`,
  );
  lines.push(
    `| Monthly Cost (${(result.monthlyRuns / 1000).toFixed(0)}k runs) | $${opt.finOps.baselineMonthlyUsd.toFixed(2)} | $${opt.finOps.candidateMonthlyUsd.toFixed(2)} | -$${opt.finOps.monthlySavingsUsd.toFixed(2)}/mo |`,
  );
  lines.push(
    `| p95 Latency | ${base.p95LatencyMs} ms | ${opt.p95LatencyMs} ms | ${opt.p95LatencyMs - base.p95LatencyMs} ms |`,
  );
  lines.push('');
  lines.push(
    `Search efficiency: evaluated ${result.searchStats.totalSweeps} sweeps instead of ${result.searchStats.exhaustiveSpaceSize.toLocaleString()} exhaustive combinations (${result.searchStats.reductionFactor}x reduction).`,
  );
  lines.push('');
  lines.push('## Per-node sensitivity and optimal assignment');
  lines.push('');
  lines.push('| Node | Role | Classification | Max Fast Drop | Assigned Model | Node Pass Rate | Cost / 1k |');
  lines.push('| :--- | :--- | :--- | ---: | :--- | ---: | ---: |');

  for (const summary of result.sensitivitySummary) {
    const nodeStat = opt.perNodeStats.find((s) => s.nodeId === summary.nodeId);
    const assigned = opt.assignments[summary.nodeId] ?? summary.recommendedModel;
    const modelName = getModelSpec(assigned).displayName;
    lines.push(
      `| ${summary.nodeName} | ${summary.role} | ${summary.classification} | ${(summary.maxAccuracyDropOnFastModels * 100).toFixed(1)} pp | ${modelName} | ${((nodeStat?.nodePassRate ?? 1) * 100).toFixed(1)}% | $${(nodeStat?.costPer1kRunsUsd ?? 0).toFixed(2)} |`,
    );
  }

  lines.push('');
  lines.push('## Pareto frontier');
  lines.push('');
  lines.push('| Configuration | Pass Rate | 95% Wilson CI | Cost / 1k | Savings | p95 Latency | Meets SLA |');
  lines.push('| :--- | ---: | :--- | ---: | ---: | ---: | :---: |');

  for (const p of result.paretoFrontier) {
    lines.push(
      `| ${p.label} | ${(p.passRate * 100).toFixed(1)}% | [${(p.wilsonCI.low * 100).toFixed(1)}%, ${(p.wilsonCI.high * 100).toFixed(1)}%] | $${p.costPer1kRuns.toFixed(2)} | ${p.finOps.savingsPercent.toFixed(1)}% | ${p.p95LatencyMs} ms | ${p.meetsSla ? 'Yes' : 'No'} |`,
    );
  }

  if (patchResult && patchResult.diffs.length > 0) {
    lines.push('');
    lines.push('## Config patch changes');
    lines.push('');
    for (const d of patchResult.diffs) {
      lines.push(
        `- \`${d.patchTargetNodeName}\` (${d.fieldPath}): \`${d.previousModel}\` -> \`${d.nextModel}\``,
      );
    }
  }

  lines.push('');
  return lines.join('\n');
}

export function exportJUnitXml(result: OptimizationResult): string {
  const opt = result.optimalMix;
  const slaPassed = opt.passRate >= result.minAccuracySla;
  const regressionDetected = opt.mcnemarVsBaseline?.significantRegression ?? false;

  const testCasesXml: string[] = [];

  // 1. SLA Gate assertion
  if (slaPassed) {
    testCasesXml.push(
      `    <testcase classname="flowbench.sla" name="EndToEndAccuracySLA" time="${(opt.p95LatencyMs / 1000).toFixed(3)}" />`,
    );
  } else {
    testCasesXml.push(
      `    <testcase classname="flowbench.sla" name="EndToEndAccuracySLA" time="${(opt.p95LatencyMs / 1000).toFixed(3)}">`,
      `      <failure message="Optimal mix pass rate ${(opt.passRate * 100).toFixed(2)}% fell below SLA ${(result.minAccuracySla * 100).toFixed(2)}%" type="SLABreach" />`,
      `    </testcase>`,
    );
  }

  // 2. McNemar paired gate
  if (!regressionDetected || slaPassed) {
    testCasesXml.push(
      `    <testcase classname="flowbench.stats" name="McNemarNonRegressionGate" time="0.001" />`,
    );
  } else {
    testCasesXml.push(
      `    <testcase classname="flowbench.stats" name="McNemarNonRegressionGate" time="0.001">`,
      `      <failure message="Statistically significant regression vs baseline (p=${opt.mcnemarVsBaseline?.pValue})" type="McNemarRegression" />`,
      `    </testcase>`,
    );
  }

  // 3. Individual golden test cases
  let caseFailures = 0;
  for (const trace of opt.caseTraces) {
    const timeSec = (trace.totalLatencyMs / 1000).toFixed(3);
    if (trace.passed) {
      testCasesXml.push(
        `    <testcase classname="flowbench.cases.${escapeXml(trace.category)}" name="${escapeXml(trace.caseId)}: ${escapeXml(trace.label)}" time="${timeSec}" />`,
      );
    } else {
      caseFailures++;
      testCasesXml.push(
        `    <testcase classname="flowbench.cases.${escapeXml(trace.category)}" name="${escapeXml(trace.caseId)}: ${escapeXml(trace.label)}" time="${timeSec}">`,
        `      <failure message="${escapeXml(trace.failureSummary ?? 'Case evaluation failed')}" type="CaseAssertionFailure" />`,
        `    </testcase>`,
      );
    }
  }

  const totalTests = 2 + opt.caseTraces.length;
  const totalFailures = (slaPassed ? 0 : 1) + caseFailures;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="flowbench" tests="${totalTests}" failures="${totalFailures}">`,
    `  <testsuite name="${escapeXml(result.workflowName)}" tests="${totalTests}" failures="${totalFailures}">`,
    ...testCasesXml,
    '  </testsuite>',
    '</testsuites>',
    '',
  ].join('\n');
}

export function exportPatchedWorkflow(
  graph: WorkflowGraph,
  assignments: ModelMixAssignment,
): PatchResult {
  return patchWorkflow(graph, assignments);
}

/**
 * Generates a copy-pasteable TypeScript routing map and helper for LangGraph / Vercel AI SDK.
 */
export function exportTypeScriptRouter(
  graph: WorkflowGraph,
  assignments: ModelMixAssignment,
  fallbackAssignments?: Record<string, string>,
): string {
  const entries = graph.llmNodes.map((node) => {
    const primary = assignments[node.id] ?? node.currentModel;
    const spec = getModelSpec(primary);
    const fb = fallbackAssignments?.[node.id];
    const fbPart = fb && fb !== primary ? `, fallback: '${fb}'` : '';
    return `  ${node.id}: { provider: '${spec.provider}', model: '${primary}'${fbPart} },`;
  });

  return [
    `// Generated by flowbench for ${graph.name}`,
    `export interface NodeModelRoute {`,
    `  provider: string;`,
    `  model: string;`,
    `  fallback?: string;`,
    `}`,
    ``,
    `export const FLOWBENCH_MODEL_MAP: Record<string, NodeModelRoute> = {`,
    ...entries,
    `};`,
    ``,
    `export function getNodeRoute(nodeId: keyof typeof FLOWBENCH_MODEL_MAP): NodeModelRoute {`,
    `  return FLOWBENCH_MODEL_MAP[nodeId];`,
    `}`,
    ``,
  ].join('\n');
}

/**
 * Generates a Python LangGraph routing dictionary using init_chat_model.
 */
export function exportPythonLangGraphRouter(
  graph: WorkflowGraph,
  assignments: ModelMixAssignment,
  fallbackAssignments?: Record<string, string>,
): string {
  const entries = graph.llmNodes.map((node) => {
    const primary = assignments[node.id] ?? node.currentModel;
    const spec = getModelSpec(primary);
    const lgProvider = spec.provider === 'google' ? 'google_genai' : spec.provider;
    const fb = fallbackAssignments?.[node.id];
    const fbLine =
      fb && fb !== primary ? `, "fallback": "${fb}"` : '';
    return `    "${node.id}": {"provider": "${lgProvider}", "model": "${primary}"${fbLine}},`;
  });

  return [
    `# Generated by flowbench for ${graph.name}`,
    `from langchain.chat_models import init_chat_model`,
    ``,
    `FLOWBENCH_NODE_MODELS = {`,
    ...entries,
    `}`,
    ``,
    `def get_node_llm(node_id: str, temperature: float = 0.0):`,
    `    cfg = FLOWBENCH_NODE_MODELS[node_id]`,
    `    primary = init_chat_model(cfg["model"], model_provider=cfg["provider"], temperature=temperature)`,
    `    if "fallback" in cfg:`,
    `        fallback = init_chat_model(cfg["fallback"], temperature=temperature)`,
    `        return primary.with_fallbacks([fallback])`,
    `    return primary`,
    ``,
  ].join('\n');
}

/**
 * Generates a LiteLLM proxy model_list YAML routing each workflow node alias to its optimal model.
 */
export function exportLiteLlmConfig(
  graph: WorkflowGraph,
  assignments: ModelMixAssignment,
): string {
  const blocks = graph.llmNodes.map((node) => {
    const primary = assignments[node.id] ?? node.currentModel;
    const spec = getModelSpec(primary);
    const litellmModel =
      spec.provider === 'google'
        ? `gemini/${primary}`
        : spec.provider === 'anthropic'
          ? `anthropic/${primary}`
          : spec.provider === 'groq'
            ? `groq/${primary}`
            : spec.provider === 'deepseek'
              ? `deepseek/${primary}`
              : primary;

    return [
      `  - model_name: flowbench-${node.id}`,
      `    litellm_params:`,
      `      model: ${litellmModel}`,
    ].join('\n');
  });

  return [
    `# LiteLLM router configuration generated by flowbench for ${graph.name}`,
    `model_list:`,
    ...blocks,
    ``,
  ].join('\n');
}

/**
 * Generates the exact CLI command to patch a local workflow file from this mix.
 */
export function exportCliPatchCommand(
  graph: WorkflowGraph,
  assignments: ModelMixAssignment,
): string {
  const maps = graph.llmNodes
    .map((n) => `  --map ${n.id}=${assignments[n.id] ?? n.currentModel}`)
    .join(' \\\n');
  const outName =
    graph.format === 'n8n' ? 'workflow.optimized.n8n.json' : 'langgraph.optimized.json';
  return [
    `npx flowbench patch-n8n \\`,
    `  --workflow ./workflow.${graph.format === 'n8n' ? 'n8n.json' : 'langgraph.json'} \\`,
    maps + ' \\',
    `  --out ./${outName}`,
  ].join('\n');
}
