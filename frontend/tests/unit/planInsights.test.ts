import { test } from "node:test";
import { toCsv } from "../../src/app/lib/csv";
import assert from "node:assert/strict";
import type { Kpis as ApiKpis, Mission, Plan as ApiPlan, PlanDetail } from "../../src/lib/api";
import { toPlan } from "../../src/app/data/api/apiService";
import { COMPARE_ROWS, SOLVER_QUALITY_COPY, solverQuality, tradeOffs } from "../../src/app/lib/planInsights";
import { translate } from "../../src/app/i18n/core";
import { AR } from "../../src/app/i18n/ar";

/** Real figures of plan PLN-9d6c37efbe (mission MSN-c4f3e8c551, CP-SAT FEASIBLE, 30 s, 2 workers) and its baseline PLN-ac55f367d7. */
const REAL = {
  baseline: { total_kwh: 9689.25, electricity_cost_jod: 926.964, peak_kwh: 1694.5, peak_share_pct: 17.49, max_demand_kw: 268, waste_kg: 218.622, scrap_kg: 120.622, purge_kg: 98, changeover_count: 9, orders_on_time: 14, orders_total: 14, makespan_hours: 61, energy_intensity_kwh_per_kg: 2.1551 },
  optimized: { total_kwh: 9108.5, electricity_cost_jod: 765.835, peak_kwh: 475.5, peak_share_pct: 5.22, max_demand_kw: 277, waste_kg: 187.029, scrap_kg: 115.029, purge_kg: 72, changeover_count: 6, orders_on_time: 14, orders_total: 14, makespan_hours: 70, energy_intensity_kwh_per_kg: 2.0259 },
  solver: { engine: "Google OR-Tools CP-SAT", status: "FEASIBLE", has_solution: true, objective_value: 17182452, best_bound: 11755640, gap_pct: 31.583, wall_time_s: 30.031, build_time_s: 0.103, time_limit_s: 30, workers: 2, num_variables: 806, num_constraints: 995, num_branches: 136071, hint_used: true },
};
const CHECKS = [
  "Every operation scheduled exactly once", "Machine eligibility (routing exists, correct stage)", "Release times and planning horizon",
  "Delivery deadlines met", "Forming -> finishing precedence incl. transfer lag", "No overlapping jobs / changeovers on any machine",
  "Maintenance windows and unstaffed periods respected", "Material inventory and delivery timing", "Order quantities fully produced through both stages",
  "Process kWh independently recomputed from routing table", "Solver objective reproduced from schedule", "Solver status claim consistent with bound",
];

const kpis = (k: typeof REAL.baseline) => ({
  process_kwh: 0, changeover_kwh: 0, avg_price_jod_per_kwh: 0, shoulder_kwh: 0, off_peak_kwh: 0, good_output_kg: 0, units_finished: 0,
  material_yield_pct: 0, energy_intensity_kwh_per_1000_units: 0, changeover_hours: 0, late_orders: [], machine_kwh: {}, machine_utilization_pct: {},
  horizon_hours: 72, co2e: null, co2e_status: "n/a", hourly_profile: [], ...k,
}) as unknown as ApiKpis;
const apiPlan = (id: string, kind: ApiPlan["kind"], status: string, k: typeof REAL.baseline, solver: ApiPlan["solver"]): ApiPlan => ({
  id, mission_id: "MSN-c4f3e8c551", kind, version: 1, parent_id: null, status, assignment: {}, schedule: { operations: [], changeovers: [] },
  kpis: kpis(k), validation: { passed: true, summary: "12/12 checks passed", checks: CHECKS.map((name, i) => ({ id: `C${i + 1}`, name, passed: true, checked: 28, violations: [], violation_count: 0 })) },
  solver, explanation: { text: "CP-SAT found a FEASIBLE plan within 31.583% of its proven lower bound (not proven optimal) in 30.031 s.", source: "deterministic", model: null, comparison: null, changes: [] },
  created_at: "2026-12-11T10:00:00",
});
const mission = { id: "MSN-c4f3e8c551", dataset_id: "demo-plastics-plant", name: "Balanced", status: "AWAITING_APPROVAL", current_agent: null, error: null,
  config: { name: "Balanced", weights: { cost: 10, energy: 9, waste: 6, peak: 4 }, scenario: { demand_multiplier: 1, deadline_shift_hours: 0, enforce_material_constraints: true }, time_limit_s: 30, workers: 2 },
  created_by: "verification-retry-30s", created_at: "2026-12-11T10:00:00", updated_at: "2026-12-11T10:00:00" } as Mission;
const detail = (solver: ApiPlan["solver"] = REAL.solver as ApiPlan["solver"]): PlanDetail => ({
  plan: apiPlan("PLN-9d6c37efbe", "OPTIMIZED", "PENDING_APPROVAL", REAL.optimized, solver),
  baseline: apiPlan("PLN-ac55f367d7", "BASELINE", "REFERENCE", REAL.baseline, null), decisions: [], execution: null,
});

test("adapter maps objective, best bound, gap and branches from the real CP-SAT result", () => {
  const p = toPlan(detail(), mission, 15);
  assert.equal(p.solver.status, "FEASIBLE");
  assert.equal(p.solver.objective, 17182452);
  assert.equal(p.solver.bound, 11755640);
  assert.equal(p.solver.gapPct, 31.583);
  assert.equal(p.solver.branches, 136071);
  assert.equal(p.solver.wallTimeS, 30.031);
  assert.ok(!("candidates" in p.solver), "the misleading 'candidates' field is gone");
});

test("reviewer-modified plans (no solver run) carry no bound, gap or branches", () => {
  const edited = detail(); edited.plan.kind = "MODIFIED"; // the backend copies the parent's solver record onto it
  const p = toPlan(edited, mission, 15);
  assert.deepEqual([p.solver.objective, p.solver.bound, p.solver.gapPct, p.solver.branches], [null, null, null, null]);
  assert.equal(p.solver.status, "NOT_RUN");
  assert.equal(solverQuality(p.solver), "not_run");
  edited.plan.solver = { ...edited.plan.solver!, status: "OPTIMAL", gap_pct: 0 };
  assert.equal(solverQuality(toPlan(edited, mission, 15).solver), "not_run", "never inherits 'proven optimal'");
});

test("FEASIBLE is never presented as optimal; the gap is surfaced", () => {
  const p = toPlan(detail(), mission, 15);
  const q = solverQuality(p.solver);
  assert.equal(q, "feasible_gap");
  assert.match(SOLVER_QUALITY_COPY[q].title, /not proven optimal/);
  assert.match(SOLVER_QUALITY_COPY[q].body, /\{gap\}%/);
  assert.doesNotMatch(SOLVER_QUALITY_COPY.feasible_gap.title + SOLVER_QUALITY_COPY.feasible_unbounded.title, /^Proven optimal|optimal plan/);
  assert.equal(solverQuality({ ...p.solver, status: "OPTIMAL" }), "optimal");
});

test("trade-offs: exactly max 15-min demand 268→277 kW and makespan 61→70 h for the real plan", () => {
  const t = tradeOffs(toPlan(detail(), mission, 15));
  assert.deepEqual(t.map((x) => [x.key, x.baseline, x.optimized, x.unit]), [["maxDemandKw", 268, 277, "kW"], ["makespanH", 61, 70, "h"]]);
});

test("trade-offs: none when every metric improves or holds; 'up' metrics count drops as worse", () => {
  const same = toPlan(detail(), mission, 15);
  assert.deepEqual(tradeOffs({ ...same, optimized: same.baseline }), []);
  const fewerOnTime = { ...same, optimized: { ...same.optimized, kpis: { ...same.optimized.kpis, ordersOnTime: 13, maxDemandKw: 268, makespanH: 61 } } };
  assert.deepEqual(tradeOffs(fewerOnTime).map((x) => x.key), ["ordersOnTime"]);
  assert.equal(new Set(COMPARE_ROWS.map((r) => r.key)).size, COMPARE_ROWS.length);
});

test("Arabic: every backend validation check name (C1–C12) is translated, including C10–C12", () => {
  const missing = CHECKS.filter((n) => !(n in AR));
  assert.deepEqual(missing, []);
  for (const n of CHECKS.slice(9)) assert.notEqual(translate("ar", n), n);
});

test("Arabic: solver-result and trade-off copy is translated and keeps the {gap} placeholder", () => {
  for (const c of Object.values(SOLVER_QUALITY_COPY)) { assert.ok(c.title in AR, c.title); assert.ok(c.body in AR, c.body); }
  assert.match(translate("ar", SOLVER_QUALITY_COPY.feasible_gap.body, { gap: "31.6" }), /31\.6%/);
  for (const k of ["Objective value", "Best proven lower bound", "Optimality gap", "Branches", "Trade-offs to review"]) assert.ok(k in AR, k);
  assert.ok(!("{n} candidates evaluated" in AR), "old 'candidates evaluated' wording removed");
});

test("CSV export: quoting, and user text can never become a spreadsheet formula", () => {
  assert.equal(toCsv([["a,b", 'say "x"', 5], ["-12.30", "+4.5", "—"]]), '"a,b","say ""x""",5\n-12.30,+4.5,—');
  assert.equal(toCsv([["=1+1", "@SUM(A1)", "-cmd", '=HYPERLINK("u","t")']]), `'=1+1,'@SUM(A1),'-cmd,"'=HYPERLINK(""u"",""t"")"`);
});

test("a narrative written without the language model says why", () => {
  const src = (over: object) => toPlan({ ...detail(), plan: { ...detail().plan, explanation: { ...detail().plan.explanation!, ...over } } }, mission, 15).explanation.at(-1);
  assert.equal(src({ source: "llm", model: "llama3.2:3b", llm_detail: "Ollama selected exact verified sentences." }), "Narrative source: llm (llama3.2:3b).");
  assert.equal(src({ source: "deterministic", model: null, llm_detail: "Ollama reachable but model 'x' not pulled" }), "Narrative source: deterministic — Ollama reachable but model 'x' not pulled.");
  assert.equal(src({ source: "deterministic", model: null, llm_detail: undefined }), "Narrative source: deterministic.");
});
