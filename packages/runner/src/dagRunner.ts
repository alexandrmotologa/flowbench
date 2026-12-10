import {
  computeCallCostUsd,
  evaluateAssertions,
  getModelSpec,
  mcnemarTest,
  normalizeModelId,
  percentile,
  validateJsonSchema,
  wilsonInterval,
} from '@flowbench/metrics';
import type { ModelMixAssignment, WorkflowGraph, WorkflowNode } from '@flowbench/workflow';
import { CompletionCache } from './cache.js';
import { LiveProviderClient } from './providers.js';
import type {
  CaseExecutionTrace,
  GoldenDataset,
  GoldenTestCase,
  MixEvaluationResult,
  NodeExecutionTrace,
  PerNodeRunStats,
  RecordedModelOutcome,
  RunnerOptions,
} from './types.js';

function buildMixKey(
  graph: WorkflowGraph,
  assignments: ModelMixAssignment,
  fallbackAssignments?: Record<string, string>,
): string {
  return graph.llmNodes
    .map((n) => {
      const primary = normalizeModelId(assignments[n.id] ?? n.currentModel);
      const fbRaw = fallbackAssignments?.[n.id];
      const fb = fbRaw ? `->${normalizeModelId(fbRaw)}` : '';
      return `${n.id}=${primary}${fb}`;
    })
    .join('|');
}

function interpolateOutcomeForModel(
  modelOutcomes: Record<string, RecordedModelOutcome>,
  targetModelId: string,
): RecordedModelOutcome {
  const normalized = normalizeModelId(targetModelId);
  if (modelOutcomes[normalized]) {
    return modelOutcomes[normalized]!;
  }
  if (modelOutcomes[targetModelId]) {
    return modelOutcomes[targetModelId]!;
  }

  const targetSpec = getModelSpec(normalized);
  const candidates = Object.entries(modelOutcomes);
  if (candidates.length === 0) {
    return {
      output: {},
      schemaValid: true,
      inputTokens: 450,
      outputTokens: 120,
      latencyMs: Math.round(targetSpec.baseLatencyMs + 120 * targetSpec.msPerOutputToken),
    };
  }

  let bestEntry = candidates[0]!;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const entry of candidates) {
    const spec = getModelSpec(entry[0]);
    const dist =
      Math.abs(spec.reasoningStrength - targetSpec.reasoningStrength) +
      Math.abs(spec.instructionStrength - targetSpec.instructionStrength);
    if (dist < bestDist) {
      bestDist = dist;
      bestEntry = entry;
    }
  }

  const baseOutcome = bestEntry[1];
  const estLatency = Math.round(
    targetSpec.baseLatencyMs + baseOutcome.outputTokens * targetSpec.msPerOutputToken,
  );
  return {
    ...baseOutcome,
    latencyMs: estLatency,
  };
}

function interpolatePrompt(
  template: string,
  state: Record<string, unknown>,
): string {
  if (!template) {
    return JSON.stringify(state, null, 2);
  }
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, key: string) => {
    const parts = key.split('.');
    let val: unknown = state;
    for (const part of parts) {
      if (val && typeof val === 'object') {
        val = (val as Record<string, unknown>)[part];
      } else {
        val = undefined;
        break;
      }
    }
    if (val === undefined) return '';
    return typeof val === 'string' ? val : JSON.stringify(val);
  });
}

/**
 * Executes a multi-node workflow DAG across a golden dataset in topological order.
 * Supports deterministic empirical replay (with cascade propagation and optional fallback retry),
 * as well as live HTTP provider execution.
 */
export class WorkflowRunner {
  private readonly mixCache = new CompletionCache<MixEvaluationResult>();
  private readonly liveNodeCache = new CompletionCache<{
    output: Record<string, unknown>;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
  }>();

  async evaluateMix(
    graph: WorkflowGraph,
    dataset: GoldenDataset,
    assignments: ModelMixAssignment,
    options: RunnerOptions = {},
  ): Promise<MixEvaluationResult> {
    const mode = options.mode ?? 'replay';
    const cachedDiscount = options.cachedPromptDiscount ?? false;
    const useCache = options.useCache ?? true;
    const fallbackAssignments = options.fallbackAssignments;
    const mixKey = `${mode}:${cachedDiscount ? 'cached' : 'std'}:${buildMixKey(graph, assignments, fallbackAssignments)}`;

    if (useCache && mode === 'replay') {
      const cached = this.mixCache.get(mixKey);
      if (cached) {
        if (options.baselinePassFlags && !cached.mcnemarVsBaseline) {
          return {
            ...cached,
            mcnemarVsBaseline: mcnemarTest(
              options.baselinePassFlags,
              cached.casePassFlags,
            ),
          };
        }
        return cached;
      }
    }

    const nodeLookup = new Map<string, WorkflowNode>(
      graph.nodes.map((n) => [n.id, n]),
    );

    const liveClient =
      mode === 'live' ? new LiveProviderClient(options.providerKeys) : null;

    const caseTraces: CaseExecutionTrace[] = [];
    const perNodeAgg = new Map<
      string,
      {
        node: WorkflowNode;
        modelId: string;
        fallbackModelId?: string;
        fallbackTriggeredCount: number;
        passes: number;
        totalInputTokens: number;
        totalOutputTokens: number;
        latencies: number[];
        totalCostUsd: number;
        cascadeFailures: number;
      }
    >();

    for (const llmNode of graph.llmNodes) {
      const modelId = normalizeModelId(
        assignments[llmNode.id] ?? llmNode.currentModel,
      );
      const fbRaw = fallbackAssignments?.[llmNode.id];
      const fallbackModelId =
        fbRaw && normalizeModelId(fbRaw) !== modelId
          ? normalizeModelId(fbRaw)
          : undefined;
      perNodeAgg.set(llmNode.id, {
        node: llmNode,
        modelId,
        fallbackModelId,
        fallbackTriggeredCount: 0,
        passes: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        latencies: [],
        totalCostUsd: 0,
        cascadeFailures: 0,
      });
    }

    const concurrency = Math.max(1, options.concurrency ?? (mode === 'live' ? 4 : 50));

    const executeSingleCase = async (
      testCase: GoldenTestCase,
    ): Promise<CaseExecutionTrace> => {
      const state: Record<string, unknown> = { ...testCase.input };
      const nodeTraces: NodeExecutionTrace[] = [];
      const failedNodes = new Map<string, string>();
      let totalLatencyMs = 0;
      let totalCostUsd = 0;
      let actualBranch: string | undefined;

      for (const nodeId of graph.topologicalOrder) {
        const node = nodeLookup.get(nodeId);
        if (!node || !node.isLlm) continue;

        const modelId = normalizeModelId(assignments[node.id] ?? node.currentModel);
        const fbRaw = fallbackAssignments?.[node.id];
        const fallbackModelId =
          fbRaw && normalizeModelId(fbRaw) !== modelId
            ? normalizeModelId(fbRaw)
            : undefined;

        const inputSnapshot = JSON.parse(JSON.stringify(state)) as Record<
          string,
          unknown
        >;
        const nodeSpec = testCase.nodeSpecs[node.id];

        let output: Record<string, unknown> = {};
        let inputTokens = node.avgInputTokensHint ?? 400;
        let outputTokens = node.avgOutputTokensHint ?? 120;
        let latencyMs = 300;
        let recordedSchemaValid = true;
        let branchDecision: string | undefined;
        let failureReason: string | undefined;
        let cascadedFrom: string | undefined;
        let fallbackTriggered = false;
        let costUsd = 0;

        if (mode === 'live' && liveClient) {
          const userPrompt = interpolatePrompt(node.promptTemplate, state);
          const runLiveCall = async (targetModel: string) => {
            const cacheKey = this.liveNodeCache.buildKey({
              nodeId: node.id,
              modelId: targetModel,
              system: node.systemPrompt,
              userPrompt,
            });
            let liveResp = this.liveNodeCache.get(cacheKey);
            if (!liveResp) {
              const resp = await liveClient.complete({
                modelId: targetModel,
                systemPrompt: node.systemPrompt,
                userPrompt,
              });
              liveResp = {
                output: resp.parsedJson ?? { raw_text: resp.content },
                inputTokens: resp.inputTokens,
                outputTokens: resp.outputTokens,
                latencyMs: resp.latencyMs,
              };
              this.liveNodeCache.set(cacheKey, liveResp);
            }
            return liveResp;
          };

          const primaryResp = await runLiveCall(modelId);
          output = primaryResp.output;
          inputTokens = primaryResp.inputTokens;
          outputTokens = primaryResp.outputTokens;
          latencyMs = primaryResp.latencyMs;
          costUsd = computeCallCostUsd(modelId, inputTokens, outputTokens, cachedDiscount);

          const primarySchemaCheck = validateJsonSchema(output, node.outputSchema);
          if (!primarySchemaCheck.valid && fallbackModelId) {
            fallbackTriggered = true;
            const fbResp = await runLiveCall(fallbackModelId);
            output = fbResp.output;
            inputTokens += fbResp.inputTokens;
            outputTokens += fbResp.outputTokens;
            latencyMs += fbResp.latencyMs;
            costUsd += computeCallCostUsd(
              fallbackModelId,
              fbResp.inputTokens,
              fbResp.outputTokens,
              cachedDiscount,
            );
          }

          if (typeof output.branch === 'string') {
            branchDecision = output.branch;
          } else if (typeof output.decision === 'string') {
            branchDecision = output.decision;
          }
        } else {
          if (nodeSpec) {
            const outcome = interpolateOutcomeForModel(
              nodeSpec.modelOutcomes,
              modelId,
            );
            output = JSON.parse(JSON.stringify(outcome.output)) as Record<
              string,
              unknown
            >;
            inputTokens = outcome.inputTokens;
            outputTokens = outcome.outputTokens;
            latencyMs = outcome.latencyMs;
            recordedSchemaValid = outcome.schemaValid;
            branchDecision = outcome.branchDecision;
            failureReason = outcome.failureReason;
            costUsd = computeCallCostUsd(modelId, inputTokens, outputTokens, cachedDiscount);

            for (const depId of nodeSpec.dependsOnNodes ?? []) {
              const depFailure = failedNodes.get(depId);
              if (depFailure) {
                cascadedFrom = depId;
                failureReason =
                  failureReason ??
                  `Upstream cascade from ${depId}: ${depFailure}`;
                break;
              }
            }

            if (!cascadedFrom && nodeSpec.requiredUpstreamFields) {
              for (const reqField of nodeSpec.requiredUpstreamFields) {
                if (
                  state[reqField] === undefined ||
                  state[reqField] === null ||
                  state[reqField] === ''
                ) {
                  cascadedFrom = 'upstream_missing_field';
                  failureReason =
                    failureReason ??
                    `Missing required upstream field "${reqField}"`;
                  break;
                }
              }
            }

            // Fallback escalation retry when primary node call fails schema or reasoning check
            const primarySchema = validateJsonSchema(output, node.outputSchema);
            const primaryFailed =
              !recordedSchemaValid || !primarySchema.valid || Boolean(failureReason);

            if (primaryFailed && !cascadedFrom && fallbackModelId) {
              fallbackTriggered = true;
              const fbOutcome = interpolateOutcomeForModel(
                nodeSpec.modelOutcomes,
                fallbackModelId,
              );
              output = JSON.parse(JSON.stringify(fbOutcome.output)) as Record<
                string,
                unknown
              >;
              recordedSchemaValid = fbOutcome.schemaValid;
              branchDecision = fbOutcome.branchDecision;
              failureReason = fbOutcome.failureReason;

              inputTokens += fbOutcome.inputTokens;
              outputTokens += fbOutcome.outputTokens;
              latencyMs += fbOutcome.latencyMs;
              costUsd += computeCallCostUsd(
                fallbackModelId,
                fbOutcome.inputTokens,
                fbOutcome.outputTokens,
                cachedDiscount,
              );
            }
          } else {
            costUsd = computeCallCostUsd(modelId, inputTokens, outputTokens, cachedDiscount);
          }
        }

        const schemaValidation = validateJsonSchema(output, node.outputSchema);
        const schemaValid = recordedSchemaValid && schemaValidation.valid;
        const schemaErrors = [...schemaValidation.errors];
        if (!recordedSchemaValid && schemaErrors.length === 0) {
          schemaErrors.push(failureReason ?? 'Model failed structured JSON contract');
        }

        if (!schemaValid || failureReason) {
          failedNodes.set(
            node.id,
            failureReason ?? schemaErrors[0] ?? 'Node assertion failed',
          );
        }

        if (branchDecision) {
          actualBranch = branchDecision;
        }

        totalLatencyMs += latencyMs;
        totalCostUsd += costUsd;

        state[node.id] = output;
        Object.assign(state, output);

        const agg = perNodeAgg.get(node.id);
        if (agg) {
          if (schemaValid && !failureReason && !cascadedFrom) {
            agg.passes += 1;
          }
          if (cascadedFrom) {
            agg.cascadeFailures += 1;
          }
          if (fallbackTriggered) {
            agg.fallbackTriggeredCount += 1;
          }
          agg.totalInputTokens += inputTokens;
          agg.totalOutputTokens += outputTokens;
          agg.latencies.push(latencyMs);
          agg.totalCostUsd += costUsd;
        }

        nodeTraces.push({
          nodeId: node.id,
          nodeName: node.name,
          role: node.role,
          modelId,
          fallbackModelId: fallbackTriggered ? fallbackModelId : undefined,
          fallbackTriggered,
          inputSnapshot,
          output,
          schemaValid,
          schemaErrors,
          branchDecision,
          inputTokens,
          outputTokens,
          latencyMs,
          costUsd,
          cascadedFrom,
          failureReason,
        });
      }

      const assertionEval = evaluateAssertions(state, testCase.assertions);
      const branchMatched =
        !testCase.expectedBranch || actualBranch === testCase.expectedBranch;
      const anyNodeBroken = nodeTraces.some(
        (t) => !t.schemaValid || Boolean(t.failureReason) || Boolean(t.cascadedFrom),
      );

      const passed = assertionEval.allPassed && branchMatched && !anyNodeBroken;

      const failedTrace = nodeTraces.find(
        (t) => !t.schemaValid || Boolean(t.failureReason) || Boolean(t.cascadedFrom),
      );
      const failedAssertion = assertionEval.results.find((r) => !r.passed);

      let failureSummary: string | undefined;
      if (!passed) {
        if (failedTrace?.failureReason) {
          failureSummary = `${failedTrace.nodeName}: ${failedTrace.failureReason}`;
        } else if (!branchMatched) {
          failureSummary = `Branch mismatch: expected "${testCase.expectedBranch}", got "${actualBranch ?? 'none'}"`;
        } else if (failedAssertion) {
          failureSummary = `Assertion failed (${failedAssertion.description})`;
        } else {
          failureSummary = 'End-to-end invariant check failed';
        }
      }

      return {
        caseId: testCase.id,
        label: testCase.label,
        category: testCase.category,
        passed,
        branchMatched,
        expectedBranch: testCase.expectedBranch,
        actualBranch,
        totalLatencyMs,
        totalCostUsd,
        failedNodeId: failedTrace?.nodeId,
        failureSummary,
        assertions: assertionEval.results,
        nodeTraces,
      };
    };

    for (let i = 0; i < dataset.cases.length; i += concurrency) {
      const batch = dataset.cases.slice(i, i + concurrency);
      const results = await Promise.all(batch.map(executeSingleCase));
      caseTraces.push(...results);
    }

    const totalCases = caseTraces.length;
    const casePassFlags = caseTraces.map((c) => c.passed);
    const passedCount = casePassFlags.filter(Boolean).length;
    const passRate = totalCases > 0 ? Number((passedCount / totalCases).toFixed(4)) : 0;
    const totalCostAllCases = caseTraces.reduce((acc, c) => acc + c.totalCostUsd, 0);
    const costPer1kRuns =
      totalCases > 0
        ? Number(((totalCostAllCases / totalCases) * 1000).toFixed(4))
        : 0;
    const caseLatencies = caseTraces.map((c) => c.totalLatencyMs);

    const perNodeStats: PerNodeRunStats[] = graph.llmNodes.map((node) => {
      const agg = perNodeAgg.get(node.id)!;
      const denom = Math.max(1, totalCases);
      return {
        nodeId: node.id,
        nodeName: node.name,
        role: node.role,
        modelId: agg.modelId,
        fallbackModelId: agg.fallbackModelId,
        fallbackTriggeredCount: agg.fallbackTriggeredCount,
        nodePassRate: Number((agg.passes / denom).toFixed(4)),
        avgInputTokens: Math.round(agg.totalInputTokens / denom),
        avgOutputTokens: Math.round(agg.totalOutputTokens / denom),
        p95LatencyMs: Math.round(percentile(agg.latencies, 95)),
        costPer1kRunsUsd: Number(((agg.totalCostUsd / denom) * 1000).toFixed(4)),
        cascadeFailureCount: agg.cascadeFailures,
      };
    });

    const result: MixEvaluationResult = {
      mixKey,
      assignments: Object.fromEntries(
        graph.llmNodes.map((n) => [
          n.id,
          normalizeModelId(assignments[n.id] ?? n.currentModel),
        ]),
      ),
      fallbackAssignments: fallbackAssignments
        ? { ...fallbackAssignments }
        : undefined,
      passRate,
      passedCount,
      totalCases,
      wilsonCI: wilsonInterval(passedCount, totalCases),
      mcnemarVsBaseline: options.baselinePassFlags
        ? mcnemarTest(options.baselinePassFlags, casePassFlags)
        : undefined,
      costPer1kRuns,
      p50LatencyMs: Math.round(percentile(caseLatencies, 50)),
      p95LatencyMs: Math.round(percentile(caseLatencies, 95)),
      perNodeStats,
      casePassFlags,
      caseTraces,
    };

    if (useCache && mode === 'replay') {
      this.mixCache.set(mixKey, result);
    }

    return result;
  }

  clearCache(): void {
    this.mixCache.clear();
    this.liveNodeCache.clear();
  }
}
