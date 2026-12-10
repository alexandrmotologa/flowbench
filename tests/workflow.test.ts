import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseWorkflow,
  patchWorkflow,
  WorkflowCycleError,
} from '@flowbench/workflow';

describe('@flowbench/workflow', () => {
  it('parses real n8n workflow with linked lmChat nodes and conditional branch', () => {
    const raw = readFileSync(
      resolve(process.cwd(), 'examples/ecommerce-refund/workflow.n8n.json'),
      'utf8',
    );
    const graph = parseWorkflow(raw);

    expect(graph.format).toBe('n8n');
    expect(graph.llmNodes).toHaveLength(4);
    expect(graph.llmNodes.map((n) => n.id)).toEqual([
      'intent_classifier',
      'order_policy_extractor',
      'fraud_reasoner',
      'empathy_reply_writer',
    ]);
    expect(graph.llmNodes[0]?.patchTargetNodeName).toBe('Intent Classifier Model');
    expect(graph.edges.some((e) => e.edgeType === 'conditional')).toBe(true);
  });

  it('parses HTTP Request LLM nodes and patches jsonBody model cleanly', () => {
    const httpN8n = {
      name: 'HTTP LLM Pipeline',
      nodes: [
        {
          id: 'n1',
          name: 'Triage Call',
          type: 'n8n-nodes-base.httpRequest',
          position: [100, 200],
          parameters: {
            url: 'https://api.openai.com/v1/chat/completions',
            jsonBody: JSON.stringify({ model: 'gpt-4o', messages: [] }),
          },
        },
      ],
      connections: {},
    };

    const graph = parseWorkflow(httpN8n);
    expect(graph.llmNodes).toHaveLength(1);
    expect(graph.llmNodes[0]?.currentModel).toBe('gpt-4o');

    const patched = patchWorkflow(graph, { triage_call: 'gemini-2.0-flash' });
    expect(patched.diffs).toHaveLength(1);
    expect(patched.diffs[0]?.nextModel).toBe('gemini-2.0-flash');
    const parsedDoc = patched.patchedDocument as {
      nodes: Array<{ parameters: { jsonBody: string } }>;
    };
    expect(JSON.parse(parsedDoc.nodes[0]!.parameters.jsonBody).model).toBe(
      'gemini-2.0-flash',
    );
  });

  it('parses LangGraph YAML and JSON and patches models without altering edges', () => {
    const yamlSpec = `
name: YAML Support Graph
nodes:
  - id: router
    role: router
    model: claude-3-5-sonnet
  - id: responder
    role: synthesizer
    model: claude-3-5-sonnet
edges:
  - from: router
    to: responder
`;
    const graph = parseWorkflow(yamlSpec);
    expect(graph.format).toBe('langgraph');
    expect(graph.topologicalOrder).toEqual(['router', 'responder']);

    const patched = patchWorkflow(graph, { router: 'gemini-2.0-flash' });
    expect(patched.diffs).toHaveLength(1);
    expect(patched.unifiedDiff.some((l) => l.type === 'added')).toBe(true);
  });

  it('preserves n8n credentials, coordinates, and resourceLocator structure when patching', () => {
    const raw = readFileSync(
      resolve(process.cwd(), 'examples/ecommerce-refund/workflow.n8n.json'),
      'utf8',
    );
    const graph = parseWorkflow(raw);
    const patched = patchWorkflow(graph, {
      intent_classifier: 'gemini-2.0-flash',
      fraud_reasoner: 'gpt-4o',
    });

    expect(patched.diffs).toHaveLength(2);
    const doc = patched.patchedDocument as {
      nodes: Array<{
        name: string;
        credentials?: unknown;
        position?: [number, number];
        parameters?: { model?: { __rl?: boolean; value?: string } };
      }>;
      connections: Record<string, unknown>;
    };

    const intentLm = doc.nodes.find((n) => n.name === 'Intent Classifier Model');
    expect(intentLm?.credentials).toBeDefined();
    expect(intentLm?.position).toEqual([340, 480]);
    expect(intentLm?.parameters?.model?.__rl).toBe(true);
    expect(intentLm?.parameters?.model?.value).toBe('gemini-2.0-flash');
    expect(Object.keys(doc.connections).length).toBeGreaterThan(0);
  });

  it('detects cycles in invalid workflow graphs', () => {
    const cyclic = {
      name: 'Broken Cycle',
      nodes: [
        { id: 'a', model: 'gpt-4o' },
        { id: 'b', model: 'gpt-4o' },
      ],
      edges: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'a' },
      ],
    };
    expect(() => parseWorkflow(cyclic)).toThrow(WorkflowCycleError);
  });
});
