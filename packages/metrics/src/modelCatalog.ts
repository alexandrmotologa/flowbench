export type ModelTier = 'frontier' | 'mid' | 'fast' | 'budget';

export interface ModelSpec {
  id: string;
  displayName: string;
  provider: 'openai' | 'anthropic' | 'google' | 'deepseek' | 'groq' | 'ollama';
  tier: ModelTier;
  inputPer1MUsd: number;
  outputPer1MUsd: number;
  baseLatencyMs: number;
  msPerOutputToken: number;
  contextWindow: number;
  reasoningStrength: number; // 0..1 calibrated capability score
  instructionStrength: number; // 0..1 structured JSON / adherence score
}

export const MODEL_CATALOG: readonly ModelSpec[] = [
  {
    id: 'claude-3-5-sonnet',
    displayName: 'Claude 3.5 Sonnet',
    provider: 'anthropic',
    tier: 'frontier',
    inputPer1MUsd: 3.0,
    outputPer1MUsd: 15.0,
    baseLatencyMs: 620,
    msPerOutputToken: 12.5,
    contextWindow: 200000,
    reasoningStrength: 0.98,
    instructionStrength: 0.98,
  },
  {
    id: 'gpt-4o',
    displayName: 'GPT-4o',
    provider: 'openai',
    tier: 'frontier',
    inputPer1MUsd: 2.5,
    outputPer1MUsd: 10.0,
    baseLatencyMs: 540,
    msPerOutputToken: 10.2,
    contextWindow: 128000,
    reasoningStrength: 0.96,
    instructionStrength: 0.97,
  },
  {
    id: 'deepseek-v3',
    displayName: 'DeepSeek V3',
    provider: 'deepseek',
    tier: 'mid',
    inputPer1MUsd: 0.27,
    outputPer1MUsd: 1.1,
    baseLatencyMs: 590,
    msPerOutputToken: 13.0,
    contextWindow: 64000,
    reasoningStrength: 0.91,
    instructionStrength: 0.92,
  },
  {
    id: 'claude-3-5-haiku',
    displayName: 'Claude 3.5 Haiku',
    provider: 'anthropic',
    tier: 'fast',
    inputPer1MUsd: 0.8,
    outputPer1MUsd: 4.0,
    baseLatencyMs: 310,
    msPerOutputToken: 6.4,
    contextWindow: 200000,
    reasoningStrength: 0.86,
    instructionStrength: 0.93,
  },
  {
    id: 'llama-3.3-70b',
    displayName: 'Llama 3.3 70B',
    provider: 'groq',
    tier: 'mid',
    inputPer1MUsd: 0.59,
    outputPer1MUsd: 0.79,
    baseLatencyMs: 240,
    msPerOutputToken: 3.8,
    contextWindow: 128000,
    reasoningStrength: 0.88,
    instructionStrength: 0.9,
  },
  {
    id: 'gpt-4o-mini',
    displayName: 'GPT-4o Mini',
    provider: 'openai',
    tier: 'fast',
    inputPer1MUsd: 0.15,
    outputPer1MUsd: 0.6,
    baseLatencyMs: 290,
    msPerOutputToken: 5.5,
    contextWindow: 128000,
    reasoningStrength: 0.81,
    instructionStrength: 0.91,
  },
  {
    id: 'gemini-2.0-flash',
    displayName: 'Gemini 2.0 Flash',
    provider: 'google',
    tier: 'fast',
    inputPer1MUsd: 0.1,
    outputPer1MUsd: 0.4,
    baseLatencyMs: 220,
    msPerOutputToken: 4.1,
    contextWindow: 1000000,
    reasoningStrength: 0.83,
    instructionStrength: 0.92,
  },
  {
    id: 'llama-3.1-8b',
    displayName: 'Llama 3.1 8B',
    provider: 'groq',
    tier: 'budget',
    inputPer1MUsd: 0.05,
    outputPer1MUsd: 0.08,
    baseLatencyMs: 140,
    msPerOutputToken: 2.0,
    contextWindow: 128000,
    reasoningStrength: 0.68,
    instructionStrength: 0.78,
  },
];

const MODEL_MAP = new Map<string, ModelSpec>(
  MODEL_CATALOG.map((spec) => [spec.id, spec]),
);

const MODEL_ALIASES: Record<string, string> = {
  'claude-3-5-sonnet-20241022': 'claude-3-5-sonnet',
  'claude-3-5-sonnet-latest': 'claude-3-5-sonnet',
  'claude-3-5-haiku-20241022': 'claude-3-5-haiku',
  'claude-3-5-haiku-latest': 'claude-3-5-haiku',
  'gpt-4o-2024-11-20': 'gpt-4o',
  'gemini-2.0-flash-001': 'gemini-2.0-flash',
  'gemini-2.0-flash-exp': 'gemini-2.0-flash',
  'llama-3.3-70b-versatile': 'llama-3.3-70b',
  'llama-3.1-8b-instant': 'llama-3.1-8b',
  'deepseek-chat': 'deepseek-v3',
};

export function normalizeModelId(modelId: string): string {
  const lower = modelId.trim().toLowerCase();
  return MODEL_ALIASES[lower] ?? lower;
}

export function getModelSpec(modelId: string): ModelSpec {
  const normalized = normalizeModelId(modelId);
  const found = MODEL_MAP.get(normalized);
  if (found) return found;

  return {
    id: modelId,
    displayName: modelId,
    provider: 'openai',
    tier: 'mid',
    inputPer1MUsd: 1.0,
    outputPer1MUsd: 3.0,
    baseLatencyMs: 420,
    msPerOutputToken: 8.0,
    contextWindow: 64000,
    reasoningStrength: 0.85,
    instructionStrength: 0.85,
  };
}

export function listModels(): ModelSpec[] {
  return [...MODEL_CATALOG];
}

export function computeCallCostUsd(
  modelId: string,
  inputTokens: number,
  outputTokens: number,
  cachedPromptDiscount = false,
): number {
  const spec = getModelSpec(modelId);
  const effectiveInputRate = cachedPromptDiscount
    ? spec.inputPer1MUsd * 0.55
    : spec.inputPer1MUsd;
  const inputCost = (Math.max(0, inputTokens) / 1_000_000) * effectiveInputRate;
  const outputCost = (Math.max(0, outputTokens) / 1_000_000) * spec.outputPer1MUsd;
  return inputCost + outputCost;
}
