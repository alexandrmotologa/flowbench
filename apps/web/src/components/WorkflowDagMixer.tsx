'use client';

import React from 'react';
import { MODEL_CATALOG } from '@flowbench/metrics';
import type { NodeSensitivitySummary } from '@flowbench/optimizer';
import type { MixEvaluationResult } from '@flowbench/runner';
import type { WorkflowGraph } from '@flowbench/workflow';

interface WorkflowDagMixerProps {
  graph: WorkflowGraph;
  activeMix: MixEvaluationResult;
  assignments: Record<string, string>;
  sensitivitySummary: NodeSensitivitySummary[];
  selectedNodeId: string;
  onSelectNode: (nodeId: string) => void;
  onChangeNodeModel: (nodeId: string, modelId: string) => void;
}

function classificationBadge(
  classification: NodeSensitivitySummary['classification'] | undefined,
) {
  if (classification === 'reasoning_bottleneck') {
    return { label: 'Bottleneck', cls: 'fb-badge fb-badge-coral' };
  }
  if (classification === 'conditional') {
    return { label: 'Conditional', cls: 'fb-badge fb-badge-amber' };
  }
  return { label: 'Safe downgrade', cls: 'fb-badge fb-badge-green' };
}

export function WorkflowDagMixer({
  graph,
  activeMix,
  assignments,
  sensitivitySummary,
  selectedNodeId,
  onSelectNode,
  onChangeNodeModel,
}: WorkflowDagMixerProps) {
  const selectedNode =
    graph.llmNodes.find((n) => n.id === selectedNodeId) ?? graph.llmNodes[0];
  const selectedStats = activeMix.perNodeStats.find(
    (s) => s.nodeId === selectedNode?.id,
  );
  const selectedSensitivity = sensitivitySummary.find(
    (s) => s.nodeId === selectedNode?.id,
  );

  return (
    <section className="fb-card" aria-label="Interactive workflow node mixer">
      <div className="fb-card-header">
        <h2 className="fb-card-title">Node model mixer</h2>
        <span className="fb-badge">
          {graph.llmNodes.length} LLM nodes ({graph.format})
        </span>
      </div>

      <div className="fb-dag-grid">
        {graph.llmNodes.map((node, idx) => {
          const stats = activeMix.perNodeStats.find((s) => s.nodeId === node.id);
          const sens = sensitivitySummary.find((s) => s.nodeId === node.id);
          const badge = classificationBadge(sens?.classification);
          const currentModel = assignments[node.id] ?? node.currentModel;
          const isSelected = selectedNode?.id === node.id;
          const hasConditionalOut = graph.edges.some(
            (e) => e.from === node.id && e.edgeType === 'conditional',
          );

          return (
            <div
              key={node.id}
              className="fb-node-card"
              data-selected={isSelected}
            >
              <div className="fb-node-top">
                <div style={{ minWidth: 0 }}>
                  <button
                    type="button"
                    onClick={() => onSelectNode(node.id)}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      textAlign: 'left',
                      color: 'var(--text-primary)',
                      font: 'inherit',
                      fontSize: '0.96rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {idx + 1}. {node.name}
                  </button>
                  <div
                    style={{
                      fontSize: '0.74rem',
                      color: 'var(--text-muted)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                      marginTop: '2px',
                    }}
                  >
                    {node.role}
                    {hasConditionalOut ? ' · conditional branch' : ''}
                  </div>
                </div>
                <span className={badge.cls}>{badge.label}</span>
              </div>

              <div>
                <label htmlFor={`select-${node.id}`} className="sr-only">
                  Model for {node.name}
                </label>
                <select
                  id={`select-${node.id}`}
                  className="fb-select"
                  value={currentModel}
                  onChange={(e) => {
                    onSelectNode(node.id);
                    onChangeNodeModel(node.id, e.target.value);
                  }}
                >
                  {MODEL_CATALOG.map((spec) => (
                    <option key={spec.id} value={spec.id}>
                      {spec.displayName} (${spec.outputPer1MUsd.toFixed(2)}/1M out)
                    </option>
                  ))}
                </select>
              </div>

              <div className="fb-node-metrics tabular">
                <div>
                  <div style={{ color: 'var(--text-muted)' }}>Pass</div>
                  <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                    {((stats?.nodePassRate ?? 1) * 100).toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div style={{ color: 'var(--text-muted)' }}>Cost/1k</div>
                  <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                    ${(stats?.costPer1kRunsUsd ?? 0).toFixed(2)}
                  </div>
                </div>
                <div>
                  <div style={{ color: 'var(--text-muted)' }}>p95</div>
                  <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                    {stats?.p95LatencyMs ?? 0}ms
                  </div>
                </div>
              </div>

              {stats && stats.cascadeFailureCount > 0 && (
                <div>
                  <span className="fb-badge fb-badge-coral tabular">
                    {stats.cascadeFailureCount} cascade failure
                    {stats.cascadeFailureCount > 1 ? 's' : ''}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Selected Node Detail & Quick Model Swapper */}
      {selectedNode && (
        <div
          style={{
            background: 'var(--surface-elevated)',
            border: '1px solid var(--border-default)',
            borderRadius: '12px',
            padding: '14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <div style={{ fontSize: '0.92rem', fontWeight: 600 }}>
              {selectedNode.name}
              <span
                className="tabular"
                style={{
                  marginLeft: '10px',
                  fontSize: '0.8rem',
                  fontWeight: 400,
                  color: 'var(--text-muted)',
                }}
              >
                Avg {selectedStats?.avgInputTokens ?? 0} in /{' '}
                {selectedStats?.avgOutputTokens ?? 0} out tokens
              </span>
            </div>
            {selectedSensitivity && (
              <span className="fb-badge tabular">
                Max fast-model drop:{' '}
                {(selectedSensitivity.maxAccuracyDropOnFastModels * 100).toFixed(1)} pp
              </span>
            )}
          </div>

          <div
            className="fb-pill-group"
            role="group"
            aria-label={`Quick model selector for ${selectedNode.name}`}
          >
            {MODEL_CATALOG.map((spec) => {
              const active =
                (assignments[selectedNode.id] ?? selectedNode.currentModel) === spec.id;
              return (
                <button
                  key={spec.id}
                  type="button"
                  className="fb-pill"
                  data-active={active}
                  onClick={() => onChangeNodeModel(selectedNode.id, spec.id)}
                >
                  {spec.displayName}
                </button>
              );
            })}
          </div>

          {selectedNode.systemPrompt && (
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              Prompt contract:{' '}
              <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                {selectedNode.systemPrompt}
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
