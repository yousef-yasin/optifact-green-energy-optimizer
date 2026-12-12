import type { Kpis, Plan } from "../data/types";

/** Baseline-vs-optimized metrics. `good` is the direction that counts as an improvement. */
export type CompareRow = { key: keyof Kpis; label: string; unit: string; get: (k: Kpis) => number; d?: number; good: "down" | "up"; abs?: boolean };
export const COMPARE_ROWS: CompareRow[] = [
  { key: "totalKwh", label: "Energy", unit: "kWh", get: (k) => k.totalKwh, good: "down" },
  { key: "costJod", label: "Electricity cost", unit: "JOD", get: (k) => k.costJod, good: "down", d: 1 },
  { key: "peakKwh", label: "Peak-band energy", unit: "kWh", get: (k) => k.peakKwh, good: "down" },
  { key: "peakSharePct", label: "Peak-band share", unit: "%", get: (k) => k.peakSharePct, good: "down", d: 1, abs: true },
  { key: "maxDemandKw", label: "Max hourly demand", unit: "kW", get: (k) => k.maxDemandKw, good: "down" },
  { key: "wasteKg", label: "Material waste", unit: "kg", get: (k) => k.wasteKg, good: "down" },
  { key: "changeovers", label: "Changeovers", unit: "", get: (k) => k.changeovers, good: "down" },
  { key: "ordersOnTime", label: "Orders on time", unit: "", get: (k) => k.ordersOnTime, good: "up" },
  { key: "intensityKwhPerKg", label: "Energy intensity", unit: "kWh/kg", get: (k) => k.intensityKwhPerKg, good: "down", d: 2 },
  { key: "makespanH", label: "Makespan", unit: "h", get: (k) => k.makespanH, good: "down", d: 1 },
];

export type TradeOff = { key: keyof Kpis; label: string; unit: string; baseline: number; optimized: number; d: number };

/**
 * Metrics the optimized plan makes worse than the baseline — the price paid for the gains.
 * Derived from the same rows as the comparison table, so nothing is hard-coded per plan.
 */
export function tradeOffs(plan: Plan, eps = 1e-6): TradeOff[] {
  return COMPARE_ROWS.flatMap((r) => {
    const b = r.get(plan.baseline.kpis), o = r.get(plan.optimized.kpis);
    const worse = r.good === "down" ? o - b > eps : b - o > eps;
    return worse ? [{ key: r.key, label: r.label, unit: r.unit, baseline: b, optimized: o, d: r.d ?? 0 }] : [];
  });
}

export type SolverQuality = "optimal" | "feasible_gap" | "feasible_unbounded";

/** How strong the solver's claim is. FEASIBLE is never presented as optimal. */
export function solverQuality(s: Plan["solver"]): SolverQuality {
  if (s.status === "OPTIMAL") return "optimal";
  return s.gapPct != null && s.bound != null ? "feasible_gap" : "feasible_unbounded";
}

/** English source strings (translated through `tr`); `{gap}` is filled by the caller. */
export const SOLVER_QUALITY_COPY: Record<SolverQuality, { title: string; body: string }> = {
  optimal: {
    title: "Proven optimal",
    body: "The solver proved that no schedule scores better on these objective weights.",
  },
  feasible_gap: {
    title: "Feasible — not proven optimal",
    body: "The solver found a valid schedule but stopped at its time limit before proving it is the best. The best possible schedule has an objective at most {gap}% lower than this one; a longer time limit or more workers may close the gap.",
  },
  feasible_unbounded: {
    title: "Feasible — optimality not assessed",
    body: "This plan satisfies the checks, but no proven lower bound is available, so how close it is to the best possible schedule is unknown.",
  },
};
