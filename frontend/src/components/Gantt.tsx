import { useMemo, useState } from "react";
import type { Dataset, Plan } from "../lib/api";
import { BAND_COLORS, BAND_LABEL, FAMILY_COLORS, clock, familyOf, fmt } from "../lib/format";

interface Props { plan: Plan; dataset: Dataset; highlight?: string | null; onSelect?: (opId: string) => void }

type Tip = { x: number; y: number; lines: string[] } | null;

export default function Gantt({ plan, dataset, highlight, onSelect }: Props) {
  const H = dataset.derived.horizon_slots;
  const sm = dataset.info.slot_minutes;
  const start = dataset.info.horizon_start;
  const machines = dataset.machines;
  const [tip, setTip] = useState<Tip>(null);
  const pct = (s: number) => `${(s / H) * 100}%`;

  const downtime = useMemo(() => {
    const per: Record<string, { a: number; b: number; kind: string; d: string }[]> = {};
    for (const d of dataset.downtimes) {
      (per[d.machine_id] ??= []).push({ a: (d.start_hour * 60) / sm, b: (d.end_hour * 60) / sm, kind: d.kind, d: d.description });
    }
    return per;
  }, [dataset, sm]);
  const hours = dataset.info.horizon_hours;
  const tariff = dataset.derived.tariff_by_hour;
  const families = Array.from(new Set(plan.schedule.operations.map((o) => familyOf(o.product_id))));

  return (
    <div className="relative select-none">
      {/* tariff strip */}
      <div className="flex">
        <div className="w-28 shrink-0 pr-2 text-right text-[10px] font-medium uppercase tracking-wider text-muted">Tariff</div>
        <div className="relative h-3 flex-1 overflow-hidden rounded-sm">
          {tariff.map((t) => (
            <div key={t.hour} className="absolute inset-y-0" title={`${BAND_LABEL[t.band]} ${t.price} JOD/kWh`}
              style={{ left: `${(t.hour / hours) * 100}%`, width: `${100 / hours}%`, background: BAND_COLORS[t.band], opacity: t.band === "SHOULDER" ? 1 : 0.85 }} />
          ))}
        </div>
      </div>
      {/* hour axis */}
      <div className="mt-1 flex">
        <div className="w-28 shrink-0" />
        <div className="relative h-4 flex-1 text-[10px] text-muted">
          {Array.from({ length: hours / 6 + 1 }, (_, i) => i * 6).map((h) => (
            <span key={h} className="absolute -translate-x-1/2 num" style={{ left: `${(h / hours) * 100}%` }}>
              {h % 24 === 0 ? clock(start, (h * 60) / sm, sm).split(" ")[0] : `${String(h % 24).padStart(2, "0")}h`}
            </span>
          ))}
        </div>
      </div>
      <div className="mt-1 space-y-1.5">
        {machines.map((m) => {
          const ops = plan.schedule.operations.filter((o) => o.machine_id === m.id);
          const cos = plan.schedule.changeovers.filter((c) => c.machine_id === m.id && c.end > c.start);
          return (
            <div key={m.id} className="flex items-center">
              <div className="w-28 shrink-0 pr-2 text-right">
                <div className="text-[12px] font-semibold text-forest-950">{m.id}</div>
                <div className="truncate text-[10px] text-muted" title={m.name}>{m.technology}</div>
              </div>
              <div className="relative h-9 flex-1 rounded-md bg-surface ring-1 ring-inset ring-line">
                {Array.from({ length: hours / 24 - 1 }, (_, i) => (i + 1) * 24).map((h) => (
                  <div key={h} className="absolute inset-y-0 w-px bg-line" style={{ left: `${(h / hours) * 100}%` }} />
                ))}
                {(downtime[m.id] ?? []).map((d, i) => (
                  <div key={i} className={`absolute inset-y-0 ${d.kind === "MAINTENANCE" ? "down" : "bg-stone-200/60"}`}
                    style={{ left: pct(d.a), width: pct(d.b - d.a) }}
                    onMouseMove={(e) => setTip({ x: e.clientX, y: e.clientY, lines: [d.kind === "MAINTENANCE" ? "Planned maintenance" : "Unstaffed period", d.d] })}
                    onMouseLeave={() => setTip(null)} />
                ))}
                {cos.map((c, i) => (
                  <div key={i} className="hatch absolute inset-y-1.5 rounded-sm"
                    style={{ left: pct(c.start), width: pct(c.end - c.start) }}
                    onMouseMove={(e) => setTip({ x: e.clientX, y: e.clientY, lines: [`Changeover ${c.from_product_id} → ${c.to_product_id}`, `${c.minutes} min · ${fmt(c.kwh)} kWh · ${fmt(c.purge_kg)} kg purge`] })}
                    onMouseLeave={() => setTip(null)} />
                ))}
                {ops.map((o) => {
                  const fam = familyOf(o.product_id);
                  const late = o.stage === "FINISHING" && o.end > o.due;
                  const hl = highlight && o.op_id === highlight;
                  return (
                    <button key={o.op_id} type="button" onClick={() => onSelect?.(o.op_id)}
                      className={`absolute inset-y-1 overflow-hidden rounded-[4px] px-1 text-left text-[10px] font-semibold leading-7 text-white transition hover:brightness-110 ${hl ? "ring-2 ring-energy-500 ring-offset-1" : ""} ${late ? "outline-2 outline-red-600" : ""}`}
                      style={{ left: pct(o.start), width: `calc(${pct(o.end - o.start)} - 2px)`, background: FAMILY_COLORS[fam] ?? "#475569" }}
                      onMouseMove={(e) => setTip({ x: e.clientX, y: e.clientY, lines: [
                        `${o.op_id} · ${o.product_id}`, `${clock(start, o.start, sm)} → ${clock(start, o.end, sm)}`,
                        `${o.quantity.toLocaleString()} units · ${fmt(o.kwh)} kWh @ ${o.run_kw} kW`,
                        o.stage === "FINISHING" ? `due ${clock(start, o.due, sm)}${late ? " · LATE" : ""}` : `scrap ${fmt(o.scrap_kg)} kg`] })}
                      onMouseLeave={() => setTip(null)}>
                      <span className="truncate">{o.order_id}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 pl-28 text-[11px] text-muted">
        {families.map((f) => (
          <span key={f} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: FAMILY_COLORS[f] }} />{f}</span>
        ))}
        <span className="flex items-center gap-1.5"><span className="hatch h-2.5 w-4 rounded-sm" />Changeover</span>
        <span className="flex items-center gap-1.5"><span className="down h-2.5 w-4 rounded-sm" />Maintenance</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm bg-stone-200" />Unstaffed</span>
        {(["OFF_PEAK", "SHOULDER", "PEAK"] as const).map((b) => (
          <span key={b} className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm" style={{ background: BAND_COLORS[b] }} />{BAND_LABEL[b]}</span>
        ))}
      </div>
      {tip && (
        <div className="pointer-events-none fixed z-50 rounded-lg bg-forest-950 px-3 py-2 text-[11px] text-white shadow-xl"
          style={{ left: tip.x + 14, top: tip.y + 14 }}>
          {tip.lines.map((l, i) => <div key={i} className={i === 0 ? "font-semibold" : "text-forest-100/85"}>{l}</div>)}
        </div>
      )}
    </div>
  );
}
