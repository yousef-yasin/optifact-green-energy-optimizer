/**
 * DataService — the single seam between the UI and its data.
 *
 * Every page talks only to `data` (below) through this interface. Today it is
 * backed by `mockService` (synthetic data + client-side demo scheduler). To
 * connect the real FastAPI backend later, implement `DataService` with the
 * typed client in `src/lib/api.ts` (see the endpoint map next to each method)
 * and select it with VITE_DATA_SOURCE=api. No component changes are needed.
 */
import type {
  AgentStep, AuditEvent, DecisionAction, Downtime, Machine, Material, Order, Plan, PlanSummary, Product,
  ReportMeta, Routing, ScenarioConfig, Site, TariffPeriod,
} from "./types";
import { getMockService } from "./mock/mockService";
import type { LoadStatus } from "./storage";

export interface Reference {
  site: Site; machines: Machine[]; products: Product[]; routings: Routing[]; orders: Order[];
  downtimes: Downtime[]; tariff: TariffPeriod[]; materials: Material[]; agents: AgentStep[];
}
export interface Telemetry { hour: number; minute: number; totalKw: number; machineKw: Record<string, number>; priceJod: number }
export interface Modification { opId: string; machineId?: string; startHour?: number }

/** Where demo state lives and what happened when it was loaded (mock source only). */
export interface PersistenceInfo { persistent: boolean; status: LoadStatus; detail?: string; savedAt?: string; lastError?: string }

export interface DataService {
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
  runOptimization(cfg: ScenarioConfig, createdBy: string, onStep?: (index: number) => void): Promise<Plan>;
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

const source = (import.meta.env.VITE_DATA_SOURCE as string | undefined) ?? "mock";
if (source !== "mock") console.warn(`[OPTIFACT] VITE_DATA_SOURCE="${source}" has no adapter yet — using mock data.`);

export const data: DataService = getMockService();
