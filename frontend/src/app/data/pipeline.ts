/**
 * Agent-pipeline run state shared by the mock and API data sources.
 *
 * The backend trace (GET /api/missions/{id}/trace) lists one run per agent that
 * actually started. While the mission is in progress an agent without a run is
 * still waiting (or starting); only after it ended was it "not_run" — never failed. Mission outcomes keep the backend's vocabulary so the UI can
 * tell "no solution found in time" apart from "proved infeasible".
 */

export type StageState = "pending" | "running" | "completed" | "warning" | "blocked" | "failed" | "skipped" | "not_run";
/** One recorded tool call. `service` names the outside service that answered; null for the agent's own calculations. */
export interface ToolCall { tool: string; ok: boolean; ms: number; input: unknown; output: unknown; error: string | null; service: string | null }
export interface PipelineStage { name: string; role: string; state: StageState; summary?: string | null; ms?: number | null; calls?: ToolCall[] }

const SERVICES: Record<string, string> = { fetch_grid_carbon_intensity: "Our World in Data", fetch_site_weather: "Open-Meteo" };
/** The language-model call counts as external only when the model really answered, not when the agent fell back to its own text. */
export function serviceOf(tool: string, result: unknown): string | null {
  if (tool === "llm_phrase_with_numeric_grounding") return (result as { source?: unknown } | null)?.source === "llm" ? "Ollama" : null;
  return SERVICES[tool] ?? null;
}

/** Terminal mission outcomes without an approvable plan. UNKNOWN = ended without a plan for an unrecognised reason. */
export type MissionOutcome = "NO_SOLUTION" | "INFEASIBLE" | "BLOCKED" | "FAILED" | "UNKNOWN";

export class MissionRunError extends Error {
  readonly missionId: string | null;
  readonly outcome: MissionOutcome;
  /** CP-SAT status reported by the Optimization agent, when it ran (e.g. UNKNOWN, INFEASIBLE). */
  readonly solverStatus: string | null;
  /** The backend's own failure reason (mission.error), shown verbatim. */
  readonly reason: string;
  readonly stages: PipelineStage[];
  constructor(o: { missionId: string | null; outcome: MissionOutcome; solverStatus?: string | null; reason: string; stages: PipelineStage[] }) {
    super(o.reason);
    this.name = "MissionRunError";
    this.missionId = o.missionId; this.outcome = o.outcome; this.solverStatus = o.solverStatus ?? null;
    this.reason = o.reason; this.stages = o.stages;
  }
}
export const isMissionRunError = (e: unknown): e is MissionRunError => e instanceof Error && e.name === "MissionRunError" && "stages" in e;

const STATE: Record<string, StageState> = {
  PENDING: "pending", RUNNING: "running", COMPLETED: "completed", WARNING: "warning",
  BLOCKED: "blocked", FAILED: "failed", SKIPPED: "skipped",
};

interface TraceLike {
  pipeline: string[];
  runs: { agent: string; role?: string; status: string; summary?: string | null; error?: string | null; duration_ms?: number | null;
    tool_calls?: { tool: string; result?: unknown; arguments?: unknown; status?: string; duration_ms?: number; error?: string | null }[] }[];
}

/**
 * One stage per pipeline agent, in pipeline order. Pass `live` while the mission is in progress: `currentAgent` is set by the
 * orchestrator before that agent's worker has recorded its run, so it already counts as running.
 */
export function stagesFromTrace(t: TraceLike, roles: Record<string, string> = {}, live?: { currentAgent: string | null }): PipelineStage[] {
  const reached = Math.max(live?.currentAgent ? t.pipeline.indexOf(live.currentAgent) : -1, ...t.runs.map((r) => t.pipeline.indexOf(r.agent)));
  return t.pipeline.map((name, i) => {
    const runs = t.runs.filter((r) => r.agent === name);
    const r = runs[runs.length - 1];
    if (!r) {
      const state: StageState = !live || i < reached ? "not_run" : name === live.currentAgent ? "running" : "pending";
      return { name, role: roles[name] ?? "", state };
    }
    return { name, role: r.role || roles[name] || "", state: STATE[r.status] ?? "failed", summary: r.error ?? r.summary ?? null, ms: r.duration_ms ?? null,
      calls: (r.tool_calls ?? []).map((c) => ({ tool: c.tool, ok: c.status !== "ERROR", ms: c.duration_ms ?? 0, input: c.arguments ?? null, output: c.result ?? null, error: c.error ?? null, service: serviceOf(c.tool, c.result) })) };
  });
}

/** CP-SAT status from the Optimization agent's solve tool call, if it ran. */
export function solverStatusFromTrace(t: TraceLike): string | null {
  for (const r of t.runs) {
    for (const c of r.tool_calls ?? []) {
      if (c.tool === "solve_cpsat_model" && c.result && typeof c.result === "object") {
        const s = (c.result as Record<string, unknown>).status;
        if (typeof s === "string") return s;
      }
    }
  }
  return null;
}

export function outcomeOf(missionStatus: string): MissionOutcome {
  return (["NO_SOLUTION", "INFEASIBLE", "BLOCKED", "FAILED"] as const).find((s) => s === missionStatus) ?? "UNKNOWN";
}

/** The stage that stopped the run: first failed, else first blocked. */
export const stoppingStage = (stages: PipelineStage[]) =>
  stages.find((s) => s.state === "failed") ?? stages.find((s) => s.state === "blocked") ?? null;

/** English source copy (translated by the caller) for each outcome. */
export function failureCopy(outcome: MissionOutcome, solverStatus: string | null): { title: string; body: string } {
  switch (outcome) {
    case "NO_SOLUTION":
      return solverStatus === "UNKNOWN"
        ? { title: "No plan found within the time limit", body: "The solver stopped without finding a schedule (status UNKNOWN). This does not prove the scenario is infeasible — a longer time limit may find a plan." }
        : { title: "No plan found", body: "The solver did not return a schedule, so nothing was sent for approval. Infeasibility has not been established." };
    case "INFEASIBLE":
      return { title: "Scenario is infeasible", body: "The solver proved that no schedule satisfies every hard constraint. Relax the scenario (deadlines, demand or material rules) and run again." };
    case "BLOCKED":
      return { title: "Mission blocked", body: "An agent stopped the workflow before a plan could be approved." };
    case "FAILED":
      return { title: "Mission failed", body: "An agent raised an error and the mission was stopped." };
    default:
      return { title: "Mission ended without a plan", body: "The backend finished the mission but returned no plan." };
  }
}
