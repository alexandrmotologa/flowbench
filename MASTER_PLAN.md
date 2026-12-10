# flowbench: Architecture, Engineering and Deployment Master Plan

Multi-node GenAI workflow model-mix optimizer, sensitivity-guided Pareto solver, and n8n / LangGraph configuration compiler.

Target roles: Senior AI Engineer, LLM FinOps Architect, Production GenAI Workflows Lead.
Ecosystem synergy: extends `evalarena` (single-turn chat Elo) and `promptevolve` (single-prompt compiler) into multi-node DAG model allocation.

## 1. Problem statement and portfolio fit

### 1.1 Over-provisioning and cascading errors in multi-step workflows

Production AI automations in `n8n` and LangGraph typically chain 4 to 8 sequential or branching LLM nodes, such as an intent router feeding a structured entity extractor, a policy cross-checker, a draft synthesizer, and a compliance verifier. Engineering teams run into two recurring cost and reliability failures:

1. Uniform frontier spend bloat: teams point every node to GPT-4o or Claude 3.5 Sonnet ($2.50 to $15.00 per 1M output tokens), even when routing, extraction, and verification nodes hit 99%+ parity on Gemini 2.0 Flash, Claude 3.5 Haiku, or Llama 3.3 70B / 8B at a fraction of the price.
2. Compounding error cascades: testing nodes in isolation misses downstream breakage. Downgrading an upstream entity extractor can pass unit assertions on that node while causing an 18% drop in downstream policy reasoning accuracy.

### 1.2 Relationship to existing projects

- `evalarena`: blind pairwise single-turn chat comparison using Bradley-Terry Elo ratings.
- `promptevolve`: genetic optimization of a single system prompt with McNemar gating.
- `cascadepilot`: dynamic runtime HTTP proxy escalating live single prompts across model tiers.
- `flowbench`: offline and CI/CD multi-node DAG model-mix benchmarker that evaluates model combinations across every node in a workflow graph, computes the Pareto frontier of cost versus accuracy, and writes patched `n8n` or LangGraph configs.

### 1.3 Repository metadata and topics

Target GitHub topics covering domain, protocols, patterns, and stack:
`llm-evaluation`, `workflow-optimization`, `ai-finops`, `n8n`, `langgraph`, `json-schema`, `pareto-frontier`, `ablation-study`, `dag-benchmarking`, `typescript`, `nextjs`, `vercel`.

## 2. System architecture

```
+-----------------------------------------------------------------------+
|                    Workflow Definition & Golden Cases                 |
|     n8n workflow.json | LangGraph JSON/YAML | 50+ Golden Test Cases   |
+-----------------------------------------------------------------------+
                                   |
                                   v
+-----------------------------------------------------------------------+
|                     flowbench Multi-Node Optimizer                    |
|                                                                       |
|  +-------------------------+       +-------------------------------+  |
|  | DAG Parser & LLM Node   |------>| Candidate Model Pool Registry |  |
|  | Extractor (n8n/LG/YAML) |       | (Pricing, Latency, Context)   |  |
|  +-------------------------+       +-------------------------------+  |
|                                                    |                  |
|                                                    v                  |
|  +-----------------------------------------------------------------+  |
|  |        Two-Stage Sensitivity-Guided Search Engine               |  |
|  |  - Stage 1: Single-node perturbation probe O(P * K)             |  |
|  |  - Stage 2: Joint coordinate + beam verification O(B)           |  |
|  |  - Executes DAG topologically with cascade failure tracking     |  |
|  +-----------------------------------------------------------------+  |
|                                                    |                  |
|                                                    v                  |
|  +-----------------------------------------------------------------+  |
|  |        Pareto Frontier, McNemar Gate & FinOps Ledger            |  |
|  |  - Non-dominated mixes (Cost/1k vs End-to-End Pass Rate)        |  |
|  |  - Node Fragility Score & Cascade Error Matrix                  |  |
|  |  - Wilson 95% CI, McNemar p-value vs frontier, SLA filtering    |  |
|  +-----------------------------------------------------------------+  |
+-------------------------------------|---------------------------------+
                                      |
             +------------------------+------------------------+
             v                                                 v
+-------------------------------+         +-----------------------------+
|  Patched Config & CI Gates    |         |  Vercel Live Pareto Studio  |
|  - Patched workflow.n8n.json  |         |  - Node-Level Model Mixer   |
|  - Patched langgraph.json     |         |  - Custom n8n/LG Upload     |
|  - flowbench.report.json/.md  |         |  - Live Cost vs Acc Pareto  |
|  - JUnit XML SLA Gate         |         |  - 1k-500k Savings & Diff   |
+-------------------------------+         +-----------------------------+
```

## 3. Mathematical and algorithmic formulation

### 3.1 Multi-node model-mix configuration space

Let workflow DAG $G = (V, E)$ contain $K$ LLM-powered nodes $V_{\text{LLM}} = \{v_1, \dots, v_K\}$, and let $\mathcal{M} = \{m_1, \dots, m_P\}$ denote candidate models (`gpt-4o`, `claude-3-5-sonnet`, `claude-3-5-haiku`, `gemini-2.0-flash`, `deepseek-v3`, `llama-3.3-70b`, `gpt-4o-mini`, `llama-3.1-8b`). A model-mix assignment is a vector:

$$\mathbf{a} = (m^{(1)}, m^{(2)}, \dots, m^{(K)}) \in \mathcal{M}^K$$

Exhaustive grid evaluation requires $P^K$ sweeps (for $P=6, K=5$, that is $7{,}776$ full workflow sweeps).

### 3.2 Two-stage sensitivity-guided Pareto search

`flowbench` reduces search complexity from $O(P^K)$ to $O(P \cdot K + B)$:

1. Stage 1 (Single-node perturbation sensitivity $\Delta_{\text{sens}}(v_j, m)$): start from the all-frontier baseline $\mathbf{a}^* = (m_{\text{top}}, \dots, m_{\text{top}})$. Downgrade one node $v_j$ at a time across cheaper candidates while holding all other nodes at $m_{\text{top}}$. Compute the end-to-end dataset pass drop:

   $$\Delta_{\text{sens}}(v_j, m) = \text{Pass}(\mathbf{a}^*) - \text{Pass}(\mathbf{a}^*_{v_j \leftarrow m})$$

   Nodes with $\Delta_{\text{sens}} \le 0.015$ are classified as safe downgrade targets; nodes with $0.015 < \Delta_{\text{sens}} \le 0.06$ are conditional; nodes with $\Delta_{\text{sens}} > 0.06$ are reasoning bottlenecks requiring strong models.

2. Stage 2 (Joint coordinate and beam verification): assemble top $B$ (default $B = 24$) mixed vectors combining safe per-node downgrades ranked by accuracy-per-dollar marginal utility, plus single-bottleneck fallback permutations. Evaluate full topological DAG execution across the validation dataset $\mathcal{D}$ to capture cross-node error compounding.

### 3.3 Pareto dominance, statistical gates, and FinOps savings

Configuration $\mathbf{a}$ dominates $\mathbf{b}$ ($\mathbf{a} \succ \mathbf{b}$) if and only if:

$$\text{Pass}(\mathbf{a}) \ge \text{Pass}(\mathbf{b}) \quad \land \quad \text{Cost}_{1\text{k}}(\mathbf{a}) \le \text{Cost}_{1\text{k}}(\mathbf{b}) \quad \land \quad (\text{Pass}(\mathbf{a}) > \text{Pass}(\mathbf{b}) \lor \text{Cost}_{1\text{k}}(\mathbf{a}) < \text{Cost}_{1\text{k}}(\mathbf{b}))$$

For every evaluated mix, `flowbench` also computes:
- 95% Wilson score confidence interval on end-to-end pass rate.
- Paired McNemar test ($p$-value) comparing the mix against the all-frontier baseline $\mathbf{a}^*$ on discordant cases.
- Prompt caching discount modeling (optional 50% input token discount on static system prompts).
- Monthly and annual USD savings at volume $N_{\text{runs}} \in [1\text{k}, 500\text{k}]$ alongside p95 end-to-end latency deltas.

## 4. Subsystems and package design

### 4.1 Workflow DAG parser and patcher (`packages/workflow`)

- Parses `n8n` JSON workflows (`@n8n/n8n-nodes-langchain.*` chat model nodes, chains, agents, and `n8n-nodes-base.httpRequest` LLM endpoints) and maps `ai_languageModel` / `main` edges into a typed DAG.
- Parses LangGraph JSON / declarative workflow specifications (`nodes[]`, `edges[]`, `conditionalEdges[]`).
- Performs Kahn topological sorting, cycle detection, and conditional branch identification.
- Applies idempotent model patches back to `workflow.n8n.json` or LangGraph config while preserving node IDs, coordinates, credentials, prompt templates, and connections, and produces a structured JSON diff per patched node.

### 4.2 Metrics, pricing ledger, and statistical engine (`packages/metrics`)

- Model registry with verified per-1M input/output pricing, latency distributions, context limits, and provider identifiers.
- End-to-end invariant evaluator: JSON Schema structural validation, conditional branch decision parity, numeric/policy tolerance assertions, and required field checks.
- Statistical helpers: p50/p95 latency calculation, Wilson score intervals, paired McNemar exact/chi-squared significance tests, and Pareto non-dominated sorting.

### 4.3 DAG execution runner (`packages/runner`)

- Concurrent worker pool with deterministic SHA-256 completion caching and token-bucket rate limiting.
- Live provider adapters for OpenAI, Anthropic, Google Gemini, Groq/OpenAI-compatible endpoints, and Ollama.
- Deterministic empirical replay engine that executes real topological DAG traversal over golden datasets (`50` cases per workflow), propagating upstream extraction or classification errors into downstream reasoning and verification nodes so cascade failures emerge directly from case evaluation rather than static mock scores.

### 4.4 Two-stage Pareto optimizer (`packages/optimizer`)

- Implements Stage-1 sensitivity matrix computation, node fragility classification, Stage-2 beam candidate generation, topological sweep orchestration, Pareto frontier isolation, and SLA-constrained optimum selection (`minAccuracy`, `maxCostPer1k`, `maxP95LatencyMs`).

### 4.5 Exporters (`packages/exporters`)

- Patched `workflow.optimized.n8n.json` and `langgraph.optimized.json` writers.
- Machine-readable `flowbench.report.json` with full Stage-1 sensitivity matrix, Pareto frontier, failure traces, and FinOps ledger.
- CI-ready `flowbench.junit.xml` JUnit test suite with SLA gate assertions and Markdown summary tables (`flowbench.report.md`).

### 4.6 CLI (`apps/cli`)

- `flowbench analyze`: parses an `n8n` or LangGraph workflow and prints the topological DAG, detected LLM nodes, and baseline cost estimate.
- `flowbench optimize`: runs the 2-stage sensitivity probe and beam search in `replay` or `live` mode, enforces `--min-accuracy` SLA gates, and writes patched configs plus reports.
- `flowbench patch-n8n`: applies an explicit per-node model mapping (`--map nodeId=modelId`) or report optimum to an `n8n` workflow JSON.
- `flowbench report`: converts a saved `flowbench.report.json` into Markdown or JUnit XML.
- `flowbench init`: scaffolds `flowbench.config.json` and a GitHub Actions SLA workflow.

## 5. Additional engineering features integrated into the build

1. Dual format parity (`n8n` + LangGraph): full parsing, topological analysis, and non-destructive config patching for both `n8n` JSON and LangGraph specs.
2. Statistical SLA guardrails: 95% Wilson confidence bounds and paired McNemar p-values to verify whether a cheaper mix causes statistically significant regression.
3. Custom workflow upload and live JSON diff in Vercel Studio: visitors can inspect any of the 3 built-in enterprise workflows or upload/paste their own `n8n` or LangGraph JSON, remix node models, preview the exact JSON parameter diff, and download the patched file.
4. Prompt caching FinOps toggle and cascade trace inspector: models static system prompt caching discounts and displays side-by-side node-by-node execution traces comparing the baseline mix against any downgraded mix on exact failing test rows.
5. Optional BYOK live node probe API (`/api/probe`): allows testing individual workflow nodes against real OpenAI/Anthropic/Gemini endpoints using user-supplied headers without storing credentials on the server.

## 6. Vercel Interactive Pareto Studio (`apps/web`)

- Built with Next.js App Router and React 19, importing the real `@flowbench/*` TypeScript packages directly so every browser calculation uses the exact same optimizer, metrics, and patcher code as the CLI.
- Includes 3 production workflow datasets (50 golden cases each):
  1. 4-Node E-Commerce Refund and Fraud Triage (`Intent Classifier -> Order & Policy Extractor -> Fraud Reasoner -> Empathy Reply Writer`)
  2. 5-Node Legal NDA Redline and Escalation (`Clause Splitter -> Risk Scorer -> Precedent Matcher -> Redline Drafter -> JSON Verifier`)
  3. 4-Node B2B Inbound SDR Enrichment (`Company Parser -> ICP Scorer -> Pain-Point Hypothesis -> Outreach Drafter`)
- Responsive across `320px`, `375px`, `768px`, `1024px`, `1440px`, and `1920px`, using `tabular-nums`, `white-space: nowrap; flex-shrink: 0` on controls/pills/badges, and verified against WCAG AA via `accesslumens`.

## 7. Directory layout

```
flowbench/
├── packages/
│   ├── workflow/       # n8n & LangGraph parser, topological sorter, JSON patcher & diff
│   ├── metrics/        # Model catalog, pricing ledger, McNemar/Wilson stats, Pareto math
│   ├── runner/         # Live provider clients + empirical topological DAG replay engine
│   ├── optimizer/      # 2-stage sensitivity probe, beam search, SLA optimum selector
│   └── exporters/      # Patched n8n/LangGraph JSON, JUnit XML, JSON & Markdown reports
├── apps/
│   ├── cli/            # Node.js CLI (`analyze`, `optimize`, `patch-n8n`, `report`, `init`)
│   └── web/            # Next.js App Router + React 19 Interactive Pareto Studio
├── examples/           # Sample n8n workflows, LangGraph specs, and golden datasets
├── tests/              # Comprehensive Vitest unit, integration, and regression suites
├── docs/               # Architecture, algorithm, CLI, and n8n/LangGraph guides
├── .github/workflows/  # CI workflow
├── vercel.json
├── package.json
└── MASTER_PLAN.md
```

## 8. Implementation and verification phases

1. Phase 1: Initialize public GitHub repository, monorepo workspace, TypeScript configuration, CI pipeline, and documentation.
2. Phase 2: Implement `@flowbench/workflow` (n8n + LangGraph parser, DAG topological sort, non-destructive JSON patcher, structured diff).
3. Phase 3: Implement `@flowbench/metrics`, `@flowbench/runner`, and `@flowbench/optimizer` (2-stage search, cascade execution, McNemar/Wilson stats, Pareto frontier).
4. Phase 4: Implement `@flowbench/exporters` and `@flowbench/cli` (`analyze`, `optimize`, `patch-n8n`, `report`, `init`), plus 3 complete 50-case workflow benchmark bundles and sample `n8n`/LangGraph files.
5. Phase 5: Implement `apps/web` Vercel Studio with real package integration, interactive DAG mixer, live SVG Pareto scatter, sensitivity matrix, cascade failure diff, custom JSON upload/diff, and 1-click exports.
6. Phase 6: Run Vitest unit/integration tests, CLI end-to-end checks, Next.js production build, `accesslumens` WCAG AA audit, and Puppeteer responsive layout checks (`375px` and `1440px`), then push verified code to GitHub.
