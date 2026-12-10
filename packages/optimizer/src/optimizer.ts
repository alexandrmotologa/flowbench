import {
  computeMonthlyFinOps,
  computeParetoFrontier,
  getModelSpec,
  MODEL_CATALOG,
  normalizeModelId,
} from '@flowbench/metrics';
import {
  type GoldenDataset,
  type MixEvaluationResult,
  WorkflowRunner,
} from '@flowbench/runner';
import type { ModelMixAssignment, WorkflowGraph } from '@flowbench/workflow';
import type {
  CandidateEvaluation,
  NodeClassification,
  NodeSensitivitySummary,
  OptimizationResult,
  OptimizerConfig,
  SensitivityProbeEntry,
  SlaSweepPoint,
  TokenOutlierCase,
} from './types.js';

function mixSignature(
  graph: WorkflowGraph,
  assignments: ModelMixAssignment,
  fallbackAssignments?: Record<string, string>,
): string {
  return graph.llmNodes
    .map((n) => {
      const primary = normalizeModelId(assignments[n.id] ?? n.currentModel);
      const fbRaw = fallbackAssignments?.[n.id];
      const fb = fbRaw && normalizeModelId(fbRaw) !== primary ? `->${normalizeModelId(fbRaw)}` : '';
      return `${n.id}:${primary}${fb}`;
    })
    .join('|');
}

function makeUniformMix(
  graph: WorkflowGraph,
  modelId: string,
): ModelMixAssignment {
  const mix: ModelMixAssignment = {};
  for (const node of graph.llmNodes) {
    mix[node.id] = modelId;
  }
  return mix;
}

function classifyNodeSensitivity(
  probes: SensitivityProbeEntry[],
): { classification: NodeClassification; maxDrop: number } {
  const fastAndBudgetProbes = probes.filter((p) => {
    const tier = getModelSpec(p.modelId).tier;
    return tier === 'fast' || tier === 'budget';
  });

  const relevant = fastAndBudgetProbes.length > 0 ? fastAndBudgetProbes : probes;
  if (relevant.length === 0) {
    return { classification: 'conditional', maxDrop: 0 };
  }

  // Evaluate typical safe fast model drop (min drop among fast tier models like flash/haiku/mini)
  const fastOnly = relevant.filter((p) => getModelSpec(p.modelId).tier === 'fast');
  const checkSet = fastOnly.length > 0 ? fastOnly : relevant;
  const bestFastDrop = Math.min(...checkSet.map((p) => p.accuracyDelta));
  const avgFastDrop =
    checkSet.reduce((acc, p) => acc + Math.max(0, p.accuracyDelta), 0) /
    checkSet.length;

  const scoreDrop = Math.max(bestFastDrop, avgFastDrop * 0.85);
  if (scoreDrop <= 0.025) {
    return { classification: 'safe_downgrade', maxDrop: Number(scoreDrop.toFixed(4)) };
  }
  if (scoreDrop <= 0.065) {
    return { classification: 'conditional', maxDrop: Number(scoreDrop.toFixed(4)) };
  }
  return { classification: 'reasoning_bottleneck', maxDrop: Number(scoreDrop.toFixed(4)) };
}

/**
 * Two-stage sensitivity-guided Pareto optimizer replacing O(P^K) exhaustive search
 * with O(P * K + B) topological DAG sweeps.
 */
export class FlowOptimizer {
  async optimize(
    graph: WorkflowGraph,
    dataset: GoldenDataset,
    runner: WorkflowRunner,
    config: OptimizerConfig = {},
  ): Promise<OptimizationResult> {
    if (graph.llmNodes.length === 0) {
      throw new Error('Workflow contains no LLM nodes to optimize.');
    }

    const candidateModels = (
      config.candidateModels ?? MODEL_CATALOG.map((m) => m.id)
    ).map(normalizeModelId);
    const baselineModel = normalizeModelId(
      config.baselineModel ?? dataset.baselineModel ?? 'claude-3-5-sonnet',
    );
    const minAccuracy = config.minAccuracy ?? 0.98;
    const beamBudget = Math.max(6, config.beamBudget ?? 24);
    const monthlyRuns = config.monthlyRuns ?? dataset.defaultMonthlyRuns ?? 100_000;
    const cachedPromptDiscount = config.cachedPromptDiscount ?? false;
    const mode = config.mode ?? 'replay';

    const seenMixes = new Map<
      string,
      {
        label: string;
        origin: CandidateEvaluation['origin'];
        evalResult: MixEvaluationResult;
      }
    >();

    // Stage 0: All-Frontier Baseline
    const baselineMix = makeUniformMix(graph, baselineModel);
    const baselineEval = await runner.evaluateMix(graph, dataset, baselineMix, {
      mode,
      cachedPromptDiscount,
      providerKeys: config.providerKeys,
    });
    const baselinePassFlags = baselineEval.casePassFlags;
    const baselineWithStats: MixEvaluationResult = {
      ...baselineEval,
      mcnemarVsBaseline: {
        baselineOnlyPass: 0,
        candidateOnlyPass: 0,
        pValue: 1,
        significantRegression: false,
      },
    };
    seenMixes.set(mixSignature(graph, baselineMix), {
      label: `All ${getModelSpec(baselineModel).displayName}`,
      origin: 'baseline',
      evalResult: baselineWithStats,
    });

    // Stage 1: Single-Node Perturbation Probe O(P * K)
    let stage1Sweeps = 1;
    const sensitivitySummary: NodeSensitivitySummary[] = [];

    for (const node of graph.llmNodes) {
      const probes: SensitivityProbeEntry[] = [];
      for (const modelId of candidateModels) {
        if (modelId === baselineModel) continue;

        const perturbed: ModelMixAssignment = {
          ...baselineMix,
          [node.id]: modelId,
        };
        const sig = mixSignature(graph, perturbed);
        let evalResult: MixEvaluationResult;
        if (seenMixes.has(sig)) {
          evalResult = seenMixes.get(sig)!.evalResult;
        } else {
          evalResult = await runner.evaluateMix(graph, dataset, perturbed, {
            mode,
            cachedPromptDiscount,
            baselinePassFlags,
            providerKeys: config.providerKeys,
          });
          stage1Sweeps++;
          seenMixes.set(sig, {
            label: `${node.name} -> ${getModelSpec(modelId).displayName}`,
            origin: 'stage1_probe',
            evalResult,
          });
        }

        const accuracyDelta = Number(
          (baselineEval.passRate - evalResult.passRate).toFixed(4),
        );
        const costDeltaUsd = Number(
          (baselineEval.costPer1kRuns - evalResult.costPer1kRuns).toFixed(4),
        );
        const marginalUtility =
          costDeltaUsd > 0
            ? Number((costDeltaUsd / Math.max(accuracyDelta, 0.002)).toFixed(2))
            : 0;

        probes.push({
          nodeId: node.id,
          nodeName: node.name,
          role: node.role,
          modelId,
          passRate: evalResult.passRate,
          accuracyDelta,
          costPer1kRuns: evalResult.costPer1kRuns,
          costDeltaUsd,
          p95LatencyMs: evalResult.p95LatencyMs,
          marginalUtility,
        });
      }

      probes.sort((a, b) => b.marginalUtility - a.marginalUtility);
      const { classification, maxDrop } = classifyNodeSensitivity(probes);

      // Recommended model balances <=2% loss with maximum savings
      const safeChoices = probes
        .filter((p) => p.accuracyDelta <= 0.02 && p.costDeltaUsd > 0)
        .sort((a, b) => a.costPer1kRuns - b.costPer1kRuns);
      const recommendedModel = safeChoices[0]?.modelId ?? baselineModel;

      sensitivitySummary.push({
        nodeId: node.id,
        nodeName: node.name,
        role: node.role,
        classification,
        maxAccuracyDropOnFastModels: maxDrop,
        recommendedModel,
        probes,
      });
    }

    // Stage 2: Joint Coordinate & Beam Verification O(B)
    const beamQueue: Array<{
      mix: ModelMixAssignment;
      fallback?: Record<string, string>;
      label: string;
      origin: CandidateEvaluation['origin'];
    }> = [];

    // 2A. Uniform model comparisons across the catalog
    for (const modelId of candidateModels) {
      if (modelId === baselineModel) continue;
      beamQueue.push({
        mix: makeUniformMix(graph, modelId),
        label: `All ${getModelSpec(modelId).displayName}`,
        origin: 'uniform',
      });
    }

    // 2B. Greedy cumulative safe-node downgrades ranked by marginal utility
    const sortedBySafety = [...sensitivitySummary].sort(
      (a, b) => a.maxAccuracyDropOnFastModels - b.maxAccuracyDropOnFastModels,
    );

    const cumulativeMix = { ...baselineMix };
    for (let i = 0; i < sortedBySafety.length; i++) {
      const nodeSum = sortedBySafety[i]!;
      cumulativeMix[nodeSum.nodeId] = nodeSum.recommendedModel;
      beamQueue.push({
        mix: { ...cumulativeMix },
        label: `Stage-2 Greedy Step ${i + 1}`,
        origin: 'stage2_beam',
      });
    }

    // 2C. Hybrid templates: protect reasoning_bottleneck nodes with frontier/mid models,
    // and push safe_downgrade / conditional nodes onto fast/budget models.
    const safeIds = new Set(
      sensitivitySummary
        .filter((s) => s.classification === 'safe_downgrade')
        .map((s) => s.nodeId),
    );
    const condIds = new Set(
      sensitivitySummary
        .filter((s) => s.classification === 'conditional')
        .map((s) => s.nodeId),
    );

    const templates: Array<{
      label: string;
      safeModel: string;
      condModel: string;
      bottleneckModel: string;
    }> = [
      {
        label: 'Pareto Hybrid (Flash + Sonnet Core)',
        safeModel: 'gemini-2.0-flash',
        condModel: 'gemini-2.0-flash',
        bottleneckModel: 'claude-3-5-sonnet',
      },
      {
        label: 'Pareto Hybrid (Flash + Haiku + Sonnet)',
        safeModel: 'gemini-2.0-flash',
        condModel: 'claude-3-5-haiku',
        bottleneckModel: 'claude-3-5-sonnet',
      },
      {
        label: 'Pareto Hybrid (Llama 8B + Flash + Sonnet)',
        safeModel: 'llama-3.1-8b',
        condModel: 'gemini-2.0-flash',
        bottleneckModel: 'claude-3-5-sonnet',
      },
      {
        label: 'Pareto Hybrid (Flash + DeepSeek V3)',
        safeModel: 'gemini-2.0-flash',
        condModel: 'gemini-2.0-flash',
        bottleneckModel: 'deepseek-v3',
      },
      {
        label: 'Pareto Hybrid (GPT-4o-mini + GPT-4o Core)',
        safeModel: 'gpt-4o-mini',
        condModel: 'gpt-4o-mini',
        bottleneckModel: 'gpt-4o',
      },
      {
        label: 'Pareto Hybrid (Llama 8B + Llama 70B Core)',
        safeModel: 'llama-3.1-8b',
        condModel: 'gemini-2.0-flash',
        bottleneckModel: 'llama-3.3-70b',
      },
      {
        label: 'Pareto Hybrid (Haiku + Sonnet Core)',
        safeModel: 'claude-3-5-haiku',
        condModel: 'claude-3-5-haiku',
        bottleneckModel: 'claude-3-5-sonnet',
      },
    ];

    for (const tpl of templates) {
      const mix: ModelMixAssignment = {};
      for (const node of graph.llmNodes) {
        if (safeIds.has(node.id)) mix[node.id] = tpl.safeModel;
        else if (condIds.has(node.id)) mix[node.id] = tpl.condModel;
        else mix[node.id] = tpl.bottleneckModel;
      }
      beamQueue.push({
        mix,
        label: tpl.label,
        origin: 'stage2_beam',
      });
    }

    // 2C-bis. Hybrid Retry Escalation candidate (fast primary + frontier schema/reasoning fallback)
    const bottleneckIds = new Set(
      sensitivitySummary
        .filter((s) => s.classification === 'reasoning_bottleneck')
        .map((s) => s.nodeId),
    );
    if (bottleneckIds.size > 0 || condIds.size > 0) {
      const retryMix: ModelMixAssignment = {};
      const retryFallback: Record<string, string> = {};
      for (const node of graph.llmNodes) {
        if (safeIds.has(node.id)) {
          retryMix[node.id] = 'gemini-2.0-flash';
        } else {
          retryMix[node.id] = 'gemini-2.0-flash';
          retryFallback[node.id] = baselineModel;
        }
      }
      beamQueue.push({
        mix: retryMix,
        fallback: retryFallback,
        label: `Hybrid Retry (Flash -> ${getModelSpec(baselineModel).displayName} fallback)`,
        origin: 'stage2_beam',
      });
    }

    let stage2Sweeps = 0;
    for (const candidate of beamQueue) {
      if (stage2Sweeps >= beamBudget) break;
      const sig = mixSignature(graph, candidate.mix, candidate.fallback);
      if (seenMixes.has(sig)) continue;

      const evalResult = await runner.evaluateMix(graph, dataset, candidate.mix, {
        mode,
        cachedPromptDiscount,
        baselinePassFlags,
        fallbackAssignments: candidate.fallback,
        providerKeys: config.providerKeys,
      });
      stage2Sweeps++;
      seenMixes.set(sig, {
        label: candidate.label,
        origin: candidate.origin,
        evalResult,
      });
    }

    // 2D. Coordinate refinement around the lowest-cost SLA-compliant candidate so far
    const preliminary = Array.from(seenMixes.values()).filter(
      (entry) => entry.evalResult.passRate >= minAccuracy,
    );
    preliminary.sort(
      (a, b) => a.evalResult.costPer1kRuns - b.evalResult.costPer1kRuns,
    );
    const seedMix = preliminary[0]?.evalResult.assignments;

    if (seedMix && stage2Sweeps < beamBudget) {
      const refinementModels = ['llama-3.1-8b', 'gemini-2.0-flash', 'gpt-4o-mini', 'deepseek-v3', 'claude-3-5-haiku'];
      for (const node of graph.llmNodes) {
        if (stage2Sweeps >= beamBudget) break;
        for (const altModel of refinementModels) {
          if (stage2Sweeps >= beamBudget) break;
          if (seedMix[node.id] === altModel) continue;
          const neighbor: ModelMixAssignment = {
            ...seedMix,
            [node.id]: altModel,
          };
          const sig = mixSignature(graph, neighbor);
          if (seenMixes.has(sig)) continue;

          const evalResult = await runner.evaluateMix(graph, dataset, neighbor, {
            mode,
            cachedPromptDiscount,
            baselinePassFlags,
            providerKeys: config.providerKeys,
          });
          stage2Sweeps++;
          seenMixes.set(sig, {
            label: `Coordinate Refine (${node.name} -> ${getModelSpec(altModel).displayName})`,
            origin: 'stage2_beam',
            evalResult,
          });
        }
      }
    }

    // Compute Pareto frontier & FinOps projections across all evaluated mixes
    const entries = Array.from(seenMixes.entries());
    const { isPareto } = computeParetoFrontier(
      entries.map(([, v]) => v.evalResult),
    );

    const allCandidates: CandidateEvaluation[] = entries.map(([sig, entry], idx) => ({
      ...entry.evalResult,
      id: `mix_${idx + 1}`,
      label: entry.label,
      origin: entry.origin,
      isParetoOptimal: Boolean(isPareto[idx]),
      meetsSla: entry.evalResult.passRate >= minAccuracy,
      finOps: computeMonthlyFinOps(
        entry.evalResult.costPer1kRuns,
        baselineEval.costPer1kRuns,
        monthlyRuns,
      ),
      mixKey: sig,
    }));

    const paretoFrontier = allCandidates
      .filter((c) => c.isParetoOptimal)
      .sort((a, b) => a.costPer1kRuns - b.costPer1kRuns);

    const allFrontierBaseline =
      allCandidates.find((c) => c.origin === 'baseline') ?? allCandidates[0]!;

    const slaCompliantPareto = paretoFrontier
      .filter((c) => c.meetsSla)
      .sort((a, b) => a.costPer1kRuns - b.costPer1kRuns);

    const slaSatisfied = slaCompliantPareto.length > 0;
    const optimalMix =
      slaCompliantPareto[0] ??
      [...paretoFrontier].sort((a, b) => b.passRate - a.passRate)[0] ??
      allFrontierBaseline;

    const cheapestMix =
      [...allCandidates].sort((a, b) => a.costPer1kRuns - b.costPer1kRuns)[0] ??
      allFrontierBaseline;

    const k = graph.llmNodes.length;
    const p = candidateModels.length;
    const exhaustiveSpaceSize = Math.pow(p, k);
    const totalSweeps = stage1Sweeps + stage2Sweeps;

    // SLA sensitivity sweep across standard accuracy thresholds
    const slaTargets = [0.9, 0.94, 0.96, 0.98, 0.99, 1.0];
    const slaCurve: SlaSweepPoint[] = slaTargets.map((target) => {
      const compliant = paretoFrontier
        .filter((c) => c.passRate >= target)
        .sort((a, b) => a.costPer1kRuns - b.costPer1kRuns);
      const chosen = compliant[0];
      if (!chosen) {
        const bestAvailable =
          [...paretoFrontier].sort((a, b) => b.passRate - a.passRate)[0] ??
          allFrontierBaseline;
        return {
          slaTarget: target,
          satisfied: false,
          optimalLabel: bestAvailable.label,
          optimalPassRate: bestAvailable.passRate,
          optimalCostPer1k: bestAvailable.costPer1kRuns,
          savingsPercent: bestAvailable.finOps.savingsPercent,
        };
      }
      return {
        slaTarget: target,
        satisfied: true,
        optimalLabel: chosen.label,
        optimalPassRate: chosen.passRate,
        optimalCostPer1k: chosen.costPer1kRuns,
        savingsPercent: chosen.finOps.savingsPercent,
      };
    });

    // Top 5 token outlier cases from the all-frontier baseline
    const totalDatasetTokens = Math.max(
      1,
      allFrontierBaseline.caseTraces.reduce(
        (sum, trace) =>
          sum +
          trace.nodeTraces.reduce(
            (nSum, nt) => nSum + nt.inputTokens + nt.outputTokens,
            0,
          ),
        0,
      ),
    );
    const tokenOutliers: TokenOutlierCase[] = [...allFrontierBaseline.caseTraces]
      .map((trace) => {
        const inputTokens = trace.nodeTraces.reduce(
          (acc, nt) => acc + nt.inputTokens,
          0,
        );
        const outputTokens = trace.nodeTraces.reduce(
          (acc, nt) => acc + nt.outputTokens,
          0,
        );
        const totalTokens = inputTokens + outputTokens;
        return {
          caseId: trace.caseId,
          label: trace.label,
          category: trace.category,
          inputTokens,
          outputTokens,
          totalTokens,
          baselineCostPer1kEquivalent: Number((trace.totalCostUsd * 1000).toFixed(2)),
          shareOfTotalTokensPercent: Number(
            ((totalTokens / totalDatasetTokens) * 100).toFixed(2),
          ),
        };
      })
      .sort((a, b) => b.totalTokens - a.totalTokens)
      .slice(0, 5);

    return {
      workflowName: graph.name,
      workflowFormat: graph.format,
      datasetId: dataset.id,
      datasetName: dataset.name,
      minAccuracySla: minAccuracy,
      monthlyRuns,
      cachedPromptDiscount,
      baselineModel,
      allFrontierBaseline,
      optimalMix,
      slaSatisfied,
      cheapestMix,
      paretoFrontier,
      allCandidates,
      sensitivitySummary,
      slaCurve,
      tokenOutliers,
      searchStats: {
        llmNodeCount: k,
        candidateModelCount: p,
        exhaustiveSpaceSize,
        stage1Sweeps,
        stage2Sweeps,
        totalSweeps,
        reductionFactor: Number((exhaustiveSpaceSize / Math.max(1, totalSweeps)).toFixed(1)),
      },
    };
  }
}
