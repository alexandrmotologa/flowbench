import type {
  AssertionResult,
  CaseAssertion,
  ConfidenceInterval,
  McNemarResult,
} from '@flowbench/metrics';

export interface RecordedModelOutcome {
  output: Record<string, unknown>;
  schemaValid: boolean;
  branchDecision?: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  failureReason?: string;
}

export interface CaseNodeSpec {
  dependsOnNodes?: string[];
  requiredUpstreamFields?: string[];
  modelOutcomes: Record<string, RecordedModelOutcome>;
}

export interface GoldenTestCase {
  id: string;
  label: string;
  category: string;
  input: Record<string, unknown>;
  expectedBranch?: string;
  assertions: CaseAssertion[];
  nodeSpecs: Record<string, CaseNodeSpec>;
}

export interface GoldenDataset {
  id: string;
  name: string;
  domain: string;
  description: string;
  baselineModel: string;
  defaultMonthlyRuns: number;
  cases: GoldenTestCase[];
}

export interface NodeExecutionTrace {
  nodeId: string;
  nodeName: string;
  role: string;
  modelId: string;
  fallbackModelId?: string;
  fallbackTriggered?: boolean;
  inputSnapshot: Record<string, unknown>;
  output: Record<string, unknown>;
  schemaValid: boolean;
  schemaErrors: string[];
  branchDecision?: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  costUsd: number;
  cascadedFrom?: string;
  failureReason?: string;
}

export interface CaseExecutionTrace {
  caseId: string;
  label: string;
  category: string;
  passed: boolean;
  branchMatched: boolean;
  expectedBranch?: string;
  actualBranch?: string;
  totalLatencyMs: number;
  totalCostUsd: number;
  failedNodeId?: string;
  failureSummary?: string;
  assertions: AssertionResult[];
  nodeTraces: NodeExecutionTrace[];
}

export interface PerNodeRunStats {
  nodeId: string;
  nodeName: string;
  role: string;
  modelId: string;
  fallbackModelId?: string;
  fallbackTriggeredCount: number;
  nodePassRate: number;
  avgInputTokens: number;
  avgOutputTokens: number;
  p95LatencyMs: number;
  costPer1kRunsUsd: number;
  cascadeFailureCount: number;
}

export interface MixEvaluationResult {
  mixKey: string;
  assignments: Record<string, string>;
  fallbackAssignments?: Record<string, string>;
  passRate: number;
  passedCount: number;
  totalCases: number;
  wilsonCI: ConfidenceInterval;
  mcnemarVsBaseline?: McNemarResult;
  costPer1kRuns: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  perNodeStats: PerNodeRunStats[];
  casePassFlags: boolean[];
  caseTraces: CaseExecutionTrace[];
}

export type RunnerMode = 'replay' | 'live';

export interface LiveProviderKeys {
  openai?: string;
  anthropic?: string;
  google?: string;
  groq?: string;
  deepseek?: string;
  ollamaBaseUrl?: string;
}

export interface RunnerOptions {
  mode?: RunnerMode;
  cachedPromptDiscount?: boolean;
  concurrency?: number;
  baselinePassFlags?: boolean[];
  fallbackAssignments?: Record<string, string>;
  providerKeys?: LiveProviderKeys;
  useCache?: boolean;
}
