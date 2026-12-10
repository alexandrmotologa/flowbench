# System Architecture

`flowbench` separates workflow parsing, execution, statistical evaluation, search optimization, and report emission into independent TypeScript packages shared identically by the CLI and the Next.js web studio.

## Package dependency graph

```
@flowbench/workflow  (n8n & LangGraph parsers, DAG sort, config patcher)
        |
        +--------------------+
        v                    v
@flowbench/metrics   @flowbench/runner
(model catalog,      (live HTTP LLM clients, SHA-256 cache,
 Pareto dominance,    topological DAG execution, empirical
 Wilson/McNemar)      cascade replay over golden cases)
        |                    |
        +---------+----------+
                  v
        @flowbench/optimizer
        (Stage-1 sensitivity probe,
         Stage-2 beam search, SLA selection)
                  |
                  v
        @flowbench/exporters
        (n8n JSON, LangGraph JSON, JUnit XML,
         JSON & Markdown ablation reports)
             |                |
             v                v
      @flowbench/cli    @flowbench/web
      (Node.js CLI)     (Vercel Studio)
```

## Key invariants

1. **Idempotent non-destructive patching**: `patchWorkflowConfig` modifies only the target model fields inside each matched LLM node (`parameters.model`, `parameters.options.model`, or HTTP JSON body model) while keeping credentials, canvas coordinates, IDs, and wiring untouched.
2. **Topological cascade fidelity**: During evaluation, nodes run in strict Kahn topological order. Each node validates its output against a schema and business assertions, and passes its actual produced state (including missing fields or wrong branch flags when downgraded) to downstream nodes.
3. **Engine parity**: Both the CLI (`apps/cli`) and the browser studio (`apps/web`) import the same compiled `@flowbench/*` packages. Mixing models or clicking "Auto-Snap to Pareto Optimal Mix" in the browser executes the same Pareto and sensitivity math as `flowbench optimize`.
4. **Zero secret persistence**: Live API keys are read from environment variables in the CLI or transient request headers in `/api/probe` and are never written to reports or disk caches.
