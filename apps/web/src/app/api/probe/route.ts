import { NextResponse } from 'next/server';
import { computeCallCostUsd, getModelSpec, validateJsonSchema } from '@flowbench/metrics';
import { LiveProviderClient, type LiveProviderKeys } from '@flowbench/runner';

interface ProbeNodeSpec {
  id: string;
  name: string;
  modelId: string;
  fallbackModelId?: string;
  systemPrompt: string;
  promptTemplate: string;
  outputSchema?: Record<string, unknown>;
}

function fillTemplate(template: string, state: Record<string, unknown>): string {
  if (!template) return JSON.stringify(state, null, 2);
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

function buildProviderKeys(
  apiKeys: Record<string, string | undefined>,
  singleKey?: string,
  ollamaBaseUrl?: string,
): LiveProviderKeys {
  return {
    openai: apiKeys.openai || singleKey || process.env.OPENAI_API_KEY,
    anthropic: apiKeys.anthropic || singleKey || process.env.ANTHROPIC_API_KEY,
    google: apiKeys.google || singleKey || process.env.GEMINI_API_KEY,
    groq: apiKeys.groq || singleKey || process.env.GROQ_API_KEY,
    deepseek: apiKeys.deepseek || singleKey || process.env.DEEPSEEK_API_KEY,
    ollamaBaseUrl: ollamaBaseUrl || process.env.OLLAMA_HOST,
  };
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      mode?: 'single' | 'e2e';
      modelId?: string;
      systemPrompt?: string;
      userPrompt?: string;
      apiKey?: string;
      apiKeys?: Record<string, string | undefined>;
      ollamaBaseUrl?: string;
      nodes?: ProbeNodeSpec[];
      initialInput?: Record<string, unknown>;
    };

    const keys = buildProviderKeys(body.apiKeys ?? {}, body.apiKey?.trim(), body.ollamaBaseUrl);
    const client = new LiveProviderClient(keys);

    if (body.mode === 'e2e' && Array.isArray(body.nodes) && body.nodes.length > 0) {
      const state: Record<string, unknown> = { ...(body.initialInput ?? {}) };
      const stepResults: Array<{
        nodeId: string;
        nodeName: string;
        modelId: string;
        fallbackUsed?: string;
        output: Record<string, unknown> | string;
        schemaValid: boolean;
        inputTokens: number;
        outputTokens: number;
        latencyMs: number;
        costUsd: number;
      }> = [];

      let totalCostUsd = 0;
      let totalLatencyMs = 0;

      for (const node of body.nodes) {
        const userPrompt = fillTemplate(node.promptTemplate, state);
        let activeModel = node.modelId;
        let resp = await client.complete({
          modelId: activeModel,
          systemPrompt: node.systemPrompt,
          userPrompt,
        });
        let parsedOrRaw: Record<string, unknown> | string =
          resp.parsedJson ?? resp.content;
        let schemaCheck = resp.parsedJson
          ? validateJsonSchema(resp.parsedJson, node.outputSchema)
          : { valid: !node.outputSchema };

        let totalIn = resp.inputTokens;
        let totalOut = resp.outputTokens;
        let totalLat = resp.latencyMs;
        let stepCost = computeCallCostUsd(activeModel, resp.inputTokens, resp.outputTokens);
        let fallbackUsed: string | undefined;

        if (!schemaCheck.valid && node.fallbackModelId && node.fallbackModelId !== activeModel) {
          fallbackUsed = node.fallbackModelId;
          const fbResp = await client.complete({
            modelId: fallbackUsed,
            systemPrompt: node.systemPrompt,
            userPrompt,
          });
          activeModel = fallbackUsed;
          parsedOrRaw = fbResp.parsedJson ?? fbResp.content;
          schemaCheck = fbResp.parsedJson
            ? validateJsonSchema(fbResp.parsedJson, node.outputSchema)
            : { valid: !node.outputSchema };
          totalIn += fbResp.inputTokens;
          totalOut += fbResp.outputTokens;
          totalLat += fbResp.latencyMs;
          stepCost += computeCallCostUsd(
            fallbackUsed,
            fbResp.inputTokens,
            fbResp.outputTokens,
          );
        }

        if (resp.parsedJson || (typeof parsedOrRaw === 'object' && parsedOrRaw !== null)) {
          const obj = parsedOrRaw as Record<string, unknown>;
          state[node.id] = obj;
          Object.assign(state, obj);
        }

        totalCostUsd += stepCost;
        totalLatencyMs += totalLat;

        stepResults.push({
          nodeId: node.id,
          nodeName: node.name,
          modelId: node.modelId,
          fallbackUsed,
          output: parsedOrRaw,
          schemaValid: schemaCheck.valid,
          inputTokens: totalIn,
          outputTokens: totalOut,
          latencyMs: totalLat,
          costUsd: stepCost,
        });
      }

      return NextResponse.json({
        mode: 'e2e',
        totalCostUsd,
        costPer1kRunsUsd: Number((totalCostUsd * 1000).toFixed(4)),
        totalLatencyMs,
        steps: stepResults,
      });
    }

    const modelId = body.modelId?.trim();
    const userPrompt = body.userPrompt?.trim();
    if (!modelId || !userPrompt) {
      return NextResponse.json(
        { error: 'modelId and userPrompt are required.' },
        { status: 400 },
      );
    }

    const spec = getModelSpec(modelId);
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
      mode: 'single',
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
