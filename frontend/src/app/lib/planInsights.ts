import type { Downtime, Kpis, MachineState, Plan, Routing } from "../data/types";
import { tr } from "../i18n/core";

/** Baseline-vs-optimized metrics. `good` is the direction that counts as an improvement. */
export type CompareRow = { key: keyof Kpis; label: string; unit: string; get: (k: Kpis) => number; d?: number; good: "down" | "up"; abs?: boolean };
export const COMPARE_ROWS: CompareRow[] = [
  { key: "totalKwh", label: "Energy", unit: "kWh", get: (k) => k.totalKwh, good: "down" },
  { key: "costJod", label: "Electricity cost", unit: "JOD", get: (k) => k.costJod, good: "down", d: 1 },
  { key: "peakKwh", label: "Peak-band energy", unit: "kWh", get: (k) => k.peakKwh, good: "down" },
  { key: "peakSharePct", label: "Peak-band share", unit: "%", get: (k) => k.peakSharePct, good: "down", d: 1, abs: true },
  { key: "maxDemandKw", label: "Max demand", unit: "kW", get: (k) => k.maxDemandKw, good: "down" },
  { key: "wasteKg", label: "Material waste", unit: "kg", get: (k) => k.wasteKg, good: "down" },
  { key: "changeovers", label: "Changeovers", unit: "", get: (k) => k.changeovers, good: "down" },
  { key: "ordersOnTime", label: "Orders on time", unit: "", get: (k) => k.ordersOnTime, good: "up" },
  { key: "intensityKwhPerKg", label: "Energy intensity", unit: "kWh/kg", get: (k) => k.intensityKwhPerKg, good: "down", d: 2 },
  { key: "makespanH", label: "Makespan", unit: "h", get: (k) => k.makespanH, good: "down", d: 1 },
];

/** Translated row label; demand also names its averaging window, because 15-minute and hourly peaks are different figures. */
export const rowLabel = (r: { key: keyof Kpis; label: string }, k: Kpis, t: typeof tr = tr): string =>
  r.key === "maxDemandKw" ? t("Max {n}-min demand", { n: k.demandWindowMin }) : t(r.label);

/** Whether a metric got better or worse than the baseline, given which direction counts as an improvement. */
export function changeOf(good: "down" | "up", baseline: number, optimized: number, eps = 1e-6): "improved" | "worsened" | "same" {
  const d = optimized - baseline;
  return Math.abs(d) <= eps ? "same" : (d < 0) === (good === "down") ? "improved" : "worsened";
}

export type TradeOff = { key: keyof Kpis; label: string; unit: string; baseline: number; optimized: number; d: number };

/**
 * Metrics the optimized plan makes worse than the baseline — the price paid for the gains.
 * Derived from the same rows as the comparison table, so nothing is hard-coded per plan.
 */
export function tradeOffs(plan: Plan, eps = 1e-6): TradeOff[] {
  return COMPARE_ROWS.flatMap((r) => {
    const b = r.get(plan.baseline.kpis), o = r.get(plan.optimized.kpis);
    return changeOf(r.good, b, o, eps) === "worsened" ? [{ key: r.key, label: r.label, unit: r.unit, baseline: b, optimized: o, d: r.d ?? 0 }] : [];
  });
}

export type SolverQuality = "not_run" | "optimal" | "feasible_gap" | "feasible_unbounded";

/** How strong the solver's claim is. FEASIBLE is never presented as optimal. */
export function solverQuality(s: Plan["solver"]): SolverQuality {
  if (s.status === "NOT_RUN") return "not_run";
  if (s.status === "OPTIMAL") return "optimal";
  return s.gapPct != null && s.bound != null ? "feasible_gap" : "feasible_unbounded";
}

/** English source strings (translated through `tr`); `{gap}` is filled by the caller. */
export const SOLVER_QUALITY_COPY: Record<SolverQuality, { title: string; body: string }> = {
  not_run: {
    title: "Edited by a reviewer — no solver result",
    body: "This version was changed by hand, so the original solver figures do not apply to it. Rely on the validation checks and the comparison with the baseline.",
  },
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

/** What a machine is doing at `hour` (hours from horizon start) according to the plan and the dataset's downtime windows. */
export function machineStateAt(plan: Plan, downtimes: Downtime[], id: string, hour: number): { state: MachineState; product: string | null } {
  const dt = downtimes.find((d) => d.machineId === id && hour >= d.start && hour < d.end);
  if (dt) return { state: dt.kind === "MAINTENANCE" ? "MAINTENANCE" : "UNSTAFFED", product: null };
  if (plan.optimized.changeovers.some((c) => c.machineId === id && hour >= c.start && hour < c.end)) return { state: "CHANGEOVER", product: null };
  const op = plan.optimized.ops.find((o) => o.machineId === id && hour >= o.start && hour < o.end);
  return op ? { state: "RUNNING", product: op.productId } : { state: "IDLE", product: null };
}

/** Plan-status sentence for the Overview: only an executed plan is ever called released. */
export function planStatusSentence(status: Plan["status"]): string {
  switch (status) {
    case "EXECUTED": return "{name} scenario, released {when}.";
    case "APPROVED": return "{name} scenario, approved but not released yet.";
    case "PENDING_APPROVAL": return "{name} scenario, awaiting approval and not released.";
    default: return "{name} scenario, not released.";
  }
}

const kwhPer1000 = (routings: Routing[], product: string, machine: string) => {
  const r = routings.find((x) => x.productId === product && x.machineId === machine);
  return r ? (r.runKw / r.rate) * 1000 : null;
};

/** Servo (IM-02) vs legacy (IM-01) molder: the headline follows the plan's own energy split. */
export function molderInsight(plan: Plan, routings: Routing[]) {
  const servo = plan.optimized.kpis.machineKwh["IM-02"], legacy = plan.optimized.kpis.machineKwh["IM-01"];
  const servoRate = kwhPer1000(routings, "CAP-28-WHT", "IM-02"), legacyRate = kwhPer1000(routings, "CAP-28-WHT", "IM-01");
  if (servo === undefined || legacy === undefined || servoRate === null || legacyRate === null) return null;
  return { servoLeads: servo > legacy, servo, legacy, servoRate, legacyRate };
}

/** Changeover/purge change vs baseline; null when neither moved. `improved` only if neither got worse. */
export function changeoverInsight(plan: Plan) {
  const b = plan.baseline.kpis, o = plan.optimized.kpis;
  const fewer = b.changeovers - o.changeovers, purgeSavedKg = b.purgeKg - o.purgeKg;
  if (fewer === 0 && Math.abs(purgeSavedKg) < 0.5) return null;
  return { improved: fewer >= 0 && purgeSavedKg >= 0, fewer, purgeSavedKg };
}
