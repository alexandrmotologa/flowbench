import { NextResponse } from 'next/server';
import { computeCallCostUsd, getModelSpec } from '@flowbench/metrics';
import { LiveProviderClient } from '@flowbench/runner';

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      modelId?: string;
      systemPrompt?: string;
      userPrompt?: string;
      apiKey?: string;
      ollamaBaseUrl?: string;
    };

    const modelId = body.modelId?.trim();
    const userPrompt = body.userPrompt?.trim();
    if (!modelId || !userPrompt) {
      return NextResponse.json(
        { error: 'modelId and userPrompt are required.' },
        { status: 400 },
      );
    }

    const spec = getModelSpec(modelId);
    const key = body.apiKey?.trim();
    const keys = {
      openai: spec.provider === 'openai' ? key || process.env.OPENAI_API_KEY : undefined,
      anthropic:
        spec.provider === 'anthropic' ? key || process.env.ANTHROPIC_API_KEY : undefined,
      google: spec.provider === 'google' ? key || process.env.GEMINI_API_KEY : undefined,
      groq: spec.provider === 'groq' ? key || process.env.GROQ_API_KEY : undefined,
      deepseek:
        spec.provider === 'deepseek' ? key || process.env.DEEPSEEK_API_KEY : undefined,
      ollamaBaseUrl: body.ollamaBaseUrl || process.env.OLLAMA_HOST,
    };

    const client = new LiveProviderClient(keys);
    const response = await client.complete({
      modelId,
      systemPrompt: body.systemPrompt ?? '',
      userPrompt,
    });

    const costUsd = computeCallCostUsd(
      modelId,
      response.inputTokens,
      response.outputTokens,
    );

    return NextResponse.json({
      modelId,
      provider: spec.provider,
      content: response.content,
      parsedJson: response.parsedJson ?? null,
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens,
      latencyMs: response.latencyMs,
      costUsd,
      costPer1kRunsUsd: Number((costUsd * 1000).toFixed(4)),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Probe request failed';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
