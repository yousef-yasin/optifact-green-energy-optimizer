/**
 * Lookups over the connected plant's reference data (GET /api/datasets/{id}, or the mock service in demo mode).
 * Nothing here has a default: when the source does not provide a value the result is null, and the view says so.
 */
import type { Machine, ScheduledOp, Schedule, Stage, TariffPeriod } from "../data/types";

/** Clock hour (0–24) at which the horizon starts; the tariff repeats daily from there, as in the backend. */
export function startClock(horizonStart: string | null | undefined): number {
  const d = new Date(horizonStart ?? "");
  return Number.isNaN(d.getTime()) ? 0 : d.getHours() + d.getMinutes() / 60;
}
const clockAt = (hour: number, start: number) => (((start + hour) % 24) + 24) % 24;

/** Tariff period in force `hour` hours into the horizon; null when the tariff does not cover it. */
export function tariffAt(tariff: TariffPeriod[], hour: number, start = 0): TariffPeriod | null {
  const c = clockAt(hour, start);
  return tariff.find((t) => c >= t.start && c < t.end) ?? null;
}

/** Next hour at which the tariff band differs from the one in force at `hour`. */
export function nextTariffChange(tariff: TariffPeriod[], hour: number, start = 0): { clock: number; period: TariffPeriod } | null {
  const now = tariffAt(tariff, hour, start);
  if (!now) return null;
  for (let h = hour + 1; h < hour + 25; h++) {
    const period = tariffAt(tariff, h, start);
    if (period && period.band !== now.band) return { clock: clockAt(h, start), period };
  }
  return null;
}

/** "0.142", or null when the source gave no usable price. */
export const priceText = (t: TariffPeriod | null | undefined): string | null => (t && Number.isFinite(t.price) ? t.price.toFixed(3) : null);

/** Timeline rows: the plant's machines, plus any machine the plan uses that the plant data does not list. */
export function scheduleRows(schedule: Pick<Schedule, "ops">, machines: Machine[] | null | undefined): { id: string; stage: Stage }[] {
  const rows = (machines ?? []).map(({ id, stage }) => ({ id, stage }));
  for (const o of schedule.ops) if (!rows.some((r) => r.id === o.machineId)) rows.push({ id: o.machineId, stage: o.stage });
  return rows;
}

/** Machines that can run `op`, from the plant's routings (same stage only). */
export function eligibleMachines(op: Pick<ScheduledOp, "productId" | "stage">, routings: { productId: string; machineId: string }[], machines: Machine[]): Machine[] {
  const ids = new Set(routings.filter((r) => r.productId === op.productId).map((r) => r.machineId));
  return machines.filter((m) => m.stage === op.stage && ids.has(m.id));
}
