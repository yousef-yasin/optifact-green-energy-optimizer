import { useState } from "react";
import { dirOf, getLang, tr } from "../i18n/core";
import type { Schedule, ScheduledOp } from "../data/types";
import { data } from "../data/service";
import { useAsync } from "../lib/hooks";
import { FAMILY_LABEL, FAMILY_ORDER, familyColor } from "../lib/colors";
import { fmt, hourLabel, hourRange } from "../lib/format";
import { scheduleRows } from "../lib/plant";
import { bandSpans } from "../lib/bands";
import { Ltr } from "./ui";

/**
 * Machine timeline: ops coloured by product family, changeovers & downtime hatched. Peak shading comes from the plan's own hourly
 * tariff bands; machines, product families and downtime come from the connected plant.
 */
export function Gantt({ schedule }: { schedule: Schedule }) {
  const { ops, changeovers, hourly } = schedule;
  const H = Math.max(hourly.length, ...ops.map((o) => Math.ceil(o.end)), 1);
  const pct = (h: number) => `${(h / H) * 100}%`;
  const [hover, setHover] = useState<ScheduledOp | null>(null);
  const reference = useAsync(() => data.reference());
  const downtimes = reference.data?.downtimes ?? [];
  const spans = bandSpans(hourly).filter((s) => s.band === "PEAK");
  const familyOf = new Map(reference.data?.products.map((p) => [p.id, p.family]));
  const used = new Set(ops.map((o) => familyOf.get(o.productId)).filter((f): f is string => !!f));
  const families = [...FAMILY_ORDER.filter((f) => used.has(f)), ...[...used].filter((f) => !FAMILY_ORDER.includes(f))];
  return (
    <div dir="ltr">
      <div className="overflow-x-auto">
        <div className="min-w-[720px]">
          <div className="relative ml-20 h-6 text-[10px] text-faint">
            {Array.from({ length: Math.ceil(H / 12) }, (_, i) => i * 12).map((h) => (
              <span key={h} className="absolute -translate-x-0 font-mono" style={{ left: pct(h) }}>{hourLabel(h)}</span>
            ))}
          </div>
          {scheduleRows(schedule, reference.data?.machines).map((m) => (
            <div key={m.id} className="flex items-center border-t border-line/70 py-1.5">
              <div className="w-20 shrink-0 pr-2">
                <div className="font-mono text-xs text-ink">{m.id}</div>
                <div className="text-[10px] text-faint">{tr(m.stage === "FORMING" ? "Forming" : "Finishing")}</div>
              </div>
              <div className="relative h-8 flex-1 rounded-md bg-base">
                {spans.map((s) => <div key={s.x1} className="absolute inset-y-0 bg-amber/[.07]" style={{ left: pct(s.x1), width: pct(s.x2 - s.x1) }} />)}
                {downtimes.filter((d) => d.machineId === m.id).map((d) => (
                  <div key={d.start} title={`${tr(d.description)} (${hourRange(d.start, d.end)})`}
                    className="hatch absolute inset-y-0 rounded-sm border border-white/10" style={{ left: pct(d.start), width: pct(d.end - d.start) }} />
                ))}
                {changeovers.filter((c) => c.machineId === m.id).map((c) => (
                  <div key={`${c.start}`} title={tr("Changeover {from} → {to} · {kg} kg purge", { from: c.from, to: c.to, kg: fmt(c.purgeKg) })}
                    className="absolute inset-y-1.5 rounded-sm bg-amber/70" style={{ left: pct(c.start), width: pct(Math.max(0.25, c.end - c.start)) }} />
                ))}
                {ops.filter((o) => o.machineId === m.id).map((o) => {
                  return (
                    <button key={o.opId} onMouseEnter={() => setHover(o)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(o)} onBlur={() => setHover(null)}
                      aria-label={tr("{op} {product} on {machine}, {from} to {to}", { op: o.opId, product: o.productId, machine: o.machineId, from: hourLabel(o.start), to: hourLabel(o.end) })}
                      className="absolute inset-y-1 rounded-[4px] border-x border-panel transition-[filter,transform] hover:z-10 hover:brightness-125 focus:z-10"
                      style={{ left: pct(o.start), width: pct(o.end - o.start), background: familyColor(familyOf.get(o.productId)) }} />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
      {reference.error && <p role="alert" className="mt-2 text-xs text-bad" dir="auto">{tr("Plant data could not be loaded, so downtime windows and product families are missing from this chart.")}</p>}
      <div dir={dirOf(getLang())} className="mt-3 flex min-h-[34px] flex-wrap items-center justify-between gap-3 border-t border-line pt-3 text-[11px] text-muted">
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {families.map((f) => <span key={f} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: familyColor(f) }} />{tr(FAMILY_LABEL[f] ?? f)}</span>)}
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-amber/70" />{tr("Changeover")}</span>
          <span className="flex items-center gap-1.5"><span className="hatch h-2.5 w-2.5 rounded-sm border border-white/20" />{tr("Downtime")}</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-amber/20" />{tr("Peak tariff")}</span>
        </div>
        {hover && (
          <div className="num font-mono text-soft">
            <Ltr>{hover.opId} · {hover.productId} · {fmt(hover.qty)} u</Ltr> · {hourRange(hover.start, hover.end)} · <Ltr>{fmt(hover.kwh)} kWh</Ltr>
          </div>
        )}
      </div>
    </div>
  );
}
