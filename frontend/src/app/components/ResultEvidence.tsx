import { useState, type ChangeEvent } from "react";
import {
  arabicValidationLabel, FEASIBLE_NOTE, increasedTradeoffs, ORIGINAL_EXPLANATION_NOTE,
  slotMinutesOf, solverMetrics,
} from "../../lib/resultPresentation";
import type { Check, Kpis, Plan, Solver } from "../../lib/api";
import { getLang, tr } from "../i18n/core";
import { Panel } from "./ui";

type SolverFigures = Pick<Solver, "status" | "objective_value" | "best_bound" | "gap_pct"> & { num_branches: number | null };

export function SolverEvidence({ solver }: { solver: SolverFigures }) {
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {solverMetrics(solver.objective_value, solver.best_bound, solver.gap_pct, solver.num_branches).map(({ label, value }) => (
          <div key={label}><dt className="text-xs text-muted">{tr(label)}</dt><dd className="num font-medium">{tr(value)}</dd></div>
        ))}
      </dl>
      {solver.status === "FEASIBLE" && <p className="text-sm text-muted">{tr(FEASIBLE_NOTE)}</p>}
    </div>
  );
}

export function Tradeoffs({ rows }: { rows: ReturnType<typeof increasedTradeoffs> }) {
  if (!rows.length) return null;
  return (
    <aside aria-label={tr("Optimization trade-offs")} className="rounded-lg border border-line p-3">
      <h3 className="text-sm font-medium">{tr("Optimization trade-offs")}</h3>
      <ul className="mt-1 space-y-1 text-sm text-amber">
        {rows.map(({ label, n, unit, before, after, increase }) => (
          <li key={label}>{tr(label, { n })}: <bdi dir="ltr">{before} → {after} {unit} (+{increase} {unit})</bdi></li>
        ))}
      </ul>
    </aside>
  );
}

/** Arabic companion line for an English check name; redundant (and hidden) when the UI itself is Arabic. */
export function ArabicCheckLabel({ id }: { id: string }) {
  const translation = arabicValidationLabel(id);
  return translation && getLang() !== "ar" ? <div lang="ar" dir="rtl" className="text-xs text-muted">{translation}</div> : null;
}

export function OriginalExplanation({ text }: { text: string }) {
  return <><p className="text-xs text-muted">{tr(ORIGINAL_EXPLANATION_NOTE)}</p><p dir="auto" className="mt-2 whitespace-pre-wrap text-sm">{text}</p></>;
}

export function backendTradeoffs(baseline: Kpis | null, optimized: Kpis, operations?: readonly { end: number }[]) {
  if (!baseline) return [];
  const toMetrics = (kpis: Kpis) => ({ demandKw: kpis.max_demand_kw ?? null, makespanHours: kpis.makespan_hours });
  return increasedTradeoffs(toMetrics(baseline), toMetrics(optimized), slotMinutesOf(operations, optimized.makespan_hours));
}

type SavedPlan = Pick<Plan, "id" | "mission_id" | "status" | "solver" | "validation" | "explanation" | "kpis"> & Partial<Pick<Plan, "schedule">>;
type SavedEvidence = { plan: SavedPlan; baseline: Pick<SavedPlan, "kpis"> | null };

export function readSavedEvidence(text: string): SavedEvidence {
  const result = JSON.parse(text);
  const plan = result?.plan;
  const baseline = result?.baseline ?? null;
  const validKpis = (value: Kpis | undefined) => value && Number.isFinite(value.makespan_hours)
    && Array.isArray(value.hourly_profile) && value.hourly_profile.every((row) => row && Number.isFinite(row.kwh));
  if (typeof plan?.id !== "string" || typeof plan.mission_id !== "string" || typeof plan.status !== "string"
    || !validKpis(plan.kpis) || (baseline !== null && !validKpis(baseline.kpis))
    || (plan.solver != null && typeof plan.solver.status !== "string")
    || (plan.explanation != null && typeof plan.explanation.text !== "string")
    || typeof plan.validation?.summary !== "string" || !Array.isArray(plan.validation.checks)
    || !plan.validation.checks.every((check: Check) => check && typeof check.id === "string"
      && typeof check.name === "string" && typeof check.passed === "boolean")) {
    throw new Error("Invalid result");
  }
  return { plan, baseline };
}

export function SavedResult() {
  const [evidence, setEvidence] = useState<SavedEvidence | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function open(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setEvidence(null);
    setError(null);
    try {
      setEvidence(readSavedEvidence(await file.text()));
    } catch {
      setError("Choose a valid OPTIFACT plan-detail JSON export or agent trace with a plan.");
    }
  }

  return (
    <Panel title={tr("Saved optimization result")} subtitle={tr("Inspect a plan export using only the local file.")}>
      <label className="inline-flex cursor-pointer items-center rounded-lg border border-line-strong bg-raised px-3 py-2 text-[13px] text-ink transition hover:bg-hover focus-within:ring-2 focus-within:ring-lime/40">{tr("Open result JSON")}<input type="file" accept=".json,application/json" onChange={open} className="sr-only" /></label>
      {error && <p role="alert" className="mt-2 text-sm text-bad">{tr(error)}</p>}
      {evidence && <SavedResultContent evidence={evidence} />}
    </Panel>
  );
}

export function SavedResultContent({ evidence: { plan, baseline } }: { evidence: SavedEvidence }) {
  return (
    <div className="mt-4 space-y-4">
      <p className="text-sm">{[plan.mission_id, plan.id, plan.status, plan.solver?.status].filter(Boolean).join(" · ")}</p>
      {plan.solver && <SolverEvidence solver={plan.solver} />}
      {baseline
        ? <Tradeoffs rows={backendTradeoffs(baseline.kpis, plan.kpis, plan.schedule?.operations)} />
        : <p className="text-sm text-muted">{tr("Trade-offs need a plan-detail export with baseline KPIs.")}</p>}
      <h3 className="text-sm font-medium">{tr("Independent validation")} · <bdi dir="ltr">{plan.validation.summary}</bdi></h3>
      <ul className="space-y-1 text-sm">
        {plan.validation.checks.map((check) => (
          <li key={check.id}>
            {check.id} · {tr(check.passed ? "Pass" : "Fail")} · {tr(check.name)}<ArabicCheckLabel id={check.id} />
            {!check.passed && Array.isArray(check.violations) && <ul className="ms-4 list-disc">
              {check.violations.filter((message) => typeof message === "string").map((message, index) => <li key={index}>{message}</li>)}
            </ul>}
          </li>
        ))}
      </ul>
      {plan.explanation && <OriginalExplanation text={plan.explanation.text} />}
    </div>
  );
}
