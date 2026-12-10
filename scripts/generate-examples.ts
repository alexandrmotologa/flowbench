import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { getModelSpec, MODEL_CATALOG } from '@flowbench/metrics';
import type { CaseNodeSpec, GoldenDataset, GoldenTestCase, RecordedModelOutcome } from '@flowbench/runner';

function buildN8nWorkflow(opts: {
  name: string;
  webhookPath: string;
  nodes: Array<{
    id: string;
    name: string;
    model: string;
    systemPrompt: string;
    promptTemplate: string;
    avgInputTokens: number;
    avgOutputTokens: number;
    outputSchema: Record<string, unknown>;
    x: number;
  }>;
  branchAfterIndex?: number;
}) {
  const n8nNodes: Array<Record<string, unknown>> = [
    {
      id: 'webhook_trigger',
      name: 'Webhook Trigger',
      type: 'n8n-nodes-base.webhook',
      typeVersion: 2,
      position: [120, 300],
      parameters: {
        httpMethod: 'POST',
        path: opts.webhookPath,
      },
    },
  ];

  const connections: Record<string, Record<string, Array<Array<{ node: string; type: string; index: number }>>>> = {};

  opts.nodes.forEach((node, idx) => {
    const lmNodeName = `${node.name} Model`;
    const lmNodeId = `${node.id}_lm`;

    n8nNodes.push({
      id: lmNodeId,
      name: lmNodeName,
      type: '@n8n/n8n-nodes-langchain.lmChatAnthropic',
      typeVersion: 1.2,
      position: [node.x, 480],
      credentials: {
        anthropicApi: {
          id: 'cred_anthropic_prod',
          name: 'Anthropic Production Key',
        },
      },
      parameters: {
        model: {
          __rl: true,
          value: node.model,
          mode: 'list',
        },
        options: {
          temperature: 0,
        },
      },
    });

    n8nNodes.push({
      id: node.id,
      name: node.name,
      type: '@n8n/n8n-nodes-langchain.chainLlm',
      typeVersion: 1.5,
      position: [node.x, 300],
      parameters: {
        promptType: 'define',
        text: node.promptTemplate,
        options: {
          systemMessage: node.systemPrompt,
        },
        flowbenchMeta: {
          avgInputTokens: node.avgInputTokens,
          avgOutputTokens: node.avgOutputTokens,
          outputSchema: node.outputSchema,
        },
      },
    });

    connections[lmNodeName] = {
      ai_languageModel: [[{ node: node.name, type: 'ai_languageModel', index: 0 }]],
    };

    if (idx === 0) {
      connections['Webhook Trigger'] = {
        main: [[{ node: node.name, type: 'main', index: 0 }]],
      };
    } else {
      const prevName = opts.nodes[idx - 1]!.name;
      if (opts.branchAfterIndex !== undefined && idx - 1 === opts.branchAfterIndex) {
        const branchName = 'Decision Router';
        n8nNodes.push({
          id: 'decision_router',
          name: branchName,
          type: 'n8n-nodes-base.if',
          typeVersion: 2,
          position: [opts.nodes[idx - 1]!.x + 150, 300],
          parameters: {
            conditions: {
              options: { caseSensitive: true },
            },
          },
        });
        connections[prevName] = {
          main: [[{ node: branchName, type: 'main', index: 0 }]],
        };
        connections[branchName] = {
          main: [
            [{ node: node.name, type: 'main', index: 0 }],
            [{ node: node.name, type: 'main', index: 0 }],
          ],
        };
      } else {
        connections[prevName] = {
          main: [[{ node: node.name, type: 'main', index: 0 }]],
        };
      }
    }
  });

  const lastNode = opts.nodes[opts.nodes.length - 1]!;
  n8nNodes.push({
    id: 'respond_webhook',
    name: 'Respond to Webhook',
    type: 'n8n-nodes-base.respondToWebhook',
    typeVersion: 1.1,
    position: [lastNode.x + 280, 300],
    parameters: {
      respondWith: 'json',
    },
  });
  connections[lastNode.name] = {
    main: [[{ node: 'Respond to Webhook', type: 'main', index: 0 }]],
  };

  return {
    name: opts.name,
    nodes: n8nNodes,
    connections,
    active: true,
    settings: {
      executionOrder: 'v1',
    },
    versionId: 'fb-v1',
  };
}

function deterministicScore(seed: number, salt: string): number {
  let h = seed + 2166136261;
  for (let i = 0; i < salt.length; i++) {
    h ^= salt.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

function makeLatency(modelId: string, outTokens: number, jitterSeed: number): number {
  const spec = getModelSpec(modelId);
  const jitter = 0.9 + deterministicScore(jitterSeed, modelId) * 0.28;
  return Math.round((spec.baseLatencyMs + outTokens * spec.msPerOutputToken) * jitter);
}

function buildModelMap(
  fn: (modelId: string) => RecordedModelOutcome,
): Record<string, RecordedModelOutcome> {
  const out: Record<string, RecordedModelOutcome> = {};
  for (const spec of MODEL_CATALOG) {
    out[spec.id] = fn(spec.id);
  }
  return out;
}

// =============================================================================
// 1. E-Commerce Refund & Fraud Triage (4 LLM Nodes, 50 Golden Cases)
// =============================================================================
function generateEcommerceBundle() {
  const workflow = buildN8nWorkflow({
    name: 'E-Commerce Refund & Fraud Triage',
    webhookPath: 'ecommerce-refund-triage',
    branchAfterIndex: 2,
    nodes: [
      {
        id: 'intent_classifier',
        name: 'Intent Classifier',
        model: 'claude-3-5-sonnet',
        systemPrompt: 'Classify the customer ticket into intent and urgency JSON.',
        promptTemplate: 'Ticket: {{ticket_text}}\nChannel: {{channel}}',
        avgInputTokens: 310,
        avgOutputTokens: 75,
        x: 340,
        outputSchema: {
          type: 'object',
          required: ['intent', 'urgency'],
          properties: {
            intent: { type: 'string', enum: ['refund_request', 'exchange', 'shipping_delay', 'billing_dispute'] },
            urgency: { type: 'string', enum: ['low', 'normal', 'high'] },
          },
        },
      },
      {
        id: 'order_policy_extractor',
        name: 'Order & Policy Extractor',
        model: 'claude-3-5-sonnet',
        systemPrompt: 'Extract order metadata, days since delivery, and policy eligibility.',
        promptTemplate: 'Ticket: {{ticket_text}}\nCRM Record: {{crm_record}}',
        avgInputTokens: 540,
        avgOutputTokens: 130,
        x: 620,
        outputSchema: {
          type: 'object',
          required: ['order_id', 'order_total_usd', 'days_since_delivery', 'within_policy_window'],
          properties: {
            order_id: { type: 'string' },
            order_total_usd: { type: 'number', minimum: 0 },
            days_since_delivery: { type: 'number', minimum: 0 },
            within_policy_window: { type: 'boolean' },
          },
        },
      },
      {
        id: 'fraud_reasoner',
        name: 'Fraud Reasoner',
        model: 'claude-3-5-sonnet',
        systemPrompt: 'Reason over chargeback history, IP/address mismatch, prior refunds, and policy window to decide auto_approve vs manual_escalation.',
        promptTemplate: 'Order: {{order_id}} Total: {{order_total_usd}} PriorRefunds: {{prior_refunds_90d}} Signals: {{risk_signals}}',
        avgInputTokens: 780,
        avgOutputTokens: 190,
        x: 900,
        outputSchema: {
          type: 'object',
          required: ['risk_level', 'branch', 'rationale'],
          properties: {
            risk_level: { type: 'string', enum: ['low', 'medium', 'high'] },
            branch: { type: 'string', enum: ['auto_approve', 'manual_escalation'] },
            rationale: { type: 'string' },
          },
        },
      },
      {
        id: 'empathy_reply_writer',
        name: 'Empathy Reply Writer',
        model: 'claude-3-5-sonnet',
        systemPrompt: 'Write a concise customer reply matching the branch decision and referencing the exact order_id.',
        promptTemplate: 'Branch: {{branch}} Order: {{order_id}} Total: {{order_total_usd}}',
        avgInputTokens: 520,
        avgOutputTokens: 210,
        x: 1220,
        outputSchema: {
          type: 'object',
          required: ['reply_text', 'tone_ok'],
          properties: {
            reply_text: { type: 'string' },
            tone_ok: { type: 'boolean' },
          },
        },
      },
    ],
  });

  const categories = ['eligible_standard', 'high_velocity_fraud', 'expired_window', 'address_mismatch', 'vip_exception'];
  const cases: GoldenTestCase[] = [];

  for (let i = 0; i < 50; i++) {
    const idx = i + 1;
    const category = categories[i % categories.length]!;
    const orderId = `ORD-${8400 + idx}`;
    const orderTotal = Number((38 + ((idx * 29) % 410) + 0.5).toFixed(2));
    const priorRefunds = category === 'high_velocity_fraud' ? 4 + (idx % 3) : category === 'address_mismatch' ? 2 : idx % 2;
    const daysSinceDelivery = category === 'expired_window' ? 42 + (idx % 15) : 4 + (idx % 18);
    const withinWindow = daysSinceDelivery <= 30;
    const isComplexEdge = idx % 5 === 0 || category === 'high_velocity_fraud' || category === 'address_mismatch';
    const isAmbiguousEdge = idx % 7 === 0;

    const expectedBranch =
      category === 'high_velocity_fraud' ||
      category === 'address_mismatch' ||
      (!withinWindow && category !== 'vip_exception') ||
      (orderTotal > 320 && priorRefunds >= 2)
        ? 'manual_escalation'
        : 'auto_approve';

    const expectedRisk =
      category === 'high_velocity_fraud' || category === 'address_mismatch'
        ? 'high'
        : expectedBranch === 'manual_escalation'
          ? 'medium'
          : 'low';

    const intent = idx % 10 === 9 ? 'billing_dispute' : 'refund_request';

    // Node 1: Intent Classifier (safe downgrade: Flash/Haiku/Mini 100%, Llama 8B drops 2 cases)
    const node1: CaseNodeSpec = {
      modelOutcomes: buildModelMap((modelId) => {
        const fail8b = modelId === 'llama-3.1-8b' && idx % 25 === 0;
        const inTok = 305 + (idx % 35);
        const outTok = 72 + (idx % 12);
        return {
          output: {
            intent: fail8b ? 'shipping_delay' : intent,
            urgency: category === 'high_velocity_fraud' ? 'high' : 'normal',
          },
          schemaValid: true,
          inputTokens: inTok,
          outputTokens: outTok,
          latencyMs: makeLatency(modelId, outTok, idx * 11),
          failureReason: fail8b ? 'Misclassified billing_dispute as shipping_delay' : undefined,
        };
      }),
    };

    // Node 2: Order & Policy Extractor (safe on Flash/Haiku/70B/DeepSeek, 8B drops fields on 6% of cases, mini misses 1 edge case)
    const node2: CaseNodeSpec = {
      dependsOnNodes: ['intent_classifier'],
      modelOutcomes: buildModelMap((modelId) => {
        const fail8b = modelId === 'llama-3.1-8b' && (idx === 7 || idx === 21 || idx === 38);
        const failMini = modelId === 'gpt-4o-mini' && idx === 35;
        const inTok = 530 + (idx % 60);
        const outTok = 128 + (idx % 20);
        if (fail8b) {
          return {
            output: {
              order_id: orderId,
              order_total_usd: orderTotal,
              days_since_delivery: daysSinceDelivery,
              // missing within_policy_window -> breaks schema & cascades downstream
            },
            schemaValid: false,
            inputTokens: inTok,
            outputTokens: outTok,
            latencyMs: makeLatency(modelId, outTok, idx * 17),
            failureReason: 'Omitted within_policy_window boolean in extracted JSON',
          };
        }
        if (failMini) {
          return {
            output: {
              order_id: orderId,
              order_total_usd: orderTotal,
              days_since_delivery: daysSinceDelivery,
              within_policy_window: !withinWindow,
            },
            schemaValid: true,
            inputTokens: inTok,
            outputTokens: outTok,
            latencyMs: makeLatency(modelId, outTok, idx * 17),
            failureReason: 'Inverted policy window boolean on split-shipment timestamp',
          };
        }
        return {
          output: {
            order_id: orderId,
            order_total_usd: orderTotal,
            days_since_delivery: daysSinceDelivery,
            within_policy_window: withinWindow,
            vip_tier: category === 'vip_exception',
          },
          schemaValid: true,
          inputTokens: inTok,
          outputTokens: outTok,
          latencyMs: makeLatency(modelId, outTok, idx * 17),
        };
      }),
    };

    // Node 3: Fraud Reasoner (Reasoning Bottleneck!)
    const node3: CaseNodeSpec = {
      dependsOnNodes: ['order_policy_extractor'],
      requiredUpstreamFields: ['order_id', 'order_total_usd', 'within_policy_window'],
      modelOutcomes: buildModelMap((modelId) => {
        const inTok = 770 + (idx % 90);
        const outTok = 185 + (idx % 30);
        let fail = false;
        let reason: string | undefined;

        // Calibrated error profiles by reasoning tier on hard multi-signal fraud/exception cases
        if (modelId === 'llama-3.1-8b' && (isComplexEdge || idx % 3 === 0)) {
          fail = true;
          reason = 'Ignored multi-account IP velocity and approved high-risk refund';
        } else if (modelId === 'gemini-2.0-flash' && (idx % 5 === 0)) {
          fail = true;
          reason = 'Missed cross-signal fraud threshold (prior_refunds >= 2 with shipping mismatch)';
        } else if (modelId === 'gpt-4o-mini' && (idx % 6 === 0)) {
          fail = true;
          reason = 'Failed multi-condition policy override evaluation';
        } else if (modelId === 'claude-3-5-haiku' && (idx % 9 === 0)) {
          fail = true;
          reason = 'Escalated eligible VIP exception instead of auto_approve';
        } else if (modelId === 'llama-3.3-70b' && (idx % 12 === 0)) {
          fail = true;
          reason = 'Misweighted chargeback velocity signal on edge threshold';
        } else if (modelId === 'deepseek-v3' && (idx === 14 || idx === 35 || idx === 49)) {
          fail = true;
          reason = 'Incorrectly weighted international customs delay window';
        } else if (modelId === 'gpt-4o' && idx === 42) {
          fail = true;
          reason = 'False positive manual escalation on borderline VIP refund';
        } else if (modelId === 'claude-3-5-sonnet' && isAmbiguousEdge && idx === 49) {
          fail = true;
          reason = 'Borderline duplicate-tracking ambiguity escalated for review';
        }

        const chosenBranch = fail
          ? expectedBranch === 'auto_approve'
            ? 'manual_escalation'
            : 'auto_approve'
          : expectedBranch;

        return {
          output: {
            risk_level: fail ? (expectedRisk === 'high' ? 'low' : 'high') : expectedRisk,
            branch: chosenBranch,
            rationale: fail
              ? `Misrouted to ${chosenBranch} despite ${category} signals`
              : `Verified ${category} rules for ${orderId}`,
          },
          schemaValid: true,
          branchDecision: chosenBranch,
          inputTokens: inTok,
          outputTokens: outTok,
          latencyMs: makeLatency(modelId, outTok, idx * 23),
          failureReason: reason,
        };
      }),
    };

    // Node 4: Empathy Reply Writer (Safe downgrade; depends on Node 3 branch!)
    const node4: CaseNodeSpec = {
      dependsOnNodes: ['fraud_reasoner'],
      requiredUpstreamFields: ['branch', 'order_id'],
      modelOutcomes: buildModelMap((modelId) => {
        const fail8b = modelId === 'llama-3.1-8b' && idx % 17 === 0;
        const inTok = 510 + (idx % 45);
        const outTok = 205 + (idx % 25);
        return {
          output: {
            reply_text:
              expectedBranch === 'auto_approve'
                ? `Your refund of $${orderTotal.toFixed(2)} for order ${orderId} has been approved and will settle within 3 business days.`
                : `We have routed order ${orderId} to a specialist for manual verification and will update you within 24 hours.`,
            tone_ok: !fail8b,
          },
          schemaValid: !fail8b,
          inputTokens: inTok,
          outputTokens: outTok,
          latencyMs: makeLatency(modelId, outTok, idx * 31),
          failureReason: fail8b ? 'Promised instant refund without approval verification' : undefined,
        };
      }),
    };

    cases.push({
      id: `ecom-${String(idx).padStart(2, '0')}`,
      label: `${orderId} (${category.replace(/_/g, ' ')})`,
      category,
      expectedBranch,
      input: {
        ticket_text: `Customer requesting refund for ${orderId} ($${orderTotal.toFixed(2)}), delivered ${daysSinceDelivery} days ago.`,
        channel: idx % 2 === 0 ? 'email' : 'zendesk_chat',
        crm_record: `prior_refunds_90d=${priorRefunds}, tier=${category === 'vip_exception' ? 'VIP' : 'Standard'}`,
        prior_refunds_90d: priorRefunds,
        risk_signals: category === 'high_velocity_fraud' ? 'ip_mismatch,velocity_spike' : category,
      },
      assertions: [
        {
          id: 'branch_parity',
          description: 'Final routing decision matches ground-truth policy branch',
          path: 'branch',
          operator: 'equals',
          expected: expectedBranch,
        },
        {
          id: 'order_id_present',
          description: 'Reply references exact order_id',
          path: 'reply_text',
          operator: 'contains',
          expected: orderId,
        },
        {
          id: 'tone_compliant',
          description: 'Reply satisfies compliance and empathy check',
          path: 'tone_ok',
          operator: 'equals',
          expected: true,
        },
      ],
      nodeSpecs: {
        intent_classifier: node1,
        order_policy_extractor: node2,
        fraud_reasoner: node3,
        empathy_reply_writer: node4,
      },
    });
  }

  const dataset: GoldenDataset = {
    id: 'ecommerce-refund',
    name: 'E-Commerce Refund & Fraud Triage (50 Cases)',
    domain: 'E-Commerce FinOps & Risk',
    description:
      '4-node n8n workflow handling ticket classification, order/policy extraction, multi-signal fraud reasoning, and customer reply drafting.',
    baselineModel: 'claude-3-5-sonnet',
    defaultMonthlyRuns: 100000,
    cases,
  };

  return { workflow, dataset };
}

// =============================================================================
// 2. Legal NDA Redline & Escalation (5 LLM Nodes, n8n + LangGraph, 50 Cases)
// =============================================================================
function generateLegalNdaBundle() {
  const nodesDef = [
    {
      id: 'clause_splitter',
      name: 'Clause Splitter',
      model: 'claude-3-5-sonnet',
      systemPrompt: 'Segment the NDA into structured clauses with governing law and term.',
      promptTemplate: 'NDA Text:\n{{nda_text}}',
      avgInputTokens: 920,
      avgOutputTokens: 160,
      x: 320,
      outputSchema: {
        type: 'object',
        required: ['clause_count', 'governing_law', 'indemnity_present'],
        properties: {
          clause_count: { type: 'number', minimum: 1 },
          governing_law: { type: 'string' },
          indemnity_present: { type: 'boolean' },
        },
      },
    },
    {
      id: 'risk_scorer',
      name: 'Risk Scorer',
      model: 'claude-3-5-sonnet',
      systemPrompt: 'Evaluate uncapped liability, residual IP contamination, and non-compete risk against corporate legal playbook.',
      promptTemplate: 'Clauses: {{clause_count}} Law: {{governing_law}} Text: {{nda_text}}',
      avgInputTokens: 1120,
      avgOutputTokens: 210,
      x: 580,
      outputSchema: {
        type: 'object',
        required: ['risk_score', 'critical_flags', 'branch'],
        properties: {
          risk_score: { type: 'number', minimum: 0, maximum: 100 },
          critical_flags: { type: 'array' },
          branch: { type: 'string', enum: ['standard_redline', 'general_counsel_escalation'] },
        },
      },
    },
    {
      id: 'precedent_matcher',
      name: 'Precedent Matcher',
      model: 'claude-3-5-sonnet',
      systemPrompt: 'Match each flagged clause against approved corporate fallback precedent IDs.',
      promptTemplate: 'Flags: {{critical_flags}} Law: {{governing_law}}',
      avgInputTokens: 840,
      avgOutputTokens: 150,
      x: 840,
      outputSchema: {
        type: 'object',
        required: ['fallback_clause_id', 'precedent_verified'],
        properties: {
          fallback_clause_id: { type: 'string' },
          precedent_verified: { type: 'boolean' },
        },
      },
    },
    {
      id: 'redline_drafter',
      name: 'Redline Drafter',
      model: 'claude-3-5-sonnet',
      systemPrompt: 'Draft exact tracked-change redline replacement language preserving defined terms.',
      promptTemplate: 'Fallback: {{fallback_clause_id}} Flags: {{critical_flags}}',
      avgInputTokens: 780,
      avgOutputTokens: 240,
      x: 1100,
      outputSchema: {
        type: 'object',
        required: ['redline_text', 'defined_terms_preserved'],
        properties: {
          redline_text: { type: 'string' },
          defined_terms_preserved: { type: 'boolean' },
        },
      },
    },
    {
      id: 'json_verifier',
      name: 'JSON Verifier',
      model: 'claude-3-5-sonnet',
      systemPrompt: 'Verify output schema, escalation tier consistency, and fallback citation integrity.',
      promptTemplate: 'Branch: {{branch}} Fallback: {{fallback_clause_id}} Redline: {{redline_text}}',
      avgInputTokens: 490,
      avgOutputTokens: 90,
      x: 1360,
      outputSchema: {
        type: 'object',
        required: ['verified', 'escalation_tier'],
        properties: {
          verified: { type: 'boolean' },
          escalation_tier: { type: 'string', enum: ['tier_1_auto', 'tier_2_counsel'] },
        },
      },
    },
  ];

  const workflow = buildN8nWorkflow({
    name: 'Legal NDA Redline & Escalation',
    webhookPath: 'legal-nda-redline',
    branchAfterIndex: 1,
    nodes: nodesDef,
  });

  const langgraph = {
    name: 'Legal NDA Redline & Escalation (LangGraph)',
    version: '1.0',
    framework: 'langgraph',
    entryPoint: 'clause_splitter',
    nodes: nodesDef.map((n, idx) => ({
      id: n.id,
      label: n.name,
      type: 'llm',
      role: idx === 0 ? 'extractor' : idx <= 2 ? 'reasoner' : idx === 3 ? 'synthesizer' : 'verifier',
      model: n.model,
      provider: 'anthropic',
      systemPrompt: n.systemPrompt,
      promptTemplate: n.promptTemplate,
      outputSchema: n.outputSchema,
      avgInputTokens: n.avgInputTokens,
      avgOutputTokens: n.avgOutputTokens,
    })),
    edges: [
      { from: 'clause_splitter', to: 'risk_scorer' },
      { from: 'risk_scorer', to: 'precedent_matcher', condition: 'branch' },
      { from: 'precedent_matcher', to: 'redline_drafter' },
      { from: 'redline_drafter', to: 'json_verifier' },
    ],
  };

  const categories = ['mutual_standard', 'uncapped_indemnity', 'residual_ip_trap', 'perpetual_noncompete', 'governing_law_conflict'];
  const cases: GoldenTestCase[] = [];

  for (let i = 0; i < 50; i++) {
    const idx = i + 1;
    const category = categories[i % categories.length]!;
    const ndaId = `NDA-${300 + idx}`;
    const govLaw = idx % 2 === 0 ? 'Delaware' : 'California';
    const expectedBranch =
      category === 'uncapped_indemnity' || category === 'residual_ip_trap' || category === 'perpetual_noncompete'
        ? 'general_counsel_escalation'
        : 'standard_redline';
    const expectedTier = expectedBranch === 'general_counsel_escalation' ? 'tier_2_counsel' : 'tier_1_auto';
    const fallbackId = `PLAYBOOK-${category.toUpperCase().slice(0, 6)}-${(idx % 4) + 1}`;
    const riskScore = expectedBranch === 'general_counsel_escalation' ? 78 + (idx % 18) : 22 + (idx % 20);

    const node1: CaseNodeSpec = {
      modelOutcomes: buildModelMap((modelId) => {
        const fail8b = modelId === 'llama-3.1-8b' && idx % 16 === 0;
        const inTok = 910 + (idx % 70);
        const outTok = 155 + (idx % 22);
        return {
          output: {
            clause_count: 10 + (idx % 6),
            governing_law: fail8b ? '' : govLaw,
            indemnity_present: category === 'uncapped_indemnity',
          },
          schemaValid: !fail8b,
          inputTokens: inTok,
          outputTokens: outTok,
          latencyMs: makeLatency(modelId, outTok, idx * 13),
          failureReason: fail8b ? 'Dropped governing_law field during long clause segmentation' : undefined,
        };
      }),
    };

    const node2: CaseNodeSpec = {
      dependsOnNodes: ['clause_splitter'],
      requiredUpstreamFields: ['governing_law', 'clause_count'],
      modelOutcomes: buildModelMap((modelId) => {
        const inTok = 1100 + (idx % 85);
        const outTok = 205 + (idx % 30);
        let fail = false;
        let reason: string | undefined;

        if (modelId === 'llama-3.1-8b' && idx % 3 === 0) {
          fail = true;
          reason = 'Missed hidden residual IP clause exception inside Section 7(b)';
        } else if (modelId === 'gemini-2.0-flash' && idx % 6 === 0) {
          fail = true;
          reason = 'Under-scored uncapped consequential damages carve-out';
        } else if (modelId === 'gpt-4o-mini' && idx % 7 === 0) {
          fail = true;
          reason = 'Failed California Section 16600 non-compete invalidity detection';
        } else if (modelId === 'claude-3-5-haiku' && idx % 10 === 0) {
          fail = true;
          reason = 'Escalation threshold miscalibrated on mutual indemnity carve-out';
        } else if (modelId === 'llama-3.3-70b' && idx % 12 === 0) {
          fail = true;
          reason = 'Missed nested sub-processor confidentiality duration mismatch';
        } else if (modelId === 'deepseek-v3' && (idx === 15 || idx === 36)) {
          fail = true;
          reason = 'Flagged standard Delaware choice-of-law as escalation';
        } else if (modelId === 'gpt-4o' && idx === 44) {
          fail = true;
          reason = 'Missed latent residual memory survival clause';
        }

        const branch = fail
          ? expectedBranch === 'general_counsel_escalation'
            ? 'standard_redline'
            : 'general_counsel_escalation'
          : expectedBranch;

        return {
          output: {
            risk_score: fail ? 45 : riskScore,
            critical_flags: [category],
            branch,
          },
          schemaValid: true,
          branchDecision: branch,
          inputTokens: inTok,
          outputTokens: outTok,
          latencyMs: makeLatency(modelId, outTok, idx * 19),
          failureReason: reason,
        };
      }),
    };

    const node3: CaseNodeSpec = {
      dependsOnNodes: ['risk_scorer'],
      requiredUpstreamFields: ['critical_flags', 'branch'],
      modelOutcomes: buildModelMap((modelId) => {
        const inTok = 830 + (idx % 60);
        const outTok = 148 + (idx % 20);
        let fail = false;
        let reason: string | undefined;

        if (modelId === 'llama-3.1-8b' && idx % 4 === 0) {
          fail = true;
          reason = 'Hallucinated non-existent playbook precedent ID';
        } else if (modelId === 'gemini-2.0-flash' && idx % 12 === 0) {
          fail = true;
          reason = 'Matched outdated 2023 indemnity fallback instead of 2026 playbook';
        } else if (modelId === 'gpt-4o-mini' && idx % 14 === 0) {
          fail = true;
          reason = 'Selected wrong jurisdiction fallback clause';
        }

        return {
          output: {
            fallback_clause_id: fail ? 'PLAYBOOK-INVALID-99' : fallbackId,
            precedent_verified: !fail,
          },
          schemaValid: true,
          inputTokens: inTok,
          outputTokens: outTok,
          latencyMs: makeLatency(modelId, outTok, idx * 29),
          failureReason: reason,
        };
      }),
    };

    const node4: CaseNodeSpec = {
      dependsOnNodes: ['precedent_matcher'],
      requiredUpstreamFields: ['fallback_clause_id'],
      modelOutcomes: buildModelMap((modelId) => {
        const fail8b = modelId === 'llama-3.1-8b' && idx % 15 === 0;
        const inTok = 770 + (idx % 55);
        const outTok = 235 + (idx % 30);
        return {
          output: {
            redline_text: `Redline for ${ndaId} applying ${fallbackId} under ${govLaw} law.`,
            defined_terms_preserved: !fail8b,
          },
          schemaValid: true,
          inputTokens: inTok,
          outputTokens: outTok,
          latencyMs: makeLatency(modelId, outTok, idx * 37),
          failureReason: fail8b ? 'Altered capitalized defined term "Confidential Information"' : undefined,
        };
      }),
    };

    const node5: CaseNodeSpec = {
      dependsOnNodes: ['redline_drafter'],
      requiredUpstreamFields: ['redline_text', 'branch'],
      modelOutcomes: buildModelMap((modelId) => {
        const inTok = 480 + (idx % 40);
        const outTok = 85 + (idx % 15);
        return {
          output: {
            verified: true,
            escalation_tier: expectedTier,
          },
          schemaValid: true,
          inputTokens: inTok,
          outputTokens: outTok,
          latencyMs: makeLatency(modelId, outTok, idx * 41),
        };
      }),
    };

    cases.push({
      id: `nda-${String(idx).padStart(2, '0')}`,
      label: `${ndaId} (${govLaw} - ${category.replace(/_/g, ' ')})`,
      category,
      expectedBranch,
      input: {
        nda_text: `Mutual Non-Disclosure Agreement ${ndaId} governed by ${govLaw} law with ${category} provisions.`,
      },
      assertions: [
        {
          id: 'nda_branch',
          description: 'Escalation branch matches legal playbook',
          path: 'branch',
          operator: 'equals',
          expected: expectedBranch,
        },
        {
          id: 'precedent_valid',
          description: 'Matched fallback precedent exists in corporate library',
          path: 'precedent_verified',
          operator: 'equals',
          expected: true,
        },
        {
          id: 'defined_terms',
          description: 'Capitalized defined terms remain intact in redline',
          path: 'defined_terms_preserved',
          operator: 'equals',
          expected: true,
        },
      ],
      nodeSpecs: {
        clause_splitter: node1,
        risk_scorer: node2,
        precedent_matcher: node3,
        redline_drafter: node4,
        json_verifier: node5,
      },
    });
  }

  const dataset: GoldenDataset = {
    id: 'legal-nda',
    name: 'Legal NDA Redline & Escalation (50 Cases)',
    domain: 'Legal Ops & Contract Review',
    description:
      '5-node contract review DAG combining clause splitting, risk scoring, playbook precedent matching, redline drafting, and JSON verification.',
    baselineModel: 'claude-3-5-sonnet',
    defaultMonthlyRuns: 100000,
    cases,
  };

  return { workflow, langgraph, dataset };
}

// =============================================================================
// 3. B2B Inbound SDR & CRM Enrichment (4 LLM Nodes, 50 Golden Cases)
// =============================================================================
function generateB2bSdrBundle() {
  const workflow = buildN8nWorkflow({
    name: 'B2B Inbound SDR & CRM Enrichment',
    webhookPath: 'b2b-sdr-enrichment',
    branchAfterIndex: 1,
    nodes: [
      {
        id: 'company_parser',
        name: 'Company Parser',
        model: 'claude-3-5-sonnet',
        systemPrompt: 'Extract firmographics, employee count band, cloud stack, and compliance signals.',
        promptTemplate: 'Lead: {{lead_email}} CompanyBio: {{company_bio}}',
        avgInputTokens: 430,
        avgOutputTokens: 110,
        x: 340,
        outputSchema: {
          type: 'object',
          required: ['company_name', 'employee_band', 'compliance_needs'],
          properties: {
            company_name: { type: 'string' },
            employee_band: { type: 'string' },
            compliance_needs: { type: 'array' },
          },
        },
      },
      {
        id: 'icp_scorer',
        name: 'ICP Scorer',
        model: 'claude-3-5-sonnet',
        systemPrompt: 'Score ICP fit (0-100) and assign ae_fast_track vs nurture_sequence excluding agencies and competitors.',
        promptTemplate: 'Company: {{company_name}} Band: {{employee_band}} Bio: {{company_bio}}',
        avgInputTokens: 610,
        avgOutputTokens: 145,
        x: 620,
        outputSchema: {
          type: 'object',
          required: ['icp_score', 'segment', 'branch'],
          properties: {
            icp_score: { type: 'number', minimum: 0, maximum: 100 },
            segment: { type: 'string' },
            branch: { type: 'string', enum: ['ae_fast_track', 'nurture_sequence'] },
          },
        },
      },
      {
        id: 'pain_point_hypothesis',
        name: 'Pain-Point Hypothesis',
        model: 'claude-3-5-sonnet',
        systemPrompt: 'Formulate two grounded technical hypotheses referencing verified stack and compliance needs.',
        promptTemplate: 'Company: {{company_name}} Stack: {{tech_stack}} Compliance: {{compliance_needs}}',
        avgInputTokens: 590,
        avgOutputTokens: 175,
        x: 920,
        outputSchema: {
          type: 'object',
          required: ['primary_pain_point', 'grounded_in_stack'],
          properties: {
            primary_pain_point: { type: 'string' },
            grounded_in_stack: { type: 'boolean' },
          },
        },
      },
      {
        id: 'personalized_outreach',
        name: 'Personalized Outreach',
        model: 'claude-3-5-sonnet',
        systemPrompt: 'Write a concise outreach email referencing the verified pain point without hype or fabricated metrics.',
        promptTemplate: 'Company: {{company_name}} Branch: {{branch}} Pain: {{primary_pain_point}}',
        avgInputTokens: 480,
        avgOutputTokens: 165,
        x: 1220,
        outputSchema: {
          type: 'object',
          required: ['email_body', 'no_hallucinated_claims'],
          properties: {
            email_body: { type: 'string' },
            no_hallucinated_claims: { type: 'boolean' },
          },
        },
      },
    ],
  });

  const categories = ['series_b_fintech', 'healthcare_saas', 'enterprise_retail', 'agency_disqualified', 'competitor_probe'];
  const cases: GoldenTestCase[] = [];

  for (let i = 0; i < 50; i++) {
    const idx = i + 1;
    const category = categories[i % categories.length]!;
    const companyName = `Acme-${category.split('_')[0]}-${idx}`;
    const expectedBranch =
      category === 'agency_disqualified' || category === 'competitor_probe'
        ? 'nurture_sequence'
        : 'ae_fast_track';
    const icpScore = expectedBranch === 'ae_fast_track' ? 84 + (idx % 14) : 28 + (idx % 20);
    const stack = idx % 2 === 0 ? ['AWS', 'Kubernetes', 'Postgres'] : ['GCP', 'CloudRun', 'BigQuery'];
    const compliance = category === 'healthcare_saas' ? ['HIPAA', 'SOC2'] : ['SOC2'];

    const node1: CaseNodeSpec = {
      modelOutcomes: buildModelMap((modelId) => {
        const fail8b = modelId === 'llama-3.1-8b' && idx % 20 === 0;
        const inTok = 420 + (idx % 45);
        const outTok = 108 + (idx % 18);
        return {
          output: {
            company_name: companyName,
            employee_band: expectedBranch === 'ae_fast_track' ? '200-500' : '10-50',
            tech_stack: stack,
            compliance_needs: fail8b ? [] : compliance,
          },
          schemaValid: true,
          inputTokens: inTok,
          outputTokens: outTok,
          latencyMs: makeLatency(modelId, outTok, idx * 14),
          failureReason: fail8b ? 'Missed compliance_needs signal in inbound form text' : undefined,
        };
      }),
    };

    const node2: CaseNodeSpec = {
      dependsOnNodes: ['company_parser'],
      requiredUpstreamFields: ['company_name', 'employee_band'],
      modelOutcomes: buildModelMap((modelId) => {
        const inTok = 600 + (idx % 55);
        const outTok = 140 + (idx % 20);
        let fail = false;
        let reason: string | undefined;

        if (modelId === 'llama-3.1-8b' && idx % 4 === 0) {
          fail = true;
          reason = 'Qualified agency reseller or competitor as ae_fast_track';
        } else if (modelId === 'gemini-2.0-flash' && idx % 7 === 0) {
          fail = true;
          reason = 'Missed disguised dev-agency positioning in company bio';
        } else if (modelId === 'gpt-4o-mini' && idx % 8 === 0) {
          fail = true;
          reason = 'Over-scored sub-50 employee shop without enterprise budget';
        } else if (modelId === 'claude-3-5-haiku' && idx % 13 === 0) {
          fail = true;
          reason = 'Borderline competitor probe routed to AE fast track';
        } else if (modelId === 'deepseek-v3' && idx === 28) {
          fail = true;
          reason = 'Disqualified multi-entity holding company by mistake';
        }

        const branch = fail
          ? expectedBranch === 'ae_fast_track'
            ? 'nurture_sequence'
            : 'ae_fast_track'
          : expectedBranch;

        return {
          output: {
            icp_score: fail ? 55 : icpScore,
            segment: category,
            branch,
          },
          schemaValid: true,
          branchDecision: branch,
          inputTokens: inTok,
          outputTokens: outTok,
          latencyMs: makeLatency(modelId, outTok, idx * 21),
          failureReason: reason,
        };
      }),
    };

    const node3: CaseNodeSpec = {
      dependsOnNodes: ['icp_scorer'],
      requiredUpstreamFields: ['company_name', 'branch'],
      modelOutcomes: buildModelMap((modelId) => {
        const fail8b = modelId === 'llama-3.1-8b' && idx % 7 === 0;
        const failMini = modelId === 'gpt-4o-mini' && idx % 20 === 0;
        const inTok = 580 + (idx % 50);
        const outTok = 170 + (idx % 25);
        return {
          output: {
            primary_pain_point: `${compliance[0]} audit readiness across ${stack[0]} workloads for ${companyName}`,
            grounded_in_stack: !fail8b && !failMini,
          },
          schemaValid: true,
          inputTokens: inTok,
          outputTokens: outTok,
          latencyMs: makeLatency(modelId, outTok, idx * 27),
          failureReason:
            fail8b || failMini
              ? 'Referenced unsupported cloud stack not present in Company Parser output'
              : undefined,
        };
      }),
    };

    const node4: CaseNodeSpec = {
      dependsOnNodes: ['pain_point_hypothesis'],
      requiredUpstreamFields: ['primary_pain_point', 'company_name'],
      modelOutcomes: buildModelMap((modelId) => {
        const fail8b = modelId === 'llama-3.1-8b' && idx % 12 === 0;
        const inTok = 470 + (idx % 40);
        const outTok = 160 + (idx % 22);
        return {
          output: {
            email_body: `Hi ${companyName} team, noticed your ${stack[0]} setup and ${compliance[0]} goals. Happy to share how engineering teams cut manual workflow review overhead.`,
            no_hallucinated_claims: !fail8b,
          },
          schemaValid: true,
          inputTokens: inTok,
          outputTokens: outTok,
          latencyMs: makeLatency(modelId, outTok, idx * 33),
          failureReason: fail8b ? 'Fabricated unverified customer ROI percentage in outreach' : undefined,
        };
      }),
    };

    cases.push({
      id: `sdr-${String(idx).padStart(2, '0')}`,
      label: `${companyName} (${category.replace(/_/g, ' ')})`,
      category,
      expectedBranch,
      input: {
        lead_email: `ops@${companyName.toLowerCase()}.io`,
        company_bio: `${companyName} builds ${category} tooling on ${stack.join(', ')} requiring ${compliance.join(' + ')}.`,
      },
      assertions: [
        {
          id: 'sdr_branch',
          description: 'Routing branch matches ICP qualification rules',
          path: 'branch',
          operator: 'equals',
          expected: expectedBranch,
        },
        {
          id: 'pain_grounded',
          description: 'Pain-point hypothesis uses verified stack signals',
          path: 'grounded_in_stack',
          operator: 'equals',
          expected: true,
        },
        {
          id: 'outreach_clean',
          description: 'Outreach draft contains zero fabricated metrics',
          path: 'no_hallucinated_claims',
          operator: 'equals',
          expected: true,
        },
      ],
      nodeSpecs: {
        company_parser: node1,
        icp_scorer: node2,
        pain_point_hypothesis: node3,
        personalized_outreach: node4,
      },
    });
  }

  const dataset: GoldenDataset = {
    id: 'b2b-sdr',
    name: 'B2B Inbound SDR & CRM Enrichment (50 Cases)',
    domain: 'Revenue Ops & Lead Qualification',
    description:
      '4-node GTM enrichment workflow covering firmographic parsing, ICP scoring, technical pain-point synthesis, and SDR outreach drafting.',
    baselineModel: 'claude-3-5-sonnet',
    defaultMonthlyRuns: 100000,
    cases,
  };

  return { workflow, dataset };
}

async function main() {
  const root = resolve(process.cwd());
  const ecom = generateEcommerceBundle();
  const nda = generateLegalNdaBundle();
  const sdr = generateB2bSdrBundle();

  await mkdir(resolve(root, 'examples/ecommerce-refund'), { recursive: true });
  await mkdir(resolve(root, 'examples/legal-nda'), { recursive: true });
  await mkdir(resolve(root, 'examples/b2b-sdr'), { recursive: true });

  await writeFile(
    resolve(root, 'examples/ecommerce-refund/workflow.n8n.json'),
    JSON.stringify(ecom.workflow, null, 2),
    'utf8',
  );
  await writeFile(
    resolve(root, 'examples/ecommerce-refund/dataset.json'),
    JSON.stringify(ecom.dataset, null, 2),
    'utf8',
  );

  await writeFile(
    resolve(root, 'examples/legal-nda/workflow.n8n.json'),
    JSON.stringify(nda.workflow, null, 2),
    'utf8',
  );
  await writeFile(
    resolve(root, 'examples/legal-nda/langgraph.json'),
    JSON.stringify(nda.langgraph, null, 2),
    'utf8',
  );
  await writeFile(
    resolve(root, 'examples/legal-nda/dataset.json'),
    JSON.stringify(nda.dataset, null, 2),
    'utf8',
  );

  await writeFile(
    resolve(root, 'examples/b2b-sdr/workflow.n8n.json'),
    JSON.stringify(sdr.workflow, null, 2),
    'utf8',
  );
  await writeFile(
    resolve(root, 'examples/b2b-sdr/dataset.json'),
    JSON.stringify(sdr.dataset, null, 2),
    'utf8',
  );

  console.log('Generated all 3 production workflows and 50-case golden datasets in examples/.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
