import { useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Lightbulb, Table2 } from "lucide-react";
import { data } from "../data/service";
import { MACHINES, PRODUCTS, ROUTINGS } from "../data/mock/dataset";
import type { Band, Plan } from "../data/types";
import { useAsync } from "../lib/hooks";
import { BAND_SOLID, MACHINE_ORDER, SERIES, machineColor } from "../lib/colors";
import { BAND_LABEL, deltaPct, fmt, hourLabel } from "../lib/format";
import { ChartTooltip } from "../components/charts";
import { Button, Delta, ErrorState, PageHeader, PageSkeleton, Panel, Segmented, cx, inputCls } from "../components/ui";

type Range = "all" | "d1" | "d2" | "d3";
const RANGES: Record<Range, [number, number]> = { all: [0, 72], d1: [0, 24], d2: [24, 48], d3: [48, 72] };

function insights(p: Plan) {
  const b = p.baseline.kpis, o = p.optimized.kpis;
  const out: { title: string; body: string; tone: "lime" | "amber" }[] = [];
  const legacy = o.machineKwh["IM-01"], servo = o.machineKwh["IM-02"];
  out.push({ tone: "lime", title: "Servo-electric molder carries the load", body: `IM-02 uses ${fmt(servo)} kWh vs ${fmt(legacy)} kWh on legacy IM-01. Per 1000 caps it needs 4.3 kWh against 7.6 kWh on IM-01.` });
  const peakShift = b.peakKwh - o.peakKwh;
  out.push({ tone: peakShift > 0 ? "lime" : "amber", title: peakShift > 0 ? `${fmt(peakShift)} kWh moved out of peak` : "Peak consumption increased", body: `Peak-band share is ${o.peakSharePct.toFixed(1)}% (baseline ${b.peakSharePct.toFixed(1)}%). Peak energy costs ${(0.142 / 0.068).toFixed(1)}× off-peak in this tariff.` });
  if (o.maxDemandKw > b.maxDemandKw) out.push({ tone: "amber", title: "Higher instantaneous demand", body: `Compressing work into cheaper windows lifts maximum hourly demand to ${fmt(o.maxDemandKw)} kW (+${fmt(o.maxDemandKw - b.maxDemandKw)}). Raise the peak weight if demand charges apply.` });
  out.push({ tone: "lime", title: "Fewer changeovers, less purge", body: `${b.changeovers - o.changeovers} fewer mold/colour changes saves ${fmt(b.purgeKg - o.purgeKg)} kg of purge resin over 72 h.` });
  const util = Object.entries(o.machineUtilPct).sort((a, c) => a[1] - c[1])[0];
  out.push({ tone: "amber", title: `${util[0]} is under-used`, body: `Only ${util[1].toFixed(0)}% utilization in the horizon — standby draw still adds ${MACHINES.find((m) => m.id === util[0])?.standbyKw} kW whenever it is idle.` });
  return out;
}

export default function Analytics() {
  const plans = useAsync(() => data.listPlans());
  const [planId, setPlanId] = useState<string>("");
  const plan = useAsync(() => (planId ? data.getPlan(planId) : data.activePlan()), [planId]);
  const [range, setRange] = useState<Range>("all");
  const [table, setTable] = useState(false);
  const [a, z] = RANGES[range];

  const p = plan.data;
  const series = useMemo(() => p ? p.optimized.hourly.slice(a, z).map((h) => ({ hour: h.hour, ...h.byMachine })) : [], [p, a, z]);
  const bands = useMemo(() => {
    if (!p) return null;
    const agg = (hs: Plan["baseline"]["hourly"]) => {
      const r: Record<Band, number> = { OFF_PEAK: 0, SHOULDER: 0, PEAK: 0 };
      hs.slice(a, z).forEach((h) => { r[h.band] += h.kw * h.price; });
      return r;
    };
    return { baseline: agg(p.baseline.hourly), optimized: agg(p.optimized.hourly) };
  }, [p, a, z]);
  const daily = useMemo(() => p ? [0, 1, 2].map((d) => ({
    day: hourLabel(d * 24).split(" ")[0],
    baseline: p.baseline.hourly.slice(d * 24, d * 24 + 24).reduce((s, h) => s + h.kw, 0),
    optimized: p.optimized.hourly.slice(d * 24, d * 24 + 24).reduce((s, h) => s + h.kw, 0),
  })) : [], [p]);
  const intensity = useMemo(() => PRODUCTS.map((pr) => {
    const rs = ROUTINGS.filter((r) => r.productId === pr.id && !r.machineId.startsWith("PK")).map((r) => ({ m: r.machineId, v: (r.runKw / r.rate) * 1000 }));
    return { id: pr.id, best: Math.min(...rs.map((x) => x.v)), worst: Math.max(...rs.map((x) => x.v)), bestM: rs.sort((x, y) => x.v - y.v)[0].m };
  }), []);

  if (plan.error) return <ErrorState message={plan.error} onRetry={plan.reload} />;
  if (!p || !bands) return <PageSkeleton />;
  const sumB = Object.values(bands.baseline).reduce((s, x) => s + x, 0), sumO = Object.values(bands.optimized).reduce((s, x) => s + x, 0);
  const rangeKwh = series.reduce((s, r) => s + MACHINE_ORDER.reduce((t, m) => t + ((r as unknown as Record<string, number>)[m] ?? 0), 0), 0);

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Analytics" title="Consumption & comparisons" description="Where energy goes, when it is bought, and what the optimized plan changes."
        actions={
          <select aria-label="Plan to analyse" className={cx(inputCls, "w-auto min-w-[220px]")} value={planId} onChange={(e) => setPlanId(e.target.value)}>
            <option value="">Active plan</option>
            {plans.data?.map((x) => <option key={x.id} value={x.id}>{x.id} · {x.scenario.name}</option>)}
          </select>
        } />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented label="Time range" value={range} onChange={setRange} options={[{ value: "all", label: "72 h" }, { value: "d1", label: "Day 1" }, { value: "d2", label: "Day 2" }, { value: "d3", label: "Day 3" }]} />
        <div className="flex flex-wrap gap-5 text-sm">
          <span className="text-muted">Energy <span className="num ml-1 font-mono text-ink">{fmt(rangeKwh)} kWh</span></span>
          <span className="text-muted">Cost <span className="num ml-1 font-mono text-ink">{fmt(sumO, 1)} JOD</span> <Delta className="ml-1" value={deltaPct(sumB, sumO)} /></span>
        </div>
      </div>

      <Panel index="01" title="Consumption by asset" subtitle={`Hourly kWh, stacked by machine · ${p.id}`}
        actions={<Button size="sm" variant="ghost" icon={<Table2 className="h-4 w-4" />} onClick={() => setTable((t) => !t)} aria-pressed={table}>{table ? "Chart" : "Table"}</Button>}>
        {table ? (
          <div className="max-h-[320px] overflow-auto">
            <table className="w-full min-w-[560px] text-xs">
              <thead className="sticky top-0 bg-panel"><tr className="border-b border-line text-left text-faint"><th className="py-2 font-medium">Hour</th>{MACHINE_ORDER.map((m) => <th key={m} className="py-2 text-right font-medium">{m}</th>)}</tr></thead>
              <tbody>{series.map((r) => (
                <tr key={r.hour} className="border-b border-line/40"><td className="py-1.5 text-soft">{hourLabel(r.hour)}</td>
                  {MACHINE_ORDER.map((m) => <td key={m} className="num py-1.5 text-right font-mono text-muted">{fmt((r as unknown as Record<string, number>)[m], 1)}</td>)}</tr>
              ))}</tbody>
            </table>
          </div>
        ) : (
          <>
            <div className="h-[300px]">
              <ResponsiveContainer>
                <AreaChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                  <CartesianGrid vertical={false} />
                  <XAxis dataKey="hour" tickLine={false} axisLine={false} ticks={series.filter((r) => r.hour % (z - a > 24 ? 12 : 4) === 0).map((r) => r.hour)} tickFormatter={(h: number) => hourLabel(h, z - a > 24)} />
                  <YAxis tickLine={false} axisLine={false} width={48} />
                  <Tooltip content={<ChartTooltip unit="kWh" total labelFmt={(l) => hourLabel(Number(l))} />} cursor={{ stroke: "#c6f432", strokeOpacity: 0.4, strokeDasharray: "3 3" }} />
                  {MACHINE_ORDER.map((m) => (
                    <Area key={m} type="stepAfter" dataKey={m} name={m} stackId="1" stroke="#121412" strokeWidth={1.5} fill={machineColor(m)} fillOpacity={0.78} activeDot={false} isAnimationActive={false} />
                  ))}
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
              {MACHINE_ORDER.map((m) => <span key={m} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: machineColor(m) }} />{m}</span>)}
            </div>
          </>
        )}
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel index="02" title="Cost by tariff band" subtitle="Share of electricity spend in each band">
          <div className="space-y-5">
            {(["baseline", "optimized"] as const).map((k) => {
              const tot = k === "baseline" ? sumB : sumO;
              return (
                <div key={k}>
                  <div className="mb-2 flex justify-between text-xs"><span className="text-soft">{k === "baseline" ? "Baseline" : "Optimized"}</span><span className="num font-mono text-ink">{fmt(tot, 1)} JOD</span></div>
                  <div className="flex h-7 gap-0.5 overflow-hidden rounded-md">
                    {(["OFF_PEAK", "SHOULDER", "PEAK"] as const).map((b) => {
                      const v = bands[k][b];
                      return v > 0 ? (
                        <div key={b} title={`${BAND_LABEL[b]}: ${fmt(v, 1)} JOD`} className="flex items-center justify-center text-[10px] font-medium text-lime-ink transition-all duration-500"
                          style={{ width: `${(v / tot) * 100}%`, background: BAND_SOLID[b], color: b === "SHOULDER" ? "#eef2ea" : undefined }}>
                          {(v / tot) * 100 > 12 ? `${((v / tot) * 100).toFixed(0)}%` : ""}
                        </div>
                      ) : null;
                    })}
                  </div>
                </div>
              );
            })}
            <div className="flex flex-wrap gap-4 text-[11px] text-muted">
              {(["OFF_PEAK", "SHOULDER", "PEAK"] as const).map((b) => <span key={b} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: BAND_SOLID[b] }} />{BAND_LABEL[b]}</span>)}
            </div>
          </div>
        </Panel>

        <Panel index="03" title="Daily energy" subtitle="kWh per day, baseline vs optimized">
          <div className="h-[200px]">
            <ResponsiveContainer>
              <BarChart data={daily} margin={{ top: 8, right: 8, bottom: 0, left: -8 }} barGap={4} barCategoryGap="28%">
                <CartesianGrid vertical={false} />
                <XAxis dataKey="day" tickLine={false} axisLine={false} />
                <YAxis tickLine={false} axisLine={false} width={48} />
                <Tooltip cursor={{ fill: "rgba(255,255,255,.03)" }} content={<ChartTooltip unit="kWh" />} />
                <Bar dataKey="baseline" name="Baseline" fill={SERIES.baseline} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                <Bar dataKey="optimized" name="Optimized" fill={SERIES.optimized} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false}
                  label={{ position: "top", fill: "#c5ccc3", fontSize: 10, fontFamily: "JetBrains Mono, monospace", formatter: (v: number) => fmt(v) }} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 flex gap-4 text-[11px] text-muted">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: SERIES.baseline }} />Baseline</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: SERIES.optimized }} />Optimized</span>
          </div>
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <Panel index="04" title="Specific energy by product" subtitle="kWh per 1000 units on the most efficient eligible machine, against the least efficient">
          <div className="space-y-3">
            {intensity.map((x) => (
              <div key={x.id} className="grid grid-cols-[96px_1fr_auto] items-center gap-3 text-xs sm:grid-cols-[110px_1fr_170px]">
                <span className="truncate font-mono text-soft">{x.id}</span>
                <div className="relative h-2.5 rounded-full bg-amber/30" title={`Least efficient: ${x.worst.toFixed(1)} kWh`}>
                  <div className="absolute inset-y-0 left-0 rounded-full bg-lime" style={{ width: `${(x.best / x.worst) * 100}%` }} />
                </div>
                <span className="num whitespace-nowrap text-right font-mono text-muted">
                  <span className="text-ink">{x.best.toFixed(1)}</span> / {x.worst.toFixed(1)}<span className="ml-1.5 hidden text-faint sm:inline">{x.bestM}</span>
                </span>
              </div>
            ))}
            <div className="flex gap-4 pt-1 text-[11px] text-muted">
              <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-full bg-lime" />Best machine</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-full bg-amber/30" />Least efficient (full bar)</span>
            </div>
          </div>
        </Panel>

        <Panel index="05" title="Insights" subtitle="Rule-based findings from the selected plan">
          <ul className="space-y-3">
            {insights(p).map((i) => (
              <li key={i.title} className="flex gap-3">
                <span className={cx("mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg", i.tone === "lime" ? "bg-lime/10 text-lime" : "bg-amber/10 text-amber")}><Lightbulb className="h-3.5 w-3.5" /></span>
                <div><div className="text-sm text-ink">{i.title}</div><div className="mt-0.5 text-xs leading-relaxed text-muted">{i.body}</div></div>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
