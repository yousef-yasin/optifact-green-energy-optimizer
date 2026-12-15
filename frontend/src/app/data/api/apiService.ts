/**
 * Live DataService backed by the OPTIFACT FastAPI backend (VITE_DATA_SOURCE=api).
 *
 * Reuses the typed client in src/lib/api.ts and maps backend contracts onto the
 * UI view-models in ../types. Every failure propagates as a rejected promise
 * (ApiError / NoDataError) — this adapter never substitutes mock data.
 */
import { ApiError, api as defaultApi, workbookUrl, type Kpis as ApiKpis, type Mission, type Plan as ApiPlan, type PlanDetail } from "../../../lib/api";
import type { DataService, Reference, Telemetry } from "../service";
import { formatDetails } from "../../lib/audit";
import { setHorizonStart } from "../../lib/format";
import { MissionRunError, outcomeOf, solverStatusFromTrace, stagesFromTrace } from "../pipeline";
import type {
  AuditEvent, Band, Changeover, Decision, Downtime, HourPoint, Kpis, Plan, PlanStatus, PlanSummary, ReportMeta,
  ScenarioConfig, Schedule, ScheduledOp, ValidationCheck,
} from "../types";

/** Raised when the backend answered correctly but holds nothing to show yet (drives empty states). */
export class NoDataError extends Error {
  readonly empty = true;
  constructor(message: string) { super(message); this.name = "NoDataError"; }
}
export const isNoDataError = (e: unknown): e is NoDataError => e instanceof Error && (e as { empty?: unknown }).empty === true;

export type ApiClient = typeof defaultApi;
const DATASET_KEY = "optifact.dataset";
export interface ApiServiceOptions {
  client?: ApiClient;
  datasetId?: string;
  pollMs?: number;
  /** Upper bound for one mission run before the UI gives up polling (the run continues server-side). */
  maxWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const PLAN_STATUSES: PlanStatus[] = ["PENDING_APPROVAL", "APPROVED", "REJECTED", "EXECUTED", "SUPERSEDED", "INVALID"];
/** Mission statuses that mean "still in progress" (backend MissionStatus: CREATED → RUNNING → terminal). */
const IN_PROGRESS = new Set(["CREATED", "PENDING", "RUNNING"]);

// ── contract mapping ──────────────────────────────────────────────────────
/** UI weights are shares (0–1); the backend expects integer priorities 0–10 with at least one non-zero. */
export function toBackendWeights(w: ScenarioConfig["weights"]) {
  const keys = ["cost", "energy", "waste", "peak"] as const;
  const max = Math.max(...keys.map((k) => w[k]), 0);
  const out = { cost: 0, energy: 0, waste: 0, peak: 0 };
  if (max <= 0) return { cost: 5, energy: 5, waste: 5, peak: 3 };
  for (const k of keys) out[k] = Math.max(0, Math.min(10, Math.round((w[k] / max) * 10)));
  return out;
}

export function toScenario(m: Mission): ScenarioConfig {
  const c = m.config;
  const sum = c.weights.cost + c.weights.energy + c.weights.waste + c.weights.peak || 1;
  return {
    name: m.name,
    weights: { cost: c.weights.cost / sum, energy: c.weights.energy / sum, waste: c.weights.waste / sum, peak: c.weights.peak / sum },
    demandMultiplier: c.scenario.demand_multiplier, deadlineShiftH: c.scenario.deadline_shift_hours,
    enforceMaterials: c.scenario.enforce_material_constraints, timeLimitS: c.time_limit_s, workers: c.workers,
  };
}

/** Backend timestamps are naive UTC (contract: `UtcTimestamp`); without a zone, `new Date()` would read them as local time. */
export const utcIso = (ts: string): string => (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(ts) ? ts : `${ts}Z`);

const mapKpis = (k: ApiKpis, slotMinutes: number): Kpis => ({
  totalKwh: k.total_kwh, costJod: k.electricity_cost_jod, peakKwh: k.peak_kwh, peakSharePct: k.peak_share_pct,
  maxDemandKw: k.max_demand_kw, demandWindowMin: slotMinutes, wasteKg: k.waste_kg, scrapKg: k.scrap_kg, purgeKg: k.purge_kg,
  changeovers: k.changeover_count, ordersOnTime: k.orders_on_time, ordersTotal: k.orders_total,
  makespanH: k.makespan_hours, intensityKwhPerKg: k.energy_intensity_kwh_per_kg, goodOutputKg: k.good_output_kg,
  co2eKg: k.co2e?.kg ?? null,
  machineKwh: k.machine_kwh ?? {}, machineUtilPct: k.machine_utilization_pct ?? {},
});

/** Spread the energy of each operation and changeover evenly over the hours it covers, so machines add up to the plant profile. */
function hourlyByMachine(items: { machineId: string; start: number; end: number; kwh: number }[], hours: number): Record<string, number>[] {
  const out: Record<string, number>[] = Array.from({ length: hours }, () => ({}));
  for (const o of items) {
    const dur = o.end - o.start;
    if (dur <= 0) continue;
    const kw = o.kwh / dur;
    for (let h = Math.floor(o.start); h < Math.ceil(o.end) && h < hours; h++) {
      const overlap = Math.min(o.end, h + 1) - Math.max(o.start, h);
      if (overlap > 0 && h >= 0) out[h][o.machineId] = (out[h][o.machineId] ?? 0) + kw * overlap;
    }
  }
  return out;
}

/** Schedule positions are integer slots in the contract (`slotMinutes` each); the UI works in hours from horizon start. */
export function toSchedule(p: ApiPlan, slotMinutes: number): Schedule {
  const toH = (slot: number) => (slot * slotMinutes) / 60;
  const ops: ScheduledOp[] = p.schedule.operations.map((o) => ({
    opId: o.op_id, orderId: o.order_id, productId: o.product_id, machineId: o.machine_id, stage: o.stage,
    start: toH(o.start), end: toH(o.end), qty: o.quantity, kwh: o.kwh, scrapKg: o.scrap_kg,
  }));
  const changeovers: Changeover[] = p.schedule.changeovers.map((c) => ({
    machineId: c.machine_id, from: c.from_product_id, to: c.to_product_id, start: toH(c.start), end: toH(c.end), purgeKg: c.purge_kg, kwh: c.kwh,
  }));
  const profile = p.kpis.hourly_profile ?? [];
  const byMachine = hourlyByMachine([...ops, ...changeovers], profile.length);
  // hourly_profile is kWh per 1-hour slot, i.e. average kW over that hour.
  const hourly: HourPoint[] = profile.map((h, i) => ({ hour: h.hour, band: h.band as Band, price: h.price, kw: h.kwh, byMachine: byMachine[i] ?? {} }));
  return { ops, changeovers, hourly, kpis: mapKpis(p.kpis, slotMinutes), lateOrders: (p.kpis.late_orders ?? []).map((l) => l.order_id) };
}

const mapValidation = (p: ApiPlan): ValidationCheck[] => (p.validation?.checks ?? []).map((c) => ({
  id: c.id, name: c.name, passed: c.passed, checked: c.checked,
  note: c.violation_count ? `${c.violation_count} violation(s): ${c.violations.slice(0, 3).join("; ")}` : undefined,
}));

const splitExplanation = (text: string | undefined | null): string[] =>
  (text ?? "").split(/\n+/).map((s) => s.replace(/^[-•*]\s*/, "").trim()).filter(Boolean);

const planStatus = (s: string): PlanStatus => (PLAN_STATUSES.includes(s as PlanStatus) ? (s as PlanStatus) : "INVALID");

export function toPlan(d: PlanDetail, mission: Mission, slotMinutes: number): Plan {
  const p = d.plan;
  // The backend copies the parent's solver record onto reviewer-modified plans; those figures do not describe the edited schedule.
  const solver = p.kind === "MODIFIED" ? null : p.solver;
  const optimized = toSchedule(p, slotMinutes);
  const baseline = d.baseline ? toSchedule(d.baseline, slotMinutes) : optimized;
  const decisions: Decision[] = d.decisions.map((x) => ({
    action: x.action as Decision["action"], reviewer: x.reviewer, comment: x.comment, at: utcIso(x.created_at), outcome: x.outcome,
  }));
  const explanation = splitExplanation(p.explanation?.text);
  if (p.explanation?.source) {
    const { source, model, llm_detail: why } = p.explanation;
    // a narrative written without the language model says why, so a fallback is never mistaken for AI output
    const note = source !== "llm" && why ? ` — ${why.replace(/\.$/, "")}` : model ? ` (${model})` : "";
    explanation.push(`Narrative source: ${source}${note}.`);
  }
  return {
    id: p.id, version: p.version, createdAt: utcIso(p.created_at), createdBy: mission.created_by, status: planStatus(p.status),
    scenario: toScenario(mission), baseline, optimized, validation: mapValidation(p), explanation, decisions,
    executedAt: d.execution ? utcIso(d.execution.created_at) : null,
    solver: {
      engine: solver?.engine ?? "Reviewer modification",
      status: !solver ? "NOT_RUN" : solver.status === "OPTIMAL" ? "OPTIMAL" : "FEASIBLE",
      wallTimeS: solver?.wall_time_s ?? 0, branches: solver?.num_branches ?? null,
      objective: solver?.objective_value ?? null, bound: solver?.best_bound ?? null, gapPct: solver?.gap_pct ?? null,
      note: solver ? `Backend solver status ${solver.status}${solver.gap_pct != null ? `, gap ${solver.gap_pct.toFixed(2)}%` : ""}.`
        : "Plan produced by reviewer modification (no new solver run).",
    },
  };
}

const pct = (base: number, val: number) => (base ? ((val - base) / base) * 100 : 0);
export function toSummary(p: Plan): PlanSummary {
  const b = p.baseline.kpis, o = p.optimized.kpis;
  return {
    id: p.id, version: p.version, createdAt: p.createdAt, createdBy: p.createdBy, status: p.status, scenario: p.scenario,
    savingsJod: b.costJod - o.costJod, savingsPct: -pct(b.costJod, o.costJod), kwhDeltaPct: pct(b.totalKwh, o.totalKwh),
    peakDeltaPct: pct(b.peakKwh, o.peakKwh), wasteDeltaPct: pct(b.wasteKg, o.wasteKg), valid: p.status !== "INVALID",
  };
}

// ── service ───────────────────────────────────────────────────────────────
export function createApiService(opts: ApiServiceOptions = {}): DataService {
  const client = opts.client ?? defaultApi;
  const demoId = opts.datasetId ?? "demo-plastics-plant";
  let datasetId = demoId;
  try { datasetId = (!opts.datasetId && localStorage.getItem(DATASET_KEY)) || demoId; } catch { /* storage unavailable */ }
  const select = (id: string) => {
    datasetId = id;
    try { localStorage.setItem(DATASET_KEY, id); } catch { /* kept for this visit only */ }
  };
  /** The remembered data set is gone when the server uses another database: return to the demo plant instead of failing. */
  const activeDataset = async () => {
    try { return await client.dataset(datasetId); }
    catch (e) {
      if (!(e instanceof ApiError && e.status === 404) || datasetId === demoId) throw e;
      select(demoId);
      return client.dataset(demoId);
    }
  };
  const pollMs = opts.pollMs ?? 1000;
  const maxWaitMs = opts.maxWaitMs ?? 15 * 60_000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  const missionCache = new Map<string, Mission>();
  const mission = async (id: string) => {
    let m = missionCache.get(id);
    if (!m) { m = await client.mission(id); missionCache.set(id, m); }
    return m;
  };
  // Reviewed missions run on their own dataset snapshot, so the slot length is looked up per dataset.
  const slotCache = new Map<string, Promise<number>>();
  const slotMinutes = (id: string): Promise<number> => {
    let p = slotCache.get(id);
    if (!p) {
      p = client.dataset(id).then((d) => {
        if (d.info.horizon_start) setHorizonStart(d.info.horizon_start, d.info.horizon_hours); // a mission snapshot keeps the plant's own start
        return d.info.slot_minutes;
      });
      p.catch(() => slotCache.delete(id)); // let a retry ask the server again
      slotCache.set(id, p);
    }
    return p;
  };
  const getPlan = async (id: string): Promise<Plan> => {
    const d = await client.plan(id);
    const m = await mission(d.plan.mission_id);
    return toPlan(d, m, await slotMinutes(m.dataset_id));
  };

  /** Every non-baseline plan across all missions, newest first. */
  async function allPlans(): Promise<Plan[]> {
    await activeDataset();
    const missions = await client.missions(datasetId);
    for (const m of missions) missionCache.set(m.id, m);
    const details = await Promise.all(missions.map((m) => client.mission(m.id)));
    const ids = details.flatMap((d) => d.plans.filter((p) => p.kind !== "BASELINE").map((p) => p.id));
    const plans = await Promise.all(ids.map(getPlan));
    return plans.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async function activePlan(): Promise<Plan> {
    await activeDataset();
    const ov = await client.overview(datasetId);
    if (ov.latest_plan) return getPlan(ov.latest_plan.plan_id);
    const plans = await allPlans();
    const pick = plans.find((p) => p.status === "EXECUTED") ?? plans.find((p) => p.status === "APPROVED") ?? plans[0];
    if (!pick) throw new NoDataError("No plans yet — run an optimization to create the first plan.");
    return pick;
  }

  return {
    source: "api",
    persistence: () => null,
    factoryData: {
      activeId: () => datasetId, select, workbookUrl,
      list: async () => (await client.datasets()).filter((d) => !d.source.startsWith("Mission snapshot of ")),
      raw: (id) => client.dataset(id),
      save: ({ derived: _derived, ...dataset }, by) => client.createDataset(dataset, by),
      importFile: (f, by) => client.importDataset(f, by),
    },
    agentRuns: async (planId) => stagesFromTrace(await client.trace((await client.plan(planId)).plan.mission_id)),
    resetDemo: async () => { await client.resetDemo(); missionCache.clear(); slotCache.clear(); },
    reference: async (): Promise<Reference> => {
      const [ds, agents] = await Promise.all([activeDataset(), client.agents()]);
      const i = ds.info;
      setHorizonStart(i.horizon_start, i.horizon_hours);
      return {
        site: {
          id: i.id, name: i.name, sector: i.sector, location: i.location_label, currency: i.currency,
          horizonStart: i.horizon_start, horizonHours: i.horizon_hours, synthetic: i.is_synthetic, notice: i.data_notice, tariffNotice: i.tariff_notice,
        },
        machines: ds.machines.map((m) => ({
          id: m.id, name: m.name, stage: m.stage as "FORMING" | "FINISHING", technology: m.technology, year: m.commissioning_year,
          nominalKw: m.nominal_kw, standbyKw: m.standby_kw, changeoverKw: m.changeover_kw, initialProduct: m.initial_product_id,
        })),
        products: ds.products.map((p) => ({ id: p.id, name: p.name, family: p.mold_family, massG: p.unit_mass_g, resin: p.resin_id })),
        routings: ds.routings.map((r) => ({ productId: r.product_id, machineId: r.machine_id, rate: r.rate_units_per_hour, runKw: r.run_kw, scrap: r.scrap_rate })),
        orders: ds.orders.map((o) => ({
          id: o.id, productId: o.product_id, customer: o.customer, qty: o.quantity_units, release: o.release_hour, due: o.due_hour,
          priority: o.priority === "HIGH" ? "HIGH" : "NORMAL",
        })),
        downtimes: ds.downtimes.map((d) => ({
          machineId: d.machine_id, start: d.start_hour, end: d.end_hour, kind: (d.kind === "MAINTENANCE" ? "MAINTENANCE" : "UNSTAFFED") as Downtime["kind"], description: d.description,
        })),
        tariff: (ds.tariff ?? []).map((t) => ({ band: t.band, start: t.start_hour, end: t.end_hour, price: t.price_jod_per_kwh })),
        materials: ds.materials.map((m) => ({ id: m.id, name: m.name, kind: m.kind, stockKg: m.initial_stock_kg, costPerKg: m.cost_jod_per_kg })),
        agents: agents.map((a) => ({ name: a.name, role: a.role })),
      };
    },
    listPlans: async () => (await allPlans()).map(toSummary),
    getPlan,
    activePlan,
    runOptimization: async (cfg, createdBy, onStep) => {
      const m = await client.createMission({
        dataset_id: datasetId, name: cfg.name, weights: toBackendWeights(cfg.weights),
        scenario: { demand_multiplier: cfg.demandMultiplier, deadline_shift_hours: cfg.deadlineShiftH, enforce_material_constraints: cfg.enforceMaterials },
        time_limit_s: cfg.timeLimitS, workers: cfg.workers, created_by: createdBy,
      });
      const started = Date.now();
      let last = "";
      for (;;) {
        const t = await client.trace(m.id);
        const done = t.runs.filter((r) => r.status !== "RUNNING" && r.status !== "PENDING").length;
        const inProgress = IN_PROGRESS.has(t.mission.status);
        const stages = stagesFromTrace(t, {}, inProgress ? { currentAgent: t.mission.current_agent } : undefined);
        // Report every state change, not only finished agents: an agent that starts changes no count.
        const states = stages.map((s) => s.state).join();
        if (states !== last) { last = states; onStep?.(done, stages); }
        if (!inProgress) {
          missionCache.set(m.id, t.mission);
          const d = await client.mission(m.id);
          const planId = d.active_plan_id ?? d.plans.filter((p) => p.kind !== "BASELINE").slice(-1)[0]?.id;
          if (t.mission.status === "FAILED" || !planId) {
            const stopped = t.runs.find((r) => r.status === "FAILED") ?? t.runs.find((r) => r.status === "BLOCKED");
            throw new MissionRunError({
              missionId: m.id, outcome: outcomeOf(t.mission.status), solverStatus: solverStatusFromTrace(t), stages,
              reason: t.mission.error ?? stopped?.error ?? stopped?.summary ?? `Mission ended ${t.mission.status} without a plan.`,
            });
          }
          onStep?.(t.pipeline.length, stages);
          return getPlan(planId);
        }
        if (Date.now() - started > maxWaitMs) throw new Error(`Mission ${m.id} is still running after ${Math.round(maxWaitMs / 1000)} s; check the backend.`);
        await sleep(pollMs);
      }
    },
    decide: async (id, body) => {
      const res = await client.decide(id, {
        action: body.action, reviewer: body.reviewer, comment: body.comment,
        modifications: body.action === "MODIFY" && body.modification
          ? [{ op_id: body.modification.opId, machine_id: body.modification.machineId, start_hour: body.modification.startHour }] : [],
      });
      const next = typeof res.new_plan_id === "string" ? res.new_plan_id : id;
      return getPlan(next);
    },
    execute: async (id, actor) => { await client.execute(id, actor); return getPlan(id); },
    audit: async (): Promise<AuditEvent[]> => (await client.audit()).map((a) => ({
      id: String(a.id), ts: utcIso(a.ts), actor: a.actor, event: a.event, entity: a.entity_id, detail: formatDetails(a.details),
    })),
    reports: async (): Promise<ReportMeta[]> => (await allPlans()).filter((p) => p.status !== "INVALID").map((p) => ({
      id: `RPT-${p.id}`, planId: p.id, title: `${p.scenario.name} — optimization report`, createdAt: p.createdAt, status: p.status, author: p.createdBy,
    })),
    subscribeTelemetry: (cb) => {
      // No live telemetry endpoint exists: report the *planned* load of the active plan for the current hour (no noise).
      let alive = true;
      let plan: Plan | null = null;
      const emit = () => {
        if (!plan || !alive) return;
        const d = new Date();
        const hour = Math.min(plan.optimized.hourly.length - 1, 24 + d.getHours());
        const pt = plan.optimized.hourly[hour];
        if (!pt) return;
        const total = Object.values(pt.byMachine).reduce((a, b) => a + b, 0);
        const t: Telemetry = { hour, minute: d.getMinutes(), totalKw: Math.round(total * 10) / 10, machineKw: { ...pt.byMachine }, priceJod: pt.price };
        cb(t);
      };
      activePlan().then((p) => { plan = p; emit(); }).catch(() => { /* views show the activePlan error themselves */ });
      const timer = setInterval(emit, 5000);
      return () => { alive = false; clearInterval(timer); };
    },
  };

}
