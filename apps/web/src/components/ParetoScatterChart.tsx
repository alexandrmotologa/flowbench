'use client';

import React, { useMemo, useState } from 'react';
import { PushPin, PushPinSlash } from '@phosphor-icons/react';
import type { CandidateEvaluation, OptimizationResult } from '@flowbench/optimizer';
import type { MixEvaluationResult } from '@flowbench/runner';

interface ParetoScatterChartProps {
  optimization: OptimizationResult;
  activeMix: MixEvaluationResult;
  pinnedMix: MixEvaluationResult | null;
  minAccuracySla: number;
  onSelectCandidate: (
    assignments: Record<string, string>,
    fallbackAssignments?: Record<string, string>,
  ) => void;
  onPinActiveMix: () => void;
  onClearPin: () => void;
}

export function ParetoScatterChart({
  optimization,
  activeMix,
  pinnedMix,
  minAccuracySla,
  onSelectCandidate,
  onPinActiveMix,
  onClearPin,
}: ParetoScatterChartProps) {
  const [hovered, setHovered] = useState<CandidateEvaluation | null>(null);

  const chart = useMemo(() => {
    const width = 560;
    const height = 300;
    const pad = { top: 20, right: 26, bottom: 38, left: 48 };
    const innerW = width - pad.left - pad.right;
    const innerH = height - pad.top - pad.bottom;

    const allCosts = [
      ...optimization.allCandidates.map((c) => c.costPer1kRuns),
      activeMix.costPer1kRuns,
      ...(pinnedMix ? [pinnedMix.costPer1kRuns] : []),
    ];
    const allPass = [
      ...optimization.allCandidates.map((c) => c.passRate),
      activeMix.passRate,
      ...(pinnedMix ? [pinnedMix.passRate] : []),
      minAccuracySla,
    ];

    const maxCost = Math.max(5, Math.ceil(Math.max(...allCosts) * 1.12));
    const minPassRaw = Math.min(...allPass);
    const minPass = Math.max(0.4, Math.floor((minPassRaw - 0.04) * 20) / 20);
    const maxPass = 1.005;

    const xOf = (cost: number) =>
      pad.left + (Math.min(Math.max(0, cost), maxCost) / maxCost) * innerW;
    const yOf = (pass: number) =>
      pad.top +
      (1 - (Math.min(Math.max(minPass, pass), maxPass) - minPass) / (maxPass - minPass)) *
        innerH;

    const frontierPoints = optimization.paretoFrontier.map((c) => ({
      x: xOf(c.costPer1kRuns),
      y: yOf(c.passRate),
      candidate: c,
    }));

    const frontierPath = frontierPoints
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ');

    const xTicks = [0, maxCost * 0.25, maxCost * 0.5, maxCost * 0.75, maxCost].map((v) => ({
      val: v,
      x: xOf(v),
    }));

    const ySteps = 4;
    const yTicks = Array.from({ length: ySteps + 1 }, (_, i) => {
      const val = minPass + ((1 - minPass) * i) / ySteps;
      return { val, y: yOf(val) };
    });

    return {
      width,
      height,
      pad,
      innerW,
      innerH,
      maxCost,
      minPass,
      xOf,
      yOf,
      frontierPath,
      xTicks,
      yTicks,
    };
  }, [optimization, activeMix, pinnedMix, minAccuracySla]);

  const inspected = hovered;
  const activeX = chart.xOf(activeMix.costPer1kRuns);
  const activeY = chart.yOf(activeMix.passRate);
  const slaY = chart.yOf(minAccuracySla);

  return (
    <section className="fb-card" aria-label="Cost vs accuracy Pareto frontier">
      <div className="fb-card-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <h2 className="fb-card-title">Cost vs. end-to-end pass rate</h2>
          <span className="fb-badge fb-badge-blue tabular">
            {optimization.paretoFrontier.length} Pareto points
          </span>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {pinnedMix ? (
            <button
              type="button"
              className="fb-btn fb-btn-sm"
              onClick={onClearPin}
            >
              <PushPinSlash size={15} weight="bold" />
              Unpin reference
            </button>
          ) : (
            <button
              type="button"
              className="fb-btn fb-btn-sm"
              onClick={onPinActiveMix}
            >
              <PushPin size={15} weight="bold" />
              Pin active as reference
            </button>
          )}
        </div>
      </div>

      <div
        style={{ width: '100%', overflowX: 'auto' }}
        tabIndex={0}
        role="region"
        aria-label="Pareto scatter chart"
      >
        <svg
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          style={{ width: '100%', height: 'auto', minWidth: '300px', display: 'block' }}
        >
          <title>Pareto frontier comparing workflow cost per 1k runs against end-to-end pass rate</title>
          {chart.yTicks.map((t, idx) => (
            <g key={idx}>
              <line
                x1={chart.pad.left}
                y1={t.y}
                x2={chart.width - chart.pad.right}
                y2={t.y}
                stroke="rgba(255,255,255,0.07)"
                strokeWidth="1"
              />
              <text
                x={chart.pad.left - 8}
                y={t.y + 4}
                textAnchor="end"
                fill="#94a3b8"
                fontSize="11"
                className="tabular"
              >
                {Math.round(t.val * 100)}%
              </text>
            </g>
          ))}

          {chart.xTicks.map((t, idx) => (
            <g key={idx}>
              <line
                x1={t.x}
                y1={chart.height - chart.pad.bottom}
                x2={t.x}
                y2={chart.height - chart.pad.bottom + 4}
                stroke="rgba(255,255,255,0.18)"
                strokeWidth="1"
              />
              <text
                x={t.x}
                y={chart.height - chart.pad.bottom + 18}
                textAnchor="middle"
                fill="#94a3b8"
                fontSize="11"
                className="tabular"
              >
                ${t.val.toFixed(0)}
              </text>
            </g>
          ))}

          <text
            x={chart.pad.left + chart.innerW / 2}
            y={chart.height - 4}
            textAnchor="middle"
            fill="#64748b"
            fontSize="11"
          >
            Cost per 1,000 runs (USD)
          </text>

          <line
            x1={chart.pad.left}
            y1={slaY}
            x2={chart.width - chart.pad.right}
            y2={slaY}
            stroke="#f59e0b"
            strokeWidth="1.25"
            strokeDasharray="5 4"
          />
          <text
            x={chart.width - chart.pad.right}
            y={slaY - 5}
            textAnchor="end"
            fill="#fcd34d"
            fontSize="10.5"
            className="tabular"
          >
            SLA {(minAccuracySla * 100).toFixed(1)}%
          </text>

          {chart.frontierPath && (
            <path
              d={chart.frontierPath}
              fill="none"
              stroke="#10b981"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          )}

          {optimization.allCandidates.map((cand) => {
            const cx = chart.xOf(cand.costPer1kRuns);
            const cy = chart.yOf(cand.passRate);
            const isOpt = cand.id === optimization.optimalMix.id;
            const isBase = cand.id === optimization.allFrontierBaseline.id;
            const isHybrid = Boolean(
              cand.fallbackAssignments &&
                Object.keys(cand.fallbackAssignments).length > 0,
            );
            const radius = isOpt || isBase ? 5.5 : cand.isParetoOptimal ? 4.5 : 3.5;
            const fill = isOpt
              ? '#10b981'
              : isBase
                ? '#f59e0b'
                : isHybrid
                  ? '#a855f7'
                  : cand.isParetoOptimal
                    ? '#38bdf8'
                    : 'rgba(148, 163, 184, 0.45)';

            return (
              <g
                key={cand.id}
                role="button"
                tabIndex={0}
                aria-label={`${cand.label}: ${(cand.passRate * 100).toFixed(1)}% pass at $${cand.costPer1kRuns.toFixed(2)} per 1k`}
                onClick={() =>
                  onSelectCandidate(cand.assignments, cand.fallbackAssignments)
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectCandidate(cand.assignments, cand.fallbackAssignments);
                  }
                }}
                onMouseEnter={() => setHovered(cand)}
                onMouseLeave={() => setHovered(null)}
                style={{ cursor: 'pointer' }}
              >
                <circle cx={cx} cy={cy} r={radius + 5} fill="transparent" />
                <circle
                  cx={cx}
                  cy={cy}
                  r={radius}
                  fill={fill}
                  stroke={cand.isParetoOptimal ? '#070a12' : 'none'}
                  strokeWidth="1.5"
                />
              </g>
            );
          })}

          <text
            x={Math.min(
              chart.width - chart.pad.right - 4,
              chart.xOf(optimization.optimalMix.costPer1kRuns) + 9,
            )}
            y={chart.yOf(optimization.optimalMix.passRate) + 15}
            fill="#6ee7b7"
            fontSize="10.5"
            fontWeight="600"
          >
            Pareto optimum
          </text>
          <text
            x={Math.max(
              chart.pad.left + 4,
              chart.xOf(optimization.allFrontierBaseline.costPer1kRuns) - 8,
            )}
            y={chart.yOf(optimization.allFrontierBaseline.passRate) + 15}
            textAnchor="end"
            fill="#fcd34d"
            fontSize="10.5"
            fontWeight="600"
          >
            All-frontier
          </text>

          {/* Pinned Reference Marker (Diamond) */}
          {pinnedMix && (
            <g>
              <polygon
                points={`${chart.xOf(pinnedMix.costPer1kRuns)},${chart.yOf(pinnedMix.passRate) - 8} ${chart.xOf(pinnedMix.costPer1kRuns) + 8},${chart.yOf(pinnedMix.passRate)} ${chart.xOf(pinnedMix.costPer1kRuns)},${chart.yOf(pinnedMix.passRate) + 8} ${chart.xOf(pinnedMix.costPer1kRuns) - 8},${chart.yOf(pinnedMix.passRate)}`}
                fill="none"
                stroke="#f472b6"
                strokeWidth="2"
              />
            </g>
          )}

          {/* Active Mix Highlight Ring */}
          <circle
            cx={activeX}
            cy={activeY}
            r="8.5"
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2.2"
          />
          <circle cx={activeX} cy={activeY} r="3.5" fill="#38bdf8" />
        </svg>
      </div>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          gap: '10px',
          padding: '10px 12px',
          borderRadius: '10px',
          background: 'var(--surface-elevated)',
          border: '1px solid var(--border-default)',
          fontSize: '0.82rem',
        }}
      >
        <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
          {inspected ? inspected.label : 'Active mixer configuration'}
        </span>
        <span className="tabular mono" style={{ color: 'var(--text-secondary)' }}>
          Pass: {((inspected?.passRate ?? activeMix.passRate) * 100).toFixed(1)}% | Cost: $
          {(inspected?.costPer1kRuns ?? activeMix.costPer1kRuns).toFixed(2)}/1k | p95:{' '}
          {inspected?.p95LatencyMs ?? activeMix.p95LatencyMs}ms
          {(inspected?.mcnemarVsBaseline ?? activeMix.mcnemarVsBaseline)
            ? ` | McNemar p=${(inspected?.mcnemarVsBaseline ?? activeMix.mcnemarVsBaseline)!.pValue.toFixed(3)}`
            : ''}
        </span>
      </div>
    </section>
  );
}
