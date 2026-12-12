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

interface TradeoffKpis { hourlyDemandKw: number | null; makespanHours: number }

export function increasedTradeoffs(baseline: TradeoffKpis, optimized: TradeoffKpis) {
  return ([
    { label: "Peak hourly demand", unit: "kW", before: baseline.hourlyDemandKw, after: optimized.hourlyDemandKw },
    { label: "Makespan", unit: "h", before: baseline.makespanHours, after: optimized.makespanHours },
  ]).flatMap(({ label, unit, before, after }) => {
    if (before == null || after == null || !Number.isFinite(before) || !Number.isFinite(after) || after <= before) return [];
    return [{ label, unit, before, after, increase: Number((after - before).toFixed(3)) }];
  });
}

export function peakHourlyDemand(profile: readonly { kwh: number }[]) {
  // Each bucket is one hour. kWh per bucket equals the mean kW over that hour.
  return profile.length ? Math.max(...profile.map(({ kwh }) => kwh)) : null;
}
