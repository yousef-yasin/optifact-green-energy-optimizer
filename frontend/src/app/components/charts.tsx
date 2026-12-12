import { Area, AreaChart, CartesianGrid, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { tr } from "../i18n/core";
import type { Band, HourPoint } from "../data/types";
import { BAND_FILL, BAND_SOLID, SERIES } from "../lib/colors";
import { BAND_LABEL, fmt, hourLabel } from "../lib/format";
import { bandSpans } from "../lib/bands";
import { Spark } from "./ui";
export { bandSpans };

interface TipRow { name?: string | number; value?: number | string; color?: string; dataKey?: string | number; payload?: Record<string, unknown> }

/** Shared tooltip: title row, optional tariff-band chip, series rows, and an optional
 *  difference row when exactly a baseline + optimized pair is shown. */
export function ChartTooltip({ active, payload, label, unit = "kW", labelFmt, total }:
  { active?: boolean; payload?: TipRow[]; label?: number | string; unit?: string; labelFmt?: (l: number | string) => string; total?: boolean }) {
  if (!active || !payload?.length) return null;
  const band = payload[0]?.payload?.band as Band | undefined;
  const price = payload[0]?.payload?.price as number | undefined;
  const opt = payload.find((p) => p.dataKey === "optimized")?.value;
  const base = payload.find((p) => p.dataKey === "baseline")?.value;
  const diff = typeof opt === "number" && typeof base === "number" ? opt - base : null;
  const sum = total ? payload.reduce((t, p) => t + (typeof p.value === "number" ? p.value : 0), 0) : null;
  const rows = [...payload].reverse(); // stacked series read top-down like the chart
  return (
    <div className="glass pointer-events-none min-w-[200px] overflow-hidden rounded-xl border border-line-strong text-xs shadow-2xl shadow-black/70">
      <div className="lit-edge h-px" />
      <div className="flex items-center justify-between gap-3 px-3 pb-1.5 pt-2.5">
        <span className="font-medium text-ink">{labelFmt && label !== undefined ? labelFmt(label) : label}</span>
        {band && (
          <span className="flex items-center gap-1.5 rounded-full border border-white/10 px-1.5 py-px font-mono text-[10px] text-soft">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: BAND_SOLID[band] }} />{BAND_LABEL[band]}{price !== undefined && ` · ${price.toFixed(3)}`}
          </span>
        )}
      </div>
      <div className="space-y-0.5 px-3 pb-2.5">
        {rows.map((p) => (
          <div key={String(p.dataKey)} className="flex items-center justify-between gap-4 py-0.5">
            <span className="flex items-center gap-2 text-muted"><span className="h-2 w-2 rounded-[3px]" style={{ background: p.color }} />{p.name}</span>
            <span className="num font-mono text-ink">{typeof p.value === "number" ? fmt(p.value, 1) : p.value}<span className="ms-1 text-faint">{unit}</span></span>
          </div>
        ))}
      </div>
      {(diff !== null || sum !== null) && (
        <div className="flex items-center justify-between gap-4 border-t border-line bg-white/[.02] px-3 py-2">
          <span className="text-muted">{tr(diff !== null ? "vs baseline" : "Total")}</span>
          <span className={`num font-mono ${diff === null ? "text-ink" : diff <= 0 ? "text-lime" : "text-amber"}`}>
            {diff !== null ? `${diff > 0 ? "+" : diff < 0 ? "−" : ""}${fmt(Math.abs(diff), 1)}` : fmt(sum!, 1)}<span className="ms-1 text-faint">{unit}</span>
          </span>
        </div>
      )}
    </div>
  );
}

export function BandLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] text-muted" aria-label={tr("Tariff bands")}>
      <span className="font-mono text-[10px] uppercase tracking-[.14em] text-faint">{tr("Tariff")}</span>
      {(["OFF_PEAK", "SHOULDER", "PEAK"] as const).map((b) => (
        <span key={b} className="flex items-center gap-1.5"><span className="h-2.5 w-3.5 rounded-[3px] border border-white/10" style={{ background: BAND_SOLID[b], opacity: b === "SHOULDER" ? 1 : 0.85 }} />{BAND_LABEL[b]}</span>
      ))}
    </div>
  );
}

/** Small "now" pill drawn on a reference line. */
function NowLabel({ viewBox }: { viewBox?: { x: number; y: number } }) {
  if (!viewBox) return null;
  return (
    <g transform={`translate(${viewBox.x},${viewBox.y})`} pointerEvents="none">
      <rect x={-16} y={-2} width={32} height={15} rx={7.5} fill="#c6f432" />
      <text x={0} y={9} textAnchor="middle" fontSize={9.5} fontFamily="JetBrains Mono, monospace" fontWeight={600} fill="#10160a">{tr("NOW")}</text>
    </g>
  );
}

/** Hourly load profile: optimized (lime) vs baseline (gray, dashed) over tariff band shading. */
export function LoadProfile({ baseline, optimized, height = 280, nowHour, range }:
  { baseline?: HourPoint[]; optimized: HourPoint[]; height?: number; nowHour?: number; range?: [number, number] }) {
  const sum = (hs?: HourPoint[]) => (hs ?? []).slice(range?.[0] ?? 0, range?.[1] ?? hs?.length).reduce((t, h) => t + h.kw, 0);
  const [a, b] = range ?? [0, optimized.length];
  const rows = optimized.slice(a, b).map((p, i) => ({ hour: p.hour, band: p.band, price: p.price, optimized: p.kw, baseline: baseline?.[a + i]?.kw }));
  // close the last step so the final hour is drawn to the right edge
  if (rows.length) rows.push({ ...rows[rows.length - 1], hour: rows[rows.length - 1].hour + 1 });
  const spans = bandSpans(rows.slice(0, -1));
  const wide = b - a > 30;
  return (
    <div style={{ height }} className="w-full" role="img"
      dir="ltr" aria-label={baseline ? tr("Hourly load chart, {a} to {b}: optimized {o} kWh versus baseline {base} kWh, shaded by tariff band.", { a: hourLabel(a), b: hourLabel(b), o: fmt(sum(optimized)), base: fmt(sum(baseline)) }) : tr("Hourly load chart, {a} to {b}: {o} kWh, shaded by tariff band.", { a: hourLabel(a), b: hourLabel(b), o: fmt(sum(optimized)) })}>
      <ResponsiveContainer>
        <AreaChart data={rows} margin={{ top: 22, right: 10, bottom: 0, left: -6 }}>
          <defs>
            <linearGradient id="gOpt" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={SERIES.optimized} stopOpacity={0.34} />
              <stop offset="70%" stopColor={SERIES.optimized} stopOpacity={0.05} />
              <stop offset="100%" stopColor={SERIES.optimized} stopOpacity={0} />
            </linearGradient>
            <filter id="glow" x="-5%" y="-20%" width="110%" height="140%"><feGaussianBlur stdDeviation="2.4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
          </defs>
          {spans.map((s) => (
            <ReferenceArea key={s.x1} x1={s.x1} x2={s.x2} fill={BAND_FILL[s.band]} strokeOpacity={0} ifOverflow="hidden"
              label={s.band === "PEAK" && s.x2 - s.x1 >= 3 ? { value: tr("PEAK"), position: "insideTop", fill: "#f2a93b", fontSize: 9, fontFamily: "JetBrains Mono, monospace", letterSpacing: 1.5, offset: -16 } : undefined} />
          ))}
          <CartesianGrid vertical={false} />
          <XAxis dataKey="hour" type="number" domain={[a, b]} tickLine={false} axisLine={{ stroke: "#2e342e" }} interval="preserveStartEnd" tickMargin={8}
            ticks={rows.filter((r) => r.hour % (wide ? 12 : 3) === 0 && (!wide || r.hour < b)).map((r) => r.hour)} tickFormatter={(h: number) => hourLabel(h, wide)} />
          <YAxis tickLine={false} axisLine={false} width={52} tickFormatter={(v: number) => `${v}`}
            label={{ value: "kW", position: "insideTopLeft", offset: 0, dy: -20, dx: 14, fill: "#848d82", fontSize: 10, fontFamily: "JetBrains Mono, monospace" }} />
          <Tooltip content={<ChartTooltip labelFmt={(l) => hourLabel(Number(l))} />} cursor={{ stroke: "#c6f432", strokeOpacity: 0.4, strokeWidth: 1, strokeDasharray: "3 3" }} />
          {baseline && <Area type="stepAfter" dataKey="baseline" name={tr("Baseline")} stroke={SERIES.baseline} strokeDasharray="4 3" strokeWidth={1.5} fill="none" dot={false} activeDot={false} isAnimationActive={false} />}
          <Area type="stepAfter" dataKey="optimized" name={tr(baseline ? "Optimized" : "Load")} stroke={SERIES.optimized} strokeWidth={2} fill="url(#gOpt)" dot={false}
            style={{ filter: "url(#glow)" }} activeDot={{ r: 4.5, stroke: "#121412", strokeWidth: 2, fill: SERIES.optimized }} isAnimationActive={false} />
          {nowHour !== undefined && nowHour >= a && nowHour < b && (
            <ReferenceLine x={nowHour + 0.5} stroke="#c6f432" strokeOpacity={0.55} strokeDasharray="2 3" label={<NowLabel />} />
          )}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Kept for API compatibility; now a library-free SVG sparkline. */
export function Sparkline({ values, color = SERIES.optimized, height = 36 }: { values: number[]; color?: string; height?: number }) {
  return <Spark values={values} color={color} height={height} />;
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted" aria-label={tr("Series")}>
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5">
          <svg width="18" height="6" aria-hidden><line x1="1" y1="3" x2="17" y2="3" stroke={i.color} strokeWidth="2" strokeDasharray={i.dashed ? "4 3" : undefined} strokeLinecap="round" /></svg>
          <span className={i.dashed ? "" : "text-soft"}>{i.label}</span>
        </span>
      ))}
    </div>
  );
}
