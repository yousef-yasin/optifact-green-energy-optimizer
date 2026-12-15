import { test } from "node:test";
import assert from "node:assert/strict";
import { api, type Mission } from "../../src/lib/api";
import { createApiService, type ApiClient } from "../../src/app/data/api/apiService";
import { createMockService, mockConfig } from "../../src/app/data/mock/mockService";
import { memoryKV } from "../../src/app/data/storage";
import { PRESETS } from "../../src/app/data/presets";
import { AR } from "../../src/app/i18n/ar";
import {
  MissionRunError, failureCopy, isMissionRunError, outcomeOf, solverStatusFromTrace, stagesFromTrace, stoppingStage, type MissionOutcome,
} from "../../src/app/data/pipeline";

const PIPELINE = [
  "Factory Intelligence Agent", "Data Quality Agent", "Energy Intelligence Agent", "Production Planning Agent",
  "Optimization Agent", "Independent Validation Agent", "Decision Explanation Agent", "Human Approval Controller",
];
const run = (seq: number, agent: string, status: string, summary: string, tool_calls: { tool: string; result?: unknown }[] = []) =>
  ({ id: seq, seq, agent, role: "", status, summary, error: null, output: null, started_at: null, finished_at: null, duration_ms: 1, tool_calls: tool_calls.map((c, i) => ({ seq: i, arguments: {}, status: "OK", duration_ms: 1, error: null, result: null, ...c })) });

/** Shape of the real trace of mission MSN-60ba59fa36 (CP-SAT UNKNOWN after 4.363 s, validation skipped). */
const NO_SOLUTION_TRACE = {
  pipeline: PIPELINE,
  runs: [
    run(1, PIPELINE[0], "COMPLETED", "6 machines, 14 orders, 8 products."),
    run(2, PIPELINE[1], "COMPLETED", "Data usable: 0 critical, 0 warning(s), quality score 100/100."),
    run(3, PIPELINE[2], "COMPLETED", "Highest tariff is 2.088x the lowest."),
    run(4, PIPELINE[3], "COMPLETED", "28 operations (14 orders x 2 stages)."),
    run(5, PIPELINE[4], "BLOCKED", "CP-SAT returned UNKNOWN (no solution) in 4.363 s. Conflicting constraints: n/a",
      [{ tool: "run_baseline_edd_heuristic" }, { tool: "solve_cpsat_model", result: { status: "UNKNOWN", has_solution: false, wall_time_s: 4.363 } }]),
    run(6, PIPELINE[6], "COMPLETED", "Infeasibility explained."),
    run(7, PIPELINE[7], "BLOCKED", "No validated plan exists; approval and execution are impossible."),
  ],
};
const REASON = "CP-SAT returned UNKNOWN after 4.363 s. No production plan is offered for approval because no feasible plan was found; infeasibility has not been established.";

test("stagesFromTrace: real states per agent; skipped validation is 'not_run', not failed", () => {
  const st = stagesFromTrace(NO_SOLUTION_TRACE);
  assert.deepEqual(st.map((s) => s.state), ["completed", "completed", "completed", "completed", "blocked", "not_run", "completed", "blocked"]);
  assert.equal(st.find((s) => s.name === "Independent Validation Agent")!.state, "not_run");
  assert.equal(st.filter((s) => s.state === "failed").length, 0);
  assert.equal(st.find((s) => s.name === "Data Quality Agent")!.state, "completed");
});

test("stoppingStage: the blocked Optimization agent, never a hardcoded first step", () => {
  assert.equal(stoppingStage(stagesFromTrace(NO_SOLUTION_TRACE))!.name, "Optimization Agent");
  const failed = { pipeline: PIPELINE, runs: [run(1, PIPELINE[0], "COMPLETED", "ok"), run(2, PIPELINE[1], "BLOCKED", "critical"), run(3, PIPELINE[2], "FAILED", "boom")] };
  assert.equal(stoppingStage(stagesFromTrace(failed))!.name, "Energy Intelligence Agent"); // failed beats blocked
  assert.equal(stoppingStage(stagesFromTrace({ pipeline: PIPELINE, runs: [] })), null);
});

test("solverStatusFromTrace reads the CP-SAT status from the solve tool call", () => {
  assert.equal(solverStatusFromTrace(NO_SOLUTION_TRACE), "UNKNOWN");
  assert.equal(solverStatusFromTrace({ pipeline: PIPELINE, runs: [run(1, PIPELINE[0], "COMPLETED", "")] }), null);
});

test("outcomeOf keeps NO_SOLUTION / INFEASIBLE / BLOCKED / FAILED distinct; anything else is UNKNOWN", () => {
  for (const s of ["NO_SOLUTION", "INFEASIBLE", "BLOCKED", "FAILED"]) assert.equal(outcomeOf(s), s);
  assert.equal(outcomeOf("AWAITING_APPROVAL"), "UNKNOWN");
  assert.equal(outcomeOf("SOMETHING_NEW"), "UNKNOWN");
});

test("failureCopy: distinct, honest messages; UNKNOWN solver status never claims infeasibility", () => {
  const cases: [MissionOutcome, string | null][] = [["NO_SOLUTION", "UNKNOWN"], ["NO_SOLUTION", null], ["INFEASIBLE", "INFEASIBLE"], ["BLOCKED", null], ["FAILED", null], ["UNKNOWN", null]];
  const titles = cases.map(([o, s]) => failureCopy(o, s).title);
  assert.equal(new Set(titles).size, titles.length);
  const unk = failureCopy("NO_SOLUTION", "UNKNOWN");
  assert.match(unk.title, /time limit/);
  assert.match(unk.body, /does not prove the scenario is infeasible/);
  assert.doesNotMatch(unk.title, /infeasible/i);
  assert.match(failureCopy("INFEASIBLE", "INFEASIBLE").title, /infeasible/);
  for (const t of titles) assert.notEqual(t, "Couldn’t load this view");
  // every message is translated
  const missing = cases.flatMap(([o, s]) => Object.values(failureCopy(o, s))).filter((k) => !(k in AR));
  assert.deepEqual(missing, []);
});

const mission: Mission = {
  id: "MSN-60ba59fa36", dataset_id: "demo-plastics-plant", name: "Balanced", status: "RUNNING", current_agent: null, error: null,
  config: { name: "Balanced", weights: { cost: 10, energy: 9, waste: 6, peak: 4 }, scenario: { demand_multiplier: 1, deadline_shift_hours: 0, enforce_material_constraints: true }, time_limit_s: 5, workers: 2 },
  created_by: "t", created_at: "2026-12-11T10:00:00", updated_at: "2026-12-11T10:00:00",
};
const cfg = { ...PRESETS[0], timeLimitS: 5, workers: 2 };

function client(traces: { status: string; error?: string | null; runs: unknown[] }[], plans: { id: string; kind: string }[] = [{ id: "PLN-B", kind: "BASELINE" }]) {
  let i = 0;
  return {
    ...api,
    createMission: () => Promise.resolve({ ...mission, status: "CREATED" }),
    trace: () => { const t = traces[Math.min(i++, traces.length - 1)]; return Promise.resolve({ mission: { ...mission, status: t.status, error: t.error ?? null }, pipeline: PIPELINE, runs: t.runs }); },
    mission: () => Promise.resolve({ ...mission, plans: plans.map((p) => ({ ...p, version: 1, status: "REFERENCE", parent_id: null, validation_passed: false })), active_plan_id: null, baseline_plan_id: "PLN-B" }),
    polls: () => i,
  } as unknown as ApiClient & { polls(): number };
}

test("adapter: NO_SOLUTION rejects with MissionRunError carrying outcome, solver status, backend reason and stages", async () => {
  const c = client([{ status: "CREATED", runs: [] }, { status: "RUNNING", runs: NO_SOLUTION_TRACE.runs.slice(0, 4) }, { status: "NO_SOLUTION", error: REASON, runs: NO_SOLUTION_TRACE.runs }]);
  const steps: string[][] = [];
  const svc = createApiService({ client: c, pollMs: 0, sleep: async () => {} });
  await assert.rejects(svc.runOptimization(cfg, "t", (_i, st) => st && steps.push(st.map((s) => s.state))), (e: unknown) => {
    assert.ok(isMissionRunError(e));
    assert.equal(e.outcome, "NO_SOLUTION"); assert.equal(e.solverStatus, "UNKNOWN"); assert.equal(e.reason, REASON);
    assert.equal(e.missionId, "MSN-60ba59fa36");
    assert.equal(stoppingStage(e.stages)!.name, "Optimization Agent");
    assert.equal(e.stages[5].state, "not_run");
    return true;
  });
  // CREATED is "in progress": the adapter kept polling instead of failing on the first trace
  assert.equal(c.polls(), 3);
  assert.ok(steps.length >= 2);
});

test("adapter: FAILED mission names the failed agent and the backend error", async () => {
  const runs = [run(1, PIPELINE[0], "COMPLETED", "ok"), { ...run(2, PIPELINE[1], "FAILED", "x"), error: "KeyError: 'tariff'" }];
  const c = client([{ status: "FAILED", error: "Data Quality Agent: KeyError: 'tariff'", runs }]);
  const svc = createApiService({ client: c, pollMs: 0, sleep: async () => {} });
  await assert.rejects(svc.runOptimization(cfg, "t"), (e: unknown) => {
    assert.ok(isMissionRunError(e));
    assert.equal(e.outcome, "FAILED"); assert.equal(e.solverStatus, null);
    assert.equal(stoppingStage(e.stages)!.name, "Data Quality Agent");
    assert.deepEqual(e.stages.slice(2).map((s) => s.state), Array(6).fill("not_run"));
    return true;
  });
});

test("adapter: INFEASIBLE stays distinct from NO_SOLUTION", async () => {
  const runs = [...NO_SOLUTION_TRACE.runs.slice(0, 4), run(5, PIPELINE[4], "BLOCKED", "proved infeasible", [{ tool: "solve_cpsat_model", result: { status: "INFEASIBLE" } }])];
  const svc = createApiService({ client: client([{ status: "INFEASIBLE", error: "CP-SAT proved the model INFEASIBLE.", runs }]), pollMs: 0, sleep: async () => {} });
  await assert.rejects(svc.runOptimization(cfg, "t"), (e: unknown) => isMissionRunError(e) && e.outcome === "INFEASIBLE" && e.solverStatus === "INFEASIBLE");
});

test("mock: simulated failure reports Data Quality as failed and later agents as not run", async () => {
  const prev = { ...mockConfig };
  mockConfig.latencyMs = 0; mockConfig.fail = true;
  try {
    const svc = createMockService({ kv: memoryKV(), random: () => 0.5 });
    await assert.rejects(svc.runOptimization(cfg, "t"), (e: unknown) => {
      assert.ok(e instanceof MissionRunError);
      assert.equal(e.outcome, "FAILED");
      assert.deepEqual(e.stages.map((s) => s.state), ["completed", "failed", ...Array(6).fill("not_run")]);
      return true;
    });
  } finally { Object.assign(mockConfig, prev); }
});

test("while a mission runs, agents without a run are waiting or starting — never 'not run'", () => {
  const done = NO_SOLUTION_TRACE.runs.slice(0, 4);
  const at = (runs: typeof done, currentAgent: string | null) => stagesFromTrace({ pipeline: PIPELINE, runs }, {}, { currentAgent }).map((s) => s.state);
  assert.deepEqual(at([], null), Array(8).fill("pending"));
  // the orchestrator has handed over, the solver's worker has not recorded its run yet
  assert.deepEqual(at(done, PIPELINE[4]).slice(3), ["completed", "running", "pending", "pending", "pending"]);
  // validation was skipped: later agents already started, so this one really did not run
  assert.deepEqual(at(NO_SOLUTION_TRACE.runs.slice(0, 5), PIPELINE[6]).slice(4), ["blocked", "not_run", "running", "pending"]);
  // after the mission ended nothing is waiting any more
  assert.deepEqual(stagesFromTrace({ pipeline: PIPELINE, runs: done }).map((s) => s.state).slice(4), Array(4).fill("not_run"));
});

test("adapter: reports an agent that starts, although no further agent has finished", async () => {
  const seen: string[] = [];
  const done = NO_SOLUTION_TRACE.runs.slice(0, 4);
  const c = client([{ status: "RUNNING", runs: done }, { status: "RUNNING", runs: [...done, run(5, PIPELINE[4], "RUNNING", "")] }, { status: "RUNNING", runs: [...done, run(5, PIPELINE[4], "RUNNING", "")] },
    { status: "NO_SOLUTION", error: REASON, runs: NO_SOLUTION_TRACE.runs }]);
  const svc = createApiService({ client: c, pollMs: 0, sleep: async () => {} });
  await assert.rejects(svc.runOptimization(cfg, "t", (_i, st) => st && seen.push(st[4].state)));
  assert.deepEqual(seen.slice(0, 2), ["pending", "running"]);
  assert.equal(seen.filter((s) => s === "running").length, 1, "unchanged polls are not re-reported");
  assert.ok(!seen.includes("not_run"));
});
