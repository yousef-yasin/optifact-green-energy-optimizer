// Regression tests against real backend output: artifacts/agent_demo_trace.json (28 operations) and datasets/demo_factory.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { api, type Mission, type Plan as ApiPlan } from "../../src/lib/api";
import { createApiService, toPlan, utcIso, type ApiClient } from "../../src/app/data/api/apiService";
import { COMPARE_ROWS, changeoverInsight, machineStateAt, molderInsight, planStatusSentence, rowLabel } from "../../src/app/lib/planInsights";
import { relTime, signed, signedPct } from "../../src/app/lib/format";
import { translate } from "../../src/app/i18n/core";
import { slotMinutesOf } from "../../src/lib/resultPresentation";
import { AR } from "../../src/app/i18n/ar";
import type { Downtime, Plan, Routing } from "../../src/app/data/types";

const repo = path.resolve(process.cwd(), "..");
const trace = JSON.parse(fs.readFileSync(path.join(repo, "artifacts", "agent_demo_trace.json"), "utf8")) as { mission: Mission; plan: ApiPlan };
const csv = (name: string) => {
  const [head, ...rows] = fs.readFileSync(path.join(repo, "datasets", "demo_factory", `${name}.csv`), "utf8").trim().split(/\r?\n/).map((l) => l.split(","));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
};
const downtimeRows = csv("downtimes").map((d) => ({ ...d, start_hour: Number(d.start_hour), end_hour: Number(d.end_hour) }));
const downtimes = downtimeRows.map((d) => ({ machineId: (d as never as { machine_id: string }).machine_id, start: d.start_hour, end: d.end_hour, kind: (d as never as Downtime).kind, description: (d as never as Downtime).description })) as Downtime[];
const routings = csv("routings").map((r) => ({ productId: r.product_id, machineId: r.machine_id, rate: Number(r.rate_units_per_hour), runKw: Number(r.run_kw), scrap: Number(r.scrap_rate) })) as Routing[];
const real = () => toPlan({ plan: trace.plan, baseline: null, decisions: [], execution: null }, trace.mission, 15);

test("schedule slots become hours: the last operation ends at the reported makespan", () => {
  const p = real();
  assert.equal(p.optimized.ops.length, 28);
  assert.equal(Math.max(...p.optimized.ops.map((o) => o.end)), trace.plan.kpis.makespan_hours);
  for (const o of p.optimized.ops) assert.ok(o.start >= 0 && o.end <= 72, `${o.opId} ${o.start}-${o.end}`);
});

test("per-machine load, including changeovers, adds up to the plant profile in every hour", () => {
  const p = real();
  assert.ok(p.optimized.changeovers.some((c) => c.kwh > 0));
  for (const h of p.optimized.hourly) {
    const sum = Object.values(h.byMachine).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - h.kw) < 0.01, `hour ${h.hour}: ${sum} vs ${h.kw}`);
  }
});

test("no planned operation overlaps a dataset downtime window on its machine", () => {
  for (const o of real().optimized.ops)
    for (const d of downtimes.filter((x) => x.machineId === o.machineId)) assert.ok(o.end <= d.start || o.start >= d.end, `${o.opId} overlaps ${d.start}-${d.end}`);
});

test("slot length comes from the mission's own dataset and is fetched once", async () => {
  const asked: string[] = [];
  const client = {
    ...api,
    mission: () => Promise.resolve({ ...trace.mission, dataset_id: "DS-snapshot", plans: [], active_plan_id: null, baseline_plan_id: null }),
    plan: () => Promise.resolve({ plan: trace.plan, baseline: null, decisions: [], execution: null }),
    dataset: (id: string) => { asked.push(id); return Promise.resolve({ info: { slot_minutes: 30 } } as never); },
  } as unknown as ApiClient;
  const svc = createApiService({ client });
  const p = await svc.getPlan("x"); await svc.getPlan("x");
  assert.equal(Math.max(...p.optimized.ops.map((o) => o.end)), trace.plan.kpis.makespan_hours * 2);
  assert.deepEqual(asked, ["DS-snapshot"]);
});

test("a dataset failure is reported, not hidden, and can be retried", async () => {
  let n = 0;
  const client = {
    ...api,
    mission: () => Promise.resolve(trace.mission), plan: () => Promise.resolve({ plan: trace.plan, baseline: null, decisions: [], execution: null }),
    dataset: () => (n++ ? Promise.resolve({ info: { slot_minutes: 15 } }) : Promise.reject(new Error("dataset down"))),
  } as unknown as ApiClient;
  const svc = createApiService({ client });
  await assert.rejects(svc.getPlan("x"), /dataset down/);
  assert.equal((await svc.getPlan("x")).optimized.ops.length, 28);
});

test("downtime: the dataset gives PK-01 four windows and drives the machine state", async () => {
  const empty = { machines: [], products: [], routings: [], orders: [], tariff: [], materials: [], info: {} };
  const client = { ...api, dataset: () => Promise.resolve({ ...empty, downtimes: downtimeRows }), agents: () => Promise.resolve([]) } as unknown as ApiClient;
  const ref = await createApiService({ client }).reference();
  assert.equal(ref.downtimes.length, 11);
  assert.deepEqual(ref.downtimes.filter((d) => d.machineId === "PK-01").map((d) => [d.start, d.end]), [[0, 6], [22, 30], [46, 54], [70, 72]]);
  assert.equal(machineStateAt(real(), ref.downtimes, "PK-01", 47).state, "UNSTAFFED");
  assert.equal(machineStateAt(real(), ref.downtimes, "IM-02", 33).state, "MAINTENANCE");
  const missing = ref.downtimes.map((d) => d.description).filter((d) => !(d in AR));
  assert.deepEqual(missing, []);
});

test("no view reads downtime from the mock dataset", () => {
  const dir = path.join(process.cwd(), "src", "app");
  for (const f of ["components/Gantt.tsx", "pages/Overview.tsx", "pages/Analytics.tsx"]) assert.doesNotMatch(fs.readFileSync(path.join(dir, f), "utf8"), /\b(DOWNTIMES|ROUTINGS)\b/, f);
});

test("naive backend timestamps are UTC: a plan created now reads 'just now' in any time zone", () => {
  assert.equal(utcIso("2026-12-11T13:30:06.092686"), "2026-12-11T13:30:06.092686Z");
  assert.equal(utcIso("2026-12-11T13:30:06Z"), "2026-12-11T13:30:06Z");
  assert.equal(utcIso("2026-12-11T13:30:06+03:00"), "2026-12-11T13:30:06+03:00");
  const now = new Date().toISOString().replace("Z", "");
  const at = { id: 1, action: "APPROVE", reviewer: "r", comment: "", modifications: null, resulting_plan_id: null, outcome: "", created_at: now };
  const p = toPlan({ plan: { ...trace.plan, created_at: now }, baseline: null, decisions: [at], execution: { created_at: now } as never }, trace.mission, 15);
  for (const t of [p.createdAt, p.decisions[0].at, p.executedAt!]) assert.equal(relTime(t), "just now");
});

test("only an executed plan is described as released", () => {
  assert.match(planStatusSentence("EXECUTED"), /, released \{when\}/);
  for (const s of ["PENDING_APPROVAL", "APPROVED", "REJECTED", "INVALID", "SUPERSEDED"] as const) {
    assert.match(planStatusSentence(s), /not released/); assert.doesNotMatch(planStatusSentence(s), /\{when\}/);
    assert.ok(planStatusSentence(s) in AR);
  }
});

test("insights follow the plan's figures", () => {
  const p = real();
  const withKpis = (servo: number, legacy: number, changeovers: number, purgeKg: number): Plan => ({
    ...p, baseline: { ...p.baseline, kpis: { ...p.baseline.kpis, changeovers: 9, purgeKg: 98 } },
    optimized: { ...p.optimized, kpis: { ...p.optimized.kpis, changeovers, purgeKg, machineKwh: { "IM-01": legacy, "IM-02": servo } } },
  });
  // saved plan PLN-9d6c37efbe: the legacy molder uses slightly more energy than the servo one
  const m = molderInsight(withKpis(2055.75, 2080.5, 6, 72), routings)!;
  assert.equal(m.servoLeads, false);
  assert.equal(m.servoRate.toFixed(1), "4.3"); assert.equal(m.legacyRate.toFixed(1), "7.6");
  assert.equal(molderInsight(withKpis(2500, 1000, 6, 72), routings)!.servoLeads, true);
  assert.deepEqual(changeoverInsight(withKpis(1, 1, 6, 72)), { improved: true, fewer: 3, purgeSavedKg: 26 });
  assert.equal(changeoverInsight(withKpis(1, 1, 11, 120))!.improved, false);
  assert.equal(changeoverInsight(withKpis(1, 1, 9, 98)), null);
});

test("max demand is one metric everywhere: the backend KPI over one scheduling slot, with its window named", () => {
  const p = real();
  assert.equal(p.optimized.kpis.maxDemandKw, trace.plan.kpis.max_demand_kw);
  assert.equal(p.optimized.kpis.demandWindowMin, 15);
  const row = COMPARE_ROWS.find((r) => r.key === "maxDemandKw")!;
  assert.equal(rowLabel(row, p.optimized.kpis, (k, v) => translate("en", k, v)), "Max 15-min demand");
  assert.equal(rowLabel(row, { ...p.optimized.kpis, demandWindowMin: 60 }, (k, v) => translate("en", k, v)), "Max 60-min demand");
  // an hourly mean can only be lower or equal, so the two must never share a label
  assert.ok(Math.max(...trace.plan.kpis.hourly_profile.map((h) => h.kwh)) <= trace.plan.kpis.max_demand_kw + 1e-9);
  assert.equal(slotMinutesOf(trace.plan.schedule.operations, trace.plan.kpis.makespan_hours), 15);
  assert.equal(slotMinutesOf(undefined, 70), null);
});

test("signed figures keep their sign in front inside Arabic text", () => {
  assert.equal(signedPct(-17.4), "\u2066−17.4%\u2069"); assert.equal(signedPct(3.4), "\u2066+3.4%\u2069"); assert.equal(signed(-9), "\u2066−9\u2069");
  for (const [k, v] of Object.entries(AR)) {
    if (/[−+]\{?\d*/.test(k) && /[−+](\{|\d)/.test(v)) assert.match(v, /\u2066[^\u2069]*[−+]/, k);
  }
});
