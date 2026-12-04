import type { HourPoint } from "../data/types";

/** Group contiguous hours of the same tariff band into shaded spans. */
export function bandSpans(points: { hour: number; band: HourPoint["band"] }[]) {
  const spans: { band: HourPoint["band"]; x1: number; x2: number }[] = [];
  for (const p of points) {
    const last = spans[spans.length - 1];
    if (last && last.band === p.band && last.x2 === p.hour) last.x2 = p.hour + 1;
    else spans.push({ band: p.band, x1: p.hour, x2: p.hour + 1 });
  }
  return spans;
}
