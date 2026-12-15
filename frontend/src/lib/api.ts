// Typed client for the OPTIFACT FastAPI backend.

export type Band = "PEAK" | "SHOULDER" | "OFF_PEAK";

export interface HourPoint { hour: number; kwh: number; band: Band; price: number; cost_jod: number }

export interface Kpis {
  total_kwh: number; process_kwh: number; changeover_kwh: number; electricity_cost_jod: number;
  avg_price_jod_per_kwh: number; peak_kwh: number; shoulder_kwh: number; off_peak_kwh: number;
  peak_share_pct: number; max_demand_kw: number; waste_kg: number; scrap_kg: number; purge_kg: number;
  good_output_kg: number; units_finished: number; material_yield_pct: number;
  energy_intensity_kwh_per_kg: number; energy_intensity_kwh_per_1000_units: number;
  changeover_count: number; changeover_hours: number; makespan_hours: number;
  late_orders: { order_id: string; late_hours: number }[]; orders_on_time: number; orders_total: number;
  machine_kwh: Record<string, number>; machine_utilization_pct: Record<string, number>;
  horizon_hours: number; co2e: { kg: number; factor_kg_per_kwh: number; source: string } | null;
  co2e_status: string; hourly_profile: HourPoint[];
}

export interface ScheduledOp {
  op_id: string; order_id: string; product_id: string; stage: "FORMING" | "FINISHING"; machine_id: string;
  start: number; end: number; duration: number; quantity: number; run_kw: number; kwh: number;
  scrap_kg: number; due: number; release: number;
}
export interface ChangeoverRec {
  machine_id: string; from_product_id: string; to_product_id: string; before_op_id: string;
  start: number; end: number; minutes: number; kwh: number; purge_kg: number;
}
export interface Check { id: string; name: string; passed: boolean; checked: number; violations: string[]; violation_count: number }
export interface Validation { passed: boolean; checks: Check[]; summary: string }
export interface Solver {
  engine: string; status: string; has_solution: boolean; objective_value: number | null; best_bound: number | null;
  gap_pct: number | null; wall_time_s: number; build_time_s: number; time_limit_s: number; workers: number;
  num_variables: number; num_constraints: number; num_branches: number; hint_used: boolean;
}
export interface CompareRow { key: string; label: string; unit: string; baseline: number; optimized: number; delta: number; delta_pct: number | null }
export interface Comparison {
  rows: CompareRow[];
  kwh_decomposition: { process_kwh_delta: number; changeover_kwh_delta: number };
  cost_decomposition: { from_energy_volume_jod: number; from_tariff_timing_jod: number; total_delta_jod: number };
  waste_decomposition: { scrap_kg_delta: number; purge_kg_delta: number };
}
export interface Explanation {
  text: string; deterministic_text?: string; source: string; model?: string | null; llm_detail?: string;
  comparison: Comparison | null; changes: Record<string, unknown>[];
}
export interface Plan {
  id: string; mission_id: string; kind: "BASELINE" | "OPTIMIZED" | "MODIFIED"; version: number; parent_id: string | null;
  status: string; assignment: Record<string, [string, number]>;
  schedule: { operations: ScheduledOp[]; changeovers: ChangeoverRec[] };
  kpis: Kpis; validation: Validation; solver: Solver | null; explanation: Explanation | null; created_at: string;
}
export interface DecisionRec {
  id: number; action: string; reviewer: string; comment: string; modifications: unknown[] | null;
  resulting_plan_id: string | null; outcome: string; created_at: string;
}
export interface ExecutionRec {
  id: string; released_by: string; status: string; created_at: string;
  dispatch_list: { op_id: string; machine_id: string; product_id: string; quantity: number; start: string; end: string }[];
  impact: { simulated: boolean; plan_kpis: Kpis; comparison: Comparison | null; note: string };
}
export interface PlanDetail { plan: Plan; baseline: Plan | null; decisions: DecisionRec[]; execution: ExecutionRec | null }

export interface Weights { cost: number; energy: number; waste: number; peak: number }
export interface Scenario { demand_multiplier: number; deadline_shift_hours: number; enforce_material_constraints: boolean }
export interface MissionConfig { name: string; weights: Weights; scenario: Scenario; time_limit_s: number; workers: number }
export interface Mission {
  id: string; dataset_id: string; name: string; status: string; current_agent: string | null; config: MissionConfig;
  error: string | null; created_by: string; created_at: string; updated_at: string;
}
export interface MissionDetail extends Mission {
  plans: { id: string; kind: string; version: number; status: string; parent_id: string | null; validation_passed: boolean }[];
  active_plan_id: string | null; baseline_plan_id: string | null;
}
export interface ToolCallRec { seq: number; tool: string; arguments: unknown; result: unknown; status: string; duration_ms: number; error: string | null }
export interface AgentRunRec {
  id: number; seq: number; agent: string; role: string; status: string; summary: string | null; error: string | null;
  output: unknown; started_at: string | null; finished_at: string | null; duration_ms: number | null; tool_calls: ToolCallRec[];
}
export interface Trace { mission: Mission; pipeline: string[]; runs: AgentRunRec[] }
export interface AuditRec { id: number; ts: string; actor: string; event: string; entity_type: string; entity_id: string; details: Record<string, unknown> }

export interface MachineRec { id: string; name: string; stage: string; technology: string; commissioning_year: number; nominal_kw: number; standby_kw: number; changeover_kw: number; initial_product_id: string | null }
export interface FactoryInfo {
  id: string; name: string; sector: string; location_label: string; currency: string; is_synthetic: boolean; data_notice: string;
  horizon_start: string; horizon_hours: number; slot_minutes: number; transfer_lag_minutes: number;
  grid_emission_factor_kg_per_kwh: number | null; emission_factor_source: string | null; tariff_notice: string;
  country_code: string | null; latitude: number | null; longitude: number | null;
}
export interface Dataset {
  info: FactoryInfo; machines: MachineRec[];
  products: { id: string; name: string; mold_family: string; color: string; unit_mass_g: number; resin_id: string; masterbatch_id: string | null; masterbatch_ratio: number }[];
  routings: { product_id: string; machine_id: string; rate_units_per_hour: number; run_kw: number; scrap_rate: number }[];
  orders: { id: string; product_id: string; customer: string; quantity_units: number; release_hour: number; due_hour: number; priority: string }[];
  materials: { id: string; name: string; kind: string; initial_stock_kg: number; cost_jod_per_kg: number }[];
  deliveries: { material_id: string; arrival_hour: number; quantity_kg: number }[];
  tariff: { band: Band; start_hour: number; end_hour: number; price_jod_per_kwh: number }[];
  downtimes: { machine_id: string; start_hour: number; end_hour: number; kind: string; description: string }[];
  changeovers: { from_product_id: string; to_product_id: string; minutes: number; purge_kg: number }[];
  derived: {
    horizon_slots: number; tariff_by_hour: { hour: number; band: Band; price: number }[];
    operations: { op_id: string; stage: string; options: { machine_id: string; hours: number; kwh: number; kwh_per_1000_units: number; scrap_kg: number }[] }[];
  };
}
export interface DatasetSummary { id: string; name: string; is_synthetic: boolean; source: string }
/** A stored user data set; `warnings` are problems that do not prevent planning. */
export interface DatasetCreated { dataset: DatasetSummary; warnings: string[] }
export interface LlmStatus { mode: string; available: boolean; model: string | null; detail: string }
export interface Overview {
  factory: FactoryInfo;
  counts: { machines: number; products: number; orders: number; materials: number; units_ordered: number; maintenance_windows: number };
  machines: MachineRec[]; recent_missions: Mission[];
  latest_plan: { mission_id: string; plan_id: string; status: string; kpis: Kpis; baseline_kpis: Kpis | null } | null;
  pending_approvals: number; executions: number; llm: LlmStatus;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  // a FormData body must set its own content type (it carries the multipart boundary)
  const r = await fetch(path, { ...(init?.body instanceof FormData ? {} : { headers: { "Content-Type": "application/json" } }), ...init });
  if (!r.ok) {
    let msg = r.statusText;
    try {
      const j = await r.json();
      msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? j);
    } catch { /* keep status text */ }
    throw new ApiError(r.status, msg);
  }
  return r.json() as Promise<T>;
}

const forPlant = (id?: string) => (id ? `?dataset_id=${encodeURIComponent(id)}` : "");

export const api = {
  overview: (datasetId?: string) => req<Overview>(`/api/overview${forPlant(datasetId)}`),
  dataset: (id = "demo-plastics-plant") => req<Dataset>(`/api/datasets/${id}`),
  resetDemo: () => req<{ status: string }>("/api/datasets/demo/reset", { method: "POST" }),
  missions: (datasetId?: string) => req<Mission[]>(`/api/missions${forPlant(datasetId)}`),
  datasets: () => req<DatasetSummary[]>("/api/datasets"),
  createDataset: (dataset: unknown, createdBy: string) =>
    req<DatasetCreated>("/api/datasets", { method: "POST", body: JSON.stringify({ dataset, created_by: createdBy }) }),
  importDataset: (file: File, createdBy: string) => {
    const form = new FormData();
    form.append("file", file); form.append("created_by", createdBy);
    return req<DatasetCreated>("/api/datasets/import", { method: "POST", body: form });
  },
  mission: (id: string) => req<MissionDetail>(`/api/missions/${id}`),
  trace: (id: string) => req<Trace>(`/api/missions/${id}/trace`),
  createMission: (cfg: MissionConfig & { created_by: string; dataset_id?: string }) =>
    req<Mission>("/api/missions", { method: "POST", body: JSON.stringify(cfg) }),
  plan: (id: string) => req<PlanDetail>(`/api/plans/${id}`),
  decide: (id: string, body: { action: string; reviewer: string; comment: string; modifications?: { op_id: string; machine_id?: string; start_hour?: number }[] }) =>
    req<Record<string, unknown>>(`/api/plans/${id}/decision`, { method: "POST", body: JSON.stringify(body) }),
  execute: (id: string, actor: string) =>
    req<Record<string, unknown>>(`/api/plans/${id}/execute`, { method: "POST", body: JSON.stringify({ actor }) }),
  audit: (missionId?: string) => req<AuditRec[]>(`/api/audit${missionId ? `?mission_id=${missionId}` : ""}`),
  agents: () => req<{ name: string; role: string }[]>("/api/agents"),
  health: () => req<{ status: string; ortools: string; llm: LlmStatus; agents: string[] }>("/api/health"),
};

export const workbookUrl = (datasetId: string) => `/api/datasets/${encodeURIComponent(datasetId)}/workbook.xlsx`;
export const reportUrl = (planId: string, fmt: "pdf" | "xlsx" | "csv") => `/api/plans/${planId}/report.${fmt}`;
