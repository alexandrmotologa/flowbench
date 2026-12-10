# CLI Guide

Build the CLI from the repository root:

```bash
npm install
npm run build:packages && npm run build:cli
```

Run via `npx flowbench` (or `node apps/cli/dist/index.js`).

## Commands

### `flowbench analyze`

Parses an `n8n` workflow JSON or LangGraph specification, prints the topological node order, identifies LLM nodes, and shows baseline token cost estimates.

```bash
flowbench analyze --workflow examples/ecommerce-refund/workflow.n8n.json
```

### `flowbench optimize`

Runs the 2-stage sensitivity probe and beam Pareto solver. Supports deterministic replay bundles (`--mode replay`) and live provider execution (`--mode live`).

```bash
flowbench optimize \
  --workflow examples/ecommerce-refund/workflow.n8n.json \
  --dataset examples/ecommerce-refund/dataset.json \
  --mode replay \
  --min-accuracy 0.985 \
  --beam-budget 24 \
  --monthly-runs 100000 \
  --out-n8n workflow.optimized.n8n.json \
  --out-report flowbench.report.json \
  --out-junit flowbench.junit.xml
```

Flags:
- `--workflow <path>`: input `n8n` JSON or LangGraph JSON/YAML file.
- `--dataset <path>`: golden test cases and optional replay bundle JSON.
- `--mode <replay|live>`: evaluation mode (default `replay`).
- `--min-accuracy <0..1>`: minimum end-to-end pass rate SLA (default `0.985`). Exit code is `2` if no candidate meets the SLA.
- `--beam-budget <n>`: Stage-2 joint verification budget (default `24`).
- `--monthly-runs <n>`: monthly run volume for FinOps projections (default `100000`).
- `--cached-prompts`: apply 50% input token prompt-caching discount to cost calculations.
- `--out-n8n <path>`: write patched `n8n` (or LangGraph) workflow JSON.
- `--out-report <path>`: write full JSON ablation report.
- `--out-junit <path>`: write JUnit XML SLA report for CI systems.
- `--out-md <path>`: write Markdown summary report.
- `--out-ts <path>`: write TypeScript routing map (`FLOWBENCH_MODEL_MAP`).
- `--out-py <path>`: write Python LangGraph `init_chat_model` router.
- `--out-litellm <path>`: write LiteLLM proxy `model_list` YAML.

### `flowbench synth`

Synthesizes a golden dataset JSON file directly from the prompt templates and schemas inside an `n8n` or LangGraph workflow.

```bash
flowbench synth \
  --workflow examples/legal-nda/langgraph.json \
  --count 30 \
  --mode structural \
  --out ./legal-nda.dataset.json
```

Use `--mode live --model gpt-4o` (with `OPENAI_API_KEY`) to generate domain-specific input payloads via a live LLM.

### `flowbench patch-n8n`

Applies an explicit model mapping or an existing `flowbench.report.json` optimum directly to a workflow file without re-running evaluations.

```bash
flowbench patch-n8n \
  --workflow examples/ecommerce-refund/workflow.n8n.json \
  --report flowbench.report.json \
  --out workflow.optimized.n8n.json
```

Or with explicit per-node overrides:

```bash
flowbench patch-n8n \
  --workflow examples/ecommerce-refund/workflow.n8n.json \
  --map intent_classifier=gemini-2.0-flash \
  --map fraud_reasoner=claude-3-5-sonnet \
  --out workflow.optimized.n8n.json
```

### `flowbench report`

Converts a saved `flowbench.report.json` into Markdown or JUnit XML.

```bash
flowbench report --input flowbench.report.json --format markdown --out flowbench.report.md
```

### `flowbench init`

Generates a starter `flowbench.config.json` and `.github/workflows/flowbench-sla.yml` CI gate.

```bash
flowbench init --dir .
```
