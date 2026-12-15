/**
 * DataService — the single seam between the UI and its data.
 *
 * Every page talks only to `data` (below) through this interface. It is backed
 * by `mockService` (synthetic data + client-side demo scheduler) by default, or
 * by `apiService` (real HTTP to the FastAPI backend via src/lib/api.ts) when
 * built with `npm run build` / served with `npm run dev:api` (VITE_DATA_SOURCE=api).
 */
import type {
  AgentStep, AuditEvent, DecisionAction, Downtime, Machine, Material, Order, Plan, PlanSummary, Product,
  ReportMeta, Routing, ScenarioConfig, Site, TariffPeriod,
} from "./types";
import { getMockService } from "./mock/mockService";
import { createApiService } from "./api/apiService";
import type { LoadStatus } from "./storage";
import type { PipelineStage } from "./pipeline";
import type { Dataset, DatasetCreated, DatasetSummary } from "../../lib/api";

export interface Reference {
  site: Site; machines: Machine[]; products: Product[]; routings: Routing[]; orders: Order[];
  downtimes: Downtime[]; tariff: TariffPeriod[]; materials: Material[]; agents: AgentStep[];
}
export interface Telemetry { hour: number; minute: number; totalKw: number; machineKw: Record<string, number>; priceJod: number }
export interface Modification { opId: string; machineId?: string; startHour?: number }

/** Where demo state lives and what happened when it was loaded (mock source only). */
export interface PersistenceInfo { persistent: boolean; status: LoadStatus; detail?: string; savedAt?: string; lastError?: string }

/** The user's own factory data (API only). The selected data set is what every page shows and every mission uses. */
export interface FactoryDataService {
  activeId(): string;
  select(id: string): void;
  list(): Promise<DatasetSummary[]>;
  raw(id: string): Promise<Dataset>;
  save(d: Dataset, by: string): Promise<DatasetCreated>;
  importFile(f: File, by: string): Promise<DatasetCreated>;
  workbookUrl(id: string): string;
}

export interface DataService {
  readonly factoryData?: FactoryDataService;
  /** What every agent did for the mission of a saved plan, with its tool calls (API only). */
  agentRuns?(planId: string): Promise<PipelineStage[]>;
  readonly source: "mock" | "api";
  /** Browser persistence status; an API adapter returns null (server is the source of truth). */
  persistence(): PersistenceInfo | null;
  /** POST /api/datasets/demo/reset — restore the seeded demo state. */
  resetDemo(): Promise<void>;
  /** GET /api/datasets/{id} + /api/overview */
  reference(): Promise<Reference>;
  /** GET /api/missions → plans (summary) */
  listPlans(): Promise<PlanSummary[]>;
  /** GET /api/plans/{id} */
  getPlan(id: string): Promise<Plan>;
  /** Most recent executed (else approved) plan — drives Overview/Assets/Analytics. */
  activePlan(): Promise<Plan>;
  /** POST /api/missions then poll /api/missions/{id}/trace */
  /**
   * Rejects with MissionRunError (see ./pipeline) when the mission ends without an approvable plan;
   * `stages` carries the per-agent state (completed / blocked / failed / not run) when the source knows it.
   */
  runOptimization(cfg: ScenarioConfig, createdBy: string, onStep?: (index: number, stages?: PipelineStage[]) => void): Promise<Plan>;
  /** POST /api/plans/{id}/decision */
  decide(id: string, body: { action: DecisionAction; reviewer: string; comment: string; modification?: Modification }): Promise<Plan>;
  /** POST /api/plans/{id}/execute (simulated release) */
  execute(id: string, actor: string): Promise<Plan>;
  /** GET /api/audit */
  audit(): Promise<AuditEvent[]>;
  /** Derived from plans; GET /api/plans/{id}/report.{pdf|xlsx|csv} for files */
  reports(): Promise<ReportMeta[]>;
  /** Simulated plant telemetry (no backend endpoint yet). */
  subscribeTelemetry(cb: (t: Telemetry) => void): () => void;
}

/** Resolve VITE_DATA_SOURCE: "api" → live FastAPI backend, "mock" (default) → synthetic demo. */
export function resolveSource(raw: string | undefined): "mock" | "api" {
  const v = (raw ?? "mock").trim().toLowerCase();
  if (v === "api") return "api";
  if (v !== "mock") console.warn(`[OPTIFACT] Unknown VITE_DATA_SOURCE="${raw}" — expected "api" or "mock"; using mock data.`);
  return "mock";
}

export const dataSource = resolveSource(import.meta.env.VITE_DATA_SOURCE as string | undefined);
export const data: DataService = dataSource === "api" ? createApiService() : getMockService();
