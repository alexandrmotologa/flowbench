'use client';

import React, { useMemo, useState } from 'react';
import { getModelSpec } from '@flowbench/metrics';
import type { MixEvaluationResult } from '@flowbench/runner';

interface FailureTraceDiffInspectorProps {
  baseline: MixEvaluationResult;
  activeMix: MixEvaluationResult;
}

type TraceFilter = 'all' | 'failed' | 'cascade';

export function FailureTraceDiffInspector({
  baseline,
  activeMix,
}: FailureTraceDiffInspectorProps) {
  const [filter, setFilter] = useState<TraceFilter>('failed');
  const [selectedCaseId, setSelectedCaseId] = useState<string>('');

  const filteredCases = useMemo(() => {
    const list = activeMix.caseTraces.filter((trace) => {
      if (filter === 'failed') return !trace.passed;
      if (filter === 'cascade') {
        return trace.nodeTraces.some((nt) => Boolean(nt.cascadedFrom));
      }
      return true;
    });
    return list.length > 0 ? list : activeMix.caseTraces;
  }, [activeMix.caseTraces, filter]);

  const activeCase =
    filteredCases.find((c) => c.caseId === selectedCaseId) ?? filteredCases[0];
  const baselineCase = baseline.caseTraces.find(
    (c) => c.caseId === activeCase?.caseId,
  );

  const failedCount = activeMix.caseTraces.filter((c) => !c.passed).length;
  const cascadeCount = activeMix.caseTraces.filter((c) =>
    c.nodeTraces.some((nt) => Boolean(nt.cascadedFrom)),
  ).length;

  return (
    <section className="fb-card" aria-label="Failure trace diff inspector">
      <div className="fb-card-header">
        <h2 className="fb-card-title">Execution trace diff</h2>
        <div className="fb-tabs" role="tablist" aria-label="Case trace filters">
          <button
            type="button"
            role="tab"
            className="fb-tab tabular"
            aria-selected={filter === 'failed'}
            onClick={() => setFilter('failed')}
          >
            Failed ({failedCount})
          </button>
          <button
            type="button"
            role="tab"
            className="fb-tab tabular"
            aria-selected={filter === 'cascade'}
            onClick={() => setFilter('cascade')}
          >
            Cascades ({cascadeCount})
          </button>
          <button
            type="button"
            role="tab"
            className="fb-tab tabular"
            aria-selected={filter === 'all'}
            onClick={() => setFilter('all')}
          >
            All ({activeMix.totalCases})
          </button>
        </div>
      </div>

      <div
        className="fb-table-wrap"
        style={{ maxHeight: '220px', overflowY: 'auto' }}
        tabIndex={0}
        role="region"
        aria-label="Golden test case results"
      >
        <table className="fb-table">
          <thead>
            <tr>
              <th>Case</th>
              <th>Category</th>
              <th>Status</th>
              <th className="num">Cost</th>
              <th className="num">Latency</th>
              <th>Root cause</th>
            </tr>
          </thead>
          <tbody>
            {filteredCases.slice(0, 25).map((trace) => {
              const isSelected = activeCase?.caseId === trace.caseId;
              return (
                <tr key={trace.caseId} data-active={isSelected}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button
                      type="button"
                      className="fb-row-btn"
                      onClick={() => setSelectedCaseId(trace.caseId)}
                    >
                      {trace.caseId}
                    </button>
                  </td>
                  <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                    {trace.category.replace(/_/g, ' ')}
                  </td>
                  <td>
                    <span
                      className={
                        trace.passed
                          ? 'fb-badge fb-badge-green'
                          : 'fb-badge fb-badge-coral'
                      }
                    >
                      {trace.passed ? 'Pass' : 'Fail'}
                    </span>
                  </td>
                  <td className="num">${(trace.totalCostUsd * 1000).toFixed(2)}/1k</td>
                  <td className="num">{trace.totalLatencyMs}ms</td>
                  <td style={{ color: 'var(--text-muted)' }}>
                    {trace.failureSummary ?? 'All assertions passed'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {activeCase && baselineCase && (
        <div className="fb-trace-split">
          <div className="fb-trace-pane">
            <div className="fb-card-header">
              <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>
                All-frontier baseline ({baselineCase.caseId})
              </span>
              <span
                className={
                  baselineCase.passed
                    ? 'fb-badge fb-badge-green'
                    : 'fb-badge fb-badge-coral'
                }
              >
                {baselineCase.passed ? 'Pass' : 'Fail'}
              </span>
            </div>
            {baselineCase.nodeTraces.map((nt) => (
              <div key={nt.nodeId} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '8px',
                    fontSize: '0.78rem',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <span>
                    {nt.nodeName} ({getModelSpec(nt.modelId).displayName})
                  </span>
                  <span className="tabular mono">{nt.latencyMs}ms</span>
                </div>
                <pre className="fb-pre">{JSON.stringify(nt.output, null, 2)}</pre>
              </div>
            ))}
          </div>

          <div className="fb-trace-pane">
            <div className="fb-card-header">
              <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>
                Active mix ({activeCase.caseId})
              </span>
              <span
                className={
                  activeCase.passed
                    ? 'fb-badge fb-badge-green'
                    : 'fb-badge fb-badge-coral'
                }
              >
                {activeCase.passed ? 'Pass' : 'Fail'}
              </span>
            </div>
            {activeCase.nodeTraces.map((nt) => {
              const failedThisNode =
                !nt.schemaValid || Boolean(nt.failureReason) || Boolean(nt.cascadedFrom);
              return (
                <div
                  key={nt.nodeId}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                    padding: failedThisNode ? '8px' : '0',
                    borderRadius: '8px',
                    border: failedThisNode
                      ? '1px solid rgba(239, 68, 68, 0.45)'
                      : 'none',
                    background: failedThisNode ? 'rgba(239, 68, 68, 0.08)' : 'transparent',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: '8px',
                      fontSize: '0.78rem',
                      color: failedThisNode ? '#fca5a5' : 'var(--text-secondary)',
                    }}
                  >
                    <span>
                      {nt.nodeName} ({getModelSpec(nt.modelId).displayName})
                    </span>
                    <span className="tabular mono">{nt.latencyMs}ms</span>
                  </div>
                  {nt.failureReason && (
                    <div style={{ fontSize: '0.78rem', color: '#fca5a5' }}>
                      {nt.failureReason}
                    </div>
                  )}
                  <pre className="fb-pre">{JSON.stringify(nt.output, null, 2)}</pre>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
