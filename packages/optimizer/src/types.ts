import type { FinOpsProjection } from '@flowbench/metrics';
import type { MixEvaluationResult, RunnerMode, LiveProviderKeys } from '@flowbench/runner';

export type NodeClassification =
  | 'safe_downgrade'
  | 'conditional'
  | 'reasoning_bottleneck';

export interface SensitivityProbeEntry {
  nodeId: string;
  nodeName: string;
  role: string;
  modelId: string;
  passRate: number;
  accuracyDelta: number; // baselinePassRate - perturbedPassRate
  costPer1kRuns: number;
  costDeltaUsd: number;
  p95LatencyMs: number;
  marginalUtility: number;
}

export interface NodeSensitivitySummary {
  nodeId: string;
  nodeName: string;
  role: string;
  classification: NodeClassification;
  maxAccuracyDropOnFastModels: number;
  recommendedModel: string;
  probes: SensitivityProbeEntry[];
}

export interface CandidateEvaluation extends MixEvaluationResult {
  id: string;
  label: string;
  origin: 'baseline' | 'stage1_probe' | 'stage2_beam' | 'uniform';
  isParetoOptimal: boolean;
  meetsSla: boolean;
  finOps: FinOpsProjection;
}

export interface OptimizerConfig {
  baselineModel?: string;
  candidateModels?: string[];
  minAccuracy?: number; // default 0.985 (or dataset-tuned SLA)
  beamBudget?: number; // default 24
  monthlyRuns?: number; // default 100000
  cachedPromptDiscount?: boolean;
  mode?: RunnerMode;
  providerKeys?: LiveProviderKeys;
}

export interface SearchEfficiencyStats {
  llmNodeCount: number;
  candidateModelCount: number;
  exhaustiveSpaceSize: number;
  stage1Sweeps: number;
  stage2Sweeps: number;
  totalSweeps: number;
  reductionFactor: number;
}

export interface SlaSweepPoint {
  slaTarget: number;
  satisfied: boolean;
  optimalLabel: string;
  optimalPassRate: number;
  optimalCostPer1k: number;
  savingsPercent: number;
}

export interface TokenOutlierCase {
  caseId: string;
  label: string;
  category: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  baselineCostPer1kEquivalent: number;
  shareOfTotalTokensPercent: number;
}

export interface OptimizationResult {
  workflowName: string;
  workflowFormat: 'n8n' | 'langgraph';
  datasetId: string;
  datasetName: string;
  minAccuracySla: number;
  monthlyRuns: number;
  cachedPromptDiscount: boolean;
  baselineModel: string;
  allFrontierBaseline: CandidateEvaluation;
  optimalMix: CandidateEvaluation;
  slaSatisfied: boolean;
  cheapestMix: CandidateEvaluation;
  paretoFrontier: CandidateEvaluation[];
  allCandidates: CandidateEvaluation[];
  sensitivitySummary: NodeSensitivitySummary[];
  slaCurve: SlaSweepPoint[];
  tokenOutliers: TokenOutlierCase[];
  searchStats: SearchEfficiencyStats;
}
