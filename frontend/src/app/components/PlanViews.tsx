import type { Kpis, Plan } from "../data/types";
import { deltaPct, fmt } from "../lib/format";
import { CheckIcon, Delta, cx } from "./ui";
import { ArabicCheckLabel } from "./ResultEvidence";

type Row = { label: string; unit: string; get: (k: Kpis) => number; d?: number; good: "down" | "up"; abs?: boolean };
export const COMPARE_ROWS: Row[] = [
  { label: "Energy", unit: "kWh", get: (k) => k.totalKwh, good: "down" },
  { label: "Electricity cost", unit: "JOD", get: (k) => k.costJod, good: "down", d: 1 },
  { label: "Peak-band energy", unit: "kWh", get: (k) => k.peakKwh, good: "down" },
  { label: "Peak-band share", unit: "%", get: (k) => k.peakSharePct, good: "down", d: 1, abs: true },
  { label: "Max hourly demand", unit: "kW", get: (k) => k.maxDemandKw, good: "down" },
  { label: "Material waste", unit: "kg", get: (k) => k.wasteKg, good: "down" },
  { label: "Changeovers", unit: "", get: (k) => k.changeovers, good: "down" },
  { label: "Orders on time", unit: "", get: (k) => k.ordersOnTime, good: "up" },
  { label: "Energy intensity", unit: "kWh/kg", get: (k) => k.intensityKwhPerKg, good: "down", d: 2 },
  { label: "Makespan", unit: "h", get: (k) => k.makespanH, good: "down", d: 1 },
];

export function CompareTable({ plan, compact }: { plan: Plan; compact?: boolean }) {
  const rows = compact ? COMPARE_ROWS.slice(0, 7) : COMPARE_ROWS;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[440px] text-sm">
        <thead>
          <tr className="border-b border-line text-left text-[11px] uppercase tracking-wider text-faint">
            <th className="py-2 pr-3 font-medium">Metric</th>
            <th className="py-2 pr-3 text-right font-medium">Baseline</th>
            <th className="py-2 pr-3 text-right font-medium">Optimized</th>
            <th className="py-2 text-right font-medium">Change</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const a = r.get(plan.baseline.kpis), b = r.get(plan.optimized.kpis);
            return (
              <tr key={r.label} className="border-b border-line/60 last:border-0">
                <td className="py-2.5 pr-3 text-soft">{r.label} {r.unit && <span className="text-faint">· {r.unit}</span>}</td>
                <td className="num py-2.5 pr-3 text-right font-mono text-muted">{fmt(a, r.d ?? 0)}</td>
                <td className="num py-2.5 pr-3 text-right font-mono text-ink">{fmt(b, r.d ?? 0)}</td>
                <td className="py-2.5 text-right"><Delta value={r.abs ? b - a : deltaPct(a, b)} good={r.good} suffix={r.abs ? " pp" : "%"} /></td>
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
        <span className="text-muted">Independent validation</span>
        <span className={cx("num font-medium", passed === plan.validation.length ? "text-good" : "text-amber")}>{passed}/{plan.validation.length} checks passed</span>
      </div>
      <ul className="space-y-1.5">
        {plan.validation.map((c) => (
          <li key={c.id} className="flex items-start gap-2.5 rounded-lg bg-base/60 px-3 py-2">
            <CheckIcon ok={c.passed} />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] text-ink">{c.name}</div>
              <ArabicCheckLabel id={c.id} />
              {c.note && <div className={cx("text-xs", c.passed ? "text-muted" : "text-bad")}>{c.note}</div>}
            </div>
            <span className="num font-mono text-[11px] text-faint">{c.checked}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Explanation({ plan }: { plan: Plan }) {
  return (
    <ul className="space-y-2.5">
      {plan.explanation.map((t, i) => (
        <li key={i} className="flex gap-3 text-sm leading-relaxed text-soft">
          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-lime" />{t}
        </li>
      ))}
    </ul>
  );
}
