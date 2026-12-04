import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { memoryKV } from "../../src/app/data/storage";
import { STORE_KEY, STORE_VERSION, createMockService, mockConfig } from "../../src/app/data/mock/mockService";
import { PRESETS } from "../../src/app/data/presets";

beforeEach(() => { mockConfig.latencyMs = 0; mockConfig.fail = false; });
const svc = (kv = memoryKV()) => ({ kv, s: createMockService({ kv, persistent: true }) });

test("first boot seeds synthetic plans and persists them", async () => {
  const { kv, s } = svc();
  assert.equal(s.persistence()!.status, "empty");
  const plans = await s.listPlans();
  assert.equal(plans.length, 4);
  assert.equal(plans.filter((p) => p.status === "PENDING_APPROVAL").length, 2);
  const env = JSON.parse(kv.getItem(STORE_KEY)!);
  assert.equal(env.v, STORE_VERSION);
  assert.equal(env.data.plans.length, 4);
});

test("scenarios, decisions and releases survive a reload", async () => {
  const { kv, s } = svc();
  const run = await s.runOptimization({ ...PRESETS[0], name: "Persist me" }, "tester");
  const [pending] = (await s.listPlans()).filter((p) => p.status === "PENDING_APPROVAL" && p.id !== run.id);
  await s.decide(pending.id, { action: "REJECT", reviewer: "QA", comment: "not today" });
  await s.decide(run.id, { action: "APPROVE", reviewer: "QA", comment: "" });
  await s.execute(run.id, "QA");

  const again = createMockService({ kv, persistent: true });
  assert.equal(again.persistence()!.status, "restored");
  const byId = new Map((await again.listPlans()).map((p) => [p.id, p]));
  assert.equal(byId.get(run.id)?.status, "EXECUTED");
  assert.equal(byId.get(run.id)?.scenario.name, "Persist me");
  assert.equal(byId.get(pending.id)?.status, "REJECTED");
  assert.equal((await again.activePlan()).id, run.id);
  const audit = await again.audit();
  assert.ok(audit.some((e) => e.event === "PLAN_REJECTED" && e.detail === "not today"));
  // rebuilt KPIs match what was computed before the reload
  const before = await s.getPlan(run.id), after = await again.getPlan(run.id);
  assert.equal(after.optimized.kpis.costJod.toFixed(6), before.optimized.kpis.costJod.toFixed(6));
  assert.equal(after.baseline.kpis.totalKwh.toFixed(6), before.baseline.kpis.totalKwh.toFixed(6));
  // ids keep increasing after reload
  const next = await again.runOptimization(PRESETS[3], "tester");
  assert.ok(Number(next.id.slice(4)) > Number(run.id.slice(4)));
});

test("corrupted store is replaced by the seed and reported", async () => {
  const kv = memoryKV();
  kv.setItem(STORE_KEY, "{]");
  const s = createMockService({ kv, persistent: true });
  assert.equal(s.persistence()!.status, "reset-corrupt");
  assert.equal((await s.listPlans()).length, 4);
  assert.equal(JSON.parse(kv.getItem(STORE_KEY)!).v, STORE_VERSION); // healed on disk
});

test("structurally invalid plans (tampered data) are rejected as a whole", () => {
  const { kv } = svc();
  const env = JSON.parse(kv.getItem(STORE_KEY)!);
  env.data.plans[0].ops[0].machineId = "XX-99";
  kv.setItem(STORE_KEY, JSON.stringify(env));
  assert.equal(createMockService({ kv, persistent: true }).persistence()!.status, "reset-corrupt");
});

test("store from a newer app version is not trusted", () => {
  const { kv } = svc();
  const env = JSON.parse(kv.getItem(STORE_KEY)!);
  kv.setItem(STORE_KEY, JSON.stringify({ ...env, v: STORE_VERSION + 1 }));
  assert.equal(createMockService({ kv, persistent: true }).persistence()!.status, "reset-version");
});

test("resetDemo restores the original synthetic scenarios", async () => {
  const { kv, s } = svc();
  await s.runOptimization(PRESETS[1], "tester");
  assert.equal((await s.listPlans()).length, 5);
  await s.resetDemo();
  assert.equal((await s.listPlans()).length, 4);
  assert.equal(createMockService({ kv, persistent: true }).snapshot().plans.length, 4);
});

test("quota errors keep the app working and report the failure", async () => {
  const kv = memoryKV();
  let full = false;
  const tight = { ...kv, setItem: (k: string, v: string) => { if (full) { const e = new Error("quota"); e.name = "QuotaExceededError"; throw e; } kv.setItem(k, v); } };
  const s = createMockService({ kv: tight, persistent: true });
  full = true;
  const p = await s.runOptimization(PRESETS[0], "tester");
  assert.equal(p.status, "PENDING_APPROVAL");
  assert.match(s.persistence()!.lastError ?? "", /Could not save/);
});

test("error injection rejects requests (drives UI error states)", async () => {
  const { s } = svc();
  mockConfig.fail = true;
  await assert.rejects(s.listPlans(), /Simulated network error/);
  await assert.rejects(s.runOptimization(PRESETS[0], "x"), /Simulated failure/);
  mockConfig.fail = false;
  assert.ok((await s.listPlans()).length > 0);
});

test("latency setting delays responses (drives UI loading states)", async () => {
  const { s } = svc();
  mockConfig.latencyMs = 200;
  const t = Date.now(); await s.listPlans();
  assert.ok(Date.now() - t >= 100, "expected a simulated delay");
});

test("decision rules: reject needs a comment; decided plans are locked; invalid modification keeps original pending", async () => {
  const { s } = svc();
  const [p] = (await s.listPlans()).filter((x) => x.status === "PENDING_APPROVAL");
  await assert.rejects(s.decide(p.id, { action: "REJECT", reviewer: "QA", comment: " " }), /comment is required/);
  const plan = await s.getPlan(p.id);
  const op = plan.optimized.ops.find((o) => o.stage === "FORMING" && o.productId.startsWith("CAP"))!;
  const other = op.machineId === "IM-01" ? "IM-02" : "IM-01";
  const mod = await s.decide(p.id, { action: "MODIFY", reviewer: "QA", comment: "", modification: { opId: op.opId, machineId: other } });
  assert.equal(mod.version, plan.version + 1);
  const orig = await s.getPlan(p.id);
  assert.equal(orig.status, mod.status === "INVALID" ? "PENDING_APPROVAL" : "SUPERSEDED");
  await assert.rejects(s.decide(p.id, { action: "MODIFY", reviewer: "QA", comment: "", modification: { opId: op.opId, startHour: 99 } }), /within the 72 h horizon|cannot be decided/);
  await s.decide(orig.status === "PENDING_APPROVAL" ? p.id : mod.id, { action: "APPROVE", reviewer: "QA", comment: "" });
  await assert.rejects(s.decide(orig.status === "PENDING_APPROVAL" ? p.id : mod.id, { action: "APPROVE", reviewer: "QA", comment: "" }), /cannot be decided/);
});

test("all demo output is labelled as simulated / synthetic", async () => {
  const { s } = svc();
  const ref = await s.reference();
  assert.equal(ref.site.synthetic, true);
  assert.match(ref.site.notice, /synthetic/i);
  const p = await s.activePlan();
  assert.match(p.solver.engine, /demo/i);
  assert.ok((await s.audit()).filter((e) => e.event === "PLAN_EXECUTED").every((e) => /simulated/i.test(e.detail)));
});
