import { describe, expect, it } from 'vitest';
import {
  computeCallCostUsd,
  computeMonthlyFinOps,
  computeParetoFrontier,
  evaluateAssertions,
  mcnemarTest,
  percentile,
  validateJsonSchema,
  wilsonInterval,
} from '@flowbench/metrics';

describe('@flowbench/metrics', () => {
  it('computes call costs accurately with and without prompt caching discount', () => {
    const standard = computeCallCostUsd('claude-3-5-sonnet', 1_000_000, 1_000_000, false);
    const cached = computeCallCostUsd('claude-3-5-sonnet', 1_000_000, 1_000_000, true);
    expect(standard).toBeCloseTo(18.0, 4);
    expect(cached).toBeCloseTo(3.0 * 0.55 + 15.0, 4);
  });

  it('validates JSON schema constraints and nested properties', () => {
    const schema = {
      type: 'object',
      required: ['order_id', 'order_total_usd'],
      properties: {
        order_id: { type: 'string' },
        order_total_usd: { type: 'number', minimum: 0 },
      },
    };

    expect(
      validateJsonSchema({ order_id: 'ORD-1', order_total_usd: 42 }, schema).valid,
    ).toBe(true);
    expect(validateJsonSchema({ order_id: 'ORD-1' }, schema).valid).toBe(false);
    expect(
      validateJsonSchema({ order_id: 'ORD-1', order_total_usd: -5 }, schema).valid,
    ).toBe(false);
  });

  it('evaluates case assertions across operators', () => {
    const evalRes = evaluateAssertions(
      {
        branch: 'auto_approve',
        reply_text: 'Refund for ORD-8401 approved',
        score: 91,
      },
      [
        {
          id: 'a1',
          description: 'Branch match',
          path: 'branch',
          operator: 'equals',
          expected: 'auto_approve',
        },
        {
          id: 'a2',
          description: 'Contains order id',
          path: 'reply_text',
          operator: 'contains',
          expected: 'ORD-8401',
        },
        {
          id: 'a3',
          description: 'Score above 80',
          path: 'score',
          operator: 'gte',
          expected: 80,
        },
      ],
    );
    expect(evalRes.allPassed).toBe(true);
  });

  it('computes Pareto non-dominated frontier correctly', () => {
    const points = [
      { id: 'cheap-low', costPer1kRuns: 1.0, passRate: 0.72 },
      { id: 'dominated', costPer1kRuns: 8.0, passRate: 0.85 },
      { id: 'sweet-spot', costPer1kRuns: 4.0, passRate: 0.98 },
      { id: 'frontier', costPer1kRuns: 16.0, passRate: 0.98 },
      { id: 'strictly-best-top', costPer1kRuns: 15.0, passRate: 0.99 },
    ];

    const { frontier, isPareto } = computeParetoFrontier(points);
    expect(isPareto).toEqual([true, false, true, false, true]);
    expect(frontier.map((p) => p.id)).toEqual([
      'cheap-low',
      'sweet-spot',
      'strictly-best-top',
    ]);
  });

  it('computes Wilson CI, McNemar test, percentiles, and FinOps projections', () => {
    const ci = wilsonInterval(49, 50);
    expect(ci.low).toBeGreaterThan(0.88);
    expect(ci.high).toBeLessThanOrEqual(1);

    const base = Array.from({ length: 50 }, () => true);
    const same = Array.from({ length: 50 }, (_, i) => i !== 0);
    const degraded = Array.from({ length: 50 }, (_, i) => i < 35);

    expect(mcnemarTest(base, same).significantRegression).toBe(false);
    expect(mcnemarTest(base, degraded).significantRegression).toBe(true);
    expect(percentile([100, 200, 300, 400, 500], 95)).toBeCloseTo(480, 1);

    const finops = computeMonthlyFinOps(4.0, 16.0, 100_000);
    expect(finops.monthlySavingsUsd).toBeCloseTo(1200, 2);
    expect(finops.savingsPercent).toBeCloseTo(75, 1);
  });
});
