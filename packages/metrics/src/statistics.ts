export interface ConfidenceInterval {
  low: number;
  high: number;
}

export interface McNemarResult {
  baselineOnlyPass: number; // b: baseline passed, candidate failed
  candidateOnlyPass: number; // c: baseline failed, candidate passed
  pValue: number;
  significantRegression: boolean;
}

export interface FinOpsProjection {
  monthlyRuns: number;
  baselineMonthlyUsd: number;
  candidateMonthlyUsd: number;
  monthlySavingsUsd: number;
  annualSavingsUsd: number;
  savingsPercent: number;
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  if (lower === upper) return sorted[lower]!;
  const weight = rank - lower;
  return sorted[lower]! * (1 - weight) + sorted[upper]! * weight;
}

/**
 * 95% Wilson score confidence interval for binomial pass proportions.
 */
export function wilsonInterval(
  passes: number,
  total: number,
  z = 1.96,
): ConfidenceInterval {
  if (total <= 0) return { low: 0, high: 0 };
  const p = passes / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const halfWidth =
    (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom;
  return {
    low: Math.max(0, Number((center - halfWidth).toFixed(4))),
    high: Math.min(1, Number((center + halfWidth).toFixed(4))),
  };
}

function logFactorial(n: number): number {
  let sum = 0;
  for (let i = 2; i <= n; i++) {
    sum += Math.log(i);
  }
  return sum;
}

function binomialCdf(k: number, n: number): number {
  let sum = 0;
  const logN = logFactorial(n);
  for (let i = 0; i <= k; i++) {
    const logChoose = logN - logFactorial(i) - logFactorial(n - i);
    sum += Math.exp(logChoose + n * Math.log(0.5));
  }
  return Math.min(1, sum);
}

// Regularized incomplete gamma / erfc approximation for chi-square df=1 survival
function erfcApprox(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t *
                                  (1.48851587 +
                                    t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? r : 2 - r;
}

/**
 * Paired McNemar test comparing baseline frontier pass flags against candidate mix pass flags.
 */
export function mcnemarTest(
  baselinePasses: boolean[],
  candidatePasses: boolean[],
  alpha = 0.05,
): McNemarResult {
  const len = Math.min(baselinePasses.length, candidatePasses.length);
  let b = 0;
  let c = 0;

  for (let i = 0; i < len; i++) {
    const base = baselinePasses[i];
    const cand = candidatePasses[i];
    if (base && !cand) b++;
    else if (!base && cand) c++;
  }

  const discordant = b + c;
  if (discordant === 0) {
    return {
      baselineOnlyPass: 0,
      candidateOnlyPass: 0,
      pValue: 1,
      significantRegression: false,
    };
  }

  let pValue: number;
  if (discordant < 25) {
    const k = Math.min(b, c);
    pValue = Math.min(1, 2 * binomialCdf(k, discordant));
  } else {
    const chi2 = Math.pow(Math.abs(b - c) - 1, 2) / discordant;
    pValue = erfcApprox(Math.sqrt(chi2 / 2));
  }

  return {
    baselineOnlyPass: b,
    candidateOnlyPass: c,
    pValue: Number(pValue.toFixed(6)),
    significantRegression: b > c && pValue < alpha,
  };
}

export interface ParetoCandidateLike {
  costPer1kRuns: number;
  passRate: number;
}

/**
 * Identifies non-dominated configurations on the Cost (minimize) vs PassRate (maximize) Pareto frontier.
 */
export function computeParetoFrontier<T extends ParetoCandidateLike>(
  candidates: T[],
): {
  frontier: T[];
  isPareto: boolean[];
} {
  const isPareto = candidates.map((a, idxA) => {
    for (let idxB = 0; idxB < candidates.length; idxB++) {
      if (idxA === idxB) continue;
      const b = candidates[idxB]!;
      const bDominatesA =
        b.passRate >= a.passRate - 1e-9 &&
        b.costPer1kRuns <= a.costPer1kRuns + 1e-9 &&
        (b.passRate > a.passRate + 1e-9 || b.costPer1kRuns < a.costPer1kRuns - 1e-9);
      if (bDominatesA) {
        return false;
      }
    }
    return true;
  });

  const frontier = candidates
    .filter((_, idx) => isPareto[idx])
    .sort((a, b) => a.costPer1kRuns - b.costPer1kRuns);

  return { frontier, isPareto };
}

export function computeMonthlyFinOps(
  candidateCostPer1k: number,
  baselineCostPer1k: number,
  monthlyRuns: number,
): FinOpsProjection {
  const scale = monthlyRuns / 1000;
  const baselineMonthlyUsd = baselineCostPer1k * scale;
  const candidateMonthlyUsd = candidateCostPer1k * scale;
  const monthlySavingsUsd = Math.max(0, baselineMonthlyUsd - candidateMonthlyUsd);
  const savingsPercent =
    baselineMonthlyUsd > 0
      ? (monthlySavingsUsd / baselineMonthlyUsd) * 100
      : 0;

  return {
    monthlyRuns,
    baselineMonthlyUsd: Number(baselineMonthlyUsd.toFixed(2)),
    candidateMonthlyUsd: Number(candidateMonthlyUsd.toFixed(2)),
    monthlySavingsUsd: Number(monthlySavingsUsd.toFixed(2)),
    annualSavingsUsd: Number((monthlySavingsUsd * 12).toFixed(2)),
    savingsPercent: Number(savingsPercent.toFixed(1)),
  };
}
