import { test } from "node:test";
import assert from "node:assert/strict";
import { api, ApiError, type Kpis, type Mission, type Plan as ApiPlan, type PlanDetail } from "../../src/lib/api";
import { createApiService, isNoDataError, toBackendWeights, type ApiClient } from "../../src/app/data/api/apiService";
import { resolveSource } from "../../src/app/data/service";
import { isMissionRunError } from "../../src/app/data/pipeline";

const kpis = (cost: number, kwh: number): Kpis => ({
  total_kwh: kwh, process_kwh: kwh, changeover_kwh: 0, electricity_cost_jod: cost, avg_price_jod_per_kwh: 0.1,
  peak_kwh: kwh / 4, shoulder_kwh: 0, off_peak_kwh: 0, peak_share_pct: 25, max_demand_kw: 100, waste_kg: 10, scrap_kg: 8, purge_kg: 2,
  good_output_kg: 1000, units_finished: 10, material_yield_pct: 99, energy_intensity_kwh_per_kg: 0.5, energy_intensity_kwh_per_1000_units: 1,
  changeover_count: 1, changeover_hours: 1, makespan_hours: 2, late_orders: [], orders_on_time: 1, orders_total: 1,
  machine_kwh: { "IM-01": kwh }, machine_utilization_pct: { "IM-01": 50 }, horizon_hours: 2, co2e: null, co2e_status: "n/a",
  hourly_profile: [{ hour: 0, kwh: 40, band: "OFF_PEAK", price: 0.08, cost_jod: 3.2 }, { hour: 1, kwh: 60, band: "PEAK", price: 0.2, cost_jod: 12 }],
});
const plan = (id: string, kind: ApiPlan["kind"], status: string, cost: number): ApiPlan => ({
  id, mission_id: "MSN-1", kind, version: 1, parent_id: null, status, assignment: {},
  schedule: { operations: [{ op_id: "SO-1/FORM", order_id: "SO-1", product_id: "P1", stage: "FORMING", machine_id: "IM-01", start: 0, end: 8, duration: 8, quantity: 100, run_kw: 50, kwh: 100, scrap_kg: 1, due: 40, release: 0 }], changeovers: [] },
  kpis: kpis(cost, 100), validation: { passed: true, summary: "ok", checks: [{ id: "cap", name: "Capacity", passed: true, checked: 3, violations: [], violation_count: 0 }] },
  solver: { engine: "OR-Tools CP-SAT", status: "OPTIMAL", has_solution: true, objective_value: 1, best_bound: 1, gap_pct: 0, wall_time_s: 1.5, build_time_s: 0.1, time_limit_s: 30, workers: 8, num_variables: 1, num_constraints: 1, num_branches: 42, hint_used: false },
  explanation: { text: "Shifted load off peak.\nSaved 10 JOD.", source: "llm", model: "qwen3:4b", comparison: null, changes: [] }, created_at: "2026-12-11T10:00:00",
});
const mission: Mission = {
  id: "MSN-1", dataset_id: "demo-plastics-plant", name: "Balanced", status: "AWAITING_APPROVAL", current_agent: null, error: null,
  config: { name: "Balanced", weights: { cost: 10, energy: 5, waste: 5, peak: 0 }, scenario: { demand_multiplier: 1, deadline_shift_hours: 0, enforce_material_constraints: true }, time_limit_s: 30, workers: 8 },
  created_by: "planner", created_at: "2026-12-11T10:00:00", updated_at: "2026-12-11T10:00:00",
};
const detail: PlanDetail = { plan: plan("PLN-2", "OPTIMIZED", "PENDING_APPROVAL", 90), baseline: plan("PLN-1", "BASELINE", "BASELINE", 100), decisions: [], execution: null };

function fakeClient(over: Partial<ApiClient> = {}): ApiClient & { calls: string[] } {
  const calls: string[] = [];
  const rec = <T,>(name: string, v: T) => (..._a: unknown[]) => { calls.push(name); return Promise.resolve(v); };
  return {
    ...api,
    overview: rec("overview", { latest_plan: { mission_id: "MSN-1", plan_id: "PLN-2" } } as never),
    missions: rec("missions", [mission]),
    mission: rec("mission", { ...mission, plans: [{ id: "PLN-1", kind: "BASELINE", version: 1, status: "BASELINE", parent_id: null, validation_passed: true }, { id: "PLN-2", kind: "OPTIMIZED", version: 1, status: "PENDING_APPROVAL", parent_id: "PLN-1", validation_passed: true }], active_plan_id: "PLN-2", baseline_plan_id: "PLN-1" }),
    plan: rec("plan", detail),
    dataset: rec("dataset", { info: { slot_minutes: 15 } } as never),
    audit: rec("audit", [{ id: 7, ts: "2026-12-11T10:00:00", actor: "planner", event: "MISSION_CREATED", entity_type: "mission", entity_id: "MSN-1", details: { name: "Balanced" } }]),
    ...over,
    calls,
  } as ApiClient & { calls: string[] };
}

test("resolveSource: api / mock / default / unknown", () => {
  assert.equal(resolveSource("api"), "api");
  assert.equal(resolveSource(" API "), "api");
  assert.equal(resolveSource("mock"), "mock");
  assert.equal(resolveSource(undefined), "mock");
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(resolveSource("prod"), "mock"); } finally { console.warn = warn; }
});

test("toBackendWeights converts UI shares to integer 0-10 priorities", () => {
  assert.deepEqual(toBackendWeights({ cost: 0.7, energy: 0.1, waste: 0.1, peak: 0.1 }), { cost: 10, energy: 1, waste: 1, peak: 1 });
  assert.deepEqual(toBackendWeights({ cost: 0, energy: 0, waste: 0, peak: 0 }), { cost: 5, energy: 5, waste: 5, peak: 3 });
});

test("getPlan maps backend plan + baseline into the UI view-model", async () => {
  const svc = createApiService({ client: fakeClient() });
  assert.equal(svc.source, "api");
  assert.equal(svc.persistence(), null);
  const p = await svc.getPlan("PLN-2");
  assert.equal(p.id, "PLN-2"); assert.equal(p.status, "PENDING_APPROVAL"); assert.equal(p.createdBy, "planner");
  assert.equal(p.optimized.kpis.costJod, 90); assert.equal(p.baseline.kpis.costJod, 100);
  assert.equal(p.optimized.hourly.length, 2); assert.equal(p.optimized.hourly[1].band, "PEAK");
  assert.equal(p.optimized.hourly[0].byMachine["IM-01"], 50);
  assert.equal(p.solver.status, "OPTIMAL"); assert.equal(p.solver.branches, 42);
  assert.equal(p.solver.objective, 1); assert.equal(p.solver.bound, 1); assert.equal(p.solver.gapPct, 0);
  assert.deepEqual(p.explanation.slice(0, 2), ["Shifted load off peak.", "Saved 10 JOD."]);
  assert.ok(Math.abs(p.scenario.weights.cost - 0.5) < 1e-9);
  assert.equal(p.validation[0].passed, true);
});

test("listPlans excludes baselines and computes savings", async () => {
  const svc = createApiService({ client: fakeClient() });
  const list = await svc.listPlans();
  assert.equal(list.length, 1); assert.equal(list[0].id, "PLN-2");
  assert.equal(list[0].savingsJod, 10); assert.ok(Math.abs(list[0].savingsPct - 10) < 1e-9);
});

test("API errors propagate — never replaced with mock data", async () => {
  const svc = createApiService({ client: fakeClient({ plan: () => Promise.reject(new ApiError(404, "plan not found")) }) });
  await assert.rejects(svc.getPlan("PLN-X"), (e: unknown) => e instanceof ApiError && e.status === 404 && /plan not found/.test(e.message));
  const down = createApiService({ client: fakeClient({ overview: () => Promise.reject(new TypeError("Failed to fetch")) }) });
  await assert.rejects(down.activePlan(), /Failed to fetch/);
});

test("activePlan with no plans raises an empty-state NoDataError", async () => {
  const svc = createApiService({ client: fakeClient({ overview: () => Promise.resolve({ latest_plan: null } as never), missions: () => Promise.resolve([]) }) });
  await assert.rejects(svc.activePlan(), (e: unknown) => isNoDataError(e));
});

test("runOptimization posts a mission, polls the trace, reports steps and returns the plan", async () => {
  let polls = 0;
  const posted: unknown[] = [];
  const steps: number[] = [];
  const client = fakeClient({
    createMission: (cfg) => { posted.push(cfg); return Promise.resolve({ ...mission, status: "RUNNING" }); },
    trace: () => {
      polls++;
      const runs = Array.from({ length: Math.min(8, polls * 4) }, (_, i) => ({ id: i, seq: i, agent: `A${i}`, role: "", status: "SUCCEEDED", summary: null, error: null, output: null, started_at: null, finished_at: null, duration_ms: 1, tool_calls: [] }));
      return Promise.resolve({ mission: { ...mission, status: polls >= 2 ? "AWAITING_APPROVAL" : "RUNNING" }, pipeline: Array.from({ length: 8 }, (_, i) => `A${i}`), runs });
    },
  });
  const svc = createApiService({ client, pollMs: 0, sleep: async () => {} });
  const p = await svc.runOptimization({ name: "Cost first", weights: { cost: 0.7, energy: 0.1, waste: 0.1, peak: 0.1 }, demandMultiplier: 1, deadlineShiftH: 0, enforceMaterials: true, timeLimitS: 30, workers: 8 }, "R. Khalil", (i) => steps.push(i));
  assert.equal(p.id, "PLN-2");
  assert.equal(polls, 2);
  assert.deepEqual(steps, [4, 8, 8]);
  const body = posted[0] as Record<string, unknown>;
  assert.equal(body.created_by, "R. Khalil");
  assert.deepEqual(body.weights, { cost: 10, energy: 1, waste: 1, peak: 1 });
  assert.deepEqual(body.scenario, { demand_multiplier: 1, deadline_shift_hours: 0, enforce_material_constraints: true });
});

test("runOptimization surfaces a failed mission as an error", async () => {
  const client = fakeClient({
    createMission: () => Promise.resolve({ ...mission, status: "RUNNING" }),
    trace: () => Promise.resolve({ mission: { ...mission, status: "FAILED", error: "Data Quality Agent: missing tariff" }, pipeline: [], runs: [] }),
    mission: () => Promise.resolve({ ...mission, status: "FAILED", plans: [], active_plan_id: null, baseline_plan_id: null }),
  });
  const svc = createApiService({ client, pollMs: 0, sleep: async () => {} });
  await assert.rejects(svc.runOptimization({ name: "x", weights: { cost: 1, energy: 0, waste: 0, peak: 0 }, demandMultiplier: 1, deadlineShiftH: 0, enforceMaterials: true, timeLimitS: 5, workers: 1 }, "a"), (e: unknown) => isMissionRunError(e) && e.outcome === "FAILED" && e.reason === "Data Quality Agent: missing tariff");
});

test("decide MODIFY sends backend modification shape and loads the new plan", async () => {
  let sent: Record<string, unknown> | null = null;
  const loaded: string[] = [];
  const client = fakeClient({
    decide: (_id, body) => { sent = body as Record<string, unknown>; return Promise.resolve({ new_plan_id: "PLN-3" }); },
    plan: (id) => { loaded.push(id); return Promise.resolve(detail); },
  });
  const svc = createApiService({ client });
  await svc.decide("PLN-2", { action: "MODIFY", reviewer: "R", comment: "move", modification: { opId: "SO-1/FORM", machineId: "IM-02", startHour: 4 } });
  assert.deepEqual(sent!.modifications, [{ op_id: "SO-1/FORM", machine_id: "IM-02", start_hour: 4 }]);
  assert.deepEqual(loaded, ["PLN-3"]);
});

test("audit maps backend records", async () => {
  const svc = createApiService({ client: fakeClient() });
  const a = await svc.audit();
  assert.deepEqual(a[0], { id: "7", ts: "2026-12-11T10:00:00Z", actor: "planner", event: "MISSION_CREATED", entity: "MSN-1", detail: "Balanced" });
});

test("api client req(): real fetch path throws ApiError with backend detail", async () => {
  const orig = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = (async (url: string) => { seen.push(url); return new Response(JSON.stringify({ detail: "another mission is already running" }), { status: 409, statusText: "Conflict" }); }) as typeof fetch;
  try {
    await assert.rejects(api.missions(), (e: unknown) => e instanceof ApiError && e.status === 409 && e.message === "another mission is already running");
    assert.deepEqual(seen, ["/api/missions"]);
  } finally { globalThis.fetch = orig; }
});
