import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { data, type Telemetry } from "../data/service";
import { DOWNTIMES, MACHINES, TARIFF, bandAt, productById } from "../data/mock/dataset";
import type { MachineState, Plan } from "../data/types";
import { useAsync } from "../lib/hooks";
import { BAND_LABEL, deltaPct, fmt, hourLabel, relTime } from "../lib/format";
import { BAND_SOLID, SERIES } from "../lib/colors";
import { BandLegend, Legend, LoadProfile } from "../components/charts";
import { Button, CountUp, Delta, ErrorState, Meter, Micro, MockTag, PageHeader, PageSkeleton, Panel, Segmented, Spark, StateIndicator, StatusBadge, cx } from "../components/ui";

function machineState(plan: Plan, id: string, hour: number): { state: MachineState; product: string | null } {
  const dt = DOWNTIMES.find((d) => d.machineId === id && hour >= d.start && hour < d.end);
  if (dt) return { state: dt.kind === "MAINTENANCE" ? "MAINTENANCE" : "UNSTAFFED", product: null };
  if (plan.optimized.changeovers.some((c) => c.machineId === id && hour >= c.start && hour < c.end)) return { state: "CHANGEOVER", product: null };
  const op = plan.optimized.ops.find((o) => o.machineId === id && hour >= o.start && hour < o.end);
  return op ? { state: "RUNNING", product: op.productId } : { state: "IDLE", product: null };
}

const INSTALLED_KW = MACHINES.reduce((t, m) => t + m.nominalKw, 0);
const STATE_ORDER: MachineState[] = ["RUNNING", "CHANGEOVER", "IDLE", "MAINTENANCE", "UNSTAFFED"];

/** Next tariff change after `hour` (horizon hours). */
function nextBandChange(hour: number) {
  const cur = bandAt(hour).band;
  for (let h = hour + 1; h < hour + 25; h++) if (bandAt(h).band !== cur) return { at: h, band: bandAt(h) };
  return null;
}

/** Two thin comparison bars (baseline vs plan) split by parts — used in KPI tiles. */
function SplitBars({ rows, legend }: { rows: { label: string; parts: { v: number; color: string; name: string }[] }[]; legend: { name: string; color: string }[] }) {
  const max = Math.max(...rows.map((r) => r.parts.reduce((t, p) => t + p.v, 0)));
  return (
    <div className="space-y-1.5">
      {rows.map((r) => {
        const tot = r.parts.reduce((t, p) => t + p.v, 0);
        return (
          <div key={r.label} className="grid grid-cols-[52px_1fr] items-center gap-2" title={r.parts.map((p) => `${p.name} ${fmt(p.v)}`).join(" · ")}>
            <span className="font-mono text-[10px] uppercase tracking-wider text-faint">{r.label}</span>
            <div className="flex h-[7px] gap-[2px] overflow-hidden rounded-sm" style={{ width: `${(tot / max) * 100}%` }}>
              {r.parts.map((p) => <span key={p.name} className="h-full rounded-[1px]" style={{ width: `${(p.v / tot) * 100}%`, background: p.color }} />)}
            </div>
          </div>
        );
      })}
      <div className="flex gap-3 pt-0.5 text-[10.5px] text-faint">
        {legend.map((l) => <span key={l.name} className="flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-[2px]" style={{ background: l.color }} />{l.name}</span>)}
      </div>
    </div>
  );
}

export default function Overview() {
  const plan = useAsync(() => data.activePlan());
  const plans = useAsync(() => data.listPlans());
  const audit = useAsync(() => data.audit());
  const [tel, setTel] = useState<Telemetry | null>(null);
  const [live, setLive] = useState<number[]>([]);
  const [range, setRange] = useState<"24" | "72">("24");
  useEffect(() => data.subscribeTelemetry((t) => { setTel(t); setLive((h) => [...h.slice(-23), t.totalKw]); }), []);

  const p = plan.data;
  const k = p?.optimized.kpis, b = p?.baseline.kpis;
  const hour = tel?.hour ?? 24;
  const pending = plans.data?.filter((x) => x.status === "PENDING_APPROVAL") ?? [];
  const todayKwh = useMemo(() => p ? p.optimized.hourly.slice(24, hour + 1).reduce((a, x) => a + x.kw, 0) : 0, [p, hour]);
  // trend = the plan's last 12 hours followed by live simulated samples, so the line is meaningful from first paint
  const trend = useMemo(() => p ? [...p.optimized.hourly.slice(Math.max(0, hour - 11), hour + 1).map((h) => h.kw), ...live] : [], [p, hour, live]);
  const states = useMemo(() => p ? MACHINES.map((m) => ({ m, ...machineState(p, m.id, hour) })) : [], [p, hour]);

  if (plan.error) return <ErrorState message={plan.error} onRetry={plan.reload} />;
  if (!p || !k || !b) return <PageSkeleton />;

  const band = bandAt(hour);
  const next = nextBandChange(hour);
  const load = tel?.totalKw ?? p.optimized.hourly[hour]?.kw ?? 0;
  const counts = STATE_ORDER.map((s) => ({ s, n: states.filter((x) => x.state === s).length })).filter((x) => x.n);
  const byStatus = (st: string) => plans.data?.filter((x) => x.status === st).length ?? 0;
  const bandKwh = (hs: Plan["baseline"]["hourly"]) => (["OFF_PEAK", "SHOULDER", "PEAK"] as const).map((bb) => ({ name: BAND_LABEL[bb], color: BAND_SOLID[bb], v: hs.filter((h) => h.band === bb).reduce((t, h) => t + h.kw, 0) }));

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Live operations" title="Energy performance"
        description={<>Active plan <span className="font-mono text-soft">{p.id}</span> · {p.scenario.name} scenario, released {p.executedAt ? relTime(p.executedAt) : "—"}. Figures compare against the unoptimized baseline schedule.</>}
        actions={<><MockTag>Simulated telemetry</MockTag><Link to="/optimization"><Button variant="primary" icon={<ArrowRight className="h-4 w-4" />}>New optimization</Button></Link></>} />

      {/* ── hero instrument ─────────────────────────────────────────────── */}
      <section className="instrument hairline relative overflow-hidden rounded-2xl border border-line bg-panel/80 animate-fade-up" aria-label="Plant summary">
        <div className="grain pointer-events-none absolute inset-0" />
        <div className="grid-bg pointer-events-none absolute inset-0 opacity-50 [mask-image:radial-gradient(ellipse_at_20%_0%,black,transparent_70%)]" />
        <div className="pointer-events-none absolute -left-24 -top-32 h-80 w-80 rounded-full bg-lime/[.07] blur-3xl" />
        <div className="relative grid divide-y divide-line lg:grid-cols-[1.2fr_1fr_1fr] lg:divide-x lg:divide-y-0">
          {/* load gauge */}
          <div className="p-5 sm:p-6">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-xs text-muted"><span className="h-1.5 w-1.5 rounded-full bg-lime animate-pulse-dot" />Simulated plant load</span>
              <Micro>{hourLabel(hour)}</Micro>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="num text-[52px] font-semibold leading-none tracking-[-0.035em] text-ink"><CountUp value={load} format={(n) => fmt(n)} /></span>
              <span className="text-lg text-muted">kW</span>
              <span className="ml-auto text-right text-[11px] leading-tight text-faint">of {fmt(INSTALLED_KW)} kW<br />installed</span>
            </div>
            <div className="mt-4">
              <Meter value={load} max={INSTALLED_KW} segments={32} label="Plant load as share of installed capacity" />
              <div className="mt-1.5 flex justify-between font-mono text-[9.5px] text-faint"><span>0</span><span>25%</span><span>50%</span><span>75%</span><span>{fmt(INSTALLED_KW)}</span></div>
            </div>
            <div className="mt-4">
              <Spark values={trend} height={40} label={`Plant load over the last ${trend.length} samples`} />
              <div className="mt-1 flex justify-between text-[10.5px] text-faint"><span>−12 h (plan)</span><span>live, simulated</span></div>
            </div>
          </div>
          {/* savings */}
          <div className="p-5 sm:p-6">
            <div className="text-xs text-muted">Simulated savings vs baseline · 72 h</div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="num text-[44px] font-semibold leading-none tracking-[-0.03em] text-lime drop-shadow-[0_0_24px_rgba(198,244,50,.25)]"><CountUp value={b.costJod - k.costJod} format={(n) => fmt(n)} /></span>
              <span className="text-muted">JOD</span>
              <Delta className="ml-1" value={deltaPct(b.costJod, k.costJod)} />
            </div>
            <dl className="mt-5 space-y-2.5 text-[13px]">
              {[
                { l: "Energy avoided", v: `${fmt(b.totalKwh - k.totalKwh)} kWh`, r: (b.totalKwh - k.totalKwh) / b.totalKwh },
                { l: "Moved out of peak", v: `${fmt(b.peakKwh - k.peakKwh)} kWh`, r: (b.peakKwh - k.peakKwh) / b.peakKwh },
                { l: "Less material waste", v: `${fmt(b.wasteKg - k.wasteKg)} kg`, r: (b.wasteKg - k.wasteKg) / b.wasteKg },
              ].map((x) => (
                <div key={x.l} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1">
                  <dt className="text-muted">{x.l}</dt><dd className="num font-mono text-ink">{x.v}</dd>
                  <div className="col-span-2 h-[3px] overflow-hidden rounded-full bg-white/[.05]"><div className="h-full rounded-full bg-lime/70" style={{ width: `${Math.max(2, Math.min(100, x.r * 100))}%` }} /></div>
                </div>
              ))}
            </dl>
          </div>
          {/* tariff */}
          <div className="p-5 sm:p-6">
            <div className="text-xs text-muted">Tariff window</div>
            <div className="mt-3 flex items-baseline gap-3">
              <span className={cx("text-[30px] font-semibold leading-none tracking-[-0.02em]", band.band === "PEAK" ? "text-amber" : band.band === "OFF_PEAK" ? "text-lime" : "text-ink")}>{BAND_LABEL[band.band]}</span>
              <span className="num font-mono text-sm text-soft">{band.price.toFixed(3)} <span className="text-faint">JOD/kWh</span></span>
            </div>
            <div className="mt-5" aria-label="24 hour tariff bands with the current hour marked">
              <div className="relative">
                <div className="absolute -top-2.5 h-0 w-0 -translate-x-1/2 border-x-[5px] border-t-[6px] border-x-transparent border-t-ink transition-[left] duration-700" style={{ left: `${((hour % 24) + 0.5) / 24 * 100}%` }} aria-hidden />
                <div className="flex h-3 overflow-hidden rounded-[4px]">
                  {TARIFF.map((t) => (
                    <div key={t.start} className="border-r-2 border-panel last:border-r-0" style={{ width: `${((t.end - t.start) / 24) * 100}%`, background: BAND_SOLID[t.band], opacity: t.band === "SHOULDER" ? 0.9 : 0.85 }} title={`${BAND_LABEL[t.band]} ${t.start}:00–${t.end}:00 · ${t.price.toFixed(3)} JOD/kWh`} />
                  ))}
                </div>
              </div>
              <div className="mt-1.5 flex justify-between font-mono text-[9.5px] text-faint"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-3 text-xs">
              <div><div className="text-faint">Next change</div><div className="mt-0.5 text-soft">{next ? <>{BAND_LABEL[next.band.band]} at <span className="num font-mono">{String(next.at % 24).padStart(2, "0")}:00</span></> : "—"}</div></div>
              <div><div className="text-faint">Energy so far today</div><div className="num mt-0.5 font-mono text-soft">{fmt(todayKwh)} kWh</div></div>
            </div>
          </div>
        </div>
      </section>

      {/* ── KPI tiles ───────────────────────────────────────────────────── */}
      <div className="grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 xl:grid-cols-4" role="list" aria-label="Key indicators, 72 hour plan">
        {[
          { label: "Energy · 72 h plan", v: k.totalKwh, f: (n: number) => fmt(n), unit: "kWh", d: deltaPct(b.totalKwh, k.totalKwh), foot: ["Max demand", `${fmt(k.maxDemandKw)} kW`, deltaPct(b.maxDemandKw, k.maxDemandKw)] as const,
            viz: <Spark values={p.optimized.hourly.map((x) => x.kw)} height={30} /> },
          { label: "Electricity cost", v: k.costJod, f: (n: number) => fmt(n), unit: "JOD", d: deltaPct(b.costJod, k.costJod), foot: ["Avg. price", `${(k.costJod / k.totalKwh).toFixed(3)} JOD/kWh`, deltaPct(b.costJod / b.totalKwh, k.costJod / k.totalKwh)] as const,
            viz: <Spark values={p.optimized.hourly.map((x) => x.kw * x.price)} height={30} /> },
          { label: "Peak-band share", v: k.peakSharePct, f: (n: number) => n.toFixed(1), unit: "%", d: k.peakSharePct - b.peakSharePct, pp: true, foot: ["Energy intensity", `${k.intensityKwhPerKg.toFixed(2)} kWh/kg`, deltaPct(b.intensityKwhPerKg, k.intensityKwhPerKg)] as const,
            viz: <SplitBars rows={[{ label: "Base", parts: bandKwh(p.baseline.hourly) }, { label: "Plan", parts: bandKwh(p.optimized.hourly) }]} legend={bandKwh(p.optimized.hourly).map(({ name, color }) => ({ name, color }))} /> },
          { label: "Material waste", v: k.wasteKg, f: (n: number) => fmt(n), unit: "kg", d: deltaPct(b.wasteKg, k.wasteKg), foot: ["Changeovers", `${k.changeovers}`, deltaPct(b.changeovers, k.changeovers)] as const,
            viz: <SplitBars rows={[{ label: "Base", parts: [{ name: "Scrap", v: b.scrapKg, color: "#848d82" }, { name: "Purge", v: b.purgeKg, color: "#f2a93b" }] }, { label: "Plan", parts: [{ name: "Scrap", v: k.scrapKg, color: "#848d82" }, { name: "Purge", v: k.purgeKg, color: "#f2a93b" }] }]}
              legend={[{ name: "Scrap", color: "#848d82" }, { name: "Purge", color: "#f2a93b" }]} /> },
        ].map((x, i) => (
          <div key={x.label} role="listitem" className="tile group flex flex-col bg-panel p-5 animate-fade-up" style={{ animationDelay: `${i * 60}ms` }}>
            <div className="flex items-center justify-between"><span className="text-[12px] text-muted">{x.label}</span><Delta value={x.d} suffix={x.pp ? " pp" : "%"} /></div>
            <div className="mt-2.5 flex items-baseline gap-1.5">
              <span className="num text-[30px] font-semibold leading-none tracking-[-0.025em]"><CountUp value={x.v} format={x.f} /></span>
              <span className="text-xs text-muted">{x.unit}</span>
            </div>
            <div className="mt-4 min-h-[44px] flex-1">{x.viz}</div>
            <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3 text-xs">
              <span className="text-faint">{x.foot[0]}</span>
              <span className="flex items-center gap-2"><span className="num font-mono text-soft">{x.foot[1]}</span><Delta value={x.foot[2]} /></span>
            </div>
          </div>
        ))}
      </div>

      {/* ── load profile + equipment ────────────────────────────────────── */}
      <div className="grid gap-5 xl:grid-cols-[1fr_400px]">
        <Panel index="01" instrument title="Load profile" subtitle="Hourly demand of the active plan against the baseline schedule, over tariff bands"
          actions={<Segmented label="Range" size="sm" value={range} onChange={setRange} options={[{ value: "24", label: "Today" }, { value: "72", label: "72 h horizon" }]} />}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
            <Legend items={[{ label: "Optimized plan", color: SERIES.optimized }, { label: "Baseline", color: SERIES.baseline, dashed: true }]} />
            <BandLegend />
          </div>
          <LoadProfile baseline={p.baseline.hourly} optimized={p.optimized.hourly} nowHour={hour} range={range === "24" ? [24, 48] : [0, 72]} height={392} />
        </Panel>

        <Panel index="02" title="Equipment status" subtitle="Derived from the released plan at the current plant hour" pad={false}>
          <div className="flex flex-wrap gap-1.5 px-5 pb-3 pt-3" aria-label="Machines by state">
            {counts.map(({ s, n }) => <span key={s} className="flex items-center gap-1.5"><StateIndicator state={s} compact /><span className="num font-mono text-[11px] text-soft">×{n}</span></span>)}
          </div>
          <ul className="divide-y divide-line border-t border-line">
            {states.map(({ m, state, product }) => {
              const kw = tel?.machineKw[m.id] ?? 0;
              const pct = (kw / m.nominalKw) * 100;
              return (
                <li key={m.id} className="tile px-5 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2"><span className="font-mono text-[13px] font-medium text-ink">{m.id}</span><StateIndicator state={state} compact /></div>
                      <div className="mt-1 truncate text-xs text-muted">{product ? <>Running <span className="text-soft">{productById(product)?.name}</span></> : m.name}</div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="num font-mono text-sm text-ink">{fmt(kw, 1)}<span className="ml-1 text-[10.5px] text-faint">kW</span></div>
                      <div className="num font-mono text-[10.5px] text-faint">{pct.toFixed(0)}% of {m.nominalKw}</div>
                    </div>
                  </div>
                  <Meter className="mt-2.5" value={kw} max={m.nominalKw} segments={24} tone={state === "CHANGEOVER" ? "amber" : state === "RUNNING" ? "lime" : state === "MAINTENANCE" ? "info" : "muted"} label={`${m.id} load ${pct.toFixed(0)}% of nominal`} />
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>

      {/* ── decisions + activity ────────────────────────────────────────── */}
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel index="03" title="Decisions waiting" subtitle="Optimized plans routed to human review"
          actions={<Link to="/approvals" className="group inline-flex items-center gap-1 text-xs text-lime hover:underline">Open approvals<ArrowUpRight className="h-3.5 w-3.5 transition group-hover:-translate-y-px group-hover:translate-x-px" /></Link>}>
          <div className="mb-4 grid grid-cols-4 overflow-hidden rounded-xl border border-line text-center" aria-label="Plans by status">
            {[["Pending", byStatus("PENDING_APPROVAL"), "text-amber"], ["Approved", byStatus("APPROVED"), "text-lime"], ["Released", byStatus("EXECUTED"), "text-info"], ["Rejected", byStatus("REJECTED"), "text-bad"]].map(([l, n, c]) => (
              <div key={l as string} className="border-r border-line px-2 py-2.5 last:border-r-0">
                <div className={cx("num font-mono text-lg font-semibold", (n as number) ? (c as string) : "text-faint")}>{n as number}</div>
                <div className="text-[10.5px] uppercase tracking-wider text-faint">{l as string}</div>
              </div>
            ))}
          </div>
          {plans.loading && !plans.data ? <div className="skeleton h-24" /> : pending.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line py-6 text-center text-sm text-muted">No plans are waiting for review.</p>
          ) : (
            <ul className="space-y-2">
              {pending.map((x) => (
                <li key={x.id}>
                  <Link to={`/approvals?plan=${x.id}`} className="group grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 rounded-xl border border-line bg-base/60 px-4 py-3 transition hover:border-lime/30 hover:bg-base">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm"><span className="font-mono text-xs text-muted">{x.id}</span><span className="truncate font-medium text-ink">{x.scenario.name}</span></div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-faint"><StatusBadge status={x.status} /><span>{x.createdBy} · {relTime(x.createdAt)}</span></div>
                    </div>
                    <div className="text-right">
                      <div className="num font-mono text-sm text-lime">−{fmt(x.savingsJod)} <span className="text-[10.5px] text-faint">JOD</span></div>
                      <div className="num hidden font-mono text-[10.5px] text-faint sm:block">peak {x.peakDeltaPct.toFixed(0)}% · waste {x.wasteDeltaPct.toFixed(0)}%</div>
                    </div>
                    <ArrowRight className="h-4 w-4 text-faint transition group-hover:translate-x-0.5 group-hover:text-lime" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel index="04" title="Activity" subtitle="Audit trail of plans and decisions"
          actions={<Link to="/reports" className="text-xs text-muted hover:text-soft hover:underline">Full audit trail</Link>}>
          {audit.error ? <p className="text-sm text-bad">{audit.error}</p> : !audit.data ? <div className="skeleton h-24" /> : (
            <ol className="relative space-y-3.5 before:absolute before:bottom-2 before:left-[3px] before:top-2 before:w-px before:bg-line">
              {audit.data.slice(0, 6).map((e) => {
                const tone = e.event.includes("REJECT") ? "bg-bad" : e.event.includes("APPROVED") || e.event.includes("EXECUTED") ? "bg-lime" : e.event.includes("REQUEST") ? "bg-amber" : "bg-faint";
                return (
                  <li key={e.id} className="relative pl-5">
                    <span className={cx("absolute left-0 top-[7px] h-[7px] w-[7px] rounded-full ring-4 ring-panel", tone)} />
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px]">
                      <span className="text-ink">{e.event.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())} <span className="font-mono text-[11px] text-muted">{e.entity}</span></span>
                      <span className="font-mono text-[10.5px] text-faint">{relTime(e.ts)}</span>
                    </div>
                    <div className="truncate text-xs text-muted">{e.actor} · {e.detail}</div>
                  </li>
                );
              })}
            </ol>
          )}
        </Panel>
      </div>
    </div>
  );
}
