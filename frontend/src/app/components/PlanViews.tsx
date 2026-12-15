import type { Plan } from "../data/types";
import { COMPARE_ROWS, SOLVER_QUALITY_COPY, changeOf, rowLabel, solverQuality, tradeOffs, type CompareRow } from "../lib/planInsights";
import { deltaPct, fmt } from "../lib/format";
import { CheckIcon, Delta, Ltr, cx } from "./ui";
import { getLang, tr } from "../i18n/core";

export { COMPARE_ROWS } from "../lib/planInsights";

export function CompareTable({ plan, compact }: { plan: Plan; compact?: boolean }) {
  // CO2e appears only when both plans have an estimate from a documented grid factor
  const co2: CompareRow[] = plan.baseline.kpis.co2eKg != null && plan.optimized.kpis.co2eKg != null
    ? [{ key: "co2eKg", label: "Estimated CO2e", unit: "kg", get: (k) => k.co2eKg ?? 0, good: "down" }] : [];
  const rows = [...(compact ? COMPARE_ROWS.slice(0, 7) : COMPARE_ROWS), ...co2];
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[440px] text-sm">
        <thead>
          <tr className="border-b border-line text-start text-[11px] uppercase tracking-wider text-faint">
            <th className="py-2 pe-3 font-medium">{tr("Metric")}</th>
            <th className="py-2 pe-3 text-end font-medium">{tr("Baseline")}</th>
            <th className="py-2 pe-3 text-end font-medium">{tr("Optimized")}</th>
            <th className="py-2 text-end font-medium">{tr("Change")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const a = r.get(plan.baseline.kpis), b = r.get(plan.optimized.kpis);
            return (
              <tr key={r.label} className="border-b border-line/60 last:border-0">
                <td className="py-2.5 pe-3 text-soft">{rowLabel(r, plan.optimized.kpis)} {r.unit && <span className="text-faint">· {r.unit}</span>}</td>
                <td className="num py-2.5 pe-3 text-end font-mono text-muted">{fmt(a, r.d ?? 0)}</td>
                <td className="num py-2.5 pe-3 text-end font-mono text-ink">{fmt(b, r.d ?? 0)}</td>
                <td className="py-2.5 text-end"><Delta value={r.abs ? b - a : deltaPct(a, b)} good={r.good} suffix={r.abs ? " pp" : "%"} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ValidationList({ plan }: { plan: Plan }) {
  const passed = plan.validation.filter((c) => c.passed).length;
  return (
    <div>
      <div className="mb-3 flex items-center justify-between text-xs">
        <span className="text-muted">{tr("Independent validation")}</span>
        <span className={cx("num font-medium", passed === plan.validation.length ? "text-good" : "text-amber")}>{tr("{n}/{total} checks passed", { n: passed, total: plan.validation.length })}</span>
      </div>
      <ul className="space-y-1.5">
        {plan.validation.map((c) => (
          <li key={c.id} className="flex items-start gap-2.5 rounded-lg bg-base/60 px-3 py-2">
            <CheckIcon ok={c.passed} />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] text-ink">{tr(c.name)}</div>
              {c.note && <div dir="auto" className={cx("text-xs", c.passed ? "text-muted" : "text-bad")}>{c.note}</div>}
            </div>
            <span className="num font-mono text-[11px] text-faint">{c.checked}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Labels engine-written English text in a non-English UI. */
export const EnglishNote = () => getLang() === "en" ? null : (
  <p className="mb-2.5 text-[11px] text-faint" data-testid="explanation-lang-note">{tr("Generated in English by the planning engine and shown unchanged — figures are not re-translated to avoid altering them.")}</p>
);

/**
 * The narrative is generated in English (by the backend, or by the mock engine) with numbers embedded in free text; there is no
 * safe localization mechanism for it, so it is shown verbatim, marked as English (lang/dir) and labelled in non-English UIs.
 */
export function Explanation({ plan }: { plan: Plan }) {
  return (
    <div>
      <EnglishNote />
      <ul className="space-y-2.5" lang="en" dir="ltr">
      {plan.explanation.map((t, i) => (
        <li key={i} className="flex gap-3 text-sm leading-relaxed text-soft">
          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-lime" />{t}
        </li>
      ))}
      </ul>
    </div>
  );
}

/** Solver claim strength plus the raw CP-SAT figures: objective, best proven lower bound, gap, branches. */
export function SolverDetails({ plan }: { plan: Plan }) {
  const s = plan.solver, q = solverQuality(s), copy = SOLVER_QUALITY_COPY[q];
  const items: [string, string][] = [
    [tr("Status"), s.status],
    [tr("Objective value"), s.objective != null ? fmt(s.objective) : "—"],
    [tr("Best proven lower bound"), s.bound != null ? fmt(s.bound) : "—"],
    [tr("Optimality gap"), s.gapPct != null ? `${fmt(s.gapPct, 2)}%` : "—"],
    [tr("Solve time"), `${fmt(s.wallTimeS, 1)} s`],
    [tr("Branches"), s.branches != null ? fmt(s.branches) : "—"],
  ];
  return (
    <div data-quality={q}>
      <div className={cx("rounded-lg border px-3 py-2.5", q === "optimal" ? "border-good/25 bg-good/[.04]" : "border-amber/25 bg-amber/[.05]")}>
        <div className={cx("text-[13px] font-medium", q === "optimal" ? "text-good" : "text-amber")}>{tr(copy.title)}</div>
        <p className="mt-1 text-xs leading-relaxed text-soft">{tr(copy.body, { gap: s.gapPct != null ? fmt(s.gapPct, 1) : "" })}</p>
      </div>
      {q !== "not_run" && <><dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3">
        {items.map(([k, v]) => <div key={k}><dt className="text-faint">{k}</dt><dd className="num mt-0.5 font-mono text-ink"><Ltr>{v}</Ltr></dd></div>)}
      </dl>
      <p className="mt-2.5 text-[11px] text-faint">{tr("Lower objective is better. It combines the weighted cost, energy, waste and peak terms in the solver's internal units.")}</p></>}
    </div>
  );
}

/** ▲/▼ shows which way the number moved; the word and colour say whether that is better or worse. */
export function ChangeTag({ metric, baseline, optimized }: { metric: string; baseline: number; optimized: number }) {
  const change = changeOf(COMPARE_ROWS.find((r) => r.key === metric)?.good ?? "down", baseline, optimized);
  if (change === "same") return null;
  const label = change === "improved" ? tr("Improved") : tr("Worse");
  return (
    <span data-change={change} className={cx("ms-2 inline-flex items-center gap-1 text-[11px]", change === "improved" ? "text-lime" : "text-amber")}>
      <span aria-hidden>{optimized > baseline ? "▲" : "▼"}</span>{label}
    </span>
  );
}

/** Metrics the optimized plan makes worse — shown explicitly so the reviewer weighs them before approving. */
export function TradeOffs({ plan }: { plan: Plan }) {
  const list = tradeOffs(plan);
  if (!list.length) return null;
  return (
    <div role="note" className="rounded-xl border border-amber/25 bg-amber/[.05] px-4 py-3">
      <div className="text-[13px] font-medium text-amber">{tr("Trade-offs to review")}</div>
      <ul className="mt-1.5 space-y-1 text-xs text-soft">
        {list.map((t) => (
          <li key={t.key} data-key={t.key}>
            {rowLabel(t, plan.optimized.kpis)}: <Ltr className="num font-mono">{fmt(t.baseline, t.d)} → <span className="text-amber">{fmt(t.optimized, t.d)}</span>{t.unit && ` ${t.unit}`}</Ltr>
            <ChangeTag metric={t.key} baseline={t.baseline} optimized={t.optimized} />
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-[11px] text-faint">{tr("These metrics get worse compared with the baseline in exchange for the gains above.")}</p>
    </div>
  );
}
