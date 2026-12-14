export const FEASIBLE_NOTE = "FEASIBLE means the solver found a solution. It did not prove that the solution is optimal.";
export const ORIGINAL_EXPLANATION_NOTE = "Original backend text. A verified Arabic translation is unavailable.";

const ARABIC_CHECKS: Readonly<Record<string, string>> = {
  C10: "إعادة حساب استهلاك الطاقة للعملية بصورة مستقلة من جدول مسارات التشغيل",
  C11: "إعادة حساب قيمة دالة الهدف للمحلّل من جدول الإنتاج",
  C12: "التحقق من اتساق حالة الحل المعلنة مع الحد المثبت",
};

export function arabicValidationLabel(id: string) {
  return ARABIC_CHECKS[id];
}

export function solverMetrics(objective?: number | null, lowerBound?: number | null, gapPct?: number | null, branches?: number | null) {
  const format = (value: number | null | undefined, suffix = "") =>
    typeof value === "number" && Number.isFinite(value)
      ? `${value.toLocaleString("en-US", { maximumFractionDigits: 3 })}${suffix}`
      : "Unavailable";
  return [
    { label: "Solver objective value", value: format(objective) },
    { label: "Best proven lower bound", value: format(lowerBound) },
    { label: "Optimality gap", value: format(gapPct, "%") },
    { label: "Branches", value: format(branches) },
  ];
}

/** `demandKw` is the backend KPI `max_demand_kw`: the highest average demand over one scheduling slot. */
interface TradeoffKpis { demandKw: number | null; makespanHours: number }

/** Labels are i18n keys; `{n}` is the slot length in minutes, when the result states it. */
export function increasedTradeoffs(baseline: TradeoffKpis, optimized: TradeoffKpis, slotMinutes: number | null = null) {
  return ([
    { label: slotMinutes ? "Max {n}-min demand" : "Max demand", unit: "kW", before: baseline.demandKw, after: optimized.demandKw },
    { label: "Makespan", unit: "h", before: baseline.makespanHours, after: optimized.makespanHours },
  ]).flatMap(({ label, unit, before, after }) => {
    if (before == null || after == null || !Number.isFinite(before) || !Number.isFinite(after) || after <= before) return [];
    return [{ label, n: slotMinutes ?? "", unit, before, after, increase: Number((after - before).toFixed(3)) }];
  });
}

/** Slot length implied by a saved plan: its makespan in hours over its last operation's end slot. Null if it cannot be established. */
export function slotMinutesOf(operations: readonly { end: number }[] | undefined, makespanHours: number) {
  const end = Array.isArray(operations) && operations.length ? Math.max(...operations.map((o) => o?.end)) : 0;
  const minutes = (makespanHours * 60) / end;
  return end > 0 && Number.isInteger(Math.round(minutes * 1e3) / 1e3) ? Math.round(minutes) : null;
}
