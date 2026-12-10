import { getModelSpec, normalizeModelId } from '@flowbench/metrics';
import type { LiveProviderKeys } from './types.js';

export interface LiveChatRequest {
  modelId: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
}

export interface LiveChatResponse {
  content: string;
  parsedJson?: Record<string, unknown>;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

class TokenBucketLimiter {
  private tokens: number;
  private lastRefill: number;

  constructor(
    private readonly capacity: number,
    private readonly refillPerSec: number,
  ) {
    this.tokens = capacity;
    this.lastRefill = Date.now();
  }

  async acquire(): Promise<void> {
    while (true) {
      const now = Date.now();
      const elapsedSec = (now - this.lastRefill) / 1000;
      this.tokens = Math.min(
        this.capacity,
        this.tokens + elapsedSec * this.refillPerSec,
      );
      this.lastRefill = now;

      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  }
}

function tryExtractJson(raw: string): Record<string, unknown> | undefined {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        const sliced = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
        if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) {
          return sliced as Record<string, unknown>;
        }
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function mapToUpstreamApiModel(modelId: string): string {
  const normalized = normalizeModelId(modelId);
  switch (normalized) {
    case 'claude-3-5-sonnet':
      return 'claude-3-5-sonnet-20241022';
    case 'claude-3-5-haiku':
      return 'claude-3-5-haiku-20241022';
    case 'llama-3.3-70b':
      return 'llama-3.3-70b-versatile';
    case 'llama-3.1-8b':
      return 'llama-3.1-8b-instant';
    case 'deepseek-v3':
      return 'deepseek-chat';
    default:
      return modelId;
  }
}

/**
 * Multi-provider HTTP LLM client supporting OpenAI, Anthropic, Gemini, Groq, DeepSeek, and Ollama.
 */
export class LiveProviderClient {
  private readonly limiter = new TokenBucketLimiter(12, 8);

  constructor(private readonly keys: LiveProviderKeys = {}) {}

  async complete(req: LiveChatRequest): Promise<LiveChatResponse> {
    const spec = getModelSpec(req.modelId);
    const provider = spec.provider;
    const apiModel = mapToUpstreamApiModel(req.modelId);

    await this.limiter.acquire();
    const started = performance.now();

    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        if (provider === 'anthropic') {
          return await this.callAnthropic(apiModel, req, started);
        }
        if (provider === 'google') {
          return await this.callGemini(apiModel, req, started);
        }
        if (provider === 'ollama') {
          return await this.callOllama(apiModel, req, started);
        }
        return await this.callOpenAiCompatible(provider, apiModel, req, started);
      } catch (err) {
        lastError = err;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 300 * Math.pow(2, attempt)));
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Live provider request failed');
  }

  private async callOpenAiCompatible(
    provider: string,
    apiModel: string,
    req: LiveChatRequest,
    started: number,
  ): Promise<LiveChatResponse> {
    let endpoint = 'https://api.openai.com/v1/chat/completions';
    let apiKey = this.keys.openai;

    if (provider === 'groq') {
      endpoint = 'https://api.groq.com/openai/v1/chat/completions';
      apiKey = this.keys.groq;
    } else if (provider === 'deepseek') {
      endpoint = 'https://api.deepseek.com/v1/chat/completions';
      apiKey = this.keys.deepseek;
    }

    if (!apiKey) {
      throw new Error(`Missing API key for provider "${provider}"`);
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: apiModel,
        temperature: req.temperature ?? 0,
        max_tokens: req.maxTokens ?? 1024,
        messages: [
          ...(req.systemPrompt ? [{ role: 'system', content: req.systemPrompt }] : []),
          { role: 'user', content: req.userPrompt },
        ],
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`${provider} HTTP ${res.status}: ${body.slice(0, 240)}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const content = data.choices?.[0]?.message?.content ?? '';
    return {
      content,
      parsedJson: tryExtractJson(content),
      inputTokens: data.usage?.prompt_tokens ?? Math.ceil(req.userPrompt.length / 4),
      outputTokens: data.usage?.completion_tokens ?? Math.ceil(content.length / 4),
      latencyMs: Math.round(performance.now() - started),
    };
  }

  private async callAnthropic(
    apiModel: string,
    req: LiveChatRequest,
    started: number,
  ): Promise<LiveChatResponse> {
    const apiKey = this.keys.anthropic;
    if (!apiKey) {
      throw new Error('Missing API key for provider "anthropic"');
    }

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: apiModel,
        max_tokens: req.maxTokens ?? 1024,
        temperature: req.temperature ?? 0,
        system: req.systemPrompt || undefined,
        messages: [{ role: 'user', content: req.userPrompt }],
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`anthropic HTTP ${res.status}: ${body.slice(0, 240)}`);
    }

    const data = (await res.json()) as {
      content?: Array<{ text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const content = data.content?.map((c) => c.text ?? '').join('\n') ?? '';

    return {
      content,
      parsedJson: tryExtractJson(content),
      inputTokens: data.usage?.input_tokens ?? Math.ceil(req.userPrompt.length / 4),
      outputTokens: data.usage?.output_tokens ?? Math.ceil(content.length / 4),
      latencyMs: Math.round(performance.now() - started),
    };
  }

  private async callGemini(
    apiModel: string,
    req: LiveChatRequest,
    started: number,
  ): Promise<LiveChatResponse> {
    const apiKey = this.keys.google;
    if (!apiKey) {
      throw new Error('Missing API key for provider "google"');
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(apiModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: req.systemPrompt
          ? { parts: [{ text: req.systemPrompt }] }
          : undefined,
        contents: [{ role: 'user', parts: [{ text: req.userPrompt }] }],
        generationConfig: {
          temperature: req.temperature ?? 0,
          maxOutputTokens: req.maxTokens ?? 1024,
        },
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`google HTTP ${res.status}: ${body.slice(0, 240)}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const content =
      data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('\n') ??
      '';

    return {
      content,
      parsedJson: tryExtractJson(content),
      inputTokens:
        data.usageMetadata?.promptTokenCount ??
        Math.ceil(req.userPrompt.length / 4),
      outputTokens:
        data.usageMetadata?.candidatesTokenCount ??
        Math.ceil(content.length / 4),
      latencyMs: Math.round(performance.now() - started),
    };
  }

  private async callOllama(
    apiModel: string,
    req: LiveChatRequest,
    started: number,
  ): Promise<LiveChatResponse> {
    const baseUrl = (this.keys.ollamaBaseUrl || 'http://localhost:11434').replace(
      /\/$/,
      '',
    );
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: apiModel,
        stream: false,
        options: { temperature: req.temperature ?? 0 },
        messages: [
          ...(req.systemPrompt ? [{ role: 'system', content: req.systemPrompt }] : []),
          { role: 'user', content: req.userPrompt },
        ],
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`ollama HTTP ${res.status}: ${body.slice(0, 240)}`);
    }

    const data = (await res.json()) as {
      message?: { content?: string };
      prompt_eval_count?: number;
      eval_count?: number;
    };
    const content = data.message?.content ?? '';

    return {
      content,
      parsedJson: tryExtractJson(content),
      inputTokens: data.prompt_eval_count ?? Math.ceil(req.userPrompt.length / 4),
      outputTokens: data.eval_count ?? Math.ceil(content.length / 4),
      latencyMs: Math.round(performance.now() - started),
    };
  }
}
