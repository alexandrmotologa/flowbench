import { sortTopologicalOrder } from './topologicalSort.js';
import type {
  WorkflowEdge,
  WorkflowGraph,
  WorkflowNode,
  WorkflowNodeRole,
} from './types.js';

interface N8nRawNode {
  id?: string;
  name: string;
  type: string;
  typeVersion?: number;
  position?: [number, number];
  parameters?: Record<string, unknown>;
  credentials?: Record<string, unknown>;
}

interface N8nConnectionTarget {
  node: string;
  type?: string;
  index?: number;
}

type N8nConnectionsMap = Record<
  string,
  Record<string, Array<Array<N8nConnectionTarget>>>
>;

export interface N8nRawDocument extends Record<string, unknown> {
  name?: string;
  nodes: N8nRawNode[];
  connections: N8nConnectionsMap;
}

const CHAT_MODEL_NODE_TYPES = new Set([
  '@n8n/n8n-nodes-langchain.lmChatOpenAi',
  '@n8n/n8n-nodes-langchain.lmChatAnthropic',
  '@n8n/n8n-nodes-langchain.lmChatGoogleGemini',
  '@n8n/n8n-nodes-langchain.lmChatGroq',
  '@n8n/n8n-nodes-langchain.lmChatOllama',
  '@n8n/n8n-nodes-langchain.lmChatMistralCloud',
  '@n8n/n8n-nodes-langchain.lmOpenAi',
]);

const CHAIN_OR_AGENT_TYPES = new Set([
  '@n8n/n8n-nodes-langchain.chainLlm',
  '@n8n/n8n-nodes-langchain.agent',
  '@n8n/n8n-nodes-langchain.openAi',
  'n8n-nodes-base.openAi',
]);

const BRANCH_NODE_TYPES = new Set([
  'n8n-nodes-base.if',
  'n8n-nodes-base.switch',
]);

export function slugifyNodeId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function inferNodeRole(name: string, rawType: string): WorkflowNodeRole {
  const lower = `${name} ${rawType}`.toLowerCase();
  if (BRANCH_NODE_TYPES.has(rawType) || lower.includes('switch')) {
    return 'branch';
  }
  if (lower.includes('router') || lower.includes('classifier') || lower.includes('triage') || lower.includes('intent')) {
    return 'router';
  }
  if (lower.includes('extract') || lower.includes('parser') || lower.includes('splitter') || lower.includes('entity')) {
    return 'extractor';
  }
  if (lower.includes('reason') || lower.includes('fraud') || lower.includes('scorer') || lower.includes('precedent') || lower.includes('hypothesis') || lower.includes('risk')) {
    return 'reasoner';
  }
  if (lower.includes('verify') || lower.includes('verifier') || lower.includes('compliance') || lower.includes('validator')) {
    return 'verifier';
  }
  if (lower.includes('draft') || lower.includes('writer') || lower.includes('reply') || lower.includes('redline') || lower.includes('outreach') || lower.includes('synth')) {
    return 'synthesizer';
  }
  if (CHAIN_OR_AGENT_TYPES.has(rawType) || CHAT_MODEL_NODE_TYPES.has(rawType)) {
    return 'llm';
  }
  return 'tool';
}

export function inferProviderFromModelAndType(
  model: string,
  rawType = '',
): string {
  const m = model.toLowerCase();
  const t = rawType.toLowerCase();
  if (m.includes('claude') || t.includes('anthropic')) {
    return 'anthropic';
  }
  if (m.includes('gemini') || t.includes('googlegemini')) {
    return 'google';
  }
  if (m.includes('deepseek')) {
    return 'deepseek';
  }
  if (m.includes('llama') || m.includes('qwen') || t.includes('groq')) {
    return 'groq';
  }
  if (t.includes('ollama')) {
    return 'ollama';
  }
  if (m.includes('gpt') || m.startsWith('o1') || m.startsWith('o3') || t.includes('openai')) {
    return 'openai';
  }
  return 'openai-compatible';
}

function extractModelValue(parameters: Record<string, unknown> | undefined): string | null {
  if (!parameters) return null;

  const direct = parameters.model;
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  if (direct && typeof direct === 'object') {
    const rl = direct as Record<string, unknown>;
    if (typeof rl.value === 'string' && rl.value.trim()) {
      return rl.value.trim();
    }
  }

  const options = parameters.options;
  if (options && typeof options === 'object') {
    const optModel = (options as Record<string, unknown>).model;
    if (typeof optModel === 'string' && optModel.trim()) {
      return optModel.trim();
    }
  }

  const jsonBody = parameters.jsonBody;
  if (typeof jsonBody === 'string') {
    try {
      const parsed = JSON.parse(jsonBody) as Record<string, unknown>;
      if (typeof parsed.model === 'string' && parsed.model.trim()) {
        return parsed.model.trim();
      }
    } catch {
      const match = jsonBody.match(/"model"\s*:\s*"([^"]+)"/);
      if (match?.[1]) return match[1];
    }
  } else if (jsonBody && typeof jsonBody === 'object') {
    const obj = jsonBody as Record<string, unknown>;
    if (typeof obj.model === 'string' && obj.model.trim()) {
      return obj.model.trim();
    }
  }

  return null;
}

function extractPrompts(parameters: Record<string, unknown> | undefined): {
  systemPrompt: string;
  promptTemplate: string;
} {
  if (!parameters) {
    return { systemPrompt: '', promptTemplate: '' };
  }

  let systemPrompt = '';
  let promptTemplate = '';

  const options = parameters.options as Record<string, unknown> | undefined;
  if (options && typeof options.systemMessage === 'string') {
    systemPrompt = options.systemMessage;
  }
  if (typeof parameters.systemPrompt === 'string') {
    systemPrompt = parameters.systemPrompt;
  }
  if (typeof parameters.text === 'string') {
    promptTemplate = parameters.text;
  } else if (typeof parameters.prompt === 'string') {
    promptTemplate = parameters.prompt;
  }

  const messages = parameters.messages as
    | { values?: Array<{ role?: string; content?: string; message?: string }> }
    | Array<{ role?: string; content?: string }>
    | undefined;

  const msgList: Array<{ role?: string; content?: string; message?: string }> =
    Array.isArray(messages)
      ? messages
      : Array.isArray(messages?.values)
        ? messages.values
        : [];

  for (const msg of msgList) {
    const text = msg.content ?? msg.message ?? '';
    if (msg.role === 'system' && !systemPrompt) {
      systemPrompt = text;
    } else if (!promptTemplate && text) {
      promptTemplate = text;
    }
  }

  if (!promptTemplate && typeof parameters.jsonBody === 'string') {
    promptTemplate = parameters.jsonBody;
  }

  return { systemPrompt, promptTemplate };
}

function isHttpLlmNode(node: N8nRawNode): boolean {
  if (node.type !== 'n8n-nodes-base.httpRequest') {
    return false;
  }
  const url = String(node.parameters?.url ?? '').toLowerCase();
  const hasModel = extractModelValue(node.parameters) !== null;
  const knownEndpoint =
    url.includes('openai.com') ||
    url.includes('anthropic.com') ||
    url.includes('generativelanguage.googleapis.com') ||
    url.includes('groq.com') ||
    url.includes('openrouter.ai') ||
    url.includes('/chat/completions') ||
    url.includes('/messages');
  return hasModel || knownEndpoint;
}

/**
 * Parses an n8n workflow JSON document into a normalized WorkflowGraph.
 * Links LangChain chat model sub-nodes (`ai_languageModel`) to their parent chain/agent nodes.
 */
export class N8nWorkflowParser {
  static isN8nDocument(doc: unknown): doc is N8nRawDocument {
    if (!doc || typeof doc !== 'object') return false;
    const candidate = doc as Record<string, unknown>;
    return (
      Array.isArray(candidate.nodes) &&
      typeof candidate.connections === 'object' &&
      candidate.connections !== null
    );
  }

  parse(rawDoc: N8nRawDocument): WorkflowGraph {
    const rawNodesByName = new Map<string, N8nRawNode>();
    for (const node of rawDoc.nodes) {
      rawNodesByName.set(node.name, node);
    }

    // Map chain/agent node name -> attached lmChat* node name via ai_languageModel
    const attachedLanguageModel = new Map<string, N8nRawNode>();
    const consumedModelNodes = new Set<string>();

    for (const [sourceName, portMap] of Object.entries(rawDoc.connections ?? {})) {
      const lmPorts = portMap.ai_languageModel;
      if (!Array.isArray(lmPorts)) continue;

      const sourceRaw = rawNodesByName.get(sourceName);
      if (!sourceRaw) continue;

      for (const branch of lmPorts) {
        for (const target of branch ?? []) {
          if (target?.node && rawNodesByName.has(target.node)) {
            attachedLanguageModel.set(target.node, sourceRaw);
            consumedModelNodes.add(sourceName);
          }
        }
      }
    }

    const usedIds = new Set<string>();
    const makeUniqueId = (base: string): string => {
      const slug = slugifyNodeId(base) || 'node';
      let candidate = slug;
      let counter = 2;
      while (usedIds.has(candidate)) {
        candidate = `${slug}_${counter++}`;
      }
      usedIds.add(candidate);
      return candidate;
    };

    const nameToLogicalId = new Map<string, string>();
    const nodes: WorkflowNode[] = [];

    for (const rawNode of rawDoc.nodes) {
      if (consumedModelNodes.has(rawNode.name)) {
        // Represented logically through the chain/agent node it powers,
        // while keeping patchTargetNodeName pointing back to this model node.
        continue;
      }

      const attachedModelNode = attachedLanguageModel.get(rawNode.name);
      const isDirectChainOrAgent = CHAIN_OR_AGENT_TYPES.has(rawNode.type);
      const isStandaloneChatModel = CHAT_MODEL_NODE_TYPES.has(rawNode.type);
      const isHttpLlm = isHttpLlmNode(rawNode);
      const isLlm =
        Boolean(attachedModelNode) ||
        isDirectChainOrAgent ||
        isStandaloneChatModel ||
        isHttpLlm;

      const patchNode = attachedModelNode ?? rawNode;
      const detectedModel =
        extractModelValue(patchNode.parameters) ??
        extractModelValue(rawNode.parameters) ??
        (isLlm ? 'gpt-4o' : '');

      const prompts = extractPrompts(rawNode.parameters);
      const id = makeUniqueId(rawNode.name);
      nameToLogicalId.set(rawNode.name, id);
      if (attachedModelNode) {
        nameToLogicalId.set(attachedModelNode.name, id);
      }

      const flowbenchMeta = rawNode.parameters?.flowbenchMeta as
        | { avgInputTokens?: number; avgOutputTokens?: number; outputSchema?: Record<string, unknown> }
        | undefined;

      nodes.push({
        id,
        name: rawNode.name,
        originalNodeId: rawNode.id ?? rawNode.name,
        originalName: rawNode.name,
        patchTargetNodeName: patchNode.name,
        rawType: rawNode.type,
        role: inferNodeRole(rawNode.name, rawNode.type),
        isLlm,
        provider: isLlm
          ? inferProviderFromModelAndType(detectedModel, patchNode.type)
          : 'system',
        currentModel: detectedModel,
        systemPrompt: prompts.systemPrompt,
        promptTemplate: prompts.promptTemplate,
        outputSchema: flowbenchMeta?.outputSchema,
        position: rawNode.position,
        avgInputTokensHint: flowbenchMeta?.avgInputTokens,
        avgOutputTokensHint: flowbenchMeta?.avgOutputTokens,
      });
    }

    const edges: WorkflowEdge[] = [];
    for (const [sourceName, portMap] of Object.entries(rawDoc.connections ?? {})) {
      const fromId = nameToLogicalId.get(sourceName);
      if (!fromId) continue;

      const sourceRaw = rawNodesByName.get(sourceName);
      const isBranchSource = sourceRaw ? BRANCH_NODE_TYPES.has(sourceRaw.type) : false;

      const mainPorts = portMap.main;
      if (Array.isArray(mainPorts)) {
        mainPorts.forEach((branch, branchIdx) => {
          for (const target of branch ?? []) {
            const toId = nameToLogicalId.get(target.node);
            if (!toId || toId === fromId) continue;
            edges.push({
              from: fromId,
              to: toId,
              edgeType: isBranchSource ? 'conditional' : 'main',
              conditionLabel: isBranchSource
                ? branchIdx === 0
                  ? 'true'
                  : 'false'
                : undefined,
            });
          }
        });
      }
    }

    const topologicalOrder = sortTopologicalOrder(nodes, edges);
    const orderRank = new Map(topologicalOrder.map((id, idx) => [id, idx]));
    const llmNodes = nodes
      .filter((n) => n.isLlm)
      .sort((a, b) => (orderRank.get(a.id) ?? 0) - (orderRank.get(b.id) ?? 0));

    return {
      format: 'n8n',
      name: rawDoc.name ?? 'Untitled n8n Workflow',
      version: '1.0',
      nodes,
      llmNodes,
      edges,
      topologicalOrder,
      rawDocument: rawDoc,
    };
  }
}
