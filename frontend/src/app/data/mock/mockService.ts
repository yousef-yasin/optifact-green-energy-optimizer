import type { DataService, Modification, PersistenceInfo, Reference } from "../service";
import type { AuditEvent, Changeover, Decision, Plan, PlanStatus, PlanSummary, ReportMeta, ScenarioConfig, ScheduledOp } from "../types";
import { type KV, loadVersioned, removeKey, safeStorage, saveVersioned } from "../storage";
import { AGENTS, DOWNTIMES, MACHINES, MATERIALS, ORDERS, PRODUCTS, ROUTINGS, SITE, TARIFF, bandAt } from "./dataset";
import { buildSchedule, explain, summarize, validate } from "./engine";
import { setHorizonStart } from "../../lib/format";
import { PRESETS } from "../presets";
import { MissionRunError } from "../pipeline";

import { mockConfig } from "./config";
export { mockConfig };

export { PRESETS };

// ── persisted shape ────────────────────────────────────────────────────────
// Only what cannot be recomputed is stored: the baseline, hourly profiles, KPIs and
// validation are rebuilt deterministically from the scenario and the operations.
export const STORE_KEY = "optifact.demo.store";
export const STORE_VERSION = 1;
const MAX_PLANS = 60;
const MAX_AUDIT = 400;

export interface StoredPlan {
  id: string; version: number; createdAt: string; createdBy: string; status: PlanStatus; scenario: ScenarioConfig;
  ops: ScheduledOp[]; changeovers: Changeover[]; explanation: string[]; solver: Plan["solver"]; decisions: Decision[]; executedAt: string | null;
}
export interface StoreSnapshot { seq: number; auditSeq: number; plans: StoredPlan[]; audit: AuditEvent[] }

const STATUSES: PlanStatus[] = ["PENDING_APPROVAL", "APPROVED", "REJECTED", "EXECUTED", "SUPERSEDED", "INVALID"];
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isNum = (x: unknown) => typeof x === "number" && Number.isFinite(x);
const isStr = (x: unknown) => typeof x === "string";
function isScenario(s: unknown): s is ScenarioConfig {
  return isObj(s) && isStr(s.name) && isObj(s.weights) && ["cost", "energy", "waste", "peak"].every((k) => isNum((s.weights as Record<string, unknown>)[k]))
    && isNum(s.demandMultiplier) && isNum(s.deadlineShiftH) && typeof s.enforceMaterials === "boolean" && isNum(s.timeLimitS) && isNum(s.workers);
}
const isOp = (o: unknown) => isObj(o) && isStr(o.opId) && isStr(o.orderId) && isStr(o.productId) && isStr(o.machineId) && (o.stage === "FORMING" || o.stage === "FINISHING")
  && isNum(o.start) && isNum(o.end) && isNum(o.qty) && isNum(o.kwh) && isNum(o.scrapKg)
  && MACHINES.some((m) => m.id === o.machineId) && PRODUCTS.some((p) => p.id === o.productId);
const isCo = (c: unknown) => isObj(c) && isStr(c.machineId) && isStr(c.from) && isStr(c.to) && isNum(c.start) && isNum(c.end) && isNum(c.purgeKg) && isNum(c.kwh);
function isStoredPlan(p: unknown): p is StoredPlan {
  return isObj(p) && isStr(p.id) && /^PLN-\d+$/.test(p.id as string) && isNum(p.version) && isStr(p.createdAt) && !Number.isNaN(Date.parse(p.createdAt as string))
    && isStr(p.createdBy) && STATUSES.includes(p.status as PlanStatus) && isScenario(p.scenario)
    && Array.isArray(p.ops) && p.ops.length > 0 && p.ops.every(isOp) && Array.isArray(p.changeovers) && p.changeovers.every(isCo)
    && Array.isArray(p.explanation) && p.explanation.every(isStr) && isObj(p.solver) && Array.isArray(p.decisions)
    && (p.executedAt === null || isStr(p.executedAt));
}
export function isSnapshot(d: unknown): d is StoreSnapshot {
  return isObj(d) && isNum(d.seq) && isNum(d.auditSeq) && Array.isArray(d.plans) && d.plans.length > 0 && d.plans.every(isStoredPlan)
    && new Set((d.plans as StoredPlan[]).map((p) => p.id)).size === d.plans.length
    && Array.isArray(d.audit) && d.audit.every((e) => isObj(e) && isStr(e.id) && isStr(e.ts) && isStr(e.event) && isStr(e.entity));
}
/** Migrations keyed by the version they upgrade FROM (none yet; v1 is the first persisted schema). */
export const STORE_MIGRATIONS: Record<number, (d: unknown) => unknown> = {};

const clone = <T,>(x: T): T => structuredClone(x);

export interface MockServiceOptions { kv?: KV; persistent?: boolean; now?: () => number; random?: () => number }

export function createMockService(opts: MockServiceOptions = {}): DataService & { snapshot(): StoreSnapshot } {
  const storage = opts.kv ? { kv: opts.kv, persistent: opts.persistent ?? true } : safeStorage();
  const now = opts.now ?? Date.now;
  const rnd = opts.random ?? Math.random;
  setHorizonStart(SITE.horizonStart);
  const iso = (t = now()) => new Date(t).toISOString();
  const ago = (h: number) => iso(now() - h * 3600e3);

  const wait = <T,>(v: () => T) => new Promise<T>((res, rej) => setTimeout(() => {
    if (mockConfig.fail) rej(new Error("Simulated network error — turn off “Fail requests” in Settings › Data source."));
    else { try { res(v()); } catch (e) { rej(e); } }
  }, mockConfig.latencyMs * (0.6 + rnd() * 0.8)));

  let seq = 412, auditSeq = 0;
  let plans = new Map<string, Plan>();
  let audit: AuditEvent[] = [];
  const info: PersistenceInfo = { persistent: storage.persistent, status: "empty" };
  const baselineCache = new Map<string, Plan["baseline"]>();
  const baselineFor = (cfg: ScenarioConfig) => {
    const k = JSON.stringify(cfg);
    if (!baselineCache.has(k)) baselineCache.set(k, buildSchedule(cfg, "baseline"));
    return clone(baselineCache.get(k)!);
  };

  const log = (actor: string, event: string, entity: string, detail: string, ts = iso()) => {
    audit.unshift({ id: `ev-${++auditSeq}`, ts, actor, event, entity, detail });
    if (audit.length > MAX_AUDIT) audit.length = MAX_AUDIT;
  };

  function hydrate(s: StoredPlan): Plan {
    const optimized = summarize(s.ops, s.changeovers, s.scenario);
    return {
      id: s.id, version: s.version, createdAt: s.createdAt, createdBy: s.createdBy, status: s.status, scenario: s.scenario,
      baseline: baselineFor(s.scenario), optimized, validation: validate(optimized, s.scenario), explanation: s.explanation,
      solver: s.solver, decisions: s.decisions, executedAt: s.executedAt,
    };
  }
  const dehydrate = (p: Plan): StoredPlan => ({
    id: p.id, version: p.version, createdAt: p.createdAt, createdBy: p.createdBy, status: p.status, scenario: p.scenario,
    ops: p.optimized.ops, changeovers: p.optimized.changeovers, explanation: p.explanation, solver: p.solver, decisions: p.decisions, executedAt: p.executedAt,
  });
  const snapshot = (): StoreSnapshot => ({ seq, auditSeq, plans: [...plans.values()].map(dehydrate), audit });

  function persist() {
    let snap = snapshot();
    let r = saveVersioned(storage.kv, STORE_KEY, STORE_VERSION, snap);
    // Quota: drop the oldest closed plans (never pending / approved / released) and retry.
    while (!r.ok && r.quota) {
      const closed = snap.plans.filter((p) => ["REJECTED", "SUPERSEDED", "INVALID"].includes(p.status)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      if (!closed.length) break;
      plans.delete(closed[0].id);
      snap = snapshot();
      r = saveVersioned(storage.kv, STORE_KEY, STORE_VERSION, snap);
    }
    if (r.ok) { info.savedAt = iso(); info.lastError = undefined; }
    else info.lastError = `Could not save demo data: ${r.error}`;
  }

  function makePlan(cfg: ScenarioConfig, createdBy: string, createdAt: string, status?: PlanStatus): Plan {
    const baseline = baselineFor(cfg);
    const optimized = buildSchedule(cfg, "optimized");
    const validation = validate(optimized, cfg);
    const valid = validation.every((c) => c.passed || c.id === "due");
    const p: Plan = {
      id: `PLN-${++seq}`, version: 1, createdAt, createdBy, scenario: clone(cfg), baseline, optimized, validation,
      status: status ?? (valid ? "PENDING_APPROVAL" : "INVALID"), explanation: explain(baseline, optimized),
      solver: {
        engine: "Demo heuristic (client-side)", status: "FEASIBLE", wallTimeS: Math.min(cfg.timeLimitS, 2 + optimized.ops.length * 0.07),
        branches: null, objective: null, bound: null, gapPct: null, note: "Mock data source. The backend solves the same problem with OR-Tools CP-SAT.",
      },
      decisions: [], executedAt: null,
    };
    plans.set(p.id, p);
    // bounded history: forget the oldest closed plans
    if (plans.size > MAX_PLANS) {
      const closed = [...plans.values()].filter((x) => ["REJECTED", "SUPERSEDED", "INVALID"].includes(x.status)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      for (const x of closed.slice(0, plans.size - MAX_PLANS)) plans.delete(x.id);
    }
    return p;
  }

  function seed() {
    seq = 412; auditSeq = 0; plans = new Map(); audit = [];
    const ex = makePlan(PRESETS[0], "M. Haddad", ago(52), "EXECUTED");
    ex.decisions.push({ action: "APPROVE", reviewer: "R. Khalil", comment: "Within tariff targets; all orders on time.", at: ago(50), outcome: "APPROVED" });
    ex.executedAt = ago(49);
    log("system", "DATASET_LOADED", SITE.id, "Synthetic demo dataset loaded", ago(53));
    log("M. Haddad", "PLAN_CREATED", ex.id, "Balanced scenario", ago(52));
    log("R. Khalil", "PLAN_APPROVED", ex.id, ex.decisions[0].comment, ago(50));
    log("R. Khalil", "PLAN_EXECUTED", ex.id, "Released to shop floor (simulated)", ago(49));
    const rj = makePlan(PRESETS[1], "M. Haddad", ago(30), "REJECTED");
    rj.decisions.push({ action: "REJECT", reviewer: "R. Khalil", comment: "Moves too much volume onto IM-03 before its tooling check.", at: ago(28), outcome: "REJECTED" });
    log("M. Haddad", "PLAN_CREATED", rj.id, "Cost first scenario", ago(30));
    log("R. Khalil", "PLAN_REJECTED", rj.id, rj.decisions[0].comment, ago(28));
    const p1 = makePlan(PRESETS[2], "L. Saleh", ago(5));
    log("L. Saleh", "PLAN_CREATED", p1.id, "Peak shaving scenario", ago(5));
    log("Human Approval Controller", "APPROVAL_REQUESTED", p1.id, "Awaiting reviewer", ago(5));
    const p2 = makePlan(PRESETS[3], "M. Haddad", ago(1.5));
    log("M. Haddad", "PLAN_CREATED", p2.id, "Low waste scenario", ago(1.5));
    log("Human Approval Controller", "APPROVAL_REQUESTED", p2.id, "Awaiting reviewer", ago(1.5));
  }

  // ── boot: restore or seed ────────────────────────────────────────────────
  const loaded = loadVersioned(storage.kv, STORE_KEY, STORE_VERSION, isSnapshot, STORE_MIGRATIONS);
  info.status = loaded.status; info.detail = loaded.detail; info.savedAt = loaded.savedAt;
  let restored = false;
  if (loaded.data) {
    try {
      seq = Math.max(loaded.data.seq, ...loaded.data.plans.map((p) => Number(p.id.slice(4))));
      auditSeq = loaded.data.auditSeq;
      plans = new Map(loaded.data.plans.map((p) => [p.id, hydrate(p)]));
      audit = loaded.data.audit;
      restored = true;
    } catch (e) {
      info.status = "reset-corrupt"; info.detail = `Stored plans could not be rebuilt: ${(e as Error).message}`;
    }
  }
  if (!restored) { seed(); persist(); }

  const need = (id: string) => { const p = plans.get(id); if (!p) throw new Error(`Plan ${id} not found`); return p; };
  const active = (): Plan => {
    const all = [...plans.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return all.find((p) => p.status === "EXECUTED") ?? all.find((p) => p.status === "APPROVED") ?? all[0];
  };

  function toSummary(p: Plan): PlanSummary {
    const b = p.baseline.kpis, o = p.optimized.kpis;
    const d = (x: number, y: number) => ((y - x) / x) * 100;
    return {
      id: p.id, version: p.version, createdAt: p.createdAt, createdBy: p.createdBy, status: p.status, scenario: p.scenario,
      savingsJod: b.costJod - o.costJod, savingsPct: -d(b.costJod, o.costJod), kwhDeltaPct: d(b.totalKwh, o.totalKwh),
      peakDeltaPct: d(b.peakKwh, o.peakKwh), wasteDeltaPct: d(b.wasteKg, o.wasteKg), valid: p.status !== "INVALID",
    };
  }

  function applyModification(src: Plan, m: Modification, reviewer: string): Plan {
    const ops = src.optimized.ops.map((o) => ({ ...o }));
    const op = ops.find((o) => o.opId === m.opId);
    if (!op) throw new Error(`Operation ${m.opId} not found in plan`);
    if (m.machineId && m.machineId !== op.machineId) {
      const r = ROUTINGS.find((x) => x.productId === op.productId && x.machineId === m.machineId);
      if (!r) throw new Error(`${m.machineId} cannot run ${op.productId}`);
      const nd = Math.ceil((op.qty / r.rate) * 4) / 4;
      op.machineId = m.machineId; op.end = op.start + nd; op.kwh = nd * r.runKw;
    }
    if (m.startHour !== undefined) {
      if (!Number.isFinite(m.startHour) || m.startHour < 0 || m.startHour >= SITE.horizonHours) throw new Error("Start hour must be within the 72 h horizon");
      const d = op.end - op.start; op.start = m.startHour; op.end = m.startHour + d;
    }
    const optimized = summarize(ops, src.optimized.changeovers, src.scenario);
    const validation = validate(optimized, src.scenario);
    const valid = validation.every((c) => c.passed || c.id === "due");
    const p: Plan = {
      ...clone(src), id: `PLN-${++seq}`, version: src.version + 1, createdAt: iso(), createdBy: reviewer,
      optimized, validation, status: valid ? "PENDING_APPROVAL" : "INVALID", explanation: [
        `Reviewer modification: ${m.opId}${m.machineId ? ` → ${m.machineId}` : ""}${m.startHour !== undefined ? ` @ h${m.startHour}` : ""}.`,
        ...explain(src.baseline, optimized),
      ], decisions: [], executedAt: null,
    };
    plans.set(p.id, p);
    return p;
  }

  return {
    source: "mock",
    snapshot: () => clone(snapshot()),
    persistence: () => ({ ...info }),
    resetDemo: () => wait(() => {
      removeKey(storage.kv, STORE_KEY);
      baselineCache.clear();
      seed(); persist();
      info.status = "empty"; info.detail = undefined;
    }),
    reference: () => wait((): Reference => ({
      site: SITE, machines: MACHINES, products: PRODUCTS, routings: ROUTINGS, orders: ORDERS, downtimes: DOWNTIMES,
      tariff: TARIFF, materials: MATERIALS, agents: AGENTS,
    })),
    listPlans: () => wait(() => [...plans.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(toSummary)),
    getPlan: (id) => wait(() => clone(need(id))),
    activePlan: () => wait(() => clone(active())),
    runOptimization: (cfg, createdBy, onStep) => new Promise((res, rej) => {
      let i = 0;
      const tick = () => {
        if (mockConfig.fail && i === 1) {
          const reason = "Simulated failure in the Data Quality agent — turn off “Fail requests” in Settings › Data source.";
          return rej(new MissionRunError({
            missionId: null, outcome: "FAILED", reason,
            stages: AGENTS.map((a, k) => ({ ...a, state: k < 1 ? "completed" : k === 1 ? "failed" : "not_run", summary: k === 1 ? reason : null })),
          }));
        }
        onStep?.(i);
        if (i >= AGENTS.length) {
          try {
            const p = makePlan(cfg, createdBy, iso());
            log(createdBy, "PLAN_CREATED", p.id, `${cfg.name} scenario`);
            if (p.status === "PENDING_APPROVAL") log("Human Approval Controller", "APPROVAL_REQUESTED", p.id, "Awaiting reviewer");
            persist();
            return res(clone(p));
          } catch (e) { return rej(e); }
        }
        i++;
        setTimeout(tick, Math.min(800, 120 + mockConfig.latencyMs * 0.6) * (0.7 + rnd() * 0.6));
      };
      setTimeout(tick, 150);
    }),
    decide: (id, body) => wait(() => {
      const p = need(id);
      if (p.status !== "PENDING_APPROVAL") throw new Error(`Plan ${id} is ${p.status} and cannot be decided`);
      if (!body.reviewer.trim()) throw new Error("Reviewer name is required");
      if (body.action === "REJECT" && !body.comment.trim()) throw new Error("A comment is required to reject a plan");
      const at = iso();
      if (body.action === "MODIFY") {
        if (!body.modification) throw new Error("Choose an operation to modify");
        const np = applyModification(p, body.modification, body.reviewer);
        // an invalid modification does not retire the original: it stays in the queue
        if (np.status !== "INVALID") p.status = "SUPERSEDED";
        p.decisions.push({ action: "MODIFY", reviewer: body.reviewer, comment: body.comment, at, outcome: np.status === "INVALID" ? `${np.id} failed validation; original kept` : `Superseded by ${np.id}` });
        log(body.reviewer, "PLAN_MODIFIED", p.id, `New version ${np.id} (${np.status})`);
        persist();
        return clone(np);
      }
      p.status = body.action === "APPROVE" ? "APPROVED" : "REJECTED";
      p.decisions.push({ action: body.action, reviewer: body.reviewer, comment: body.comment, at, outcome: p.status });
      log(body.reviewer, body.action === "APPROVE" ? "PLAN_APPROVED" : "PLAN_REJECTED", p.id, body.comment || "—");
      persist();
      return clone(p);
    }),
    execute: (id, actor) => wait(() => {
      const p = need(id);
      if (p.status !== "APPROVED") throw new Error("Only approved plans can be released");
      for (const q of plans.values()) if (q.status === "EXECUTED") q.status = "SUPERSEDED";
      p.status = "EXECUTED"; p.executedAt = iso();
      log(actor, "PLAN_EXECUTED", p.id, "Released to shop floor (simulated)");
      persist();
      return clone(p);
    }),
    audit: () => wait(() => clone(audit)),
    reports: () => wait((): ReportMeta[] => [...plans.values()]
      .filter((p) => p.status !== "INVALID")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => ({ id: `RPT-${p.id.slice(4)}`, planId: p.id, title: `${p.scenario.name} — optimization report`, createdAt: p.createdAt, status: p.status, author: p.createdBy }))),
    subscribeTelemetry: (cb) => {
      // Simulated clock: plant hour follows wall-clock time-of-day on day 2 of the horizon.
      const emit = () => {
        const d = new Date(now());
        const hour = 24 + d.getHours();
        const pt = active().optimized.hourly[hour];
        const machineKw: Record<string, number> = {};
        let total = 0;
        for (const m of MACHINES) {
          const v = Math.max(0, (pt?.byMachine[m.id] ?? 0) * (1 + (rnd() - 0.5) * 0.08));
          machineKw[m.id] = Math.round(v * 10) / 10;
          total += v;
        }
        cb({ hour, minute: d.getMinutes(), totalKw: Math.round(total * 10) / 10, machineKw, priceJod: bandAt(hour).price });
      };
      emit();
      const t = setInterval(emit, 2500);
      return () => clearInterval(t);
    },
  };
}

let instance: ReturnType<typeof createMockService> | null = null;
/** Lazily created singleton so storage is read only when the app first asks for data. */
export const getMockService = () => (instance ??= createMockService());
