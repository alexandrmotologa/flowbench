<p align="center">
  <img src="docs/images/logo.png?raw=true" alt="flowbench logo" width="130" style="border-radius: 24px;" />
</p>

<h1 align="center">flowbench</h1>

<p align="center">
  Multi-node GenAI workflow model-mix optimizer, sensitivity-guided Pareto solver, and n8n / LangGraph configuration compiler
</p>

<p align="center">
  <a href="https://github.com/alexandrmotologa/flowbench/actions/workflows/ci.yml"><img src="https://github.com/alexandrmotologa/flowbench/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5.7" />
  <img src="https://img.shields.io/badge/Next.js-15%20App%20Router-0F172A?logo=nextdotjs&logoColor=white" alt="Next.js App Router" />
  <img src="https://img.shields.io/badge/Complexity-O(P*K%2BB)-10B981" alt="Complexity O(P*K+B)" />
  <img src="https://img.shields.io/badge/License-MIT-slate" alt="MIT License" />
</p>

<p align="center">
  <a href="https://flowbench.vercel.app"><img src="https://img.shields.io/badge/Live%20Pareto%20Studio-Open%20on%20Vercel-10B981?style=for-the-badge&logo=vercel&logoColor=white" alt="Open flowbench Studio on Vercel" /></a>
</p>

Production AI workflows in `n8n` and LangGraph typically chain 4 to 8 sequential or branching LLM nodes. Teams often assign a frontier model such as GPT-4o or Claude 3.5 Sonnet to every node, paying frontier rates for simple intent routing, structured JSON extraction, and tone checks. Testing nodes individually hides compounding failures: a cheap model on an extractor node can pass its own unit test while degrading downstream reasoning.

`flowbench` replaces exhaustive $O(P^K)$ grid searches with a two-stage sensitivity-guided search in $O(P \cdot K + B)$ sweeps. It isolates safe downgrade nodes from reasoning bottlenecks, executes the full DAG topologically to catch cross-node error cascades, computes the Cost vs. End-to-End Accuracy Pareto frontier with Wilson confidence intervals and McNemar p-values, and patches `workflow.n8n.json` or LangGraph configs without breaking credentials or wiring.

## Demo

<p align="center">
  <img src="docs/images/flowbench_demo.gif?raw=true" alt="flowbench Pareto Studio Demo" width="900" />
</p>

## Screenshots

| Studio Overview, DAG Mixer & Pareto Frontier | Stage-1 Sensitivity Matrix & Cascade Trace Diff |
| :---: | :---: |
| <img src="docs/images/flowbench_overview.png?raw=true" alt="flowbench Overview and Pareto Frontier" /> | <img src="docs/images/flowbench_sensitivity_traces.png?raw=true" alt="Sensitivity Matrix and Failure Trace Diff" /> |

| SLA Curve & Token Outliers | TypeScript / Python / LiteLLM Code Export | Mobile Responsive View (375px) |
| :---: | :---: | :---: |
| <img src="docs/images/flowbench_sla_outliers.png?raw=true" alt="SLA Sensitivity Curve and Token Outliers" /> | <img src="docs/images/flowbench_code_export.png?raw=true" alt="TypeScript, Python LangGraph, and LiteLLM Export" /> | <img src="docs/images/flowbench_mobile.png?raw=true" alt="Mobile Responsive Layout" width="240" /> |

## Capabilities

- **n8n and LangGraph DAG parser and patcher**: reads `@n8n/n8n-nodes-langchain.*`, `n8n-nodes-base.httpRequest` LLM endpoints, and LangGraph JSON/YAML definitions, sorts the graph topologically, and writes non-destructive patched configs with field-level JSON diffs.
- **Two-stage sensitivity-guided optimizer**: Stage 1 perturbs one node at a time from the all-frontier baseline to classify safe downgrade nodes, conditional nodes, and reasoning bottlenecks. Stage 2 evaluates the top $B$ joint combinations end to end to capture downstream cascade failures.
- **Statistical SLA gating**: computes 95% Wilson score confidence intervals, paired McNemar p-values against the all-frontier baseline, p50/p95 end-to-end latency, prompt-caching savings, and monthly FinOps projections from 1k to 500k runs.
- **Dual execution engine**: supports live API sweeps (OpenAI, Anthropic, Google Gemini, Groq/OpenAI-compatible, Ollama) with SHA-256 completion caching and deterministic topological replay over golden case suites.
- **CI/CD exporters and code generation**: emits patched `workflow.optimized.n8n.json`, `langgraph.optimized.json`, `flowbench.report.json`, Markdown summaries, JUnit XML SLA gates, TypeScript/Python LangGraph router code, and LiteLLM YAML configs.
- **Fallback escalation and SLA analytics**: models per-node retry escalation (`fast primary -> frontier fallback` on schema or reasoning failure), computes the cost curve across 90% to 100% accuracy SLAs, and flags top token outlier cases.
- **Interactive Pareto Studio (`apps/web`)**: Next.js web workspace sharing the exact `@flowbench/*` core packages with the CLI. Includes a clickable topological DAG minimap, node-level primary/fallback mixer, pinned reference A/B trace diffing with search, custom `n8n`/LangGraph + `dataset.json`/`JSONL` upload, single-node and end-to-end live BYOK probing, and shareable URL state.

## Architecture

| Package / App | Responsibility |
| :--- | :--- |
| `@flowbench/workflow` | `n8n` and LangGraph parsers, Kahn topological sort, non-destructive JSON patcher, structured diff |
| `@flowbench/metrics` | Model pricing ledger, JSON Schema and business assertion evaluators, Wilson/McNemar stats, Pareto frontier |
| `@flowbench/runner` | Live multi-provider HTTP clients, SHA-256 cache, topological DAG execution with cascade propagation |
| `@flowbench/optimizer` | Stage-1 sensitivity matrix, Stage-2 beam verification, SLA-constrained optimum selector |
| `@flowbench/exporters` | Patched `n8n` / LangGraph JSON, JUnit XML, JSON report, and Markdown table emitters |
| `@flowbench/cli` | CLI commands: `analyze`, `optimize`, `patch-n8n`, `report`, `init` |
| `@flowbench/web` | Vercel Interactive Pareto Studio with custom file upload, SVG scatter plot, and failure trace diff |

## Installation

Requires Node.js 20 or newer.

```bash
git clone https://github.com/alexandrmotologa/flowbench.git
cd flowbench
npm install
npm run build:packages && npm run build:cli
```

## Quick start

Inspect an `n8n` workflow DAG and baseline cost estimate:

```bash
node apps/cli/dist/index.js analyze --workflow examples/ecommerce-refund/workflow.n8n.json
```

Run the two-stage optimizer on the 50-case E-Commerce Refund and Fraud Triage dataset:

```bash
node apps/cli/dist/index.js optimize \
  --workflow examples/ecommerce-refund/workflow.n8n.json \
  --dataset examples/ecommerce-refund/dataset.json \
  --mode replay \
  --min-accuracy 0.98 \
  --beam-budget 24 \
  --monthly-runs 100000 \
  --out-n8n workflow.optimized.n8n.json \
  --out-report flowbench.report.json \
  --out-junit flowbench.junit.xml
```

Run against live provider APIs using your own workflow and dataset:

```bash
export OPENAI_API_KEY="sk-..."
export ANTHROPIC_API_KEY="sk-ant-..."
export GEMINI_API_KEY="AIza..."

node apps/cli/dist/index.js optimize \
  --workflow ./my-workflow.n8n.json \
  --dataset ./golden-cases.json \
  --mode live \
  --min-accuracy 0.985 \
  --out-n8n ./my-workflow.optimized.n8n.json
```

## Verified workflow benchmarks

Measured on the 3 included 50-case datasets at a 98.0% end-to-end accuracy SLA and 100,000 monthly runs:

| Workflow | Sweeps vs. Exhaustive | Baseline (All Sonnet) | Pareto Optimal Mix | Monthly Savings |
| :--- | :--- | :--- | :--- | :--- |
| E-Commerce Refund & Fraud Triage (4 nodes) | 53 vs. 4,096 (77.3x) | 98.0% pass, $16.04/1k | 100.0% pass, $1.54/1k (Hybrid Retry) | 90.4% ($1,449.27/mo) |
| Legal NDA Redline & Escalation (5 nodes) | 60 vs. 32,768 (546.1x) | 100.0% pass, $25.81/1k | 100.0% pass, $2.23/1k (Hybrid Retry) | 91.4% ($2,357.74/mo) |
| B2B Inbound SDR & CRM Enrichment (4 nodes) | 53 vs. 4,096 (77.3x) | 100.0% pass, $15.72/1k | 98.0% pass, $0.67/1k (Static Mix) | 95.7% ($1,504.64/mo) |

## Documentation

- [Architecture overview](docs/ARCHITECTURE.md)
- [Sensitivity-guided Pareto algorithm](docs/ALGORITHM.md)
- [CLI reference](docs/CLI_GUIDE.md)
- [n8n and LangGraph compatibility](docs/N8N_AND_LANGGRAPH.md)
- [Master engineering plan](MASTER_PLAN.md)

## Testing

```bash
npm test
npm run typecheck
npm run build
```

## License

MIT License. See [LICENSE](LICENSE).
