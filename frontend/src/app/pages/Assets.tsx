import { useMemo, useState } from "react";
import { Search, SlidersHorizontal, ChevronRight } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { tr } from "../i18n/core";
import { useT } from "../i18n/I18nProvider";
import { data } from "../data/service";
import type { Machine, Plan } from "../data/types";
import { useAsync } from "../lib/hooks";
import { machineColor } from "../lib/colors";
import { deltaPct, fmt, forHorizon, hourLabel, hourRange } from "../lib/format";
import { ChartTooltip } from "../components/charts";
import { Badge, Delta, Drawer, EmptyState, ErrorState, Ltr, Meter, PageHeader, PageSkeleton, Panel, Segmented, Stat, cx, inputCls } from "../components/ui";
import type { Reference } from "../data/service";

type StageF = "ALL" | "FORMING" | "FINISHING";
type SortK = "energy" | "util" | "age" | "id";

function AssetDetail({ m, plan, ref_ }: { m: Machine; plan: Plan; ref_: Reference }) {
  const k = plan.optimized.kpis, b = plan.baseline.kpis;
  const routes = ref_.routings.filter((r) => r.machineId === m.id);
  const hourly = plan.optimized.hourly.map((h) => ({ hour: h.hour, kw: h.byMachine[m.id] }));
  const dts = ref_.downtimes.filter((d) => d.machineId === m.id);
  return (
    <div className="space-y-6">
      <div>
        <div className="flex flex-wrap items-center gap-2"><Badge>{tr(m.stage === "FORMING" ? "Forming" : "Finishing")}</Badge><Badge><bdi>{tr(m.technology)}</bdi></Badge><Badge>{tr("Since {year}", { year: m.year })}</Badge></div>
        <h3 className="mt-3 text-lg font-semibold"><bdi>{tr(m.name)}</bdi></h3>
      </div>
      <div className="grid grid-cols-3 gap-4 rounded-xl border border-line bg-base/60 p-4">
        <Stat label={tr("Nominal")} value={m.nominalKw} unit="kW" />
        <Stat label={tr("Standby")} value={m.standbyKw} unit="kW" />
        <Stat label={tr("Changeover")} value={m.changeoverKw} unit="kW" />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Stat label={forHorizon(tr("Energy · 72 h plan"))} value={fmt(k.machineKwh[m.id])} unit="kWh" delta={<Delta value={deltaPct(b.machineKwh[m.id], k.machineKwh[m.id])} />} foot={tr("vs baseline")} />
        <Stat label={tr("Utilization")} value={fmt(k.machineUtilPct[m.id])} unit="%" delta={<Delta value={k.machineUtilPct[m.id] - b.machineUtilPct[m.id]} good="up" suffix=" pp" />} />
      </div>
      <div>
        <div className="mb-2 text-xs font-medium text-soft">{tr("Planned hourly load")}</div>
        <div className="h-36" dir="ltr">
          <ResponsiveContainer>
            <BarChart data={hourly} margin={{ top: 4, right: 0, bottom: 0, left: -12 }} barCategoryGap={1}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="hour" tickLine={false} axisLine={false} ticks={[0, 24, 48]} tickFormatter={(h: number) => hourLabel(h)} />
              <YAxis tickLine={false} axisLine={false} />
              <Tooltip cursor={{ fill: "rgba(255,255,255,.04)" }} content={<ChartTooltip labelFmt={(l) => hourLabel(Number(l))} />} />
              <Bar dataKey="kw" name={tr("Load")} fill={machineColor(m.id)} radius={[2, 2, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div>
        <div className="mb-2 text-xs font-medium text-soft">{tr("Product routings · specific energy")}</div>
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line text-start text-[11px] uppercase tracking-wider text-faint"><th className="py-2 font-medium">{tr("Product")}</th><th className="py-2 text-end font-medium">{tr("Rate /h")}</th><th className="py-2 text-end font-medium">{tr("kWh / 1000 u")}</th><th className="py-2 text-end font-medium">{tr("Scrap")}</th></tr></thead>
          <tbody>
            {routes.map((r) => (
              <tr key={r.productId} className="border-b border-line/50 last:border-0">
                <td className="py-2 font-mono text-xs text-soft">{r.productId}</td>
                <td className="num py-2 text-end font-mono text-muted">{fmt(r.rate)}</td>
                <td className="num py-2 text-end font-mono text-ink">{((r.runKw / r.rate) * 1000).toFixed(2)}</td>
                <td className="num py-2 text-end font-mono text-muted">{(r.scrap * 100).toFixed(1)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <div className="mb-2 text-xs font-medium text-soft">{tr("Planned unavailability")}</div>
        {dts.length === 0 ? <p className="text-sm text-muted">{tr("No maintenance or staffing gaps in the horizon.")}</p> : (
          <ul className="space-y-2">{dts.map((d) => (
            <li key={d.start} className="flex items-center justify-between gap-3 rounded-lg bg-base/60 px-3 py-2 text-sm">
              <span className="text-soft">{tr(d.description)}</span><span className="whitespace-nowrap font-mono text-xs text-muted">{hourRange(d.start, d.end)}</span>
            </li>))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function Assets() {
  useT();
  const res = useAsync(() => Promise.all([data.reference(), data.activePlan()]));
  const [stage, setStage] = useState<StageF>("ALL");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortK>("energy");
  const [sel, setSel] = useState<string | null>(null);

  const list = useMemo(() => {
    if (!res.data) return [];
    const [ref, plan] = res.data;
    const k = plan.optimized.kpis;
    return ref.machines
      .filter((m) => stage === "ALL" || m.stage === stage)
      .filter((m) => `${m.id} ${m.name} ${m.technology} ${tr(m.name)} ${tr(m.technology)}`.toLowerCase().includes(q.trim().toLowerCase()))
      .sort((a, b) => sort === "energy" ? (k.machineKwh[b.id] ?? -1) - (k.machineKwh[a.id] ?? -1) : sort === "util" ? (k.machineUtilPct[b.id] ?? -1) - (k.machineUtilPct[a.id] ?? -1) : sort === "age" ? a.year - b.year : a.id.localeCompare(b.id));
  }, [res.data, stage, q, sort]);

  if (res.error) return <ErrorState message={res.error} empty={res.empty} onRetry={res.reload} />;
  if (!res.data) return <PageSkeleton />;
  const [ref, plan] = res.data;
  const k = plan.optimized.kpis, b = plan.baseline.kpis;
  const installed = ref.machines.reduce((a, m) => a + m.nominalKw, 0);
  const bars = ref.machines.map((m) => ({ id: m.id, baseline: b.machineKwh[m.id], optimized: k.machineKwh[m.id] }));
  const maxBar = Math.max(1, ...bars.flatMap((x) => [x.baseline ?? 0, x.optimized ?? 0]));
  const selected = ref.machines.find((m) => m.id === sel);

  return (
    <div className="space-y-5">
      <PageHeader eyebrow={tr("Assets")} title={tr("Industrial equipment")} description={tr("{n} machines across forming and finishing, {kw} kW installed. Energy figures come from the active plan {id}.", { n: ref.machines.length, kw: fmt(installed), id: plan.id })} />

      <div className="grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
        {[
          { l: tr("Installed capacity"), v: fmt(installed), u: "kW" },
          { l: tr("Average utilization"), v: (Object.values(k.machineUtilPct).reduce((a, x) => a + x, 0) / ref.machines.length).toFixed(0), u: "%" },
          { l: tr("Planned downtime windows"), v: String(ref.downtimes.length), u: forHorizon(tr("in 72 h")) },
          { l: tr("Legacy assets (pre-2012)"), v: String(ref.machines.filter((m) => m.year < 2012).length), u: tr("machines") },
        ].map((x, i) => <div key={x.l} className="tile bg-panel p-5 animate-fade-up" style={{ animationDelay: `${i * 50}ms` }}><Stat label={x.l} value={x.v} unit={x.u} /></div>)}
      </div>

      <Panel pad={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
          <Segmented label={tr("Stage filter")} value={stage} onChange={setStage} options={[{ value: "ALL", label: tr("All") }, { value: "FORMING", label: tr("Forming") }, { value: "FINISHING", label: tr("Finishing") }]} />
          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
            <input aria-label={tr("Search assets")} placeholder={tr("Search by ID, name or technology")} className={cx(inputCls, "ps-9")} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-xs text-muted">
            <SlidersHorizontal className="h-4 w-4" /><span className="sr-only sm:not-sr-only">{tr("Sort")}</span>
            <select aria-label={tr("Sort assets")} className={cx(inputCls, "w-auto")} value={sort} onChange={(e) => setSort(e.target.value as SortK)}>
              <option value="energy">{tr("Energy use")}</option><option value="util">{tr("Utilization")}</option><option value="age">{tr("Oldest first")}</option><option value="id">{tr("Asset ID")}</option>
            </select>
          </label>
        </div>
        {list.length === 0 ? <EmptyState title={tr("No assets match")} body={tr("Try clearing the search or switching the stage filter.")} /> : (
          <ul className="divide-y divide-line">
            {list.map((m) => (
              <li key={m.id}>
                <button onClick={() => setSel(m.id)} className="group grid w-full grid-cols-[1fr_auto] items-center gap-4 px-5 py-4 text-start transition-colors hover:bg-white/[.025] md:grid-cols-[minmax(220px,1.4fr)_1fr_1fr_120px]">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-base font-mono text-[10px] font-semibold uppercase tracking-wider transition group-hover:border-white/15" style={{ color: machineColor(m.id), boxShadow: `inset 0 -2px 0 ${machineColor(m.id)}` }} aria-hidden>{tr(m.stage === "FORMING" ? "FRM" : "FIN")}</span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2"><span className="font-mono text-sm text-ink">{m.id}</span>{m.year < 2012 && <Badge tone="amber">{tr("Legacy")}</Badge>}</div>
                      <div className="truncate text-xs text-muted"><bdi>{tr(m.name)}</bdi> · <bdi>{tr(m.technology)}</bdi></div>
                    </div>
                  </div>
                  <div className="hidden md:block">
                    <div className="mb-1.5 flex justify-between text-[11px] text-muted"><span>{tr("Utilization")}</span><span className="num text-soft">{fmt(k.machineUtilPct[m.id])}%</span></div>
                    <Meter value={k.machineUtilPct[m.id] ?? 0} segments={20} tone={k.machineUtilPct[m.id] < 30 ? "amber" : "lime"} label={tr("{id} utilization", { id: m.id })} />
                  </div>
                  <div className="hidden text-sm md:block"><Ltr><span className="num font-mono text-ink">{fmt(k.machineKwh[m.id])}</span> <span className="text-xs text-faint">kWh</span></Ltr> <Delta className="ms-1" value={deltaPct(b.machineKwh[m.id], k.machineKwh[m.id])} /></div>
                  <div className="flex items-center justify-end gap-3 text-end"><Ltr><span className="num font-mono text-sm text-soft">{m.nominalKw}</span> <span className="text-xs text-faint">kW</span></Ltr><ChevronRight className="h-4 w-4 text-faint transition group-hover:translate-x-0.5 rtl:group-hover:-translate-x-0.5 group-hover:text-lime rtl:-scale-x-100" aria-hidden /></div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel index="02" title={forHorizon(tr("Energy by asset · 72 h"))} subtitle={tr("Baseline schedule vs active plan")}>
        <div className="space-y-3">
          {bars.map((x) => (
            <div key={x.id} className="group grid grid-cols-[56px_1fr_auto] items-center gap-3 text-xs sm:grid-cols-[56px_1fr_150px]">
              <span className="font-mono text-soft">{x.id}</span>
              <div className="relative space-y-[3px]">
                <div className="h-[7px] rounded-e-[4px] rounded-s-[1px] bg-white/[.14] transition-all" style={{ width: `${((x.baseline ?? 0) / maxBar) * 100}%` }} title={tr("Baseline {v} kWh", { v: fmt(x.baseline) })} />
                <div className="h-[7px] rounded-e-[4px] rounded-s-[1px] bg-lime transition-all group-hover:shadow-[0_0_10px_rgba(198,244,50,.35)]" style={{ width: `${((x.optimized ?? 0) / maxBar) * 100}%` }} title={tr("Active plan {v} kWh", { v: fmt(x.optimized) })} />
              </div>
              <span className="flex items-center justify-end gap-2"><span className="num font-mono text-ink">{fmt(x.optimized)}</span><Delta value={deltaPct(x.baseline, x.optimized)} /></span>
            </div>
          ))}
          <div className="flex gap-4 pt-1 text-[11px] text-muted">
            <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-full bg-white/[.14]" />{tr("Baseline")}</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-full bg-lime" />{tr("Active plan (value shown)")}</span>
          </div>
        </div>
      </Panel>

      <Drawer open={!!selected} onClose={() => setSel(null)} title={selected ? <span className="font-mono">{selected.id}</span> : ""}>
        {selected && <AssetDetail m={selected} plan={plan} ref_={ref} />}
      </Drawer>
    </div>
  );
}
