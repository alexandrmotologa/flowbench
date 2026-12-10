# Two-Stage Sensitivity-Guided Pareto Algorithm

Evaluating all combinations of $P$ models across $K$ LLM nodes requires $P^K$ full workflow runs. For 6 models and 5 nodes, exhaustive search requires 7,776 sweeps across the entire validation dataset, which is too slow and expensive for CI pipelines.

## Stage 1: Single-node perturbation probe

Complexity: $O(P \cdot K)$ full workflow runs (for 6 models and 5 nodes, at most $1 + 5 \times 5 = 26$ runs).

1. Establish the baseline vector $\mathbf{a}^* = (m_{\text{top}}, \dots, m_{\text{top}})$ using the highest-tier frontier model (such as `claude-3-5-sonnet` or `gpt-4o`).
2. For each node $v_j \in \{1, \dots, K\}$ and each candidate model $m \in \mathcal{M} \setminus \{m_{\text{top}}\}$, evaluate $\mathbf{a}^*_{v_j \leftarrow m}$ on the validation set $\mathcal{D}$.
3. Compute the end-to-end sensitivity drop:

   $$\Delta_{\text{sens}}(v_j, m) = \text{Pass}(\mathbf{a}^*) - \text{Pass}(\mathbf{a}^*_{v_j \leftarrow m})$$

4. Classify each node using its maximum sensitivity across fast/budget models (`gemini-2.0-flash`, `claude-3-5-haiku`, `gpt-4o-mini`, `llama-3.1-8b`):
   - **Safe downgrade** ($\max \Delta_{\text{sens}} \le 0.015$): formatting, routing, or simple classification nodes.
   - **Conditional** ($0.015 < \max \Delta_{\text{sens}} \le 0.06$): structured extraction or tone synthesis sensitive to prompt complexity.
   - **Reasoning bottleneck** ($\max \Delta_{\text{sens}} > 0.06$): fraud detection, legal clause scoring, or multi-hop inference where weaker models trigger downstream cascade errors.

## Stage 2: Joint coordinate and beam verification

Complexity: $O(B)$ full workflow runs (default beam budget $B = 24$).

1. Rank single-node downgrades by cost reduction per unit accuracy loss:

   $$U(v_j, m) = \frac{\text{Cost}(\mathbf{a}^*) - \text{Cost}(\mathbf{a}^*_{v_j \leftarrow m})}{\max(\Delta_{\text{sens}}(v_j, m), 0.001)}$$

2. Generate candidate mixed vectors:
   - Greedy cumulative combinations (downgrading the 1st, 2nd, ..., $K$-th safest nodes together).
   - Tiered templates (all-safe-flash + bottleneck-frontier, all-safe-haiku + bottleneck-sonnet, balanced mid-tier `deepseek-v3` / `llama-3.3-70b` mixes).
   - Coordinate neighborhood refinements around the lowest-cost SLA-compliant candidate to catch non-linear two-node interaction effects.
3. Evaluate every candidate vector end to end through the topological DAG runner to capture compounding errors across node boundaries.

## Pareto frontier and statistical gating

A configuration $\mathbf{a}$ dominates $\mathbf{b}$ when $\text{Pass}(\mathbf{a}) \ge \text{Pass}(\mathbf{b})$ and $\text{Cost}_{1\text{k}}(\mathbf{a}) \le \text{Cost}_{1\text{k}}(\mathbf{b})$, with at least one strict inequality.

For every non-dominated point on the Pareto frontier, `flowbench` attaches:
- **95% Wilson confidence interval** for the end-to-end pass rate.
- **Paired McNemar p-value** against the all-frontier baseline $\mathbf{a}^*$, flagging whether observed regressions are statistically distinguishable from noise.
- **Optimal SLA selection**: selects the lowest-cost Pareto point whose end-to-end pass rate satisfies `passRate >= minAccuracy` (default `0.985` or `98.5%`).
