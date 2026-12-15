/**
 * View-model types used by the UI. They intentionally mirror the backend
 * contract vocabulary (contracts/openapi.json, src/lib/api.ts) — bands, stages,
 * plan/decision statuses — so a live adapter can map 1:1 without UI changes.
 */
export type Band = "PEAK" | "SHOULDER" | "OFF_PEAK";
export type Stage = "FORMING" | "FINISHING";
export type PlanStatus = "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "EXECUTED" | "SUPERSEDED" | "INVALID";
export type DecisionAction = "APPROVE" | "REJECT" | "MODIFY";
export type MachineState = "RUNNING" | "CHANGEOVER" | "IDLE" | "MAINTENANCE" | "UNSTAFFED";

export interface Machine {
  id: string; name: string; stage: Stage; technology: string; year: number;
  nominalKw: number; standbyKw: number; changeoverKw: number; initialProduct: string | null;
}
export interface Product { id: string; name: string; family: string; massG: number; resin: string }
export interface Routing { productId: string; machineId: string; rate: number; runKw: number; scrap: number }
export interface Order { id: string; productId: string; customer: string; qty: number; release: number; due: number; priority: "HIGH" | "NORMAL" }
export interface Downtime { machineId: string; start: number; end: number; kind: "MAINTENANCE" | "UNSTAFFED"; description: string }
export interface TariffPeriod { band: Band; start: number; end: number; price: number }
export interface Material { id: string; name: string; kind: string; stockKg: number; costPerKg: number }

export interface Site {
  id: string; name: string; sector: string; location: string; currency: string;
  horizonStart: string; horizonHours: number; synthetic: boolean; notice: string; tariffNotice: string;
}

export interface Weights { cost: number; energy: number; waste: number; peak: number }
export interface ScenarioConfig {
  name: string; weights: Weights; demandMultiplier: number; deadlineShiftH: number;
  enforceMaterials: boolean; timeLimitS: number; workers: number;
}

export interface ScheduledOp {
  opId: string; orderId: string; productId: string; machineId: string; stage: Stage;
  start: number; end: number; qty: number; kwh: number; scrapKg: number;
}
export interface Changeover { machineId: string; from: string; to: string; start: number; end: number; purgeKg: number; kwh: number }

export interface Kpis {
  totalKwh: number; costJod: number; peakKwh: number; peakSharePct: number;
  /** Highest average demand over one `demandWindowMin`-minute window: the scheduling slot for API plans, one hour for the mock. */
  maxDemandKw: number; demandWindowMin: number;
  wasteKg: number; scrapKg: number; purgeKg: number; changeovers: number; ordersOnTime: number; ordersTotal: number;
  makespanH: number; intensityKwhPerKg: number; goodOutputKg: number;
  machineKwh: Record<string, number>; machineUtilPct: Record<string, number>;
  /** Present only when a documented grid factor was available. */
  co2eKg?: number | null;
}
export interface HourPoint { hour: number; band: Band; price: number; kw: number; byMachine: Record<string, number> }

export interface Schedule { ops: ScheduledOp[]; changeovers: Changeover[]; hourly: HourPoint[]; kpis: Kpis; lateOrders: string[] }

export interface ValidationCheck { id: string; name: string; passed: boolean; checked: number; note?: string }
export interface Decision { action: DecisionAction; reviewer: string; comment: string; at: string; outcome: string }

export interface Plan {
  id: string; version: number; createdAt: string; createdBy: string; status: PlanStatus; scenario: ScenarioConfig;
  baseline: Schedule; optimized: Schedule; validation: ValidationCheck[]; explanation: string[];
  /**
   * Solver result. `objective`, `bound` and `gapPct` come straight from CP-SAT (lower objective is better; `bound` is the best proven
   * lower bound). They are null when the source has no proven bound (mock heuristic, reviewer-modified plans). `branches` is the
   * CP-SAT branch count (null for the mock heuristic, which does not branch). NOT_RUN = edited by a reviewer, no solver result applies.
   */
  solver: {
    engine: string; status: "OPTIMAL" | "FEASIBLE" | "NOT_RUN"; wallTimeS: number; note: string;
    branches: number | null; objective: number | null; bound: number | null; gapPct: number | null;
  };
  decisions: Decision[]; executedAt: string | null;
}
export type PlanSummary = Pick<Plan, "id" | "version" | "createdAt" | "createdBy" | "status" | "scenario"> & {
  savingsJod: number; savingsPct: number; kwhDeltaPct: number; peakDeltaPct: number; wasteDeltaPct: number; valid: boolean;
};

export interface AuditEvent { id: string; ts: string; actor: string; event: string; entity: string; detail: string }

export interface ReportMeta { id: string; planId: string; title: string; createdAt: string; status: PlanStatus; author: string }

export interface AgentStep { name: string; role: string }

export interface WorkspaceSettings {
  workspaceName: string; reviewer: string; 
  defaultWeights: Weights; timeLimitS: number; workers: number;
  requireCommentOnApprove: boolean; dualApprovalAbovePct: number;
  reduceMotion: boolean; compact: boolean;
  demoLatencyMs: number; demoFailRequests: boolean;
}
