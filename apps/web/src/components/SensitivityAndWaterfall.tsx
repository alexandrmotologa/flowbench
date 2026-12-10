'use client';

import React, { useState } from 'react';
import { getModelSpec } from '@flowbench/metrics';
import type { OptimizationResult } from '@flowbench/optimizer';
import type { MixEvaluationResult } from '@flowbench/runner';

interface SensitivityAndWaterfallProps {
  optimization: OptimizationResult;
  activeMix: MixEvaluationResult;
}

const MATRIX_MODELS = [
  'gpt-4o',
  'deepseek-v3',
  'claude-3-5-haiku',
  'llama-3.3-70b',
  'gpt-4o-mini',
  'gemini-2.0-flash',
  'llama-3.1-8b',
];

function cellTone(drop: number): { bg: string; color: string } {
  if (drop <= 0.01) {
    return { bg: 'rgba(16, 185, 129, 0.14)', color: '#6ee7b7' };
  }
  if (drop <= 0.05) {
    return { bg: 'rgba(245, 158, 11, 0.16)', color: '#fcd34d' };
  }
  return { bg: 'rgba(239, 68, 68, 0.2)', color: '#fca5a5' };
}

export function SensitivityAndWaterfall({
  optimization,
  activeMix,
}: SensitivityAndWaterfallProps) {
  const [tab, setTab] = useState<'sensitivity' | 'waterfall' | 'sla'>('sensitivity');
  const baseline = optimization.allFrontierBaseline;

  return (
    <section className="fb-card" aria-label="Node sensitivity, latency, and SLA curve">
      <div className="fb-card-header">
        <h2 className="fb-card-title">
          {tab === 'sensitivity'
            ? 'Stage-1 node sensitivity matrix'
            : tab === 'waterfall'
              ? 'Per-node p95 latency and cost'
              : 'SLA sensitivity & token outliers'}
        </h2>
        <div className="fb-tabs" role="tablist" aria-label="Analysis views">
          <button
            type="button"
            role="tab"
            className="fb-tab"
            aria-selected={tab === 'sensitivity'}
            onClick={() => setTab('sensitivity')}
          >
            Sensitivity
          </button>
          <button
            type="button"
            role="tab"
            className="fb-tab"
            aria-selected={tab === 'waterfall'}
            onClick={() => setTab('waterfall')}
          >
            Latency &amp; cost
          </button>
          <button
            type="button"
            role="tab"
            className="fb-tab"
            aria-selected={tab === 'sla'}
            onClick={() => setTab('sla')}
          >
            SLA &amp; outliers
          </button>
        </div>
      </div>

      {tab === 'sensitivity' && (
        <>
          <div
            className="fb-table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Stage-1 node sensitivity matrix"
          >
            <table className="fb-table">
              <thead>
                <tr>
                  <th>Workflow node</th>
                  {MATRIX_MODELS.map((m) => (
                    <th key={m} className="num">
                      {getModelSpec(m).displayName}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {optimization.sensitivitySummary.map((row) => (
                  <tr key={row.nodeId} style={{ cursor: 'default' }}>
                    <td style={{ whiteSpace: 'nowrap', fontWeight: 500 }}>
                      {row.nodeName}
                    </td>
                    {MATRIX_MODELS.map((m) => {
                      const probe = row.probes.find((p) => p.modelId === m);
                      if (!probe) {
                        return (
                          <td key={m} className="num" style={{ color: 'var(--text-muted)' }}>
                            0.0pp
                          </td>
                        );
                      }
                      const tone = cellTone(probe.accuracyDelta);
                      const pct = (probe.accuracyDelta * 100).toFixed(1);
                      return (
                        <td
                          key={m}
                          className="num"
                          style={{
                            backgroundColor: tone.bg,
                            color: tone.color,
                            fontWeight: 600,
                          }}
                        >
                          {probe.accuracyDelta > 0 ? `-${pct}pp` : '0.0pp'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              gap: '8px',
              fontSize: '0.8rem',
              color: 'var(--text-muted)',
            }}
          >
            <span>
              Stage-1 perturbed one node at a time from{' '}
              {getModelSpec(optimization.baselineModel).displayName}.
            </span>
            <span className="tabular mono">
              {optimization.searchStats.totalSweeps} sweeps vs{' '}
              {optimization.searchStats.exhaustiveSpaceSize.toLocaleString()} exhaustive (
              {optimization.searchStats.reductionFactor}x faster)
            </span>
          </div>
        </>
      )}

      {tab === 'waterfall' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {activeMix.perNodeStats.map((nodeStat) => {
            const baseNode = baseline.perNodeStats.find(
              (b) => b.nodeId === nodeStat.nodeId,
            );
            const baseLat = Math.max(1, baseNode?.p95LatencyMs ?? nodeStat.p95LatencyMs);
            const maxLat = Math.max(
              ...baseline.perNodeStats.map((b) => b.p95LatencyMs),
              1,
            );
            const baseWidth = Math.round((baseLat / maxLat) * 100);
            const activeWidth = Math.round((nodeStat.p95LatencyMs / maxLat) * 100);

            return (
              <div
                key={nodeStat.nodeId}
                style={{
                  background: 'var(--surface-elevated)',
                  border: '1px solid var(--border-default)',
                  borderRadius: '10px',
                  padding: '12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '7px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    gap: '8px',
                    fontSize: '0.85rem',
                  }}
                >
                  <span style={{ fontWeight: 600 }}>
                    {nodeStat.nodeName}{' '}
                    <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                      ({getModelSpec(nodeStat.modelId).displayName})
                    </span>
                  </span>
                  <span className="tabular mono" style={{ color: 'var(--text-secondary)' }}>
                    ${nodeStat.costPer1kRunsUsd.toFixed(2)}/1k (was $
                    {(baseNode?.costPer1kRunsUsd ?? 0).toFixed(2)}) | {nodeStat.p95LatencyMs}ms
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <div
                    style={{
                      height: '6px',
                      borderRadius: '999px',
                      background: 'rgba(255,255,255,0.06)',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${baseWidth}%`,
                        height: '100%',
                        background: 'rgba(245, 158, 11, 0.55)',
                      }}
                    />
                  </div>
                  <div
                    style={{
                      height: '6px',
                      borderRadius: '999px',
                      background: 'rgba(255,255,255,0.06)',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${activeWidth}%`,
                        height: '100%',
                        background: '#38bdf8',
                      }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            Amber bar: all-frontier p95 latency. Blue bar: active mix p95 latency.
          </div>
        </div>
      )}

      {tab === 'sla' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div
            className="fb-table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Cost by SLA threshold"
          >
            <table className="fb-table">
              <thead>
                <tr>
                  <th>Target SLA</th>
                  <th>Optimal configuration</th>
                  <th className="num">Achieved pass</th>
                  <th className="num">Cost / 1k</th>
                  <th className="num">Savings</th>
                </tr>
              </thead>
              <tbody>
                {optimization.slaCurve.map((pt) => (
                  <tr key={pt.slaTarget} style={{ cursor: 'default' }}>
                    <td className="num" style={{ textAlign: 'left', fontWeight: 600 }}>
                      {(pt.slaTarget * 100).toFixed(0)}%
                    </td>
                    <td style={{ color: 'var(--text-secondary)' }}>{pt.optimalLabel}</td>
                    <td className="num">
                      {(pt.optimalPassRate * 100).toFixed(1)}%
                    </td>
                    <td className="num">${pt.optimalCostPer1k.toFixed(2)}</td>
                    <td
                      className="num"
                      style={{ color: pt.satisfied ? '#6ee7b7' : '#fcd34d', fontWeight: 600 }}
                    >
                      -{pt.savingsPercent.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div
            className="fb-table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Top 5 token outlier cases"
          >
            <table className="fb-table">
              <thead>
                <tr>
                  <th>Top token outlier</th>
                  <th>Category</th>
                  <th className="num">Input tok</th>
                  <th className="num">Output tok</th>
                  <th className="num">Total tok</th>
                </tr>
              </thead>
              <tbody>
                {optimization.tokenOutliers.map((o) => (
                  <tr key={o.caseId} style={{ cursor: 'default' }}>
                    <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                      {o.caseId}
                    </td>
                    <td style={{ color: 'var(--text-secondary)' }}>
                      {o.category.replace(/_/g, ' ')}
                    </td>
                    <td className="num">{o.inputTokens.toLocaleString()}</td>
                    <td className="num">{o.outputTokens.toLocaleString()}</td>
                    <td className="num" style={{ fontWeight: 600 }}>
                      {o.totalTokens.toLocaleString()} ({o.shareOfTotalTokensPercent}%)
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
