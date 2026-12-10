'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowsClockwise, Sparkle } from '@phosphor-icons/react';
import {
  computeMonthlyFinOps,
  getModelSpec,
  mcnemarTest,
} from '@flowbench/metrics';
import { FlowOptimizer, type OptimizationResult } from '@flowbench/optimizer';
import { type MixEvaluationResult, WorkflowRunner } from '@flowbench/runner';
import { patchWorkflow } from '@flowbench/workflow';
import type { WorkflowPreset } from '../data/presets';
import { parseCustomWorkflowInput } from '../lib/customWorkflow';
import { ExportAndUploadPanel } from './ExportAndUploadPanel';
import { FailureTraceDiffInspector } from './FailureTraceDiffInspector';
import { ParetoScatterChart } from './ParetoScatterChart';
import { SensitivityAndWaterfall } from './SensitivityAndWaterfall';
import { WorkflowDagMixer } from './WorkflowDagMixer';

interface FlowbenchStudioProps {
  builtinPresets: WorkflowPreset[];
  initialOptimization: OptimizationResult;
}

export function FlowbenchStudio({
  builtinPresets,
  initialOptimization,
}: FlowbenchStudioProps) {
  const [presets, setPresets] = useState<WorkflowPreset[]>(builtinPresets);
  const [activePresetId, setActivePresetId] = useState<string>(
    builtinPresets[0]!.id,
  );
  const [minAccuracySla, setMinAccuracySla] = useState<number>(0.98);
  const [monthlyRuns, setMonthlyRuns] = useState<number>(100_000);
  const [cachedPromptDiscount, setCachedPromptDiscount] = useState<boolean>(false);

  const [optimization, setOptimization] =
    useState<OptimizationResult>(initialOptimization);
  const [assignments, setAssignments] = useState<Record<string, string>>(
    initialOptimization.optimalMix.assignments,
  );
  const [activeMix, setActiveMix] = useState<MixEvaluationResult>(
    initialOptimization.optimalMix,
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string>(
    builtinPresets[0]!.workflow.llmNodes[0]?.id ?? '',
  );
  const [customError, setCustomError] = useState<string | null>(null);

  const runnerRef = useRef<WorkflowRunner | null>(null);
  if (!runnerRef.current) {
    runnerRef.current = new WorkflowRunner();
  }
  const optimizerRef = useRef<FlowOptimizer | null>(null);
  if (!optimizerRef.current) {
    optimizerRef.current = new FlowOptimizer();
  }

  const activePreset = useMemo(
    () => presets.find((p) => p.id === activePresetId) ?? presets[0]!,
    [presets, activePresetId],
  );

  // Re-run 2-stage Pareto optimization whenever preset, SLA, or caching toggle changes
  const runCounter = useRef(0);
  useEffect(() => {
    const isInitialDefault =
      activePreset.id === builtinPresets[0]!.id &&
      minAccuracySla === 0.98 &&
      !cachedPromptDiscount &&
      optimization.datasetId === builtinPresets[0]!.dataset.id;
    if (isInitialDefault) return;

    const currentRun = ++runCounter.current;
    const runner = runnerRef.current!;
    const optimizer = optimizerRef.current!;

    optimizer
      .optimize(activePreset.workflow, activePreset.dataset, runner, {
        minAccuracy: minAccuracySla,
        monthlyRuns,
        cachedPromptDiscount,
        beamBudget: 24,
      })
      .then((res) => {
        if (runCounter.current !== currentRun) return;
        setOptimization(res);
        setAssignments(res.optimalMix.assignments);
        setActiveMix(res.optimalMix);
        setSelectedNodeId(activePreset.workflow.llmNodes[0]?.id ?? '');
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePreset, minAccuracySla, cachedPromptDiscount]);

  // Evaluate manual node-level model changes immediately
  const evalCounter = useRef(0);
  useEffect(() => {
    const currentEval = ++evalCounter.current;
    const runner = runnerRef.current!;

    runner
      .evaluateMix(activePreset.workflow, activePreset.dataset, assignments, {
        mode: 'replay',
        cachedPromptDiscount,
        baselinePassFlags: optimization.allFrontierBaseline.casePassFlags,
      })
      .then((res) => {
        if (evalCounter.current !== currentEval) return;
        setActiveMix({
          ...res,
          mcnemarVsBaseline: mcnemarTest(
            optimization.allFrontierBaseline.casePassFlags,
            res.casePassFlags,
          ),
        });
      });
  }, [
    activePreset,
    assignments,
    cachedPromptDiscount,
    optimization.allFrontierBaseline.casePassFlags,
  ]);

  const patchResult = useMemo(
    () => patchWorkflow(activePreset.workflow, assignments),
    [activePreset.workflow, assignments],
  );

  const finOps = useMemo(
    () =>
      computeMonthlyFinOps(
        activeMix.costPer1kRuns,
        optimization.allFrontierBaseline.costPer1kRuns,
        monthlyRuns,
      ),
    [activeMix.costPer1kRuns, optimization.allFrontierBaseline.costPer1kRuns, monthlyRuns],
  );

  const slaMet = activeMix.passRate >= minAccuracySla;

  function handleSelectPreset(id: string) {
    setActivePresetId(id);
    const found = presets.find((p) => p.id === id);
    if (found) {
      setSelectedNodeId(found.workflow.llmNodes[0]?.id ?? '');
    }
  }

  function handleSnapToOptimum() {
    setAssignments({ ...optimization.optimalMix.assignments });
  }

  function handleResetFrontier() {
    setAssignments({ ...optimization.allFrontierBaseline.assignments });
  }

  function handleChangeNodeModel(nodeId: string, modelId: string) {
    setAssignments((prev) => ({
      ...prev,
      [nodeId]: modelId,
    }));
  }

  function handleLoadCustomWorkflow(rawText: string) {
    try {
      const { graph, dataset } = parseCustomWorkflowInput(rawText);
      const customPreset: WorkflowPreset = {
        id: `custom-${graph.format}`,
        shortLabel: graph.name.slice(0, 24),
        subtitle: `Custom ${graph.format} (${graph.llmNodes.length} nodes)`,
        workflow: graph,
        dataset,
        isStructuralEstimate: true,
      };
      setCustomError(null);
      setPresets((prev) => {
        const filtered = prev.filter((p) => !p.id.startsWith('custom-'));
        return [...filtered, customPreset];
      });
      setActivePresetId(customPreset.id);
    } catch (err: unknown) {
      setCustomError(err instanceof Error ? err.message : 'Failed to parse workflow');
    }
  }

  function handleLoadLangGraphVariant() {
    const legal = builtinPresets.find((p) => p.id === 'legal-nda');
    if (!legal?.altLangGraph) return;
    const lgPreset: WorkflowPreset = {
      id: 'custom-langgraph-nda',
      shortLabel: 'NDA (LangGraph)',
      subtitle: '5-Node LangGraph Spec',
      workflow: legal.altLangGraph,
      dataset: legal.dataset,
    };
    setCustomError(null);
    setPresets((prev) => {
      const filtered = prev.filter((p) => p.id !== 'custom-langgraph-nda');
      return [...filtered, lgPreset];
    });
    setActivePresetId(lgPreset.id);
  }

  return (
    <main className="fb-shell">
      <header className="fb-header">
        <div className="fb-brand">
          <div className="fb-brand-row">
            <h1 className="fb-title">flowbench</h1>
            <span className="fb-badge fb-badge-blue">Pareto DAG Optimizer</span>
            {activePreset.isStructuralEstimate && (
              <span className="fb-badge fb-badge-amber">Structural Estimate</span>
            )}
          </div>
          <p className="fb-subtitle">
            Sensitivity-guided model routing across n8n and LangGraph nodes. Mix models per node, inspect cascade failures, and export patched configs.
          </p>
        </div>

        <div className="fb-header-actions">
          <button
            type="button"
            className="fb-btn"
            onClick={handleResetFrontier}
          >
            <ArrowsClockwise size={16} weight="bold" />
            Reset to {getModelSpec(optimization.baselineModel).displayName}
          </button>
          <button
            type="button"
            className="fb-btn fb-btn-primary"
            onClick={handleSnapToOptimum}
          >
            <Sparkle size={16} weight="fill" />
            Snap to Pareto optimum
          </button>
        </div>
      </header>

      {/* Workflow Preset Bar */}
      <nav className="fb-toolbar" aria-label="Workflow selection">
        <div className="fb-tabs" role="tablist" aria-label="Production workflows">
          {presets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              role="tab"
              className="fb-tab"
              aria-selected={preset.id === activePreset.id}
              onClick={() => handleSelectPreset(preset.id)}
            >
              <span>{preset.shortLabel}</span>
              <span
                className="fb-badge tabular"
                style={{ fontSize: '0.7rem', padding: '1px 7px' }}
              >
                {preset.workflow.llmNodes.length} nodes
              </span>
            </button>
          ))}
        </div>

        <div className="tabular mono" style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
          {optimization.searchStats.totalSweeps} sweeps vs{' '}
          {optimization.searchStats.exhaustiveSpaceSize.toLocaleString()} exhaustive (
          {optimization.searchStats.reductionFactor}x reduction)
        </div>
      </nav>

      {/* Primary FinOps Outcome & SLA Controls */}
      <section className="fb-summary-band" aria-label="FinOps impact and SLA constraints">
        <div className="fb-card">
          <div className="fb-card-header">
            <h2 className="fb-card-title">{activePreset.workflow.name}</h2>
            <span
              className={
                slaMet ? 'fb-badge fb-badge-green' : 'fb-badge fb-badge-coral'
              }
            >
              {slaMet
                ? `SLA met (>= ${(minAccuracySla * 100).toFixed(1)}%)`
                : `SLA breach (< ${(minAccuracySla * 100).toFixed(1)}%)`}
            </span>
          </div>

          <div className="fb-outcome-grid">
            <div className="fb-outcome-primary">
              <div className="fb-stat-label">
                Monthly FinOps savings at {(monthlyRuns / 1000).toFixed(0)}k runs/mo
              </div>
              <div className="fb-outcome-figure tabular">
                ${finOps.monthlySavingsUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                <span style={{ fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-secondary)', marginLeft: '8px' }}>
                  (-{finOps.savingsPercent.toFixed(1)}%)
                </span>
              </div>
              <div className="fb-stat-delta tabular">
                ${finOps.annualSavingsUsd.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}/yr saved vs all-{getModelSpec(optimization.baselineModel).displayName} (${finOps.baselineMonthlyUsd.toFixed(2)}/mo to ${finOps.candidateMonthlyUsd.toFixed(2)}/mo)
              </div>
            </div>

            <div className="fb-outcome-submetrics">
              <div className="fb-mini-stat">
                <span className="fb-stat-label">End-to-end pass</span>
                <span className="fb-stat-value tabular">
                  {(activeMix.passRate * 100).toFixed(1)}%
                </span>
                <span className="fb-stat-delta tabular">
                  CI [{(activeMix.wilsonCI.low * 100).toFixed(0)}%, {(activeMix.wilsonCI.high * 100).toFixed(0)}%]
                </span>
              </div>

              <div className="fb-mini-stat">
                <span className="fb-stat-label">Cost per 1k runs</span>
                <span className="fb-stat-value tabular">
                  ${activeMix.costPer1kRuns.toFixed(2)}
                </span>
                <span className="fb-stat-delta tabular">
                  Base ${optimization.allFrontierBaseline.costPer1kRuns.toFixed(2)}
                </span>
              </div>

              <div className="fb-mini-stat">
                <span className="fb-stat-label">p95 latency</span>
                <span className="fb-stat-value tabular">
                  {activeMix.p95LatencyMs} ms
                </span>
                <span className="fb-stat-delta tabular">
                  Base {optimization.allFrontierBaseline.p95LatencyMs} ms
                </span>
              </div>

              <div className="fb-mini-stat">
                <span className="fb-stat-label">McNemar p-value</span>
                <span className="fb-stat-value tabular">
                  {(activeMix.mcnemarVsBaseline?.pValue ?? 1).toFixed(3)}
                </span>
                <span className="fb-stat-delta">
                  {activeMix.mcnemarVsBaseline?.significantRegression
                    ? 'Regression'
                    : 'No sig. loss'}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="fb-card">
          <div className="fb-card-header">
            <h2 className="fb-card-title">SLA &amp; FinOps parameters</h2>
          </div>

          <div className="fb-controls-list">
            <div className="fb-control-row">
              <div className="fb-control-top">
                <label htmlFor="sla-range">Minimum accuracy SLA</label>
                <span className="tabular mono" style={{ fontWeight: 600 }}>
                  {(minAccuracySla * 100).toFixed(1)}%
                </span>
              </div>
              <input
                id="sla-range"
                type="range"
                className="fb-range"
                min={0.9}
                max={1.0}
                step={0.005}
                value={minAccuracySla}
                onChange={(e) => setMinAccuracySla(Number(e.target.value))}
              />
            </div>

            <div className="fb-control-row">
              <div className="fb-control-top">
                <label htmlFor="volume-range">Monthly workflow runs</label>
                <span className="tabular mono" style={{ fontWeight: 600 }}>
                  {monthlyRuns.toLocaleString()} / mo
                </span>
              </div>
              <input
                id="volume-range"
                type="range"
                className="fb-range"
                min={5000}
                max={500000}
                step={5000}
                value={monthlyRuns}
                onChange={(e) => setMonthlyRuns(Number(e.target.value))}
              />
            </div>

            <label className="fb-checkbox-label">
              <input
                type="checkbox"
                checked={cachedPromptDiscount}
                onChange={(e) => setCachedPromptDiscount(e.target.checked)}
              />
              Enable prompt caching discount (45% off static input tokens)
            </label>
          </div>
        </div>
      </section>

      {/* Main Interactive Area: DAG Node Mixer + Pareto Scatter */}
      <div className="fb-main-grid">
        <WorkflowDagMixer
          graph={activePreset.workflow}
          activeMix={activeMix}
          assignments={assignments}
          sensitivitySummary={optimization.sensitivitySummary}
          selectedNodeId={selectedNodeId}
          onSelectNode={setSelectedNodeId}
          onChangeNodeModel={handleChangeNodeModel}
        />

        <ParetoScatterChart
          optimization={optimization}
          activeMix={activeMix}
          minAccuracySla={minAccuracySla}
          onSelectCandidate={(nextMix) => setAssignments({ ...nextMix })}
        />
      </div>

      {/* Secondary Panels: Sensitivity Matrix + Failure Trace Diff */}
      <div className="fb-secondary-grid">
        <SensitivityAndWaterfall
          optimization={optimization}
          activeMix={activeMix}
        />
        <FailureTraceDiffInspector
          baseline={optimization.allFrontierBaseline}
          activeMix={activeMix}
        />
      </div>

      {/* Patch Diff, Upload Custom Workflow, and Live BYOK Probe */}
      <ExportAndUploadPanel
        graph={activePreset.workflow}
        altLangGraph={activePreset.altLangGraph}
        patchResult={patchResult}
        optimization={optimization}
        onLoadCustomWorkflow={handleLoadCustomWorkflow}
        onLoadLangGraphVariant={handleLoadLangGraphVariant}
        customError={customError}
      />
    </main>
  );
}
