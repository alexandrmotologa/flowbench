'use client';

import React, { useMemo, useState } from 'react';
import { Copy, DownloadSimple, Play, UploadSimple } from '@phosphor-icons/react';
import {
  exportCliPatchCommand,
  exportJsonReport,
  exportJUnitXml,
  exportLiteLlmConfig,
  exportMarkdownReport,
  exportPythonLangGraphRouter,
  exportTypeScriptRouter,
} from '@flowbench/exporters';
import { MODEL_CATALOG } from '@flowbench/metrics';
import type { OptimizationResult } from '@flowbench/optimizer';
import type { GoldenTestCase } from '@flowbench/runner';
import type { PatchResult, WorkflowGraph } from '@flowbench/workflow';

interface ExportAndUploadPanelProps {
  graph: WorkflowGraph;
  altLangGraph?: WorkflowGraph;
  assignments: Record<string, string>;
  fallbackAssignments: Record<string, string>;
  selectedCase?: GoldenTestCase;
  patchResult: PatchResult;
  optimization: OptimizationResult;
  onLoadCustomWorkflow: (rawText: string, rawDatasetText?: string) => void;
  onLoadLangGraphVariant?: () => void;
  onNotify: (message: string) => void;
  customError: string | null;
}

function triggerDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function ExportAndUploadPanel({
  graph,
  altLangGraph,
  assignments,
  fallbackAssignments,
  selectedCase,
  patchResult,
  optimization,
  onLoadCustomWorkflow,
  onLoadLangGraphVariant,
  onNotify,
  customError,
}: ExportAndUploadPanelProps) {
  const [activeTab, setActiveTab] = useState<'diff' | 'code' | 'upload' | 'probe'>('diff');
  const [codeLang, setCodeLang] = useState<'ts' | 'py' | 'litellm' | 'cli'>('ts');
  const [customJson, setCustomJson] = useState('');
  const [customDatasetText, setCustomDatasetText] = useState('');

  // BYOK Live Probe state (Single Node vs End-to-End Selected Case)
  const [probeMode, setProbeMode] = useState<'single' | 'e2e'>('single');
  const [probeNodeId, setProbeNodeId] = useState(graph.llmNodes[0]?.id ?? '');
  const [probeModelId, setProbeModelId] = useState('gemini-2.0-flash');
  const [probeApiKey, setProbeApiKey] = useState('');
  const [probePrompt, setProbePrompt] = useState(
    'Order ORD-8410 ($142.50) delivered 6 days ago. Customer has 0 prior refunds and requests size exchange/refund.',
  );
  const [probeLoading, setProbeLoading] = useState(false);
  const [probeResult, setProbeResult] = useState<string | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);

  const selectedProbeNode =
    graph.llmNodes.find((n) => n.id === probeNodeId) ?? graph.llmNodes[0];

  const patchedFilename =
    graph.format === 'n8n' ? 'workflow.optimized.n8n.json' : 'langgraph.optimized.json';

  const generatedCode = useMemo(() => {
    if (codeLang === 'ts') {
      return exportTypeScriptRouter(graph, assignments, fallbackAssignments);
    }
    if (codeLang === 'py') {
      return exportPythonLangGraphRouter(graph, assignments, fallbackAssignments);
    }
    if (codeLang === 'litellm') {
      return exportLiteLlmConfig(graph, assignments);
    }
    return exportCliPatchCommand(graph, assignments);
  }, [codeLang, graph, assignments, fallbackAssignments]);

  async function handleWorkflowFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCustomJson(text);
    onLoadCustomWorkflow(text, customDatasetText);
  }

  async function handleDatasetFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCustomDatasetText(text);
    if (customJson.trim()) {
      onLoadCustomWorkflow(customJson, text);
    }
  }

  async function handleCopyCode() {
    await navigator.clipboard.writeText(generatedCode);
    onNotify('Copied generated integration code');
  }

  async function handleRunLiveProbe(e: React.FormEvent) {
    e.preventDefault();
    setProbeLoading(true);
    setProbeError(null);
    setProbeResult(null);
    try {
      const payload =
        probeMode === 'e2e'
          ? {
              mode: 'e2e',
              apiKey: probeApiKey,
              initialInput: selectedCase?.input ?? { input: probePrompt },
              nodes: graph.llmNodes.map((n) => ({
                id: n.id,
                name: n.name,
                modelId: assignments[n.id] ?? n.currentModel,
                fallbackModelId: fallbackAssignments[n.id],
                systemPrompt: n.systemPrompt,
                promptTemplate: n.promptTemplate,
                outputSchema: n.outputSchema,
              })),
            }
          : {
              mode: 'single',
              modelId: probeModelId,
              systemPrompt: selectedProbeNode?.systemPrompt ?? '',
              userPrompt: probePrompt,
              apiKey: probeApiKey,
            };

      const res = await fetch('/api/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok) {
        setProbeError(String(data.error ?? 'Probe failed'));
      } else {
        setProbeResult(JSON.stringify(data, null, 2));
      }
    } catch (err: unknown) {
      setProbeError(err instanceof Error ? err.message : 'Network error');
    } finally {
      setProbeLoading(false);
    }
  }

  return (
    <section className="fb-card" aria-label="Config patch export and custom workflow tools">
      <div className="fb-card-header">
        <div className="fb-tabs" role="tablist" aria-label="Export and tools">
          <button
            type="button"
            role="tab"
            className="fb-tab"
            aria-selected={activeTab === 'diff'}
            onClick={() => setActiveTab('diff')}
          >
            Config patch &amp; export
          </button>
          <button
            type="button"
            role="tab"
            className="fb-tab"
            aria-selected={activeTab === 'code'}
            onClick={() => setActiveTab('code')}
          >
            Code export
          </button>
          <button
            type="button"
            role="tab"
            className="fb-tab"
            aria-selected={activeTab === 'upload'}
            onClick={() => setActiveTab('upload')}
          >
            Upload n8n / LangGraph
          </button>
          <button
            type="button"
            role="tab"
            className="fb-tab"
            aria-selected={activeTab === 'probe'}
            onClick={() => setActiveTab('probe')}
          >
            Live BYOK probe
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          <button
            type="button"
            className="fb-btn fb-btn-emerald fb-btn-sm"
            onClick={() => {
              triggerDownload(patchedFilename, patchResult.patchedJson, 'application/json');
              onNotify(`Downloaded ${patchedFilename}`);
            }}
          >
            <DownloadSimple size={16} weight="bold" />
            Export {graph.format === 'n8n' ? 'n8n JSON' : 'LangGraph JSON'}
          </button>
          <button
            type="button"
            className="fb-btn fb-btn-sm"
            onClick={() => {
              triggerDownload(
                'flowbench.report.json',
                exportJsonReport(optimization, patchResult),
                'application/json',
              );
              onNotify('Downloaded flowbench.report.json');
            }}
          >
            Report JSON
          </button>
          <button
            type="button"
            className="fb-btn fb-btn-sm"
            onClick={() => {
              triggerDownload(
                'flowbench.junit.xml',
                exportJUnitXml(optimization),
                'application/xml',
              );
              onNotify('Downloaded flowbench.junit.xml');
            }}
          >
            JUnit XML
          </button>
          <button
            type="button"
            className="fb-btn fb-btn-sm"
            onClick={() => {
              triggerDownload(
                'flowbench.report.md',
                exportMarkdownReport(optimization, patchResult),
                'text/markdown',
              );
              onNotify('Downloaded flowbench.report.md');
            }}
          >
            Markdown
          </button>
        </div>
      </div>

      {activeTab === 'diff' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              gap: '8px',
              fontSize: '0.84rem',
              color: 'var(--text-secondary)',
            }}
          >
            <span>
              Non-destructive patch preserves node IDs, coordinates, credentials, and connections.
            </span>
            <span className="tabular mono">
              {patchResult.diffs.length} modified node
              {patchResult.diffs.length === 1 ? '' : 's'}
            </span>
          </div>

          {patchResult.diffs.length === 0 ? (
            <div
              style={{
                padding: '14px',
                borderRadius: '10px',
                background: 'var(--surface-elevated)',
                border: '1px solid var(--border-default)',
                fontSize: '0.86rem',
                color: 'var(--text-muted)',
              }}
            >
              Active model assignments match the workflow source configuration. Downgrade one or more nodes in the mixer to inspect patched JSON changes.
            </div>
          ) : (
            <div
              className="fb-diff-list"
              role="region"
              aria-label="Unified JSON patch diff"
              tabIndex={0}
            >
              {patchResult.unifiedDiff.map((line, idx) => (
                <div
                  key={idx}
                  className={`fb-diff-line ${
                    line.type === 'removed'
                      ? 'fb-diff-removed'
                      : line.type === 'added'
                        ? 'fb-diff-added'
                        : 'fb-diff-context'
                  }`}
                >
                  <span style={{ minWidth: '32px', opacity: 0.6 }}>
                    {line.type === 'removed' ? '-' : line.type === 'added' ? '+' : ' '}
                  </span>
                  <span>{line.content}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'code' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              gap: '10px',
              alignItems: 'center',
            }}
          >
            <div className="fb-tabs" role="tablist" aria-label="Code export format">
              <button
                type="button"
                role="tab"
                className="fb-tab"
                aria-selected={codeLang === 'ts'}
                onClick={() => setCodeLang('ts')}
              >
                TypeScript
              </button>
              <button
                type="button"
                role="tab"
                className="fb-tab"
                aria-selected={codeLang === 'py'}
                onClick={() => setCodeLang('py')}
              >
                Python LangGraph
              </button>
              <button
                type="button"
                role="tab"
                className="fb-tab"
                aria-selected={codeLang === 'litellm'}
                onClick={() => setCodeLang('litellm')}
              >
                LiteLLM YAML
              </button>
              <button
                type="button"
                role="tab"
                className="fb-tab"
                aria-selected={codeLang === 'cli'}
                onClick={() => setCodeLang('cli')}
              >
                CLI patch
              </button>
            </div>

            <button
              type="button"
              className="fb-btn fb-btn-sm"
              onClick={handleCopyCode}
            >
              <Copy size={15} weight="bold" />
              Copy code
            </button>
          </div>

          <pre className="fb-pre" style={{ maxHeight: '320px' }}>
            {generatedCode}
          </pre>
        </div>
      )}

      {activeTab === 'upload' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
            <label className="fb-btn fb-btn-sm" style={{ cursor: 'pointer' }}>
              <UploadSimple size={16} weight="bold" />
              Choose workflow (.json / .yaml)
              <input
                type="file"
                accept=".json,.yaml,.yml"
                onChange={handleWorkflowFileUpload}
                className="sr-only"
              />
            </label>
            <label className="fb-btn fb-btn-sm" style={{ cursor: 'pointer' }}>
              <UploadSimple size={16} weight="bold" />
              Optional dataset (.json / .jsonl)
              <input
                type="file"
                accept=".json,.jsonl"
                onChange={handleDatasetFileUpload}
                className="sr-only"
              />
            </label>
            {altLangGraph && onLoadLangGraphVariant && (
              <button
                type="button"
                className="fb-btn fb-btn-sm"
                onClick={onLoadLangGraphVariant}
              >
                Load Legal NDA LangGraph spec
              </button>
            )}
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
              gap: '12px',
            }}
          >
            <div>
              <label
                htmlFor="custom-workflow-textarea"
                style={{
                  display: 'block',
                  fontSize: '0.84rem',
                  marginBottom: '6px',
                  color: 'var(--text-secondary)',
                }}
              >
                Paste `workflow.n8n.json` or LangGraph JSON/YAML
              </label>
              <textarea
                id="custom-workflow-textarea"
                className="fb-textarea"
                value={customJson}
                onChange={(e) => setCustomJson(e.target.value)}
                placeholder='{"name": "My Workflow", "nodes": [...], "connections": {...}}'
              />
            </div>

            <div>
              <label
                htmlFor="custom-dataset-textarea"
                style={{
                  display: 'block',
                  fontSize: '0.84rem',
                  marginBottom: '6px',
                  color: 'var(--text-secondary)',
                }}
              >
                Optional `dataset.json` or JSONL cases (leave blank for structural DAG estimate)
              </label>
              <textarea
                id="custom-dataset-textarea"
                className="fb-textarea"
                value={customDatasetText}
                onChange={(e) => setCustomDatasetText(e.target.value)}
                placeholder='{"cases": [...]} or one JSON case object per line'
              />
            </div>
          </div>

          {customError && (
            <div
              role="alert"
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                border: '1px solid rgba(239, 68, 68, 0.45)',
                background: 'rgba(239, 68, 68, 0.12)',
                color: '#fca5a5',
                fontSize: '0.84rem',
              }}
            >
              {customError}
            </div>
          )}

          <div>
            <button
              type="button"
              className="fb-btn fb-btn-primary fb-btn-sm"
              onClick={() => onLoadCustomWorkflow(customJson, customDatasetText)}
              disabled={!customJson.trim()}
            >
              Parse DAG &amp; run Pareto optimizer
            </button>
          </div>
        </div>
      )}

      {activeTab === 'probe' && (
        <form
          onSubmit={handleRunLiveProbe}
          style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', justifyContent: 'space-between' }}>
            <div className="fb-tabs" role="tablist" aria-label="Live probe mode">
              <button
                type="button"
                role="tab"
                className="fb-tab"
                aria-selected={probeMode === 'single'}
                onClick={() => setProbeMode('single')}
              >
                Single node
              </button>
              <button
                type="button"
                role="tab"
                className="fb-tab"
                aria-selected={probeMode === 'e2e'}
                onClick={() => setProbeMode('e2e')}
              >
                End-to-end case ({selectedCase?.id ?? 'sample'})
              </button>
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: '12px',
            }}
          >
            {probeMode === 'single' && (
              <>
                <div>
                  <label
                    htmlFor="probe-node-select"
                    style={{ display: 'block', fontSize: '0.82rem', marginBottom: '5px', color: 'var(--text-secondary)' }}
                  >
                    Target node
                  </label>
                  <select
                    id="probe-node-select"
                    className="fb-select"
                    value={selectedProbeNode?.id ?? ''}
                    onChange={(e) => setProbeNodeId(e.target.value)}
                  >
                    {graph.llmNodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="probe-model-select"
                    style={{ display: 'block', fontSize: '0.82rem', marginBottom: '5px', color: 'var(--text-secondary)' }}
                  >
                    Model
                  </label>
                  <select
                    id="probe-model-select"
                    className="fb-select"
                    value={probeModelId}
                    onChange={(e) => setProbeModelId(e.target.value)}
                  >
                    {MODEL_CATALOG.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName} ({m.provider})
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            <div>
              <label
                htmlFor="probe-api-key"
                style={{ display: 'block', fontSize: '0.82rem', marginBottom: '5px', color: 'var(--text-secondary)' }}
              >
                Provider API key (transient, not saved)
              </label>
              <input
                id="probe-api-key"
                type="password"
                className="fb-input"
                value={probeApiKey}
                onChange={(e) => setProbeApiKey(e.target.value)}
                placeholder="sk-... / AIza... / sk-ant-..."
              />
            </div>
          </div>

          {probeMode === 'single' ? (
            <div>
              <label
                htmlFor="probe-user-input"
                style={{ display: 'block', fontSize: '0.82rem', marginBottom: '5px', color: 'var(--text-secondary)' }}
              >
                Test payload
              </label>
              <textarea
                id="probe-user-input"
                className="fb-textarea"
                style={{ minHeight: '86px' }}
                value={probePrompt}
                onChange={(e) => setProbePrompt(e.target.value)}
              />
            </div>
          ) : (
            <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
              Executes all {graph.llmNodes.length} nodes in topological order using the active mixer models on case{' '}
              <span className="mono">{selectedCase?.id ?? 'default'}</span>.
              {selectedCase && (
                <pre className="fb-pre" style={{ marginTop: '8px', maxHeight: '110px' }}>
                  {JSON.stringify(selectedCase.input, null, 2)}
                </pre>
              )}
            </div>
          )}

          <div>
            <button
              type="submit"
              className="fb-btn fb-btn-primary fb-btn-sm"
              disabled={probeLoading}
            >
              <Play size={15} weight="fill" />
              {probeLoading
                ? 'Running live call...'
                : probeMode === 'e2e'
                  ? 'Run full DAG on selected case'
                  : 'Run live node probe'}
            </button>
          </div>

          {probeError && (
            <div
              role="alert"
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                border: '1px solid rgba(239, 68, 68, 0.45)',
                background: 'rgba(239, 68, 68, 0.12)',
                color: '#fca5a5',
                fontSize: '0.84rem',
              }}
            >
              {probeError}
            </div>
          )}

          {probeResult && <pre className="fb-pre">{probeResult}</pre>}
        </form>
      )}
    </section>
  );
}
