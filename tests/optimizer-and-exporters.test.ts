import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  exportJsonReport,
  exportJUnitXml,
  exportMarkdownReport,
  exportPatchedWorkflow,
} from '@flowbench/exporters';
import { FlowOptimizer } from '@flowbench/optimizer';
import { type GoldenDataset, WorkflowRunner } from '@flowbench/runner';
import { parseWorkflow } from '@flowbench/workflow';

describe('End-to-end optimizer, cascade propagation, exporters, and CLI', () => {
  it('optimizes all 3 production workflows under O(P*K+B) with >= 98% SLA and >= 60% savings', async () => {
    const workflows = [
      'examples/ecommerce-refund',
      'examples/legal-nda',
      'examples/b2b-sdr',
    ];

    const runner = new WorkflowRunner();
    const optimizer = new FlowOptimizer();

    for (const dir of workflows) {
      const graph = parseWorkflow(
        readFileSync(resolve(process.cwd(), dir, 'workflow.n8n.json'), 'utf8'),
      );
      const dataset = JSON.parse(
        readFileSync(resolve(process.cwd(), dir, 'dataset.json'), 'utf8'),
      ) as GoldenDataset;

      const result = await optimizer.optimize(graph, dataset, runner, {
        minAccuracy: 0.98,
        beamBudget: 24,
        monthlyRuns: 100_000,
      });

      expect(result.slaSatisfied).toBe(true);
      expect(result.optimalMix.passRate).toBeGreaterThanOrEqual(0.98);
      expect(result.optimalMix.finOps.savingsPercent).toBeGreaterThan(60);
      expect(result.searchStats.totalSweeps).toBeLessThan(
        result.searchStats.exhaustiveSpaceSize,
      );
      expect(result.paretoFrontier.length).toBeGreaterThanOrEqual(2);

      const patch = exportPatchedWorkflow(graph, result.optimalMix.assignments);
      expect(patch.diffs.length).toBeGreaterThanOrEqual(1);

      const jsonReport = exportJsonReport(result, patch);
      expect(JSON.parse(jsonReport).slaSatisfied).toBe(true);

      const junit = exportJUnitXml(result);
      expect(junit).toContain('<testsuite');
      expect(junit).toContain('EndToEndAccuracySLA');

      const md = exportMarkdownReport(result, patch);
      expect(md).toContain('# flowbench Ablation Report');
      expect(md).not.toContain('—');
    }
  });

  it('propagates upstream extractor failures into downstream cascade traces', async () => {
    const graph = parseWorkflow(
      readFileSync(
        resolve(process.cwd(), 'examples/ecommerce-refund/workflow.n8n.json'),
        'utf8',
      ),
    );
    const dataset = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'examples/ecommerce-refund/dataset.json'),
        'utf8',
      ),
    ) as GoldenDataset;

    const runner = new WorkflowRunner();
    const res = await runner.evaluateMix(graph, dataset, {
      intent_classifier: 'claude-3-5-sonnet',
      order_policy_extractor: 'llama-3.1-8b',
      fraud_reasoner: 'claude-3-5-sonnet',
      empathy_reply_writer: 'claude-3-5-sonnet',
    });

    const extractorStat = res.perNodeStats.find(
      (s) => s.nodeId === 'order_policy_extractor',
    );
    const fraudStat = res.perNodeStats.find((s) => s.nodeId === 'fraud_reasoner');
    expect(extractorStat!.nodePassRate).toBeLessThan(1);
    expect(fraudStat!.cascadeFailureCount).toBeGreaterThan(0);
  });

  it('executes CLI analyze command cleanly', () => {
    const out = execFileSync(
      'node',
      [
        'apps/cli/dist/index.js',
        'analyze',
        '--workflow',
        'examples/ecommerce-refund/workflow.n8n.json',
      ],
      { cwd: process.cwd(), encoding: 'utf8' },
    );
    expect(out).toContain('E-Commerce Refund & Fraud Triage');
    expect(out).toContain('intent_classifier');
  });
});
